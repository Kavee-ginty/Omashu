import { findShortestDistance } from '../modules/routing/pathfinder';
import type {
  CustomerOrder,
  CustomerOrderLineInput,
  PlacementScore,
  SKU,
  StockRecord,
  TaskStop,
  WarehouseLayout,
} from '../types';
import type { WorkerFeedTask } from './FloorWorkerView';
import type { SupervisorTaskSummary } from './mapHelpers';

export interface OrderDraftValidationOptions {
  orderRef?: string;
  pendingOrders?: readonly CustomerOrder[];
  reservedBySku?: ReadonlyMap<string, number>;
}

function isAisleClosed(layout: WarehouseLayout, aisleId: string): boolean {
  const aisleSegments = layout.segments.filter((seg) => seg.aisleId === aisleId);
  return aisleSegments.length === 0 || aisleSegments.some((seg) => seg.status === 'CLOSED');
}

function getOpenBinIds(layout: WarehouseLayout): Set<string> {
  const dispatchNode = layout.nodes.find((node) => node.kind === 'dispatch');
  const openBinIds = new Set<string>();
  for (const bin of layout.bins) {
    if (bin.status !== 'OPEN' || isAisleClosed(layout, bin.aisleId)) continue;
    if (dispatchNode && !Number.isFinite(findShortestDistance(layout, dispatchNode.id, bin.accessNodeId))) {
      continue;
    }
    openBinIds.add(bin.id);
  }
  return openBinIds;
}

/** Return plain-English recommendation badges without exposing raw scores or dashes. */
export function getDirectiveBadges(candidate: PlacementScore, all: PlacementScore[]): string[] {
  const pool = all.length > 0 ? all : [candidate];
  const bestBinId = [...pool].sort((a, b) => b.score - a.score || a.binId.localeCompare(b.binId))[0]?.binId;
  const hasPositiveDemandPenalty = pool.some((row) => row.components.demandDistancePenalty > 0);
  const isBestFit = candidate.binId === bestBinId;
  const isFastAccess =
    hasPositiveDemandPenalty &&
    pool.every((row) => candidate.components.demandDistancePenalty <= row.components.demandDistancePenalty);
  const isLowTraffic = pool.every((row) => candidate.components.pressurePenalty <= row.components.pressurePenalty);

  return [
    ...(isBestFit ? ['Best Fit'] : []),
    ...(isFastAccess ? ['Fast Access'] : []),
    ...(isLowTraffic ? ['Low Traffic'] : []),
  ];
}

/** Sum active outbound Pick/Move reservations across batch PENDING stops and legacy single-stop tasks. */
export function getReservedPickBySku(
  feedTasks: readonly WorkerFeedTask[],
  supervisorTasks: readonly SupervisorTaskSummary[] = [],
  layout?: WarehouseLayout,
): Map<string, number> {
  const reserved = new Map<string, number>();
  const openBinIds = layout ? getOpenBinIds(layout) : null;
  const batchTaskIds = new Set<string>();

  for (const task of feedTasks) {
    const hasStops = Boolean(task.stops && task.stops.length > 0);
    if (task.isBatch || hasStops) {
      batchTaskIds.add(task.id);
    }
    if (task.step === 'Completed') continue;
    if (task.kind !== 'Pick' && task.kind !== 'Move') continue;
    if (!task.stops || task.stops.length === 0) continue;

    for (const stop of task.stops) {
      if (stop.status !== 'PENDING' || stop.quantity <= 0) continue;
      if (openBinIds && stop.binId && !openBinIds.has(stop.binId)) continue;
      reserved.set(stop.skuId, (reserved.get(stop.skuId) ?? 0) + stop.quantity);
    }
  }

  for (const task of supervisorTasks) {
    if (batchTaskIds.has(task.id)) continue;
    if (task.status === 'completed' || task.status === 'cancelled') continue;
    if (!task.fromBinId || !task.skuId || task.quantity <= 0) continue;
    if (openBinIds && !openBinIds.has(task.fromBinId)) continue;
    reserved.set(task.skuId, (reserved.get(task.skuId) ?? 0) + task.quantity);
  }

  return reserved;
}

/** Compute unreserved open-aisle stock per SKU across all open reachable bins. */
export function getOpenStockBySku(
  stock: readonly StockRecord[],
  layout?: WarehouseLayout,
  options?: Pick<OrderDraftValidationOptions, 'pendingOrders' | 'reservedBySku'>,
): Map<string, number> {
  const openBinIds = layout ? getOpenBinIds(layout) : null;

  const totals = new Map<string, number>();
  for (const row of stock) {
    if (row.quantity <= 0) continue;
    if (openBinIds && !openBinIds.has(row.binId)) continue;
    totals.set(row.skuId, (totals.get(row.skuId) ?? 0) + row.quantity);
  }

  if (options?.reservedBySku) {
    for (const [skuId, qty] of options.reservedBySku) {
      totals.set(skuId, Math.max(0, (totals.get(skuId) ?? 0) - qty));
    }
  }

  if (options?.pendingOrders) {
    for (const order of options.pendingOrders) {
      if (order.status !== 'PENDING') continue;
      for (const line of order.lines) {
        totals.set(line.skuId, Math.max(0, (totals.get(line.skuId) ?? 0) - line.quantity));
      }
    }
  }

  return totals;
}

/** Validate a multi-line customer order draft against SKU catalog, line uniqueness, and open stock. */
export function validateOrderDraft(
  lines: CustomerOrderLineInput[],
  stock: StockRecord[],
  skus: SKU[],
  layout?: WarehouseLayout,
  options?: OrderDraftValidationOptions,
): { ok: true } | { ok: false; error: string } {
  const orderRef = options?.orderRef?.trim();
  if (orderRef && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(orderRef)) {
    return {
      ok: false,
      error: 'Order ref must start with a letter or digit (letters, digits, ., _, - only).',
    };
  }

  if (!lines || lines.length === 0) {
    return { ok: false, error: 'Add at least one SKU line to release an order.' };
  }

  const skuById = new Map(skus.map((sku) => [sku.id, sku]));
  const openStock = getOpenStockBySku(stock, layout, options);
  const seenSkus = new Set<string>();

  for (const line of lines) {
    const skuId = line.skuId?.trim() ?? '';
    if (!skuId) {
      return { ok: false, error: 'Select a SKU for every order line.' };
    }
    if (!skuById.has(skuId)) {
      return { ok: false, error: `Unknown SKU ${skuId}.` };
    }
    if (seenSkus.has(skuId)) {
      return { ok: false, error: `Duplicate SKU ${skuId}. Combine duplicate lines into one quantity.` };
    }
    seenSkus.add(skuId);

    if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
      return { ok: false, error: `Quantity for ${skuId} must be a positive whole number.` };
    }

    const available = openStock.get(skuId) ?? 0;
    if (line.quantity > available) {
      return { ok: false, error: `Only ${available} open unit(s) available for ${skuId}.` };
    }
  }

  return { ok: true };
}

/** Format the 1-tap action button label for the active stop of a batch task. */
export function formatBatchStopLabel(task: Pick<WorkerFeedTask, 'kind'>, stop: TaskStop): string {
  if (task.kind === 'Putaway') return `Put away at Bin ${stop.binId}`;
  if (task.kind === 'Pick') return `Pick at Bin ${stop.binId}`;
  return `Move to Bin ${stop.binId}`;
}
