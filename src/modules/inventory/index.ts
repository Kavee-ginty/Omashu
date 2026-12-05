import { SIZE_ENVELOPE_ORDER } from '../../types';
import type { RackBin, SKU, StockRecord } from '../../types';

/** [W2] DMN-style hard fit check: does the SKU's size envelope fit in the target bin? */
export function fitsSizeEnvelope(sku: SKU, bin: RackBin): boolean {
  return SIZE_ENVELOPE_ORDER[sku.sizeEnvelope] <= SIZE_ENVELOPE_ORDER[bin.maxEnvelope];
}

/** [W2] Confirm stock putaway or pick without duplicating deductions. */
export function applyStockDelta(
  records: StockRecord[],
  skuId: string,
  binId: string,
  delta: number,
): StockRecord[] {
  const idx = records.findIndex((r) => r.skuId === skuId && r.binId === binId);
  if (idx === -1 && delta > 0) {
    return [...records, { skuId, binId, quantity: delta, confirmed: true }];
  }
  return records
    .map((r, i) => (i === idx ? { ...r, quantity: Math.max(0, r.quantity + delta), confirmed: true } : r))
    .filter((r) => r.quantity > 0);
}
