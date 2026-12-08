import { describe, expect, it } from 'vitest';
import { createDefaultLayout } from '../src/data/defaultWarehouse';
import { getHolidayAdjustedDemand } from '../src/modules/storage';
import {
  applyAuditCorrection, applyStockDelta, calculateAuditCorrection, fitsSizeEnvelope,
  fittingBins, inferSeasonTags, injectInventoryErrors, lookupSkuByBarcode,
  normalizeSku, sampleAudit, transitionInventoryState,
  advanceStockTask, moveStock, simulateSpotAudit,
} from '../src/modules/inventory';
import type { SKU, StockRecord } from '../src/types';

const sku: SKU = {
  id: 'SKU-1', barcode: 'ABC-1', name: 'Festive School Uniform', handlingUnit: 'carton',
  sizeEnvelope: 'M', expectedDemand: 0.5, abcClass: 'B',
};
const layout = createDefaultLayout();

describe('T03 inventory ledger', () => {
  it('checks fit and excludes closed/restricted bins', () => {
    const bins = [
      { ...layout.bins[0], maxEnvelope: 'S' as const },
      { ...layout.bins[1], maxEnvelope: 'L' as const },
      { ...layout.bins[2], status: 'RESTRICTED' as const },
    ];
    expect(fitsSizeEnvelope(sku, bins[0])).toBe(false);
    expect(fittingBins(sku, bins).map((bin) => bin.id)).toEqual([bins[1].id]);
  });

  it('applies stock deltas without negative or duplicate rows', () => {
    let stock: StockRecord[] = [{ skuId: 'SKU-1', binId: 'B1', quantity: 4, confirmed: true }];
    stock = applyStockDelta(stock, 'SKU-1', 'B1', 3);
    expect(() => applyStockDelta(stock, 'SKU-1', 'B1', -20)).toThrow();
    stock = applyStockDelta(stock, 'SKU-1', 'B1', -7);
    stock = applyStockDelta(stock, 'SKU-1', 'B2', 2);
    expect(stock).toEqual([{ skuId: 'SKU-1', binId: 'B2', quantity: 2, confirmed: true }]);
  });

  it('moves stock atomically and completes a retried task only once', () => {
    const source = [{ skuId: sku.id, binId: 'source', quantity: 4, confirmed: true }];
    const bin = { ...layout.bins[0], maxEnvelope: 'M' as const };
    expect(moveStock(source, sku, 'source', bin, 2).map((row) => row.quantity)).toEqual([2, 2]);
    expect(() => moveStock(source, sku, 'source', bin, 5)).toThrow();
    const change = { skuId: sku.id, binId: 'source', delta: -2 };
    const done = advanceStockTask({ state: 'ARRIVED', stock: source }, 'COMPLETE', change);
    expect(done.stock[0].quantity).toBe(2);
    expect(advanceStockTask(done, 'COMPLETE', change)).toBe(done);
  });

  it('enforces the receiving state machine and idempotency', () => {
    expect(transitionInventoryState('START', 'ARRIVED')).toMatchObject({ state: 'ARRIVED', changed: true });
    expect(transitionInventoryState('ARRIVED', 'WAIT')).toMatchObject({ state: 'WAIT' });
    expect(transitionInventoryState('WAIT', 'RESUME')).toMatchObject({ state: 'RESUMED' });
    expect(transitionInventoryState('ARRIVED', 'ARRIVED', 'op-1', new Set(['op-1']))).toMatchObject({ state: 'ARRIVED', changed: false });
    expect(() => transitionInventoryState('START', 'COMPLETE')).toThrow('Invalid inventory transition');
  });

  it('looks up barcodes and auto-tags new SKUs', () => {
    expect(lookupSkuByBarcode([sku], ' abc-1 ')?.id).toBe('SKU-1');
    expect(lookupSkuByBarcode([sku], 'missing')).toBeNull();
    expect(normalizeSku({ id: 'new', name: 'Christmas umbrella', handlingUnit: 'item', sizeEnvelope: 'S' }).seasonTags)
      .toEqual(expect.arrayContaining(['festive', 'year_end', 'monsoon']));
    expect(inferSeasonTags('Academic summer kit')).toEqual(expect.arrayContaining(['school_term', 'summer']));
    const ramadanSku = normalizeSku({ id: 'eid-1', name: 'Ramadan lantern', handlingUnit: 'item', sizeEnvelope: 'S' });
    expect(ramadanSku.seasonTags).toEqual(['festive']);
    expect(getHolidayAdjustedDemand(ramadanSku, [{
      id: 'eid', name: 'Eid', date: '2026-12-10', seasonTag: 'festive', multiplier: 1.3, source: 'bundled',
    }], '2026-12-08')).toBeCloseTo(0.65);
  });

  it('samples half the occupied bins and applies audit corrections', () => {
    const stock: StockRecord[] = [
      { skuId: 'A', binId: 'B1', quantity: 4, confirmed: true },
      { skuId: 'B', binId: 'B2', quantity: 6, confirmed: true },
      { skuId: 'C', binId: 'B3', quantity: 8, confirmed: true },
      { skuId: 'D', binId: 'B4', quantity: 10, confirmed: true },
    ];
    expect(new Set(sampleAudit(stock, 0.5, 7).map((row) => row.binId)).size).toBe(2);
    const correction = calculateAuditCorrection(stock[0], 5);
    expect(correction.delta).toBe(1);
    expect(applyAuditCorrection(stock, correction).find((row) => row.binId === 'B1')?.quantity).toBe(5);
  });

  it('injects deterministic confirmation errors for simulations', () => {
    const stock: StockRecord[] = Array.from({ length: 20 }, (_, index) => ({ skuId: `S${index}`, binId: `B${index}`, quantity: 1, confirmed: true }));
    const first = injectInventoryErrors(stock, 9);
    const second = injectInventoryErrors(stock, 9);
    expect(first).toEqual(second);
    expect(first.filter((row) => row.quantity !== 1)).toHaveLength(2);
    const result = simulateSpotAudit(stock, 9);
    expect(result.before).toBe(90);
    expect(result.auditedBins).toBe(10);
    expect(result.after).toBeGreaterThanOrEqual(95);
  });
});
