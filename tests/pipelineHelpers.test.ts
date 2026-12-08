import { describe, expect, it } from 'vitest';
import { createDefaultLayout } from '../src/data/defaultWarehouse';
import { toggleAisleStatus } from '../src/modules/layout';
import type { PlacementScore, SKU, StockRecord, TaskStop } from '../src/types';
import {
  formatBatchStopLabel,
  getDirectiveBadges,
  validateOrderDraft,
} from '../src/components/pipelineHelpers';

const makeScore = (
  binId: string,
  zoneId: PlacementScore['zoneId'],
  score: number,
  demandDistancePenalty: number,
  pressurePenalty: number,
): PlacementScore => ({
  binId,
  zoneId,
  score,
  components: {
    w: 0.5,
    demandDistancePenalty,
    pressurePenalty,
    relocationPenalty: 0,
  },
  exploredRandomly: false,
  trace: {
    ruleChecksPassed: ['BIN_OPEN', 'BIN_CAPACITY'],
    ruleChecksFailed: [],
    reason: `Zone ${zoneId} candidate`,
    timestampSec: 0,
  },
});

const skus: SKU[] = [
  {
    id: 'SKU-001',
    barcode: '8901000000011',
    name: 'Cotton Kurta',
    handlingUnit: 'item',
    sizeEnvelope: 'S',
    expectedDemand: 0.8,
    abcClass: 'A',
  },
  {
    id: 'SKU-002',
    barcode: '8901000000021',
    name: 'Canvas Backpack',
    handlingUnit: 'carton',
    sizeEnvelope: 'M',
    expectedDemand: 0.5,
    abcClass: 'B',
  },
];

describe('Task 7 pipeline UI helpers and order draft validation', () => {
  it('getDirectiveBadges returns Best Fit, Fast Access, and Low Traffic appropriately without em or en dashes', () => {
    const best = makeScore('A6-B01', 'Z3', 0.44, 0.04, 0.02);
    const mid = makeScore('A4-B01', 'Z2', 0.34, 0.10, 0.06);
    const slow = makeScore('A1-B01', 'Z1', 0.25, 0.16, 0.09);
    const ranked = [best, mid, slow];

    expect(getDirectiveBadges(best, ranked)).toEqual(['Best Fit', 'Fast Access', 'Low Traffic']);
    expect(getDirectiveBadges(mid, ranked)).toEqual([]);

    const lowestTrafficAlternative = makeScore('A2-B02', 'Z1', 0.36, 0.13, 0.01);
    const mixed = [best, lowestTrafficAlternative];
    expect(getDirectiveBadges(best, mixed)).toEqual(['Best Fit', 'Fast Access']);
    expect(getDirectiveBadges(lowestTrafficAlternative, mixed)).toEqual(['Low Traffic']);

    const zeroDemandBest = makeScore('A6-B01', 'Z3', 0.5, 0, 0);
    const zeroDemandSecond = makeScore('A5-B01', 'Z3', 0.48, 0, 0.02);
    expect(getDirectiveBadges(zeroDemandBest, [zeroDemandBest, zeroDemandSecond])).toEqual([
      'Best Fit',
      'Low Traffic',
    ]);

    for (const badge of [...getDirectiveBadges(best, ranked), ...getDirectiveBadges(lowestTrafficAlternative, mixed)]) {
      expect(badge).not.toMatch(/[\u2014\u2013]/);
    }
  });

  it('validateOrderDraft rejects empty lines, invalid or duplicate SKUs, non-positive quantities, and stock shortfalls', () => {
    const stock: StockRecord[] = [
      { skuId: 'SKU-001', binId: 'A1-B01', quantity: 4, confirmed: true },
      { skuId: 'SKU-001', binId: 'A2-B01', quantity: 4, confirmed: true },
      { skuId: 'SKU-002', binId: 'A3-B01', quantity: 5, confirmed: true },
    ];

    expect(validateOrderDraft([], stock, skus)).toMatchObject({ ok: false });
    expect(validateOrderDraft([{ skuId: 'UNKNOWN-SKU', quantity: 1 }], stock, skus)).toMatchObject({ ok: false });
    expect(
      validateOrderDraft(
        [
          { skuId: 'SKU-001', quantity: 2 },
          { skuId: 'SKU-001', quantity: 1 },
        ],
        stock,
        skus,
      ),
    ).toMatchObject({ ok: false });
    expect(validateOrderDraft([{ skuId: 'SKU-001', quantity: 0 }], stock, skus)).toMatchObject({ ok: false });
    expect(validateOrderDraft([{ skuId: 'SKU-001', quantity: -3 }], stock, skus)).toMatchObject({ ok: false });
    expect(validateOrderDraft([{ skuId: 'SKU-001', quantity: 1.5 }], stock, skus)).toMatchObject({ ok: false });
    expect(validateOrderDraft([{ skuId: 'SKU-001', quantity: 9 }], stock, skus)).toMatchObject({ ok: false });

    // Multi-line valid order spanning multiple source bins without manual bin selection
    expect(
      validateOrderDraft(
        [
          { skuId: 'SKU-001', quantity: 6 },
          { skuId: 'SKU-002', quantity: 5 },
        ],
        stock,
        skus,
      ),
    ).toEqual({ ok: true });

    // With layout context, closed aisles and restricted bins are excluded from open stock
    const closedLayout = toggleAisleStatus(createDefaultLayout(), 'A1', 'CLOSED');
    const restrictedAndClosed = {
      ...closedLayout,
      bins: closedLayout.bins.map((bin) =>
        bin.id === 'A3-B01' ? { ...bin, status: 'RESTRICTED' as const } : bin,
      ),
    };
    const closedResult = validateOrderDraft([{ skuId: 'SKU-001', quantity: 5 }], stock, skus, restrictedAndClosed);
    expect(closedResult).toMatchObject({ ok: false });
    if (!closedResult.ok) {
      expect(closedResult.error).not.toMatch(/[\u2014\u2013]/);
    }
    expect(validateOrderDraft([{ skuId: 'SKU-002', quantity: 1 }], stock, skus, restrictedAndClosed)).toMatchObject({
      ok: false,
    });
    expect(validateOrderDraft([{ skuId: 'SKU-001', quantity: 4 }], stock, skus, restrictedAndClosed)).toEqual({
      ok: true,
    });
  });

  it('formatBatchStopLabel formats Put away and Pick stop action labels cleanly', () => {
    const stop: TaskStop = {
      id: 'STP-1',
      stopIndex: 0,
      skuId: 'SKU-001',
      skuName: 'Cotton Kurta',
      binId: 'A5-B02',
      quantity: 3,
      status: 'PENDING',
    };

    const putawayLabel = formatBatchStopLabel({ kind: 'Putaway' }, stop);
    const pickLabel = formatBatchStopLabel({ kind: 'Pick' }, stop);
    expect(putawayLabel).toBe('Put away at Bin A5-B02');
    expect(pickLabel).toBe('Pick at Bin A5-B02');
    expect(putawayLabel).not.toMatch(/[\u2014\u2013]/);
    expect(pickLabel).not.toMatch(/[\u2014\u2013]/);
  });
});
