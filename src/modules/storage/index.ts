import { handlingSeconds } from '../layout/shelves';
import { createRng } from '../../data/defaultWarehouse';
import type { MyceliumWeights, PlacementScore, RackBin, SKU, ZoneId } from '../../types';
import { getHolidayAdjustedDemand, type DemandHoliday } from './holidays';
import { INITIAL_ZONE_WEIGHT, unitInterval } from './learning';
import { evaluatePlacementFeasibility, type PlacementFeasibilityOptions } from './placement';

export { getHolidayAdjustedDemand, loadHolidayCalendar, type DemandHoliday } from './holidays';
export { updateMyceliumWeight, updateMyceliumWeights } from './learning';
export type { CompletedPickObservation, MyceliumUpdateParams } from './learning';

export type ZonePressure = Partial<Record<ZoneId, number>>;

export interface PlacementOptions extends PlacementFeasibilityOptions {
  zonePressure?: ZonePressure;
  holidayEvents?: readonly DemandHoliday[];
  planningDate?: string;
  holidayLookaheadDays?: number;
}

export interface RecommendationOptions extends PlacementOptions {
  epsilon?: number;
  seed?: number;
  rng?: ReturnType<typeof createRng>;
  skipTraces?: boolean;
}

const EMPTY_TRACE = {
  ruleChecksPassed: [] as string[],
  ruleChecksFailed: [] as string[],
  reason: '',
  timestampSec: 0,
};

function buildScoreEntry(
  bin: RackBin,
  skuId: string,
  weights: MyceliumWeights,
  demand: number,
  distance: number,
  relocation: number,
  distanceScale: number,
  zonePressure: ZonePressure | undefined,
  ruleChecksPassed: string[],
  timestampSec: number,
  skipTrace: boolean,
): PlacementScore {
  const w = weights[skuId]?.[bin.zoneId] ?? INITIAL_ZONE_WEIGHT;
  const demandDistancePenalty = 0.35 * demand * unitInterval(distance / distanceScale);
  const pressurePenalty = 0.2 * unitInterval(zonePressure?.[bin.zoneId] ?? 0);
  const relocationPenalty = 0.15 * unitInterval(relocation / distanceScale);
  const shelfHandlingPenalty = 0.1 * (1 + demand) * Math.min(1, handlingSeconds(bin) / 30);
  const score = w - demandDistancePenalty - pressurePenalty - relocationPenalty - shelfHandlingPenalty;
  return {
    binId: bin.id,
    zoneId: bin.zoneId,
    score,
    components: { w, demandDistancePenalty, pressurePenalty, relocationPenalty, shelfHandlingPenalty },
    exploredRandomly: false,
    trace: skipTrace
      ? EMPTY_TRACE
      : {
          ruleChecksPassed,
          ruleChecksFailed: [],
          reason: `Zone ${bin.zoneId} preference ${w.toFixed(2)}. Score ${score.toFixed(3)} after demand, travel, traffic, move and shelf handling costs (${handlingSeconds(bin)}s at Shelf ${bin.shelfNumber ?? 'unassigned'}).`,
          timestampSec,
        },
  };
}

function scorePlacements(
  sku: SKU,
  bins: readonly RackBin[],
  weights: MyceliumWeights,
  options: PlacementOptions,
) {
  const { eligible, rejected, distanceScale } = evaluatePlacementFeasibility(sku, bins, options);
  const demand = options.planningDate
    ? getHolidayAdjustedDemand(sku, options.holidayEvents ?? [], options.planningDate, options.holidayLookaheadDays)
    : unitInterval(sku.expectedDemand);
  const timestampSec = options.timestampSec ?? 0;

  const ranked = eligible.map(({ bin, distance, relocation, ruleChecksPassed }) =>
    buildScoreEntry(
      bin,
      sku.id,
      weights,
      demand,
      distance,
      relocation,
      distanceScale,
      options.zonePressure,
      ruleChecksPassed,
      timestampSec,
      false,
    ),
  ).sort((a, b) => b.score - a.score || a.binId.localeCompare(b.binId));

  return { ranked, rejected };
}

/** Rank feasible bins independently of exploration. The fourth argument remains the zone-pressure map. */
export function rankEligiblePlacements(
  sku: SKU,
  bins: readonly RackBin[],
  weights: MyceliumWeights,
  zonePressure: ZonePressure = {},
  options: PlacementOptions = {},
): PlacementScore[] {
  return scorePlacements(sku, bins, weights, {
    ...options,
    zonePressure: options.zonePressure ?? zonePressure,
  }).ranked;
}

/** Choose one recommendation while keeping the ranked list and explicit rejection reasons. */
export function recommendPlacement(
  sku: SKU,
  bins: readonly RackBin[],
  weights: MyceliumWeights,
  options: RecommendationOptions = {},
) {
  const epsilon = unitInterval(options.epsilon ?? 0.05);

  if (options.skipTraces) {
    const { eligible, distanceScale } = evaluatePlacementFeasibility(sku, bins, options);
    if (eligible.length === 0) return { recommendation: null, ranked: [] as PlacementScore[], rejected: [] };
    const demand = options.planningDate
      ? getHolidayAdjustedDemand(sku, options.holidayEvents ?? [], options.planningDate, options.holidayLookaheadDays)
      : unitInterval(sku.expectedDemand);
    const timestampSec = options.timestampSec ?? 0;

    let bestOverall: PlacementScore | null = null;
    const bestByZone = epsilon > 0 ? new Map<ZoneId, PlacementScore>() : null;
    for (let i = 0; i < eligible.length; i++) {
      const { bin, distance, relocation, ruleChecksPassed } = eligible[i];
      const entry = buildScoreEntry(
        bin,
        sku.id,
        weights,
        demand,
        distance,
        relocation,
        distanceScale,
        options.zonePressure,
        ruleChecksPassed,
        timestampSec,
        true,
      );
      if (!bestOverall || entry.score > bestOverall.score || (entry.score === bestOverall.score && entry.binId.localeCompare(bestOverall.binId) < 0)) {
        bestOverall = entry;
      }
      if (bestByZone) {
        const prev = bestByZone.get(entry.zoneId);
        if (!prev || entry.score > prev.score || (entry.score === prev.score && entry.binId.localeCompare(prev.binId) < 0)) {
          bestByZone.set(entry.zoneId, entry);
        }
      }
    }

    let recommendation = bestOverall;
    if (recommendation && bestByZone && bestByZone.size > 1 && epsilon > 0) {
      const rng = options.rng ?? createRng(options.seed ?? 42);
      if (rng() < epsilon) {
        const zoneWinners = [...bestByZone.values()].sort(
          (a, b) => b.score - a.score || a.binId.localeCompare(b.binId),
        );
        const explored = zoneWinners[Math.floor(rng() * zoneWinners.length)];
        recommendation = { ...explored, exploredRandomly: true };
      }
    }
    return { recommendation, ranked: [] as PlacementScore[], rejected: [] };
  }

  const { ranked, rejected } = scorePlacements(sku, bins, weights, options);
  let recommendation = ranked[0] ?? null;
  if (recommendation && epsilon > 0) {
    // Keep the best bin in each eligible zone and give every zone the same chance of exploration.
    const bestByZone = new Map<ZoneId, PlacementScore>();
    for (const candidate of ranked) {
      if (!bestByZone.has(candidate.zoneId)) bestByZone.set(candidate.zoneId, candidate);
    }
    const rng = options.rng ?? createRng(options.seed ?? 42);
    if (bestByZone.size > 1 && rng() < epsilon) {
      const explored = [...bestByZone.values()][Math.floor(rng() * bestByZone.size)];
      recommendation = {
        ...explored,
        exploredRandomly: true,
        trace: {
          ...explored.trace,
          reason: `Exploring eligible zone ${explored.zoneId}. ${explored.trace.reason}`,
        },
      };
    }
  }
  return { recommendation, ranked, rejected };
}
