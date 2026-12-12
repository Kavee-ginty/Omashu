import { GRID_SIZE, resizeRack, snapToGrid } from '../modules/layout';
import type { RackBin, SizeEnvelope, SKU, StockRecord, WarehouseLayout, ZoneId } from '../types';

export interface SupervisorWorkerOption {
  id: string;
  label: string;
  accountUsername?: string;
}

export interface SupervisorTaskSummary {
  id: string;
  skuId: string;
  fromBinId?: string | null;
  toBinId?: string | null;
  quantity: number;
  assignedTo?: string;
  status: string;
  pathNodeIds?: string[];
}

export interface PickOrderReleaseInput {
  skuId: string;
  fromBinId: string;
  quantity: number;
  assignedTo: string;
  orderRef?: string;
}

export interface PickBinOption {
  binId: string;
  aisleId: string;
  zoneId: ZoneId;
  availableQuantity: number;
  aisleClosed: boolean;
}

export interface SvgMarker {
  id: string;
  label: string;
  x: number;
  y: number;
  status: 'available' | 'unavailable' | 'machine';
  activeTaskId?: string;
}

function isTaskActive(status: string): boolean {
  return status !== 'completed' && status !== 'cancelled';
}

function isAisleClosed(layout: WarehouseLayout, aisleId: string): boolean {
  const aisleSegments = layout.segments.filter((seg) => seg.aisleId === aisleId);
  return aisleSegments.length === 0 || aisleSegments.some((seg) => seg.status === 'CLOSED');
}

function clampGridCoordinate(value: number, max: number): number {
  const snapped = snapToGrid(value);
  return Math.max(GRID_SIZE, Math.min(max - GRID_SIZE, snapped));
}

/** Resolve snapped coordinates and nearest valid aisle/access node so saved racks pass layout validation. */
export function resolveNearestRackPlacement(
  layout: WarehouseLayout,
  rawX: number,
  rawY: number,
): { x: number; y: number; zoneId: ZoneId; aisleId: string; accessNodeId: string } {
  const x = clampGridCoordinate(rawX, layout.width);
  const y = clampGridCoordinate(rawY, layout.height);

  const nodeById = new Map(layout.nodes.map((node) => [node.id, node]));
  let best: { aisleId: string; accessNodeId: string; zoneId?: ZoneId; distSq: number; isRackAccess: boolean } | null = null;

  for (const segment of layout.segments) {
    if (!segment.aisleId) continue;
    for (const nodeId of [segment.from, segment.to]) {
      const node = nodeById.get(nodeId);
      if (!node) continue;
      const dx = node.x - x;
      const dy = node.y - y;
      const distSq = dx * dx + dy * dy;
      const isRackAccess = node.kind === 'rack_access';
      if (
        !best ||
        distSq < best.distSq ||
        (distSq === best.distSq && isRackAccess && !best.isRackAccess)
      ) {
        best = { aisleId: segment.aisleId, accessNodeId: node.id, zoneId: node.zoneId ?? segment.zoneId, distSq, isRackAccess };
      }
    }
  }

  if (!best) {
    throw new Error('Add an aisle segment before placing a rack.');
  }

  const fallbackZone: ZoneId = x < layout.width * 0.375 ? 'Z1' : x < layout.width * 0.675 ? 'Z2' : 'Z3';
  const zoneId = best.zoneId && layout.zones.includes(best.zoneId) ? best.zoneId : fallbackZone;
  return { x, y, zoneId, aisleId: best.aisleId, accessNodeId: best.accessNodeId };
}

function reservedOutboundByBin(
  skuId: string,
  activeTasks: readonly SupervisorTaskSummary[],
): Map<string, number> {
  const reserved = new Map<string, number>();
  for (const task of activeTasks) {
    if (task.skuId !== skuId || !task.fromBinId || !isTaskActive(task.status)) continue;
    reserved.set(task.fromBinId, (reserved.get(task.fromBinId) ?? 0) + task.quantity);
  }
  return reserved;
}

/** Return open source bins carrying a SKU after subtracting active outbound task reservations. */
export function getPickBinOptions(
  skus: readonly SKU[],
  stock: readonly StockRecord[],
  layout: WarehouseLayout,
  activeTasks: readonly SupervisorTaskSummary[],
  skuId: string,
): PickBinOption[] {
  if (!skus.some((sku) => sku.id === skuId)) return [];
  const binById = new Map<string, RackBin>(layout.bins.map((bin) => [bin.id, bin]));
  const reserved = reservedOutboundByBin(skuId, activeTasks);

  return stock
    .filter((row) => row.skuId === skuId)
    .flatMap((row): PickBinOption[] => {
      const bin = binById.get(row.binId);
      if (!bin || bin.status !== 'OPEN') return [];
      const availableQuantity = row.quantity - (reserved.get(bin.id) ?? 0);
      if (availableQuantity <= 0) return [];
      return [
        {
          binId: bin.id,
          aisleId: bin.aisleId,
          zoneId: bin.zoneId,
          availableQuantity,
          aisleClosed: isAisleClosed(layout, bin.aisleId),
        },
      ];
    })
    .sort((a, b) => a.binId.localeCompare(b.binId));
}

/** Validate a pick order release against worker availability, bin status, aisle status, and unreserved stock. */
export function validatePickOrderRelease(
  input: PickOrderReleaseInput,
  layout: WarehouseLayout,
  stock: readonly StockRecord[],
  activeTasks: readonly SupervisorTaskSummary[],
  unavailableWorkerIds: readonly string[],
): { ok: true } | { ok: false; error: string } {
  if (!input.skuId.trim()) return { ok: false, error: 'Select a SKU.' };
  if (!input.fromBinId.trim()) return { ok: false, error: 'Select a source bin.' };
  if (!input.assignedTo.trim()) return { ok: false, error: 'Select an available worker.' };
  if (unavailableWorkerIds.includes(input.assignedTo)) {
    return { ok: false, error: 'Selected worker is marked unavailable.' };
  }
  if (!Number.isSafeInteger(input.quantity) || input.quantity <= 0) {
    return { ok: false, error: 'Quantity must be a positive whole number.' };
  }
  const orderRef = input.orderRef?.trim();
  if (orderRef && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(orderRef)) {
    return { ok: false, error: 'Order ref must start with a letter or digit (letters, digits, ., _, - only).' };
  }

  const bin = layout.bins.find((candidate) => candidate.id === input.fromBinId);
  if (!bin) return { ok: false, error: 'Source bin was not found.' };
  if (bin.status !== 'OPEN') return { ok: false, error: `Bin ${bin.id} is restricted.` };
  if (isAisleClosed(layout, bin.aisleId)) {
    return { ok: false, error: `Aisle ${bin.aisleId} is closed. Reopen it before releasing a pick order.` };
  }

  const stockQty = stock
    .filter((row) => row.skuId === input.skuId && row.binId === input.fromBinId)
    .reduce((sum, row) => sum + row.quantity, 0);
  const reservedQty = reservedOutboundByBin(input.skuId, activeTasks).get(input.fromBinId) ?? 0;
  const available = Math.max(0, stockQty - reservedQty);
  if (input.quantity > available) {
    return { ok: false, error: `Only ${available} unreserved unit(s) available in Bin ${bin.id}.` };
  }

  return { ok: true };
}

/** Convert worker accounts into deterministic pseudonymous labels without exposing rankings or scores. */
export function formatPseudonymousWorkers(rawWorkers: readonly { id: string; username?: string }[]): SupervisorWorkerOption[] {
  return [...rawWorkers]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((worker, index) => ({ id: worker.id, label: `Worker ${index + 1}`, ...(worker.username ? { accountUsername: worker.username } : {}) }));
}

export function buildWorkerMarkers(
  layout: WarehouseLayout,
  workers: readonly SupervisorWorkerOption[],
  activeTasks: readonly SupervisorTaskSummary[],
  unavailableWorkerIds: readonly string[],
): SvgMarker[] {
  const unavailableSet = new Set(unavailableWorkerIds);
  const binById = new Map(layout.bins.map((bin) => [bin.id, bin]));
  const nodeById = new Map(layout.nodes.map((node) => [node.id, node]));
  const receiving = layout.nodes.find((node) => node.kind === 'receiving');
  const baseX = receiving?.x ?? 60;
  const baseY = receiving?.y ?? layout.height - 60;

  return workers.map((worker, index) => {
    const task = activeTasks.find((item) => item.assignedTo === worker.id && isTaskActive(item.status));
    const targetBin = task ? binById.get(task.fromBinId ?? task.toBinId ?? '') : undefined;
    const pathNode = task?.pathNodeIds?.length ? nodeById.get(task.pathNodeIds[task.pathNodeIds.length - 1]) : undefined;
    const x = targetBin ? Math.min(layout.width - 16, targetBin.x + 24) : pathNode?.x ?? baseX + 42 + (index % 4) * 24;
    const y = targetBin ? targetBin.y : pathNode?.y ?? Math.max(24, baseY - 28 - Math.floor(index / 4) * 22);

    return {
      id: worker.id,
      label: worker.label,
      x,
      y,
      status: unavailableSet.has(worker.id) ? 'unavailable' : 'available',
      ...(task ? { activeTaskId: task.id } : {}),
    };
  });
}

export function buildMachineMarkers(layout: WarehouseLayout): SvgMarker[] {
  const nodeById = new Map(layout.nodes.map((node) => [node.id, node]));
  const segmentById = new Map(layout.segments.map((seg) => [seg.id, seg]));

  return layout.machines.map((machine) => {
    const seg = segmentById.get(machine.segmentIds[0] ?? '');
    const from = seg ? nodeById.get(seg.from) : undefined;
    const to = seg ? nodeById.get(seg.to) : undefined;
    return {
      id: machine.id,
      label: machine.name,
      x: from && to ? (from.x + to.x) / 2 : layout.width / 2,
      y: from && to ? (from.y + to.y) / 2 : layout.height - 40,
      status: 'machine',
    };
  });
}

/** Immutably update rack properties through layout editor validation so undo/redo stays consistent. */
export function updateRackProperties(
  layout: WarehouseLayout,
  binId: string,
  patch: Partial<{ zoneId: ZoneId; maxEnvelope: SizeEnvelope; maxCapacityUnits: number }>,
): WarehouseLayout {
  if (!layout.bins.some((bin) => bin.id === binId)) {
    throw new Error('Rack is missing.');
  }
  let next = layout;
  if (patch.maxCapacityUnits !== undefined) {
    next = resizeRack(next, binId, patch.maxCapacityUnits);
  }
  if (patch.zoneId !== undefined || patch.maxEnvelope !== undefined) {
    next = {
      ...next,
      bins: next.bins.map((bin) =>
        bin.id === binId
          ? {
              ...bin,
              ...(patch.zoneId !== undefined ? { zoneId: patch.zoneId } : {}),
              ...(patch.maxEnvelope !== undefined ? { maxEnvelope: patch.maxEnvelope } : {}),
            }
          : bin,
      ),
    };
  }
  return next;
}

/** Build a FastAPI-compatible POST /api/tasks pick payload without blank optional fields. */
export function buildPickOrderPayload(input: PickOrderReleaseInput) {
  const orderRef = input.orderRef?.trim();
  return {
    kind: 'pick' as const,
    skuId: input.skuId.trim(),
    fromBinId: input.fromBinId.trim(),
    quantity: input.quantity,
    assignedTo: input.assignedTo.trim(),
    ...(orderRef ? { orderRef } : {}),
  };
}

/** Resolve a rack drag only if the pointer moved over the drag threshold before leaving the canvas. */
export function finishRackDrag(
  dragStart: { binId: string; x: number; y: number } | null,
  endPoint: { x: number; y: number } | null,
): string | null {
  if (!dragStart || !endPoint) return null;
  return Math.hypot(endPoint.x - dragStart.x, endPoint.y - dragStart.y) > 6 ? dragStart.binId : null;
}

/** Select an available worker with the fewest active tasks without scoring or ranking staff. */
export function selectLeastBusyWorker(
  workers: readonly SupervisorWorkerOption[],
  activeTasks: readonly SupervisorTaskSummary[],
  unavailableWorkerIds: readonly string[],
): SupervisorWorkerOption | null {
  const unavailable = new Set(unavailableWorkerIds);
  const available = workers.filter((worker) => !unavailable.has(worker.id));
  if (available.length === 0) return null;

  const taskCounts = new Map<string, number>();
  for (const task of activeTasks) {
    if (!task.assignedTo || !isTaskActive(task.status)) continue;
    taskCounts.set(task.assignedTo, (taskCounts.get(task.assignedTo) ?? 0) + 1);
  }

  return available.reduce((best, candidate) =>
    (taskCounts.get(candidate.id) ?? 0) < (taskCounts.get(best.id) ?? 0) ? candidate : best,
  );
}
