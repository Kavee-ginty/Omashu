import { describe, expect, it, vi } from 'vitest';
import { createDefaultLayout, createInitialWeights, createRng } from '../src/data/defaultWarehouse';
import {
  BASELINE_POLICIES,
  buildBaselinePickRoute,
  calibrateBaselineChampion,
  chooseBaselinePlacement,
  scheduleBaselineDispatch,
} from '../src/modules/evaluation/baselines';
import { toggleAisleStatus } from '../src/modules/layout';
import {
  getHolidayAdjustedDemand,
  loadHolidayCalendar,
  rankEligiblePlacements,
  recommendPlacement,
  updateMyceliumWeight,
  updateMyceliumWeights,
  type CompletedPickObservation,
  type DemandHoliday,
} from '../src/modules/storage';
import type { RackBin, SKU } from '../src/types';

const sku: SKU = {
  id: 'FABRIC',
  name: 'Fabric Roll',
  sizeEnvelope: 'M',
  handlingUnit: 'roll',
  expectedDemand: 0.5,
  abcClass: 'A',
  seasonTags: ['festive', 'year_end'],
};
const layout = createDefaultLayout();
const fromAisle = (aisleId: string): RackBin => ({
  ...layout.bins.find((bin) => bin.aisleId === aisleId)!,
  maxEnvelope: 'XL',
});
const weights = createInitialWeights([sku]);
const near = fromAisle('A6');
const far = fromAisle('A1');

describe('T05 storage placement', () => {
  it('filters restricted, small, full and inaccessible bins before ranking', () => {
    const restricted = { ...near, id: 'restricted', status: 'RESTRICTED' as const };
    const small = { ...near, id: 'small', maxEnvelope: 'XS' as const };
    const full = { ...near, id: 'full', maxCapacityUnits: 12 };
    const closed = fromAisle('A2');
    const twoUnits = { binId: full.id, skuId: 'OTHER', quantity: 2, confirmed: true };

    const result = recommendPlacement(sku, [restricted, small, full, closed, near], weights, {
      layout: toggleAisleStatus(layout, 'A2', 'CLOSED'),
      stock: [twoUnits],
      quantity: 11,
      timestampSec: 17,
      epsilon: 1,
    });

    expect(result.ranked.map((item) => item.binId)).toEqual([near.id]);
    expect(result.recommendation?.trace).toMatchObject({
      timestampSec: 17, ruleChecksPassed: expect.arrayContaining(['BIN_CAPACITY', 'DISPATCH_REACHABLE']),
    });
    expect(Object.fromEntries(result.rejected.map((item) => [item.binId, item.trace.ruleChecksFailed]))).toEqual({
      restricted: ['BIN_OPEN'],
      small: ['FIT_M_IN_XS'],
      full: ['BIN_CAPACITY'],
      [closed.id]: ['DISPATCH_REACHABLE'],
    });
  });

  it('allows a bin filled exactly to capacity and returns an explicit empty result when quantity is invalid', () => {
    const stock = [{ binId: near.id, skuId: sku.id, quantity: 116, confirmed: true }];
    expect(recommendPlacement(sku, [near], weights, { stock, quantity: 4 }).recommendation?.binId).toBe(near.id);
    const result = recommendPlacement(sku, [near], weights, { stock, quantity: 0 });
    expect(result.recommendation).toBeNull();
    expect(result.rejected[0].trace.ruleChecksFailed).toContain('POSITIVE_QUANTITY');
  });

  it('computes the score from graph distance, demand, congestion and relocation effort', () => {
    const moves = rankEligiblePlacements(sku, [far, near], weights, { Z3: 0.25 }, {
      layout, fromBinId: far.id, quantity: 4,
      stock: [{ binId: far.id, skuId: sku.id, quantity: 4, confirmed: true }],
    });

    expect(moves.map((item) => item.binId)).toEqual([near.id]);
    const { w, demandDistancePenalty, pressurePenalty, relocationPenalty } = moves[0].components;
    expect(demandDistancePenalty).toBeCloseTo(0.35 * 0.5 * 20 / 70);
    expect(pressurePenalty).toBeCloseTo(0.2 * 0.25);
    expect(relocationPenalty).toBeCloseTo(0.15);
    expect(moves[0].score).toBeCloseTo(w - demandDistancePenalty - pressurePenalty - relocationPenalty);

    const badMove = recommendPlacement(sku, [near], weights, {
      layout, fromBinId: far.id, quantity: 5,
      stock: [{ binId: far.id, skuId: sku.id, quantity: 4, confirmed: true }],
    });
    expect(badMove.recommendation).toBeNull();
    expect(badMove.rejected[0].trace.ruleChecksFailed).toContain('SOURCE_STOCK');
  });

  it('uses seeded epsilon exploration over eligible zones and keeps the score order intact', () => {
    const closed = { ...fromAisle('A3'), status: 'RESTRICTED' as const };
    const bins = [far, near, closed];
    const seed = Array.from({ length: 100 }, (_, index) => index).find((value) => createRng(value)() < 0.05)!;
    const first = recommendPlacement(sku, bins, weights, { seed });
    expect(recommendPlacement(sku, [...bins].reverse(), weights, { seed })).toEqual(first);
    expect(first.recommendation?.exploredRandomly).toBe(true);
    expect(first.recommendation?.trace.reason).toContain('Exploring eligible zone');
    expect(first.ranked.map((item) => item.binId)).toEqual([near.id, far.id]);
    expect(first.ranked.every((item) => !item.exploredRandomly)).toBe(true);

    const rng = vi.fn(createRng(seed));
    expect(recommendPlacement(sku, bins, weights, { epsilon: 0, rng }).recommendation?.binId).toBe(near.id);
    expect(rng).not.toHaveBeenCalled();
  });
});

describe('T05 wave learning', () => {
  it('learns from completed work, ignores duplicate task IDs and decays unused zones', () => {
    const good: CompletedPickObservation =
      { taskId: 'TSK-1', skuId: sku.id, zoneId: 'Z1', travelSeconds: 10, waitSeconds: 5 };
    const costly: CompletedPickObservation =
      { taskId: 'TSK-2', skuId: sku.id, zoneId: 'Z3', travelSeconds: 45, waitSeconds: 75 };
    const updated = updateMyceliumWeights(weights, [good, good, costly]);

    expect(updated[sku.id]).toEqual({ Z1: 0.55, Z2: 0.45, Z3: 0.4917 });
    expect(weights[sku.id]).toEqual({ Z1: 0.5, Z2: 0.5, Z3: 0.5 });
    expect(updateMyceliumWeights(updated, [costly], { freezeWeights: true })).toBe(updated);
    expect(updateMyceliumWeight(0.51, 1, 0, { freezeWeights: true })).toBe(0.51);
    expect(updateMyceliumWeights(updated, [good])[sku.id].Z3).toBeCloseTo(0.4425);
  });

  it('uses learned weights for the next putaway and retains the original ranking when weights are frozen', () => {
    const equallyDistant: RackBin[] = [{ ...far, x: 500 }, { ...near, x: 500 }];
    const goodPick: CompletedPickObservation =
      { taskId: 'good', skuId: sku.id, zoneId: 'Z3', travelSeconds: 20, waitSeconds: 0 };
    const slowPick: CompletedPickObservation =
      { taskId: 'slow', skuId: sku.id, zoneId: 'Z1', travelSeconds: 40, waitSeconds: 60 };
    const learned = updateMyceliumWeights(weights, [goodPick, slowPick]);
    const frozen = updateMyceliumWeights(weights, [goodPick, slowPick], { freezeWeights: true });

    expect(recommendPlacement(sku, equallyDistant, learned, { epsilon: 0 }).recommendation?.binId).toBe(near.id);
    expect(recommendPlacement(sku, equallyDistant, frozen, { epsilon: 0 }).recommendation?.binId).toBe(far.id);
  });
});

describe('T05 holidays', () => {
  it('fetches the configured country and maps only nationwide public holidays', async () => {
    const fetcher = vi.fn(async () => Response.json([
      { date: '2026-12-25', name: 'Christmas Day', global: true, types: ['Public'] },
      { date: '2026-12-26', name: 'Regional Day', global: false, types: ['Public'] },
      { date: '2026-12-27', name: 'Bank Holiday', global: true, types: ['Bank'] },
    ]));
    const result = await loadHolidayCalendar(2026, { countryCode: 'gb', fetcher });

    expect(fetcher).toHaveBeenCalledWith(
      'https://date.nager.at/api/v3/PublicHolidays/2026/GB', { signal: expect.any(AbortSignal) },
    );
    expect(result.source).toBe('calendar_api');
    expect(result.events.map(({ seasonTag }) => seasonTag)).toEqual(['festive', 'year_end']);
  });

  it('uses the 2026 Sri Lanka calendar on 204 or failure and reports unavailable data elsewhere', async () => {
    const noContent = vi.fn(async () => new Response(null, { status: 204 }));
    const offline = vi.fn(async () => { throw new Error('Offline'); });
    const result = await loadHolidayCalendar(2026, { fetcher: noContent });

    expect(result.source).toBe('bundled');
    expect(result.events.find((event) => event.date === '2026-12-25')).toMatchObject({
      source: 'bundled', multiplier: 1.3,
    });
    expect(await loadHolidayCalendar(2026, { fetcher: offline })).toEqual(result);
    expect(await loadHolidayCalendar(2027, { fetcher: offline })).toEqual({ source: 'unavailable', events: [] });
  });

  it('uses the highest matching dated uplift, clamps demand, and changes the placement score', async () => {
    const { events } = await loadHolidayCalendar(2026, {
      fetcher: async () => Response.json([{ date: '2026-02-31', name: 'Malformed' }]),
    });
    const manual: DemandHoliday = {
      id: 'sale', name: 'Warehouse event', date: '2026-12-15', seasonTag: 'festive', multiplier: 1.5, source: 'manual',
    };
    expect(getHolidayAdjustedDemand(sku, [...events, manual], '2026-12-06')).toBeCloseTo(0.75);
    expect(getHolidayAdjustedDemand({ ...sku, expectedDemand: 0.9 }, events, '2026-12-06')).toBe(1);
    expect(getHolidayAdjustedDemand({ ...sku, seasonTags: [] }, events, '2026-12-06')).toBe(0.5);
    expect(getHolidayAdjustedDemand(sku, events, '2026-12-06', 10)).toBe(0.5);
    expect(getHolidayAdjustedDemand(sku, events, '2026-12-25', 0)).toBeCloseTo(0.65);
    expect(getHolidayAdjustedDemand(sku, events, '2026-11-08', 0)).toBeCloseTo(0.65);

    const plain = rankEligiblePlacements(sku, [far, near], weights);
    const seasonal = rankEligiblePlacements(sku, [far, near], weights, {}, {
      planningDate: '2026-12-06', holidayEvents: events,
    });
    expect(seasonal[0].components.demandDistancePenalty).toBeCloseTo(plain[0].components.demandDistancePenalty * 1.3);
  });
});

describe('T05 baseline policies', () => {
  it('chooses seeded Random, Nearest Open and ABC bins from the same feasible set', () => {
    const mid = fromAisle('A3');
    const bins = [near, far, mid, { ...near, id: 'full', maxCapacityUnits: 0 }];
    expect(chooseBaselinePlacement('nearest_open', sku, bins, { layout }).recommendation?.binId).toBe(near.id);
    expect(chooseBaselinePlacement('abc', sku, bins, { layout }).recommendation?.binId).toBe(near.id);
    expect(chooseBaselinePlacement('abc', { ...sku, abcClass: 'B' }, bins, { layout }).recommendation?.binId).toBe(mid.id);
    expect(chooseBaselinePlacement('abc', { ...sku, abcClass: 'C' }, bins, { layout }).recommendation?.binId).toBe(far.id);
    const random = chooseBaselinePlacement('random', sku, bins, { layout, seed: 42 });
    expect(random).toEqual(chooseBaselinePlacement('random', sku, [...bins].reverse(), { layout, seed: 42 }));
    expect([near.id, mid.id, far.id]).toContain(random.recommendation?.binId);
    expect(random.rejected.map((item) => item.binId)).toEqual(['full']);
  });

  it('makes alternating S-shape passes and Return trips, while respecting closures', () => {
    const picks = [fromAisle('A5'), near];
    const sShape = buildBaselinePickRoute('s_shape', layout, picks);
    const returning = buildBaselinePickRoute('return', layout, picks);

    for (const route of [sShape, returning]) {
      expect(route.reachable).toBe(true);
      expect(route.pathNodeIds[0]).toBe('DISPATCH');
      expect(route.pathNodeIds.at(-1)).toBe('DISPATCH');
      expect(route.stopNodeIds).toEqual(['MID_A6', 'MID_A5']);
      expect(route.segments.reduce((sum, segment) => sum + segment.lengthMeters, 0)).toBe(route.totalMeters);
    }
    expect(sShape.pathNodeIds).toEqual(expect.arrayContaining(['TOP_A6', 'TOP_A5']));
    expect(returning.pathNodeIds).not.toContain('TOP_A6');
    expect(buildBaselinePickRoute('s_shape', layout, [near]).pathNodeIds).not.toContain('TOP_A6');
    expect(buildBaselinePickRoute('s_shape', toggleAisleStatus(layout, 'A6', 'CLOSED'), picks).reachable).toBe(false);
  });

  it('delays dispatch around reserved segments and includes shelf handling time', () => {
    const route = buildBaselinePickRoute('return', layout, [near]);
    const pickSegment = route.segments[1].id;
    const reservation = { segmentId: route.segments[0].id, startSec: 10, endSec: 26 };

    expect(scheduleBaselineDispatch(route, 0, [reservation])).toEqual({
      startSec: 0, waitSec: 0, finishSec: 40,
    });
    expect(scheduleBaselineDispatch(route, 0, [reservation], 1, { MID_A6: 5 })).toEqual({
      startSec: 0, waitSec: 0, finishSec: 45,
    });
    expect(scheduleBaselineDispatch(route, 0, [{ segmentId: pickSegment, startSec: 20, endSec: 24 }], 1, { MID_A6: 5 })).toEqual({
      startSec: 16, waitSec: 16, finishSec: 61,
    });
    expect(scheduleBaselineDispatch(route, 0, [{ segmentId: pickSegment, startSec: 33, endSec: 36 }])).toEqual({
      startSec: 0, waitSec: 0, finishSec: 40,
    });
    expect(scheduleBaselineDispatch(route, 0, [{ segmentId: pickSegment, startSec: 33, endSec: 36 }], 1, { MID_A6: 5 })).toEqual({
      startSec: 28, waitSec: 28, finishSec: 73,
    });
  });

  it('calibrates all six candidates on identical seeds and prioritizes completed work', () => {
    const run = vi.fn((policy: (typeof BASELINE_POLICIES)[number], seed: number) => ({
      unfinishedOrders: policy.storage === 'random' ? 1 : 0,
      meanOrderCompletionSec: seed + (policy.storage === 'random' ? 0 : 10),
      totalHandlingPersonMin: policy.storage === 'abc' && policy.routing === 'return' ? 1 : 2,
    }));
    const result = calibrateBaselineChampion([101, 102], run);

    expect(run).toHaveBeenCalledTimes(12);
    for (const policy of BASELINE_POLICIES) {
      expect(run).toHaveBeenCalledWith(policy, 101);
      expect(run).toHaveBeenCalledWith(policy, 102);
    }
    expect(result.champion).toEqual({ storage: 'abc', routing: 'return' });
    expect(result.calibrationSeeds).toEqual([101, 102]);
    expect(() => calibrateBaselineChampion([101, 101], run)).toThrow(RangeError);
  });
});
