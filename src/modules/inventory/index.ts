import { createRng } from '../../data/defaultWarehouse';
import { SIZE_ENVELOPE_ORDER } from '../../types';
import type { RackBin, SKU, StockRecord } from '../../types';

export type InventoryState = 'START' | 'ARRIVED' | 'WAIT' | 'RESUMED' | 'COMPLETE';
export type InventoryAction = 'START' | 'ARRIVED' | 'WAIT' | 'RESUME' | 'COMPLETE';

export interface InventoryTransition { state: InventoryState; changed: boolean; operationId?: string; }
export interface AuditSample extends StockRecord { countedQuantity?: number; }
export interface AuditCorrection {
  skuId: string; binId: string; expectedQuantity: number; countedQuantity: number; delta: number;
}

const TRANSITIONS: Record<InventoryState, Partial<Record<InventoryAction, InventoryState>>> = {
  START: { START: 'START', ARRIVED: 'ARRIVED' },
  ARRIVED: { ARRIVED: 'ARRIVED', WAIT: 'WAIT', COMPLETE: 'COMPLETE' },
  WAIT: { WAIT: 'WAIT', RESUME: 'RESUMED' },
  RESUMED: { RESUME: 'RESUMED', WAIT: 'WAIT', COMPLETE: 'COMPLETE' },
  COMPLETE: { COMPLETE: 'COMPLETE' },
};

/** DMN-style hard fit check: a SKU fits when its envelope is no larger than the bin. */
export function fitsSizeEnvelope(sku: SKU, bin: RackBin): boolean {
  return SIZE_ENVELOPE_ORDER[sku.sizeEnvelope] <= SIZE_ENVELOPE_ORDER[bin.maxEnvelope];
}

export function fittingBins(sku: SKU, bins: readonly RackBin[]): RackBin[] {
  return bins.filter((bin) => bin.status === 'OPEN' && fitsSizeEnvelope(sku, bin));
}

/** Idempotent state transition. Repeating the same action is safe. */
export function transitionInventoryState(current: InventoryState, action: InventoryAction, operationId?: string, processedOperations?: ReadonlySet<string>): InventoryTransition {
  if (operationId && processedOperations?.has(operationId)) return { state: current, changed: false, operationId };
  const next = TRANSITIONS[current][action];
  if (!next) throw new Error(`Invalid inventory transition: ${current} -> ${action}`);
  return { state: next, changed: next !== current, operationId };
}

/** Apply a putaway/pick delta without allowing negative stock or duplicate rows. */
export function applyStockDelta(records: StockRecord[], skuId: string, binId: string, delta: number): StockRecord[] {
  if (!Number.isSafeInteger(delta)) throw new Error('Stock delta must be a safe integer.');
  if (delta === 0) return records;
  const idx = records.findIndex((record) => record.skuId === skuId && record.binId === binId);
  const quantity = (records[idx]?.quantity ?? 0) + delta;
  if (quantity < 0 || !Number.isSafeInteger(quantity)) throw new Error('Invalid resulting stock quantity.');
  if (idx === -1 && delta > 0) return [...records, { skuId, binId, quantity: delta, confirmed: true }];
  return records.map((record, index) => index === idx
    ? { ...record, quantity, confirmed: true } : record)
    .filter((record) => record.quantity > 0);
}

export function moveStock(records: StockRecord[], sku: SKU, fromBinId: string, destination: RackBin, quantity: number): StockRecord[] {
  if (!Number.isSafeInteger(quantity) || quantity <= 0 || fromBinId === destination.id) throw new Error('Invalid stock move.');
  const occupied = records.filter((row) => row.binId === destination.id).reduce((total, row) => total + row.quantity, 0);
  if ((destination.allowedHandlingUnits && !destination.allowedHandlingUnits.includes(sku.handlingUnit)) || destination.status !== 'OPEN' || !fitsSizeEnvelope(sku, destination) || occupied + quantity > destination.maxCapacityUnits) {
    throw new Error('Destination cannot accept this stock.');
  }
  return applyStockDelta(applyStockDelta(records, sku.id, fromBinId, -quantity), sku.id, destination.id, quantity);
}

export function advanceStockTask(
  task: { state: InventoryState; stock: StockRecord[] },
  action: InventoryAction,
  change: { skuId: string; binId: string; delta: number },
) {
  const { state, changed } = transitionInventoryState(task.state, action);
  if (!changed) return task;
  const stock = state === 'COMPLETE'
    ? applyStockDelta(task.stock, change.skuId, change.binId, change.delta)
    : task.stock;
  return { state, stock };
}

export function lookupSkuByBarcode(skus: readonly SKU[], barcode: string): SKU | null {
  const normalized = barcode.trim().toLowerCase();
  return normalized ? skus.find((sku) => sku.barcode?.trim().toLowerCase() === normalized) ?? null : null;
}

/** Infer tags from the SKU name; staff never needs to enter season tags manually. */
export function inferSeasonTags(name: string): string[] {
  const value = name.toLowerCase();
  const tags = new Set<string>();
  const rules: Array<[string, string[]]> = [
    ['christmas|festive|new year|year.end', ['festive', 'year_end']],
    ['school|uniform|academic', ['school_term']], ['summer|beach|sun', ['summer']],
    ['rain|umbrella|monsoon', ['monsoon']], ['ramadan|eid', ['festive']],
  ];
  for (const [pattern, matches] of rules) if (new RegExp(pattern).test(value)) matches.forEach((tag) => tags.add(tag));
  return [...tags];
}

export function normalizeSku(input: Pick<SKU, 'id' | 'name' | 'handlingUnit' | 'sizeEnvelope'> & Partial<SKU>): SKU {
  return {
    id: input.id.trim(), name: input.name.trim(), handlingUnit: input.handlingUnit,
    sizeEnvelope: input.sizeEnvelope, barcode: input.barcode?.trim() || undefined,
    expectedDemand: Math.min(1, Math.max(0, input.expectedDemand ?? 0.5)), abcClass: input.abcClass ?? 'C',
    seasonTags: input.seasonTags?.length ? [...input.seasonTags] : inferSeasonTags(input.name),
  };
}

/** Deterministically sample occupied bins for a physical spot audit. */
export function sampleAudit(stock: readonly StockRecord[], fraction = 0.5, seed = 42): AuditSample[] {
  const bins = [...new Set(stock.map((record) => record.binId))];
  const rng = createRng(seed);
  for (let i = bins.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1)); [bins[i], bins[j]] = [bins[j], bins[i]];
  }
  const selected = new Set(bins.slice(0, Math.ceil(bins.length * Math.min(1, Math.max(0, fraction)))));
  return stock.filter((record) => selected.has(record.binId)).map((record) => ({ ...record }));
}

export function calculateAuditCorrection(record: StockRecord, countedQuantity: number): AuditCorrection {
  if (!Number.isInteger(countedQuantity) || countedQuantity < 0) throw new Error('Counted quantity must be a non-negative integer.');
  return { skuId: record.skuId, binId: record.binId, expectedQuantity: record.quantity, countedQuantity, delta: countedQuantity - record.quantity };
}

export function applyAuditCorrection(records: StockRecord[], correction: AuditCorrection): StockRecord[] {
  const row = records.find((item) => item.skuId === correction.skuId && item.binId === correction.binId);
  const current = row?.quantity ?? 0;
  if (current === correction.countedQuantity) return records;
  if (current !== correction.expectedQuantity) throw new Error('Stock changed since the audit.');
  return applyStockDelta(records, correction.skuId, correction.binId, correction.countedQuantity - current);
}

/** Reproducibly introduce count discrepancies in simulation stock. */
export function injectInventoryErrors(records: readonly StockRecord[], seed = 42, rate = 0.1): StockRecord[] {
  const rng = createRng(seed);
  const indices = records.map((_, index) => index);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  const affected = new Set(indices.slice(0, Math.round(records.length * Math.min(1, Math.max(0, rate)))));
  return records.map((row, index) => affected.has(index)
    ? { ...row, quantity: row.quantity + 1, confirmed: false }
    : { ...row });
}

export function simulateSpotAudit(truth: StockRecord[], seed = 42) {
  const recorded = injectInventoryErrors(truth, seed);
  const binIds = new Set(sampleAudit(recorded, 0.5, seed + 1).map((row) => row.binId));
  const errors = recorded.filter((row, index) => row.quantity !== truth[index].quantity);
  const remaining = errors.filter((row) => !binIds.has(row.binId)).length;
  const accuracy = (count: number) => truth.length ? 100 * (truth.length - count) / truth.length : 100;
  return { before: accuracy(errors.length), after: accuracy(remaining), auditedBins: binIds.size };
}
