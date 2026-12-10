import { handlingSeconds } from '../layout/shelves';
import { createInitialWeights, createRng, createSyntheticSKUs } from '../../data/defaultWarehouse';
import type {
  DecisionTrace,
  GraphSegment,
  MachineAgentState,
  MyceliumWeights,
  PlacementScore,
  RackBin,
  SKU,
  ScanDirective,
  SegmentReservation,
  SortCart,
  SortCartItem,
  StockRecord,
  TaskStop,
  WarehouseLayout,
  WorkerAgentState,
  ZoneId,
} from '../../types';
import { applyStockDelta, fitsSizeEnvelope, simulateSpotAudit } from '../inventory';
import { createDaraz500LayoutPreset, toggleAisleStatus } from '../layout';
import {
  recommendPlacement,
  updateMyceliumWeights,
  type CompletedPickObservation,
  type ZonePressure,
} from '../storage';
import {
  DEFAULT_WORKER_SPEED_MPS,
  evaluateSegmentEntry,
  SegmentReservationTable,
} from './coordinator';
import {
  captureTopologySnapshot,
  findShortestDistance,
  findShortestPath,
  matchesTopologySnapshot,
  type LayoutTopologySnapshot,
} from './pathfinder';

export type PipelineMode = 'zone_lane_batched' | 'unbatched_single';

export interface PipelineSimOptions {
  seed?: number;
  packageCount?: number;
  cartCapacity?: number;
  workerCount?: number;
  machineCount?: number;
  mode?: PipelineMode;
  layout?: WarehouseLayout;
  maxTicksSec?: number;
  scansPerTick?: number;
  workerSpeedMps?: number;
  serviceSecondsPerStop?: number;
  epsilon?: number;
}

export interface NormalizedPipelineConfig {
  seed: number;
  packageCount: number;
  cartCapacity: number;
  workerCount: number;
  machineCount: number;
  mode: PipelineMode;
  maxTicksSec: number;
  scansPerTick: number;
  workerSpeedMps: number;
  serviceSecondsPerStop: number;
  epsilon: number;
}

export interface IncomingPackage {
  index: number;
  skuId: string;
  quantity: number;
}

export interface PipelineWorkerStop extends TaskStop {
  zoneId: ZoneId;
  accessNodeId: string;
}

export interface PipelineWorkerBatch {
  taskId: string;
  kind: 'putaway' | 'pick';
  cartId?: string;
  orderId?: string;
  originNodeId: string;
  originLegRemainingSegments: number;
  stops: PipelineWorkerStop[];
  plannedPathNodeIds: string[];
  plannedSegmentIds: string[];
  segmentIndex: number;
  segmentProgressMeters: number;
  serviceRemainingSec: number;
  currentSegmentReserved: boolean;
  startedAtSec: number;
  tripMeters: number;
  waitSeconds: number;
}

export interface PipelineWorkerState extends WorkerAgentState {
  activeBatch: PipelineWorkerBatch | null;
}

export interface PipelineCustomerOrder {
  id: string;
  orderRef: string;
  status: 'PENDING' | 'DISPATCHED' | 'COMPLETED' | 'PARTIAL' | 'CANCELLED';
  lines: Array<{ skuId: string; quantity: number }>;
  createdAt: string;
  createdAtSec: number;
  readySeq: number;
  dispatchedAtSec?: number;
  completedAtSec?: number;
  assignedWorkerId?: string;
  taskId?: string;
}

export interface PipelineQueuedCart extends SortCart {
  readySeq: number;
}

export interface PipelineTraceEntry {
  id: string;
  tickSec: number;
  category: 'placement' | 'dispatch' | 'routing' | 'learning' | 'aisle_closure' | 'audit';
  agentId?: string;
  summary: string;
  trace: DecisionTrace;
}

export interface PipelineStats {
  totalPutawayTrips: number;
  totalPutawayMeters: number;
  completedOrders: number;
  totalOrdersGenerated: number;
  unfinishedOrders: number;
  meanOrderCompletionSec: number;
  aisleWaitingPerOrderSec: number;
  totalPickMeters: number;
  totalWaitSec: number;
  crossingEntries: number;
  conflictEntries: number;
  rerouteCount: number;
  blockedStopsCount: number;
  completedPutawayUnits: number;
  completedPickUnits: number;
}

export interface PipelineAuditResult {
  before: number;
  after: number;
  auditedBins: number;
  tickSec: number;
}

export interface PipelineSimState {
  tickSec: number;
  maxTicksSec: number;
  done: boolean;
  mode: PipelineMode;
  config: NormalizedPipelineConfig;
  layout: WarehouseLayout;
  skus: SKU[];
  stock: StockRecord[];
  weights: MyceliumWeights;
  manifestId: string;
  scannedCount: number;
  targetPackages: number;
  incomingPackages: IncomingPackage[];
  lastScanDirective: ScanDirective | null;
  zoneCarts: Record<ZoneId, SortCart>;
  queuedCarts: PipelineQueuedCart[];
  completedCartsCount: number;
  customerOrders: PipelineCustomerOrder[];
  workers: PipelineWorkerState[];
  machines: MachineAgentState[];
  reservations: SegmentReservation[];
  traces: PipelineTraceEntry[];
  lastAuditResult: PipelineAuditResult | null;
  stats: PipelineStats;
  rngSeed: number;
  targetOrders: number;
  nextQueueSeq: number;
  nextOrderSeq: number;
  nextCartNumberByZone: Record<ZoneId, number>;
  nextTaskSeq: number;
  nextStopSeq: number;
  nextTraceSeq: number;
  totalOrderCompletionSumSec: number;
  nextOrderCheckTickSec: number;
  firstReadyCartIdx: number;
  firstPendingOrderIdx: number;
  finishedOrdersCount: number;
}

interface CachedRoute {
  pathNodeIds: string[];
  segmentIds: string[];
  totalMeters: number;
  reachable: boolean;
}

interface PathCache {
  snapshot: LayoutTopologySnapshot;
  routes: Map<string, CachedRoute>;
  distances: Map<string, number>;
}

const ZONES: readonly ZoneId[] = ['Z1', 'Z2', 'Z3'];
const MAX_TRACES = 160;
const DT_SEC = 1;

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function positive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function formatSimTime(tickSec: number): string {
  const baseMs = Date.UTC(2026, 11, 8, 22, 0, 0);
  return new Date(baseMs + tickSec * 1000).toISOString();
}

function cloneLayout(layout: WarehouseLayout): WarehouseLayout {
  return {
    ...layout,
    zones: [...layout.zones],
    nodes: layout.nodes.map((node) => ({ ...node })),
    segments: layout.segments.map((seg) => ({ ...seg })),
    bins: layout.bins.map((bin) => ({ ...bin })),
    machines: layout.machines.map((machine) => ({
      ...machine,
      segmentIds: [...machine.segmentIds],
    })),
  };
}

function buildPipelineLayout(base: WarehouseLayout | undefined, machineCount: number): WarehouseLayout {
  const source = base ? cloneLayout(base) : createDaraz500LayoutPreset();
  source.machines = source.machines.slice(0, machineCount);

  if (machineCount >= 2 && source.machines.length < 2) {
    const topSegments = source.segments.filter((seg) => !seg.aisleId && seg.id.startsWith('SEG_TOP_'));
    for (const seg of topSegments) seg.isSharedCrossing = true;
    if (topSegments.length > 0) {
      source.machines.push({
        id: 'M2',
        name: 'Line-Following Tugger M2',
        segmentIds: topSegments.map((seg) => seg.id),
        cycleSeconds: 36,
        clearanceBufferSeconds: 4,
      });
    }
  }

  return source;
}

function computeMachineStates(layout: WarehouseLayout, tickSec: number): MachineAgentState[] {
  return layout.machines.map((machine) => {
    if (machine.segmentIds.length === 0 || machine.cycleSeconds <= 0) {
      return { id: machine.id, currentSegmentIndex: 0, progress: 0 };
    }
    const segDuration = machine.cycleSeconds / machine.segmentIds.length;
    const cyclePos = ((tickSec % machine.cycleSeconds) + machine.cycleSeconds) % machine.cycleSeconds;
    const currentSegmentIndex = Math.min(machine.segmentIds.length - 1, Math.floor(cyclePos / segDuration));
    const progress = (cyclePos - currentSegmentIndex * segDuration) / segDuration;
    return { id: machine.id, currentSegmentIndex, progress };
  });
}

function createEmptyZoneCart(
  manifestId: string,
  zoneId: ZoneId,
  cartNumber: number,
): SortCart {
  return {
    id: `CRT-${zoneId}-${String(cartNumber).padStart(3, '0')}`,
    manifestId,
    zoneId,
    cartNumber,
    status: 'FILLING',
    totalUnits: 0,
    items: [],
  };
}

function buildIncomingPackages(skus: readonly SKU[], count: number, seed: number): IncomingPackage[] {
  const rng = createRng(seed);
  const weightedPool: SKU[] = [];
  for (const sku of skus) {
    const weight = sku.abcClass === 'A' ? 5 : sku.abcClass === 'B' ? 2 : 1;
    for (let k = 0; k < weight; k++) weightedPool.push(sku);
  }
  const packages: IncomingPackage[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const sku = weightedPool[Math.floor(rng() * weightedPool.length)] ?? skus[i % skus.length];
    const quantity = rng() < 0.8 ? 1 : 2;
    packages[i] = {
      index: i,
      skuId: sku.id,
      quantity,
    };
  }
  return packages;
}

function makePathCache(layout: WarehouseLayout): PathCache {
  return {
    snapshot: captureTopologySnapshot(layout),
    routes: new Map(),
    distances: new Map(),
  };
}

function ensurePathCache(layout: WarehouseLayout, cache: PathCache): PathCache {
  if (!matchesTopologySnapshot(layout, cache.snapshot)) {
    cache.snapshot = captureTopologySnapshot(layout);
    cache.routes.clear();
    cache.distances.clear();
  }
  return cache;
}

function getCachedDistance(
  layout: WarehouseLayout,
  cache: PathCache,
  fromNodeId: string,
  toNodeId: string,
): number {
  const key = `${fromNodeId}\0${toNodeId}`;
  const cached = cache.distances.get(key);
  if (cached !== undefined) return cached;
  const dist = findShortestDistance(layout, fromNodeId, toNodeId);
  cache.distances.set(key, dist);
  return dist;
}

function getCachedRoute(
  layout: WarehouseLayout,
  cache: PathCache,
  fromNodeId: string,
  toNodeId: string,
): CachedRoute {
  const key = `${fromNodeId}\0${toNodeId}`;
  const cached = cache.routes.get(key);
  if (cached) return cached;
  const route = findShortestPath(layout, fromNodeId, toNodeId, 0);
  const entry: CachedRoute = {
    pathNodeIds: route.pathNodeIds,
    segmentIds: route.segmentIds,
    totalMeters: route.totalMeters,
    reachable: route.reachable,
  };
  cache.routes.set(key, entry);
  return entry;
}

function stationNodeId(layout: WarehouseLayout, kind: 'receiving' | 'dispatch'): string {
  const node = layout.nodes.find((n) => n.kind === kind);
  if (node) return node.id;
  return kind === 'receiving' ? 'RECEIVING' : 'DISPATCH';
}

function sequenceBatchRoute(
  layout: WarehouseLayout,
  cache: PathCache,
  startNodeId: string,
  pickupOriginNodeId: string | null,
  returnNodeId: string,
  stopNodeIds: readonly string[],
): {
  pathNodeIds: string[];
  segmentIds: string[];
  visitOrder: Map<string, number>;
  originLegRemainingSegments: number;
  reachable: boolean;
  totalMeters: number;
} {
  ensurePathCache(layout, cache);
  const pathNodeIds: string[] = [startNodeId];
  const segmentIds: string[] = [];
  let current = startNodeId;
  let totalMeters = 0;
  let originLegRemainingSegments = 0;

  if (pickupOriginNodeId && current !== pickupOriginNodeId) {
    const legToOrigin = getCachedRoute(layout, cache, current, pickupOriginNodeId);
    if (!legToOrigin.reachable) {
      return {
        pathNodeIds: [startNodeId],
        segmentIds: [],
        visitOrder: new Map(),
        originLegRemainingSegments: 0,
        reachable: false,
        totalMeters: 0,
      };
    }
    pathNodeIds.push(...legToOrigin.pathNodeIds.slice(1));
    segmentIds.push(...legToOrigin.segmentIds);
    originLegRemainingSegments = legToOrigin.segmentIds.length;
    totalMeters += legToOrigin.totalMeters;
    current = pickupOriginNodeId;
  }

  const unvisited = [...new Set(stopNodeIds)].sort();
  const visitOrder = new Map<string, number>();
  let orderIdx = 0;

  while (unvisited.length > 0) {
    let bestIdx = -1;
    let bestMeters = Infinity;
    for (let i = 0; i < unvisited.length; i++) {
      const candidateNode = unvisited[i];
      const dist = getCachedDistance(layout, cache, current, candidateNode);
      if (dist < bestMeters) {
        bestMeters = dist;
        bestIdx = i;
      }
    }
    if (bestIdx === -1 || !Number.isFinite(bestMeters)) {
      return {
        pathNodeIds: [startNodeId],
        segmentIds: [],
        visitOrder: new Map(),
        originLegRemainingSegments: 0,
        reachable: false,
        totalMeters: 0,
      };
    }
    const nextNode = unvisited[bestIdx];
    const leg = getCachedRoute(layout, cache, current, nextNode);
    if (!leg.reachable) {
      return {
        pathNodeIds: [startNodeId],
        segmentIds: [],
        visitOrder: new Map(),
        originLegRemainingSegments: 0,
        reachable: false,
        totalMeters: 0,
      };
    }
    pathNodeIds.push(...leg.pathNodeIds.slice(1));
    segmentIds.push(...leg.segmentIds);
    totalMeters += leg.totalMeters;
    visitOrder.set(nextNode, orderIdx++);
    current = nextNode;
    unvisited.splice(bestIdx, 1);
  }

  if (current !== returnNodeId) {
    const back = getCachedRoute(layout, cache, current, returnNodeId);
    if (!back.reachable) {
      return {
        pathNodeIds: [startNodeId],
        segmentIds: [],
        visitOrder: new Map(),
        originLegRemainingSegments: 0,
        reachable: false,
        totalMeters: 0,
      };
    }
    pathNodeIds.push(...back.pathNodeIds.slice(1));
    segmentIds.push(...back.segmentIds);
    totalMeters += back.totalMeters;
  }

  return {
    pathNodeIds,
    segmentIds,
    visitOrder,
    originLegRemainingSegments,
    reachable: true,
    totalMeters,
  };
}

/** Sum units committed to bins across active zone carts, READY queued carts, and active putaway stops. */
export function computePendingInboundByBin(state: PipelineSimState): Map<string, number> {
  const pending = new Map<string, number>();
  for (const zone of ZONES) {
    for (const item of state.zoneCarts[zone].items) {
      pending.set(item.targetBinId, (pending.get(item.targetBinId) ?? 0) + item.quantity);
    }
  }
  for (const cart of state.queuedCarts) {
    if (cart.status !== 'READY') continue;
    for (const item of cart.items) {
      pending.set(item.targetBinId, (pending.get(item.targetBinId) ?? 0) + item.quantity);
    }
  }
  for (const worker of state.workers) {
    if (!worker.activeBatch || worker.activeBatch.kind !== 'putaway') continue;
    for (const stop of worker.activeBatch.stops) {
      if (stop.status === 'PENDING') {
        pending.set(stop.binId, (pending.get(stop.binId) ?? 0) + stop.quantity);
      }
    }
  }
  return pending;
}

function buildEffectivePlacementStock(
  stock: readonly StockRecord[],
  pendingInbound: ReadonlyMap<string, number>,
): StockRecord[] {
  const result = stock.map((row) => ({ ...row }));
  for (const [binId, qty] of pendingInbound) {
    if (qty > 0) {
      result.push({ skuId: '__PENDING_INBOUND__', binId, quantity: qty, confirmed: false });
    }
  }
  return result;
}

function buildUsedByBinMap(stock: readonly StockRecord[]): Map<string, number> {
  const usedByBin = new Map<string, number>();
  for (const row of stock) {
    if (row.quantity > 0) {
      usedByBin.set(row.binId, (usedByBin.get(row.binId) ?? 0) + row.quantity);
    }
  }
  return usedByBin;
}

function reserveInboundStock(
  effectiveStock: StockRecord[],
  usedByBin: Map<string, number>,
  binId: string,
  quantity: number,
): void {
  usedByBin.set(binId, (usedByBin.get(binId) ?? 0) + quantity);
  effectiveStock.push({
    skuId: '__PENDING_INBOUND__',
    binId,
    quantity,
    confirmed: false,
  });
}

function computeZonePressureForPipeline(state: PipelineSimState): ZonePressure {
  const load: Record<ZoneId, number> = { Z1: 0, Z2: 0, Z3: 0 };
  for (const zone of ZONES) {
    if (state.zoneCarts[zone].items.length > 0) {
      load[zone] += 0.25;
    }
  }
  for (const cart of state.queuedCarts) {
    if (cart.status === 'READY') load[cart.zoneId] += 1;
  }
  for (const worker of state.workers) {
    if (!worker.activeBatch) continue;
    const activeZones = new Set<ZoneId>();
    for (const stop of worker.activeBatch.stops) {
      if (stop.status === 'PENDING') activeZones.add(stop.zoneId);
    }
    for (const zone of activeZones) load[zone] += 1;
  }
  const maxLoad = Math.max(1, load.Z1, load.Z2, load.Z3);
  return {
    Z1: load.Z1 / maxLoad,
    Z2: load.Z2 / maxLoad,
    Z3: load.Z3 / maxLoad,
  };
}

function pushTrace(
  state: PipelineSimState,
  category: PipelineTraceEntry['category'],
  summary: string,
  trace: DecisionTrace,
  agentId?: string,
): void {
  state.nextTraceSeq += 1;
  const entry: PipelineTraceEntry = {
    id: `TRC-${state.nextTraceSeq}`,
    tickSec: state.tickSec,
    category,
    ...(agentId ? { agentId } : {}),
    summary,
    trace,
  };
  state.traces.push(entry);
  if (state.traces.length > MAX_TRACES) {
    state.traces.splice(0, state.traces.length - MAX_TRACES);
  }
}

function applyStockDeltaInPlace(
  records: StockRecord[],
  skuId: string,
  binId: string,
  delta: number,
): StockRecord[] {
  if (delta === 0) return records;
  const idx = records.findIndex((row) => row.skuId === skuId && row.binId === binId);
  const nextQty = (records[idx]?.quantity ?? 0) + delta;
  if (nextQty < 0 || !Number.isSafeInteger(nextQty)) {
    return applyStockDelta(records, skuId, binId, Math.max(-(records[idx]?.quantity ?? 0), delta));
  }
  if (idx === -1 && delta > 0) {
    records.push({ skuId, binId, quantity: delta, confirmed: true });
    return records;
  }
  if (nextQty === 0) {
    records.splice(idx, 1);
  } else {
    records[idx].quantity = nextQty;
    records[idx].confirmed = true;
  }
  return records;
}

function computeReservedOutboundBySkuBin(state: PipelineSimState): Map<string, number> {
  const reserved = new Map<string, number>();
  for (const worker of state.workers) {
    if (!worker.activeBatch || worker.activeBatch.kind !== 'pick') continue;
    for (const stop of worker.activeBatch.stops) {
      if (stop.status !== 'PENDING') continue;
      const key = `${stop.skuId}\0${stop.binId}`;
      reserved.set(key, (reserved.get(key) ?? 0) + stop.quantity);
    }
  }
  for (const order of state.customerOrders) {
    if (order.status !== 'PENDING') continue;
    // Pending orders reserve against total open stock by SKU; allocate deterministically at dispatch.
    for (const line of order.lines) {
      const skuKey = `${line.skuId}\0*`;
      reserved.set(skuKey, (reserved.get(skuKey) ?? 0) + line.quantity);
    }
  }
  return reserved;
}

function getOpenReachableStockRows(
  state: PipelineSimState,
  cache: PathCache,
  originNodeId: string,
): Array<{ row: StockRecord; bin: RackBin; distToOrigin: number }> {
  ensurePathCache(state.layout, cache);
  const binById = new Map(state.layout.bins.map((b) => [b.id, b]));
  const rows: Array<{ row: StockRecord; bin: RackBin; distToOrigin: number }> = [];
  for (const row of state.stock) {
    if (row.quantity <= 0) continue;
    const bin = binById.get(row.binId);
    if (!bin || bin.status !== 'OPEN') continue;
    const dist = getCachedDistance(state.layout, cache, originNodeId, bin.accessNodeId);
    if (!Number.isFinite(dist)) continue;
    rows.push({ row, bin, distToOrigin: dist });
  }
  return rows;
}

function computeAvailableBySku(
  state: PipelineSimState,
  cache: PathCache,
): Map<string, number> {
  const dispatchId = stationNodeId(state.layout, 'dispatch');
  const openRows = getOpenReachableStockRows(state, cache, dispatchId);
  const reserved = computeReservedOutboundBySkuBin(state);
  const available = new Map<string, number>();

  for (const { row } of openRows) {
    const binReserved = reserved.get(`${row.skuId}\0${row.binId}`) ?? 0;
    const freeInBin = Math.max(0, row.quantity - binReserved);
    if (freeInBin > 0) {
      available.set(row.skuId, (available.get(row.skuId) ?? 0) + freeInBin);
    }
  }

  for (const [skuId, qty] of available) {
    const pendingOrderQty = reserved.get(`${skuId}\0*`) ?? 0;
    const net = Math.max(0, qty - pendingOrderQty);
    if (net > 0) available.set(skuId, net);
    else available.delete(skuId);
  }
  return available;
}

function maybeSpawnCustomerOrder(state: PipelineSimState, cache: PathCache): void {
  if (state.customerOrders.length >= state.targetOrders) return;
  if (state.tickSec < state.nextOrderCheckTickSec) return;

  const availableBySku = computeAvailableBySku(state, cache);
  let totalUnits = 0;
  for (const qty of availableBySku.values()) totalUnits += qty;

  const putawayInFlight =
    state.scannedCount < state.targetPackages ||
    ZONES.some((z) => state.zoneCarts[z].items.length > 0) ||
    state.queuedCarts.some((c) => c.status !== 'COMPLETED') ||
    state.workers.some((w) => w.activeBatch?.kind === 'putaway');

  if (totalUnits < (putawayInFlight ? 6 : 1)) {
    if (!putawayInFlight && totalUnits === 0) {
      state.targetOrders = state.customerOrders.length;
    } else {
      state.nextOrderCheckTickSec = state.tickSec + 15;
    }
    return;
  }

  const skuIds = [...availableBySku.keys()].sort();
  if (skuIds.length === 0) return;

  state.nextOrderSeq += 1;
  const orderRng = createRng(state.rngSeed + 50003 + state.nextOrderSeq);
  const desiredLines = Math.min(skuIds.length, 2 + Math.floor(orderRng() * 2));
  const pool = [...skuIds];
  const lines: Array<{ skuId: string; quantity: number }> = [];

  for (let i = 0; i < desiredLines && pool.length > 0; i++) {
    const pickIdx = Math.floor(orderRng() * pool.length);
    const skuId = pool.splice(pickIdx, 1)[0];
    const avail = availableBySku.get(skuId) ?? 0;
    if (avail <= 0) continue;
    const qty = Math.min(avail, 1 + Math.floor(orderRng() * 2));
    lines.push({ skuId, quantity: qty });
  }

  if (lines.length === 0) return;

  state.nextQueueSeq += 1;
  const orderId = `ORD-${String(state.nextOrderSeq).padStart(4, '0')}`;
  state.customerOrders.push({
    id: orderId,
    orderRef: orderId,
    status: 'PENDING',
    lines,
    createdAt: formatSimTime(state.tickSec),
    createdAtSec: state.tickSec,
    readySeq: state.nextQueueSeq,
  });
  state.stats.totalOrdersGenerated += 1;
  state.nextOrderCheckTickSec = state.tickSec + 15;
}

function flushRemainingZoneCarts(state: PipelineSimState): void {
  for (const zone of ZONES) {
    const cart = state.zoneCarts[zone];
    if (cart.items.length === 0) continue;
    state.nextQueueSeq += 1;
    state.queuedCarts.push({
      ...cart,
      status: 'READY',
      items: cart.items.map((item) => ({ ...item })),
      readySeq: state.nextQueueSeq,
    });
    state.nextCartNumberByZone[zone] += 1;
    state.zoneCarts[zone] = createEmptyZoneCart(
      state.manifestId,
      zone,
      state.nextCartNumberByZone[zone],
    );
  }
}

function processConveyorScans(
  state: PipelineSimState,
  skuById: ReadonlyMap<string, SKU>,
  binById: ReadonlyMap<string, RackBin>,
  skipIntermediateTraces: boolean,
): void {
  if (state.scannedCount >= state.targetPackages) return;

  const pendingInbound = computePendingInboundByBin(state);
  const pressure = computeZonePressureForPipeline(state);
  const effectiveStock = buildEffectivePlacementStock(state.stock, pendingInbound);
  const pendingRowByBin = new Map<string, StockRecord>();
  const committedByBin = new Map<string, number>();
  for (const row of effectiveStock) {
    committedByBin.set(row.binId, (committedByBin.get(row.binId) ?? 0) + row.quantity);
    if (row.skuId === '__PENDING_INBOUND__') {
      pendingRowByBin.set(row.binId, row);
    }
  }
  const scanLimit = Math.min(
    state.targetPackages,
    state.scannedCount + state.config.scansPerTick,
  );

  while (state.scannedCount < scanLimit) {
    const pkg = state.incomingPackages[state.scannedCount];
    if (!pkg) break;
    const sku = skuById.get(pkg.skuId);
    if (!sku) {
      state.scannedCount += 1;
      continue;
    }

    const isLastScan = state.scannedCount === state.targetPackages - 1;
    const skipTraces = skipIntermediateTraces && !isLastScan;
    const placement = recommendPlacement(sku, state.layout.bins, state.weights, {
      layout: state.layout,
      stock: effectiveStock,
      quantity: pkg.quantity,
      zonePressure: pressure,
      epsilon: state.config.epsilon,
      seed: state.rngSeed + 10007 + pkg.index,
      timestampSec: state.tickSec,
      skipTraces,
    });

    if (!placement.recommendation) {
      const summary = `Scan ${sku.id} deferred: no open bin with capacity for ${pkg.quantity} unit(s).`;
      const latestTrace = state.traces[state.traces.length - 1];
      if (!latestTrace || latestTrace.category !== 'placement' || latestTrace.summary !== summary) {
        pushTrace(
          state,
          'placement',
          summary,
          placement.rejected[0]?.trace ?? {
            ruleChecksPassed: [],
            ruleChecksFailed: ['BIN_CAPACITY'],
            reason: `No eligible open bin available for ${sku.id}.`,
            timestampSec: state.tickSec,
          },
        );
      }
      break;
    }

    const chosen = placement.recommendation;
    const targetBin = binById.get(chosen.binId);
    if (!targetBin) break;

    const committedNow = committedByBin.get(chosen.binId) ?? 0;
    if (committedNow + pkg.quantity > targetBin.maxCapacityUnits) {
      break;
    }

    committedByBin.set(chosen.binId, committedNow + pkg.quantity);
    const existingPendingRow = pendingRowByBin.get(chosen.binId);
    if (existingPendingRow) {
      existingPendingRow.quantity += pkg.quantity;
    } else {
      const newPendingRow: StockRecord = {
        skuId: '__PENDING_INBOUND__',
        binId: chosen.binId,
        quantity: pkg.quantity,
        confirmed: false,
      };
      pendingRowByBin.set(chosen.binId, newPendingRow);
      effectiveStock.push(newPendingRow);
    }

    state.scannedCount += 1;
    const item: SortCartItem = {
      id: `SCI-${String(state.scannedCount).padStart(4, '0')}`,
      skuId: sku.id,
      skuName: sku.name,
      targetBinId: chosen.binId,
      quantity: pkg.quantity,
      scannedAt: formatSimTime(state.tickSec),
    };

    const rankedTop3: PlacementScore[] = placement.ranked.length > 0
      ? placement.ranked.slice(0, 3)
      : [chosen];

    if (state.mode === 'unbatched_single') {
      state.nextCartNumberByZone[chosen.zoneId] += 1;
      state.nextQueueSeq += 1;
      const singleCart: PipelineQueuedCart = {
        id: `CRT-${chosen.zoneId}-${String(state.nextCartNumberByZone[chosen.zoneId]).padStart(3, '0')}`,
        manifestId: state.manifestId,
        zoneId: chosen.zoneId,
        cartNumber: state.nextCartNumberByZone[chosen.zoneId],
        status: 'READY',
        totalUnits: item.quantity,
        items: [item],
        readySeq: state.nextQueueSeq,
      };
      state.queuedCarts.push(singleCart);
      state.lastScanDirective = {
        item,
        targetBinId: chosen.binId,
        zoneId: chosen.zoneId,
        cart: singleCart,
        rankedTop3,
      };
    } else {
      const zoneCart = state.zoneCarts[chosen.zoneId];
      zoneCart.items.push(item);
      zoneCart.totalUnits += item.quantity;

      if (zoneCart.totalUnits >= state.config.cartCapacity) {
        state.nextQueueSeq += 1;
        const rolledOverCart: PipelineQueuedCart = {
          ...zoneCart,
          status: 'READY',
          items: zoneCart.items.map((entry) => ({ ...entry })),
          readySeq: state.nextQueueSeq,
        };
        state.queuedCarts.push(rolledOverCart);
        state.nextCartNumberByZone[chosen.zoneId] += 1;
        const freshCart = createEmptyZoneCart(
          state.manifestId,
          chosen.zoneId,
          state.nextCartNumberByZone[chosen.zoneId],
        );
        state.zoneCarts[chosen.zoneId] = freshCart;
        state.lastScanDirective = {
          item,
          targetBinId: chosen.binId,
          zoneId: chosen.zoneId,
          cart: freshCart,
          rolledOverCart,
          rankedTop3,
        };
      } else {
        state.lastScanDirective = {
          item,
          targetBinId: chosen.binId,
          zoneId: chosen.zoneId,
          cart: {
            ...zoneCart,
            items: [...zoneCart.items],
          },
          rankedTop3,
        };
      }
    }

    if (!skipTraces || isLastScan) {
      pushTrace(
        state,
        'placement',
        `Scan ${sku.id} -> LANE ${chosen.zoneId} · Bin ${chosen.binId}`,
        chosen.trace,
      );
    }
  }

  if (state.scannedCount >= state.targetPackages) {
    flushRemainingZoneCarts(state);
  }
}

function buildPutawayStopsForCart(
  state: PipelineSimState,
  cart: PipelineQueuedCart,
  cache: PathCache,
  skuById: ReadonlyMap<string, SKU>,
  binById: ReadonlyMap<string, RackBin>,
  receivingId: string,
): {
  stops: PipelineWorkerStop[];
  pathNodeIds: string[];
  segmentIds: string[];
  originLegRemainingSegments: number;
  reachable: boolean;
} {
  ensurePathCache(state.layout, cache);

  // Merge duplicate (skuId, binId) items into consolidated stops.
  const merged = new Map<string, { skuId: string; skuName?: string; binId: string; quantity: number }>();
  for (const item of cart.items) {
    const key = `${item.skuId}\0${item.targetBinId}`;
    const existing = merged.get(key);
    if (existing) {
      existing.quantity += item.quantity;
    } else {
      merged.set(key, {
        skuId: item.skuId,
        skuName: item.skuName,
        binId: item.targetBinId,
        quantity: item.quantity,
      });
    }
  }

  const pendingInbound = computePendingInboundByBin(state);
  // Exclude this cart's own items while evaluating reassignments.
  for (const item of cart.items) {
    pendingInbound.set(
      item.targetBinId,
      Math.max(0, (pendingInbound.get(item.targetBinId) ?? 0) - item.quantity),
    );
  }
  const effectiveStock = buildEffectivePlacementStock(state.stock, pendingInbound);
  const usedByBin = buildUsedByBinMap(effectiveStock);
  const entries = Array.from(merged.values());
  const resolvedBins: Array<RackBin | undefined> = new Array(entries.length);
  const needsReassignIndices: number[] = [];

  // Pass 1: retain valid open/reachable/in-capacity stops and lock their reservations first.
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const bin = binById.get(entry.binId);
    const sku = skuById.get(entry.skuId);
    const used = bin ? (usedByBin.get(bin.id) ?? 0) : 0;
    const binOk = Boolean(
      bin &&
        sku &&
        bin.status === 'OPEN' &&
        fitsSizeEnvelope(sku, bin) &&
        used + entry.quantity <= bin.maxCapacityUnits &&
        Number.isFinite(getCachedDistance(state.layout, cache, receivingId, bin.accessNodeId)),
    );
    if (binOk && bin) {
      resolvedBins[i] = bin;
      reserveInboundStock(effectiveStock, usedByBin, bin.id, entry.quantity);
    } else {
      needsReassignIndices.push(i);
    }
  }

  // Pass 2: reassign invalid/closed/overflow stops against complete Pass-1 reservations.
  for (const i of needsReassignIndices) {
    const entry = entries[i];
    const sku = skuById.get(entry.skuId);
    if (!sku) continue;
    const alt = recommendPlacement(sku, state.layout.bins, state.weights, {
      layout: state.layout,
      stock: effectiveStock,
      quantity: entry.quantity,
      epsilon: 0,
      timestampSec: state.tickSec,
      skipTraces: true,
    });
    const altBin = alt.recommendation ? binById.get(alt.recommendation.binId) : undefined;
    if (
      altBin &&
      Number.isFinite(getCachedDistance(state.layout, cache, receivingId, altBin.accessNodeId))
    ) {
      resolvedBins[i] = altBin;
      reserveInboundStock(effectiveStock, usedByBin, altBin.id, entry.quantity);
    }
  }

  const stops: PipelineWorkerStop[] = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const bin = resolvedBins[i];

    state.nextStopSeq += 1;
    if (bin) {
      stops.push({
        id: `STP-${state.nextStopSeq}`,
        stopIndex: stops.length,
        skuId: entry.skuId,
        skuName: entry.skuName,
        binId: bin.id,
        zoneId: bin.zoneId,
        accessNodeId: bin.accessNodeId,
        quantity: entry.quantity,
        status: 'PENDING',
      });
    } else {
      state.stats.blockedStopsCount += 1;
      stops.push({
        id: `STP-${state.nextStopSeq}`,
        stopIndex: stops.length,
        skuId: entry.skuId,
        skuName: entry.skuName,
        binId: entry.binId,
        zoneId: cart.zoneId,
        accessNodeId: receivingId,
        quantity: entry.quantity,
        status: 'BLOCKED',
      });
    }
  }

  return {
    stops,
    pathNodeIds: [],
    segmentIds: [],
    originLegRemainingSegments: 0,
    reachable: true,
  };
}

function dispatchPutawayCartToWorker(
  state: PipelineSimState,
  worker: PipelineWorkerState,
  cart: PipelineQueuedCart,
  cache: PathCache,
  skuById: ReadonlyMap<string, SKU>,
  binById: ReadonlyMap<string, RackBin>,
): void {
  const receivingId = stationNodeId(state.layout, 'receiving');
  const { stops } = buildPutawayStopsForCart(state, cart, cache, skuById, binById, receivingId);
  const activeStops = stops.filter((s) => s.status === 'PENDING');
  const stopNodeIds = activeStops.map((s) => s.accessNodeId);

  const route = sequenceBatchRoute(
    state.layout,
    cache,
    worker.currentNodeId,
    receivingId,
    receivingId,
    stopNodeIds,
  );

  if (!route.reachable) {
    for (const s of activeStops) {
      s.status = 'BLOCKED';
      state.stats.blockedStopsCount += 1;
    }
    cart.status = 'COMPLETED';
    state.completedCartsCount += 1;
    return;
  }

  activeStops.sort(
    (a, b) =>
      (route.visitOrder.get(a.accessNodeId) ?? 0) - (route.visitOrder.get(b.accessNodeId) ?? 0) ||
      a.binId.localeCompare(b.binId),
  );
  const blockedStops = stops.filter((s) => s.status !== 'PENDING');
  const orderedStops = [...activeStops, ...blockedStops];
  orderedStops.forEach((s, idx) => {
    s.stopIndex = idx;
  });

  state.nextTaskSeq += 1;
  const taskId = `PUT-${String(state.nextTaskSeq).padStart(4, '0')}`;
  cart.status = 'DISPATCHED';
  cart.taskId = taskId;

  const trace: DecisionTrace = {
    ruleChecksPassed: ['DMN_ENVELOPE_CAPACITY', 'NEAREST_NEIGHBOUR_SEQUENCE', 'ALL_STOPS_REACHABLE'],
    ruleChecksFailed: [],
    reason: `Dispatched ${cart.id} (${cart.zoneId}, ${activeStops.length} stop(s), ${route.totalMeters}m).`,
    timestampSec: state.tickSec,
  };

  worker.activeTaskId = taskId;
  worker.plannedPathNodeIds = route.pathNodeIds;
  worker.waitingSecRemaining = 0;
  worker.lastTrace = trace;
  worker.activeBatch = {
    taskId,
    kind: 'putaway',
    cartId: cart.id,
    originNodeId: receivingId,
    originLegRemainingSegments: route.originLegRemainingSegments,
    stops: orderedStops,
    plannedPathNodeIds: route.pathNodeIds,
    plannedSegmentIds: route.segmentIds,
    segmentIndex: 0,
    segmentProgressMeters: 0,
    serviceRemainingSec: 0,
    currentSegmentReserved: false,
    startedAtSec: state.tickSec,
    tripMeters: 0,
    waitSeconds: 0,
  };
}

function dispatchOrderToWorker(
  state: PipelineSimState,
  worker: PipelineWorkerState,
  order: PipelineCustomerOrder,
  cache: PathCache,
  skuById: ReadonlyMap<string, SKU>,
): void {
  const dispatchId = stationNodeId(state.layout, 'dispatch');
  const openRows = getOpenReachableStockRows(state, cache, dispatchId);
  const reserved = new Map<string, number>();

  for (const otherWorker of state.workers) {
    if (!otherWorker.activeBatch || otherWorker.activeBatch.kind !== 'pick') continue;
    for (const stop of otherWorker.activeBatch.stops) {
      if (stop.status !== 'PENDING') continue;
      const key = `${stop.skuId}\0${stop.binId}`;
      reserved.set(key, (reserved.get(key) ?? 0) + stop.quantity);
    }
  }

  openRows.sort((a, b) => a.distToOrigin - b.distToOrigin || a.bin.id.localeCompare(b.bin.id));

  const mergedStops = new Map<string, PipelineWorkerStop>();
  for (const line of order.lines) {
    let remaining = line.quantity;
    for (const { row, bin } of openRows) {
      if (remaining <= 0) break;
      if (row.skuId !== line.skuId) continue;
      const key = `${row.skuId}\0${row.binId}`;
      const free = Math.max(0, row.quantity - (reserved.get(key) ?? 0));
      if (free <= 0) continue;
      const take = Math.min(remaining, free);
      reserved.set(key, (reserved.get(key) ?? 0) + take);
      remaining -= take;

      const existing = mergedStops.get(key);
      if (existing) {
        existing.quantity += take;
      } else {
        state.nextStopSeq += 1;
        mergedStops.set(key, {
          id: `STP-${state.nextStopSeq}`,
          stopIndex: mergedStops.size,
          skuId: line.skuId,
          skuName: skuById.get(line.skuId)?.name,
          binId: bin.id,
          zoneId: bin.zoneId,
          accessNodeId: bin.accessNodeId,
          quantity: take,
          status: 'PENDING',
        });
      }
    }
  }

  const stops = [...mergedStops.values()];
  if (stops.length === 0) {
    order.status = 'CANCELLED';
    order.completedAtSec = state.tickSec;
    state.finishedOrdersCount += 1;
    return;
  }

  const route = sequenceBatchRoute(
    state.layout,
    cache,
    worker.currentNodeId,
    dispatchId,
    dispatchId,
    stops.map((s) => s.accessNodeId),
  );

  if (!route.reachable) {
    order.status = 'CANCELLED';
    order.completedAtSec = state.tickSec;
    state.finishedOrdersCount += 1;
    return;
  }

  stops.sort(
    (a, b) =>
      (route.visitOrder.get(a.accessNodeId) ?? 0) - (route.visitOrder.get(b.accessNodeId) ?? 0) ||
      a.binId.localeCompare(b.binId),
  );
  stops.forEach((s, idx) => {
    s.stopIndex = idx;
  });

  state.nextTaskSeq += 1;
  const taskId = `PCK-${String(state.nextTaskSeq).padStart(4, '0')}`;
  order.status = 'DISPATCHED';
  order.dispatchedAtSec = state.tickSec;
  order.assignedWorkerId = worker.id;
  order.taskId = taskId;

  const trace: DecisionTrace = {
    ruleChecksPassed: ['STOCK_RESERVED', 'NEAREST_NEIGHBOUR_SEQUENCE', 'ALL_STOPS_REACHABLE'],
    ruleChecksFailed: [],
    reason: `Dispatched ${order.orderRef} (${stops.length} pick stop(s), ${route.totalMeters}m from Dispatch).`,
    timestampSec: state.tickSec,
  };

  worker.activeTaskId = taskId;
  worker.plannedPathNodeIds = route.pathNodeIds;
  worker.waitingSecRemaining = 0;
  worker.lastTrace = trace;
  worker.activeBatch = {
    taskId,
    kind: 'pick',
    orderId: order.id,
    originNodeId: dispatchId,
    originLegRemainingSegments: route.originLegRemainingSegments,
    stops,
    plannedPathNodeIds: route.pathNodeIds,
    plannedSegmentIds: route.segmentIds,
    segmentIndex: 0,
    segmentProgressMeters: 0,
    serviceRemainingSec: 0,
    currentSegmentReserved: false,
    startedAtSec: state.tickSec,
    tripMeters: 0,
    waitSeconds: 0,
  };
}

function dispatchFreeWorkers(
  state: PipelineSimState,
  cache: PathCache,
  skuById: ReadonlyMap<string, SKU>,
  binById: ReadonlyMap<string, RackBin>,
): void {
  if (
    state.firstReadyCartIdx >= state.queuedCarts.length &&
    state.firstPendingOrderIdx >= state.customerOrders.length
  ) {
    return;
  }

  for (const worker of state.workers) {
    if (!worker.available || worker.activeBatch) continue;

    while (
      state.firstReadyCartIdx < state.queuedCarts.length &&
      state.queuedCarts[state.firstReadyCartIdx].status !== 'READY'
    ) {
      state.firstReadyCartIdx += 1;
    }
    while (
      state.firstPendingOrderIdx < state.customerOrders.length &&
      state.customerOrders[state.firstPendingOrderIdx].status !== 'PENDING'
    ) {
      state.firstPendingOrderIdx += 1;
    }

    const nextCart = state.queuedCarts[state.firstReadyCartIdx];
    const nextOrder = state.customerOrders[state.firstPendingOrderIdx];
    if (!nextCart && !nextOrder) break;

    if (nextCart && (!nextOrder || nextCart.readySeq <= nextOrder.readySeq)) {
      dispatchPutawayCartToWorker(state, worker, nextCart, cache, skuById, binById);
      state.firstReadyCartIdx += 1;
    } else if (nextOrder) {
      dispatchOrderToWorker(state, worker, nextOrder, cache, skuById);
      state.firstPendingOrderIdx += 1;
    }
  }
}

function completeWorkerBatch(
  state: PipelineSimState,
  worker: PipelineWorkerState,
  reservations: SegmentReservationTable,
  cache: PathCache,
  syncTraces: boolean,
): void {
  const batch = worker.activeBatch;
  if (!batch) return;
  reservations.releaseAgent(worker.id);

  if (batch.kind === 'putaway') {
    const cart = state.queuedCarts.find((c) => c.id === batch.cartId);
    if (cart) cart.status = 'COMPLETED';
    state.completedCartsCount += 1;
    state.stats.totalPutawayTrips += 1;
  } else {
    const order = state.customerOrders.find((o) => o.id === batch.orderId);
    const confirmedStops = batch.stops.filter((s) => s.status === 'CONFIRMED');
    const hasBlocked = batch.stops.some((s) => s.status === 'BLOCKED');

    if (order) {
      order.status = confirmedStops.length === 0 ? 'CANCELLED' : hasBlocked ? 'PARTIAL' : 'COMPLETED';
      order.completedAtSec = state.tickSec;
      state.finishedOrdersCount += 1;
      if (confirmedStops.length > 0) {
        const completionSec = Math.max(1, state.tickSec - order.createdAtSec);
        state.totalOrderCompletionSumSec += completionSec;
        state.stats.completedOrders += 1;
      }
    }

    if (confirmedStops.length > 0) {
      ensurePathCache(state.layout, cache);
      const observations: CompletedPickObservation[] = confirmedStops.map((stop) => {
        const distMeters = getCachedDistance(state.layout, cache, batch.originNodeId, stop.accessNodeId);
        const travelSeconds = Number.isFinite(distMeters)
          ? (2 * distMeters) / state.config.workerSpeedMps
          : Math.max(1, (state.tickSec - batch.startedAtSec - batch.waitSeconds) / confirmedStops.length);
        return {
          taskId: stop.id,
          skuId: stop.skuId,
          zoneId: stop.zoneId,
          travelSeconds,
          waitSeconds: batch.waitSeconds / confirmedStops.length,
        };
      });

      const scopedWeights: MyceliumWeights = {};
      for (const obs of observations) {
        scopedWeights[obs.skuId] = state.weights[obs.skuId] ?? { Z1: 0.5, Z2: 0.5, Z3: 0.5 };
      }
      const updatedScoped = updateMyceliumWeights(scopedWeights, observations, {
        freezeWeights: false,
        costScaleSeconds: 60,
      });
      const mergedWeights: MyceliumWeights = { ...state.weights };
      for (const [skuId, zoneWeights] of Object.entries(updatedScoped)) {
        mergedWeights[skuId] = zoneWeights;
      }
      state.weights = mergedWeights;

      if (syncTraces) {
        const skuList = [...new Set(confirmedStops.map((s) => s.skuId))].slice(0, 3).join(', ');
        pushTrace(
          state,
          'learning',
          `Mycelium w_next updated for ${skuList} after ${batch.taskId}.`,
          {
            ruleChecksPassed: ['MYCELIUM_W_NEXT_UPDATED'],
            ruleChecksFailed: [],
            reason: `Reinforced zone weights from ${confirmedStops.length} confirmed pick stop(s).`,
            timestampSec: state.tickSec,
          },
          worker.id,
        );
      }
    }
  }

  worker.activeBatch = null;
  worker.activeTaskId = undefined;
  worker.plannedPathNodeIds = [worker.currentNodeId];
  worker.waitingSecRemaining = 0;
}

function rerouteSingleBatchWorker(
  state: PipelineSimState,
  worker: PipelineWorkerState,
  reservations: SegmentReservationTable,
  cache: PathCache,
  skuById: ReadonlyMap<string, SKU>,
  binById: ReadonlyMap<string, RackBin>,
  closedAisleId?: string,
): void {
  const batch = worker.activeBatch;
  if (!batch) return;
  reservations.releaseAgent(worker.id);
  ensurePathCache(state.layout, cache);

  const prevNode = worker.currentNodeId;
  const prevServiceRemaining = batch.serviceRemainingSec;
  let currentNode = batch.plannedPathNodeIds[batch.segmentIndex] ?? worker.currentNodeId;
  const nodeHasOpenSeg = (nodeId: string) =>
    state.layout.segments.some(
      (seg) => seg.status === 'OPEN' && (seg.from === nodeId || seg.to === nodeId),
    );

  if (!nodeHasOpenSeg(currentNode)) {
    const aisleTag = closedAisleId ?? currentNode.replace(/^MID_/, '');
    const botNode = `BOT_${aisleTag}`;
    const topNode = `TOP_${aisleTag}`;
    if (nodeHasOpenSeg(botNode)) currentNode = botNode;
    else if (nodeHasOpenSeg(topNode)) currentNode = topNode;
    else currentNode = batch.originNodeId;
  }
  worker.currentNodeId = currentNode;

  const isNodeReachable = (targetNodeId: string) =>
    Number.isFinite(getCachedDistance(state.layout, cache, currentNode, targetNodeId));

  const fixedStops = batch.stops.filter((s) => s.status !== 'PENDING');
  const pendingStops = batch.stops.filter((s) => s.status === 'PENDING');

  if (batch.kind === 'putaway') {
    const pendingInbound = computePendingInboundByBin(state);
    for (const stop of pendingStops) {
      pendingInbound.set(stop.binId, Math.max(0, (pendingInbound.get(stop.binId) ?? 0) - stop.quantity));
    }
    const effectiveStock = buildEffectivePlacementStock(state.stock, pendingInbound);
    const usedByBin = buildUsedByBinMap(effectiveStock);
    const needsReassign: PipelineWorkerStop[] = [];

    // Pass 1: lock capacity for stops that remain valid, open, reachable, and within maxCapacityUnits.
    for (const stop of pendingStops) {
      const bin = binById.get(stop.binId);
      const sku = skuById.get(stop.skuId);
      const used = bin ? (usedByBin.get(bin.id) ?? 0) : 0;
      const ok = Boolean(
        bin &&
          sku &&
          bin.status === 'OPEN' &&
          (!closedAisleId || bin.aisleId !== closedAisleId) &&
          fitsSizeEnvelope(sku, bin) &&
          used + stop.quantity <= bin.maxCapacityUnits &&
          isNodeReachable(bin.accessNodeId),
      );
      if (ok && bin) {
        reserveInboundStock(effectiveStock, usedByBin, bin.id, stop.quantity);
      } else {
        needsReassign.push(stop);
      }
    }

    // Pass 2: reassign invalid/closed/overflow stops against Pass-1 retained capacity.
    for (const stop of needsReassign) {
      const sku = skuById.get(stop.skuId);
      const alt = sku
        ? recommendPlacement(sku, state.layout.bins, state.weights, {
            layout: state.layout,
            stock: effectiveStock,
            quantity: stop.quantity,
            epsilon: 0,
            timestampSec: state.tickSec,
            skipTraces: true,
          })
        : null;
      const altBin = alt?.recommendation ? binById.get(alt.recommendation.binId) : undefined;
      if (
        altBin &&
        (!closedAisleId || altBin.aisleId !== closedAisleId) &&
        isNodeReachable(altBin.accessNodeId)
      ) {
        stop.binId = altBin.id;
        stop.zoneId = altBin.zoneId;
        stop.accessNodeId = altBin.accessNodeId;
        reserveInboundStock(effectiveStock, usedByBin, altBin.id, stop.quantity);
      } else {
        stop.status = 'BLOCKED';
        state.stats.blockedStopsCount += 1;
      }
    }
  } else {
    const reserved = new Map<string, number>();
    for (const other of state.workers) {
      if (other.id === worker.id || !other.activeBatch || other.activeBatch.kind !== 'pick') continue;
      for (const s of other.activeBatch.stops) {
        if (s.status !== 'PENDING') continue;
        reserved.set(`${s.skuId}\0${s.binId}`, (reserved.get(`${s.skuId}\0${s.binId}`) ?? 0) + s.quantity);
      }
    }
    const openRows = getOpenReachableStockRows(state, cache, currentNode);
    openRows.sort((a, b) => a.distToOrigin - b.distToOrigin || a.bin.id.localeCompare(b.bin.id));
    const binStockByKey = new Map<string, number>();
    for (const row of state.stock) {
      if (row.quantity <= 0) continue;
      const key = `${row.skuId}\0${row.binId}`;
      binStockByKey.set(key, (binStockByKey.get(key) ?? 0) + row.quantity);
    }

    const needsReassign: PipelineWorkerStop[] = [];
    for (const stop of pendingStops) {
      const bin = binById.get(stop.binId);
      const binOk = Boolean(
        bin &&
          bin.status === 'OPEN' &&
          (!closedAisleId || bin.aisleId !== closedAisleId) &&
          isNodeReachable(bin.accessNodeId),
      );
      const key = `${stop.skuId}\0${stop.binId}`;
      const remainingQty = (binStockByKey.get(key) ?? 0) - (reserved.get(key) ?? 0);
      if (binOk && bin && remainingQty >= stop.quantity) {
        reserved.set(key, (reserved.get(key) ?? 0) + stop.quantity);
      } else {
        needsReassign.push(stop);
      }
    }

    for (const stop of needsReassign) {
      const candidate = openRows.find(({ row, bin: candBin }) => {
        if (row.skuId !== stop.skuId) return false;
        if (closedAisleId && candBin.aisleId === closedAisleId) return false;
        const usedQty = reserved.get(`${row.skuId}\0${row.binId}`) ?? 0;
        return row.quantity - usedQty >= stop.quantity;
      });
      if (candidate) {
        reserved.set(
          `${stop.skuId}\0${candidate.bin.id}`,
          (reserved.get(`${stop.skuId}\0${candidate.bin.id}`) ?? 0) + stop.quantity,
        );
        stop.binId = candidate.bin.id;
        stop.zoneId = candidate.bin.zoneId;
        stop.accessNodeId = candidate.bin.accessNodeId;
      } else {
        stop.status = 'BLOCKED';
        state.stats.blockedStopsCount += 1;
      }
    }
  }

  const stillPending = pendingStops.filter((s) => s.status === 'PENDING');
  const route = sequenceBatchRoute(
    state.layout,
    cache,
    currentNode,
    batch.originLegRemainingSegments > 0 ? batch.originNodeId : null,
    batch.originNodeId,
    stillPending.map((s) => s.accessNodeId),
  );

  let finalPathNodes = route.pathNodeIds;
  let finalSegIds = route.segmentIds;
  let finalOriginLeg = route.originLegRemainingSegments;
  if (!route.reachable) {
    finalPathNodes = [currentNode];
    finalSegIds = [];
    finalOriginLeg = 0;
    for (const s of stillPending) {
      s.status = 'BLOCKED';
      state.stats.blockedStopsCount += 1;
    }
  }

  stillPending.sort(
    (a, b) =>
      (route.visitOrder.get(a.accessNodeId) ?? 0) - (route.visitOrder.get(b.accessNodeId) ?? 0) ||
      a.binId.localeCompare(b.binId),
  );
  const reordered = [...fixedStops, ...pendingStops.filter((s) => s.status !== 'PENDING'), ...stillPending];
  reordered.forEach((s, idx) => {
    s.stopIndex = idx;
  });

  batch.stops = reordered;
  batch.plannedPathNodeIds = finalPathNodes;
  batch.plannedSegmentIds = finalSegIds;
  batch.segmentIndex = 0;
  batch.segmentProgressMeters = 0;
  batch.originLegRemainingSegments = finalOriginLeg;
  const keepService =
    currentNode === prevNode &&
    prevServiceRemaining > 0 &&
    finalOriginLeg === 0 &&
    stillPending.some((s) => s.accessNodeId === currentNode);
  batch.serviceRemainingSec = keepService ? prevServiceRemaining : 0;
  batch.currentSegmentReserved = false;

  worker.plannedPathNodeIds = finalPathNodes;
  worker.waitingSecRemaining = 0;
  state.stats.rerouteCount += 1;

  const rerouteTrace: DecisionTrace = {
    ruleChecksPassed: ['AISLE_CLOSURE_REROUTE', 'CAPACITY_INVARIANT_PRESERVED'],
    ruleChecksFailed: [],
    reason: closedAisleId
      ? `Rerouted ${worker.id} around closed aisle ${closedAisleId} (${stillPending.length} pending stop(s)).`
      : `Rerouted ${worker.id} across open segments (${stillPending.length} pending stop(s)).`,
    timestampSec: state.tickSec,
  };
  worker.lastTrace = rerouteTrace;
  pushTrace(state, 'aisle_closure', rerouteTrace.reason, rerouteTrace, worker.id);
}

function advanceWorkers(
  state: PipelineSimState,
  reservations: SegmentReservationTable,
  cache: PathCache,
  segmentById: ReadonlyMap<string, GraphSegment>,
  skuById: ReadonlyMap<string, SKU>,
  binById: ReadonlyMap<string, RackBin>,
  syncTraces: boolean,
): void {
  for (const worker of state.workers) {
    const batch = worker.activeBatch;
    if (!batch) continue;

    if (
      batch.serviceRemainingSec === 0 &&
      batch.originLegRemainingSegments === 0 &&
      batch.segmentProgressMeters === 0
    ) {
      const stopCountHere = batch.stops.filter(
        (s) => s.status === 'PENDING' && s.accessNodeId === worker.currentNodeId,
      ).length;
      if (stopCountHere > 0) {
        batch.serviceRemainingSec = Math.min(
          6,
          Math.max(1, state.config.serviceSecondsPerStop + Math.max(0, stopCountHere - 1)),
        ) + batch.stops.filter(s => s.status === 'PENDING' && s.accessNodeId === worker.currentNodeId).reduce((sum,s) => sum + handlingSeconds(state.layout.bins.find(b => b.id === s.binId)!), 0);
        continue;
      }
    }

    if (batch.serviceRemainingSec > 0) {
      batch.serviceRemainingSec = Math.max(0, batch.serviceRemainingSec - DT_SEC);
      if (batch.serviceRemainingSec > 0) continue;

      const nodeId = worker.currentNodeId;
      for (const stop of batch.stops) {
        if (stop.status !== 'PENDING' || stop.accessNodeId !== nodeId) continue;
        if (batch.kind === 'putaway') {
          state.stock = applyStockDeltaInPlace(state.stock, stop.skuId, stop.binId, stop.quantity);
          state.stats.completedPutawayUnits += stop.quantity;
        } else {
          const currentQty = state.stock.find(
            (row) => row.skuId === stop.skuId && row.binId === stop.binId,
          )?.quantity ?? 0;
          const pickQty = Math.min(currentQty, stop.quantity);
          if (pickQty > 0) {
            state.stock = applyStockDeltaInPlace(state.stock, stop.skuId, stop.binId, -pickQty);
          }
          state.stats.completedPickUnits += pickQty;
        }
        stop.status = 'CONFIRMED';
        stop.confirmedAt = formatSimTime(state.tickSec);
      }
    }

    if (batch.segmentIndex >= batch.plannedSegmentIds.length) {
      completeWorkerBatch(state, worker, reservations, cache, syncTraces);
      continue;
    }

    if (worker.waitingSecRemaining > 0) {
      const waitTick = Math.min(worker.waitingSecRemaining, DT_SEC);
      worker.waitingSecRemaining = Math.max(0, worker.waitingSecRemaining - DT_SEC);
      state.stats.totalWaitSec += waitTick;
      batch.waitSeconds += waitTick;
      continue;
    }

    const fromNodeId = batch.plannedPathNodeIds[batch.segmentIndex];
    const toNodeId = batch.plannedPathNodeIds[batch.segmentIndex + 1];
    const segmentId = batch.plannedSegmentIds[batch.segmentIndex];
    const segment = segmentById.get(segmentId);

    if (!segment || !fromNodeId || !toNodeId) {
      batch.segmentIndex = batch.plannedSegmentIds.length;
      completeWorkerBatch(state, worker, reservations, cache, syncTraces);
      continue;
    }

    if (segment.status === 'CLOSED') {
      rerouteSingleBatchWorker(
        state,
        worker,
        reservations,
        cache,
        skuById,
        binById,
        segment.aisleId,
      );
      continue;
    }

    if (batch.segmentProgressMeters === 0 && !batch.currentSegmentReserved) {
      if (segment.isSharedCrossing) state.stats.crossingEntries += 1;

      const decision = evaluateSegmentEntry({
        layout: state.layout,
        segmentId: segment.id,
        fromNodeId,
        toNodeId,
        agentId: worker.id,
        timestampSec: state.tickSec,
        reservations,
        workerSpeedMps: state.config.workerSpeedMps,
      });
      worker.lastTrace = decision.trace;

      if (decision.action === 'REPLAN' && decision.replanRoute?.reachable) {
        if (segment.isSharedCrossing) state.stats.conflictEntries += 1;
        const tailNodes = batch.plannedPathNodeIds.slice(batch.segmentIndex + 2);
        const tailSegments = batch.plannedSegmentIds.slice(batch.segmentIndex + 1);
        const segDelta = decision.replanRoute.segmentIds.length - 1;
        if (batch.originLegRemainingSegments > 0) {
          batch.originLegRemainingSegments += segDelta;
        }
        batch.plannedPathNodeIds = [...decision.replanRoute.pathNodeIds, ...tailNodes];
        batch.plannedSegmentIds = [...decision.replanRoute.segmentIds, ...tailSegments];
        batch.segmentIndex = 0;
        batch.segmentProgressMeters = 0;
        batch.currentSegmentReserved = Boolean(decision.reservation);
        worker.plannedPathNodeIds = batch.plannedPathNodeIds;
        if (syncTraces) {
          pushTrace(state, 'routing', decision.trace.reason, decision.trace, worker.id);
        }
        if (decision.waitSeconds > 0) {
          const waitWholeSec = Math.max(1, Math.ceil(decision.waitSeconds));
          worker.waitingSecRemaining = Math.max(0, waitWholeSec - DT_SEC);
          state.stats.totalWaitSec += DT_SEC;
          batch.waitSeconds += DT_SEC;
          continue;
        }
      } else if (decision.action === 'WAIT') {
        if (segment.isSharedCrossing) state.stats.conflictEntries += 1;
        const waitWholeSec = Math.max(1, Math.ceil(decision.waitSeconds));
        worker.waitingSecRemaining = Math.max(0, waitWholeSec - DT_SEC);
        batch.currentSegmentReserved = Boolean(decision.reservation);
        state.stats.totalWaitSec += DT_SEC;
        batch.waitSeconds += DT_SEC;
        if (syncTraces) {
          pushTrace(state, 'routing', decision.trace.reason, decision.trace, worker.id);
        }
        continue;
      } else if (decision.action === 'BLOCKED') {
        rerouteSingleBatchWorker(
          state,
          worker,
          reservations,
          cache,
          skuById,
          binById,
          segment.aisleId,
        );
        continue;
      } else {
        batch.currentSegmentReserved = true;
      }
    }

    const activeSeg = segmentById.get(batch.plannedSegmentIds[batch.segmentIndex]);
    const activeToNodeId = batch.plannedPathNodeIds[batch.segmentIndex + 1];
    if (!activeSeg || !activeToNodeId) {
      batch.segmentIndex = batch.plannedSegmentIds.length;
      completeWorkerBatch(state, worker, reservations, cache, syncTraces);
      continue;
    }

    batch.segmentProgressMeters += state.config.workerSpeedMps * DT_SEC;
    if (batch.segmentProgressMeters >= activeSeg.lengthMeters) {
      worker.currentNodeId = activeToNodeId;
      batch.segmentIndex += 1;
      batch.segmentProgressMeters = 0;
      batch.currentSegmentReserved = false;
      batch.tripMeters += activeSeg.lengthMeters;

      if (batch.kind === 'putaway') {
        state.stats.totalPutawayMeters += activeSeg.lengthMeters;
      } else {
        state.stats.totalPickMeters += activeSeg.lengthMeters;
      }

      if (batch.originLegRemainingSegments > 0) {
        batch.originLegRemainingSegments -= 1;
      }

      const readyToServiceHere =
        batch.originLegRemainingSegments === 0 &&
        batch.stops.some((s) => s.status === 'PENDING' && s.accessNodeId === activeToNodeId);

      if (readyToServiceHere) {
        const stopCountHere = batch.stops.filter(
          (s) => s.status === 'PENDING' && s.accessNodeId === activeToNodeId,
        ).length;
        batch.serviceRemainingSec = Math.min(
          6,
          Math.max(1, state.config.serviceSecondsPerStop + Math.max(0, stopCountHere - 1)),
        ) + batch.stops.filter(s => s.status === 'PENDING' && s.accessNodeId === activeToNodeId).reduce((sum,s) => sum + handlingSeconds(state.layout.bins.find(b => b.id === s.binId)!), 0);
      } else if (batch.segmentIndex >= batch.plannedSegmentIds.length) {
        completeWorkerBatch(state, worker, reservations, cache, syncTraces);
      }
    }
  }
}

function updateSummaryStats(state: PipelineSimState): void {
  const completed = state.stats.completedOrders;
  state.stats.unfinishedOrders = Math.max(0, state.customerOrders.length - state.finishedOrdersCount);
  state.stats.meanOrderCompletionSec = completed > 0
    ? Number((state.totalOrderCompletionSumSec / completed).toFixed(2))
    : 0;
  state.stats.aisleWaitingPerOrderSec = completed > 0
    ? Number((state.stats.totalWaitSec / completed).toFixed(2))
    : 0;
  state.stats.totalPutawayMeters = Number(state.stats.totalPutawayMeters.toFixed(2));
  state.stats.totalPickMeters = Number(state.stats.totalPickMeters.toFixed(2));
}

function checkPipelineDone(state: PipelineSimState): boolean {
  if (state.tickSec >= state.maxTicksSec) return true;
  if (state.scannedCount < state.targetPackages) return false;
  if (state.completedCartsCount < state.queuedCarts.length) return false;
  if (state.finishedOrdersCount < state.targetOrders) return false;
  for (const zone of ZONES) {
    if (state.zoneCarts[zone].items.length > 0) return false;
  }
  for (const worker of state.workers) {
    if (worker.activeBatch !== null) return false;
  }
  return true;
}

interface PipelineLookupTables {
  cache: PathCache;
  segmentById: Map<string, GraphSegment>;
  skuById: Map<string, SKU>;
  binById: Map<string, RackBin>;
}

function buildLookupTables(state: PipelineSimState): PipelineLookupTables {
  return {
    cache: makePathCache(state.layout),
    segmentById: new Map(state.layout.segments.map((s) => [s.id, s])),
    skuById: new Map(state.skus.map((s) => [s.id, s])),
    binById: new Map(state.layout.bins.map((b) => [b.id, b])),
  };
}

function stepPipelineInPlace(
  state: PipelineSimState,
  reservations: SegmentReservationTable,
  lookups: PipelineLookupTables,
  syncPerStepState: boolean,
): void {
  if (state.done) return;

  state.tickSec += DT_SEC;
  reservations.pruneBefore(state.tickSec);

  if (!matchesTopologySnapshot(state.layout, lookups.cache.snapshot)) {
    ensurePathCache(state.layout, lookups.cache);
    lookups.segmentById = new Map(state.layout.segments.map((s) => [s.id, s]));
    lookups.binById = new Map(state.layout.bins.map((b) => [b.id, b]));
  }

  processConveyorScans(state, lookups.skuById, lookups.binById, !syncPerStepState);
  maybeSpawnCustomerOrder(state, lookups.cache);
  dispatchFreeWorkers(state, lookups.cache, lookups.skuById, lookups.binById);
  advanceWorkers(
    state,
    reservations,
    lookups.cache,
    lookups.segmentById,
    lookups.skuById,
    lookups.binById,
    syncPerStepState,
  );
  if (syncPerStepState) {
    updateSummaryStats(state);
  }
  state.done = checkPipelineDone(state);

  if (syncPerStepState) {
    state.machines = computeMachineStates(state.layout, state.tickSec);
    state.reservations = reservations.getAll();
  }
}

function clonePipelineState(state: PipelineSimState): PipelineSimState {
  return {
    ...state,
    layout: cloneLayout(state.layout),
    stock: state.stock.map((row) => ({ ...row })),
    weights: Object.fromEntries(
      Object.entries(state.weights).map(([skuId, w]) => [skuId, { ...w }]),
    ),
    zoneCarts: {
      Z1: { ...state.zoneCarts.Z1, items: state.zoneCarts.Z1.items.map((i) => ({ ...i })) },
      Z2: { ...state.zoneCarts.Z2, items: state.zoneCarts.Z2.items.map((i) => ({ ...i })) },
      Z3: { ...state.zoneCarts.Z3, items: state.zoneCarts.Z3.items.map((i) => ({ ...i })) },
    },
    queuedCarts: state.queuedCarts.map((c) => ({
      ...c,
      items: c.items.map((i) => ({ ...i })),
    })),
    customerOrders: state.customerOrders.map((o) => ({
      ...o,
      lines: o.lines.map((l) => ({ ...l })),
    })),
    workers: state.workers.map((w) => ({
      ...w,
      plannedPathNodeIds: [...w.plannedPathNodeIds],
      activeBatch: w.activeBatch
        ? {
            ...w.activeBatch,
            stops: w.activeBatch.stops.map((s) => ({ ...s })),
            plannedPathNodeIds: [...w.activeBatch.plannedPathNodeIds],
            plannedSegmentIds: [...w.activeBatch.plannedSegmentIds],
          }
        : null,
    })),
    machines: state.machines.map((m) => ({ ...m })),
    reservations: state.reservations.map((r) => ({ ...r })),
    traces: state.traces.map((t) => ({
      ...t,
      trace: {
        ...t.trace,
        ruleChecksPassed: [...t.trace.ruleChecksPassed],
        ruleChecksFailed: [...t.trace.ruleChecksFailed],
      },
    })),
    lastAuditResult: state.lastAuditResult ? { ...state.lastAuditResult } : null,
    stats: { ...state.stats },
    nextCartNumberByZone: { ...state.nextCartNumberByZone },
  };
}

export function createPipelineSimulation(options: PipelineSimOptions = {}): PipelineSimState {
  const seed = options.seed ?? 42;
  const packageCount = clampInt(options.packageCount ?? 500, 1, 2000);
  const cartCapacity = clampInt(options.cartCapacity ?? 25, 1, 500);
  const workerCount = clampInt(options.workerCount ?? 4, 1, 12);
  const machineCount = clampInt(options.machineCount ?? 1, 0, 2);
  const mode: PipelineMode = options.mode ?? 'zone_lane_batched';
  const maxTicksSec = clampInt(
    options.maxTicksSec ?? Math.max(14400, packageCount * 80),
    10,
    100000,
  );
  const scansPerTick = clampInt(options.scansPerTick ?? 2, 1, 20);
  const workerSpeedMps = positive(options.workerSpeedMps ?? DEFAULT_WORKER_SPEED_MPS, DEFAULT_WORKER_SPEED_MPS);
  const serviceSecondsPerStop = clampInt(options.serviceSecondsPerStop ?? 2, 1, 30);
  const epsilon = Math.max(0, Math.min(1, options.epsilon ?? 0.05));

  const layout = buildPipelineLayout(options.layout, machineCount);
  const skus = createSyntheticSKUs(80, seed);
  const weights = createInitialWeights(skus);
  const incomingPackages = buildIncomingPackages(skus, packageCount, seed);
  const receivingId = stationNodeId(layout, 'receiving');
  const manifestId = `MAN-DARAZ-${seed}`;

  const workers: PipelineWorkerState[] = Array.from({ length: workerCount }, (_, index) => ({
    id: `W${index + 1}`,
    label: `W${index + 1}`,
    available: true,
    currentNodeId: receivingId,
    plannedPathNodeIds: [receivingId],
    waitingSecRemaining: 0,
    activeBatch: null,
  }));

  const targetOrders = Math.max(2, Math.min(35, Math.round(packageCount / 15)));

  return {
    tickSec: 0,
    maxTicksSec,
    done: false,
    mode,
    config: {
      seed,
      packageCount,
      cartCapacity,
      workerCount,
      machineCount,
      mode,
      maxTicksSec,
      scansPerTick,
      workerSpeedMps,
      serviceSecondsPerStop,
      epsilon,
    },
    layout,
    skus,
    stock: [],
    weights,
    manifestId,
    scannedCount: 0,
    targetPackages: packageCount,
    incomingPackages,
    lastScanDirective: null,
    zoneCarts: {
      Z1: createEmptyZoneCart(manifestId, 'Z1', 1),
      Z2: createEmptyZoneCart(manifestId, 'Z2', 1),
      Z3: createEmptyZoneCart(manifestId, 'Z3', 1),
    },
    queuedCarts: [],
    completedCartsCount: 0,
    customerOrders: [],
    workers,
    machines: computeMachineStates(layout, 0),
    reservations: [],
    traces: [],
    lastAuditResult: null,
    stats: {
      totalPutawayTrips: 0,
      totalPutawayMeters: 0,
      completedOrders: 0,
      totalOrdersGenerated: 0,
      unfinishedOrders: 0,
      meanOrderCompletionSec: 0,
      aisleWaitingPerOrderSec: 0,
      totalPickMeters: 0,
      totalWaitSec: 0,
      crossingEntries: 0,
      conflictEntries: 0,
      rerouteCount: 0,
      blockedStopsCount: 0,
      completedPutawayUnits: 0,
      completedPickUnits: 0,
    },
    rngSeed: seed,
    targetOrders,
    nextQueueSeq: 0,
    nextOrderSeq: 0,
    nextCartNumberByZone: { Z1: 1, Z2: 1, Z3: 1 },
    nextTaskSeq: 0,
    nextStopSeq: 0,
    nextTraceSeq: 0,
    totalOrderCompletionSumSec: 0,
    nextOrderCheckTickSec: 30,
    firstReadyCartIdx: 0,
    firstPendingOrderIdx: 0,
    finishedOrdersCount: 0,
  };
}

export function stepPipelineSimulation(inputState: PipelineSimState): PipelineSimState {
  if (inputState.done) return inputState;
  const next = clonePipelineState(inputState);
  const reservations = new SegmentReservationTable(next.layout);
  for (const res of next.reservations) {
    reservations.reserve(res);
  }
  const lookups = buildLookupTables(next);
  stepPipelineInPlace(next, reservations, lookups, true);
  return next;
}

export function runPipelineSimulation(options: PipelineSimOptions = {}): PipelineSimState {
  const state = createPipelineSimulation(options);
  const reservations = new SegmentReservationTable(state.layout);
  const lookups = buildLookupTables(state);

  while (!state.done && state.tickSec < state.maxTicksSec) {
    stepPipelineInPlace(state, reservations, lookups, false);
  }
  updateSummaryStats(state);
  state.machines = computeMachineStates(state.layout, state.tickSec);
  state.reservations = reservations.getAll();
  return state;
}

export function togglePipelineAisle(
  inputState: PipelineSimState,
  aisleId: string,
): PipelineSimState {
  const next = clonePipelineState(inputState);
  next.layout = toggleAisleStatus(next.layout, aisleId);
  const isClosed = next.layout.segments.some(
    (seg) => seg.aisleId === aisleId && seg.status === 'CLOSED',
  );

  const reservations = new SegmentReservationTable(next.layout);
  for (const res of next.reservations) reservations.reserve(res);
  const lookups = buildLookupTables(next);
  const receivingId = stationNodeId(next.layout, 'receiving');

  if (!isClosed) {
    const reopenTrace: DecisionTrace = {
      ruleChecksPassed: ['AISLE_REOPENED'],
      ruleChecksFailed: [],
      reason: `Aisle ${aisleId} reopened for conveyor placement and picking.`,
      timestampSec: next.tickSec,
    };
    pushTrace(next, 'aisle_closure', reopenTrace.reason, reopenTrace);
    next.reservations = reservations.getAll();
    return next;
  }

  // Reassign staged cart items destined for the closed aisle while preserving bin capacity invariants.
  const pendingInbound = computePendingInboundByBin(next);
  const affectedItems: Array<{ zone: ZoneId; item: SortCartItem }> = [];
  for (const zone of ZONES) {
    for (const item of next.zoneCarts[zone].items) {
      const bin = lookups.binById.get(item.targetBinId);
      if (bin && bin.aisleId === aisleId) {
        pendingInbound.set(
          item.targetBinId,
          Math.max(0, (pendingInbound.get(item.targetBinId) ?? 0) - item.quantity),
        );
        affectedItems.push({ zone, item });
      }
    }
  }
  for (const cart of next.queuedCarts) {
    if (cart.status !== 'READY') continue;
    for (const item of cart.items) {
      const bin = lookups.binById.get(item.targetBinId);
      if (bin && bin.aisleId === aisleId) {
        pendingInbound.set(
          item.targetBinId,
          Math.max(0, (pendingInbound.get(item.targetBinId) ?? 0) - item.quantity),
        );
        affectedItems.push({ zone: cart.zoneId, item });
      }
    }
  }

  const effectiveStock = buildEffectivePlacementStock(next.stock, pendingInbound);
  for (const { item } of affectedItems) {
    const sku = lookups.skuById.get(item.skuId);
    if (!sku) continue;
    const alt = recommendPlacement(sku, next.layout.bins, next.weights, {
      layout: next.layout,
      stock: effectiveStock,
      quantity: item.quantity,
      epsilon: 0,
      timestampSec: next.tickSec,
      skipTraces: true,
    });
    if (alt.recommendation && Number.isFinite(getCachedDistance(next.layout, lookups.cache, receivingId, lookups.binById.get(alt.recommendation.binId)?.accessNodeId ?? ''))) {
      item.targetBinId = alt.recommendation.binId;
      effectiveStock.push({
        skuId: '__PENDING_INBOUND__',
        binId: alt.recommendation.binId,
        quantity: item.quantity,
        confirmed: false,
      });
    }
  }

  let reroutedAnyWorker = false;
  for (const worker of next.workers) {
    if (!worker.activeBatch) continue;
    const remainingSegHasClosed = worker.activeBatch.plannedSegmentIds
      .slice(worker.activeBatch.segmentIndex)
      .some((segId) => lookups.segmentById.get(segId)?.status === 'CLOSED');
    const pendingStopInClosedAisle = worker.activeBatch.stops.some(
      (s) => s.status === 'PENDING' && lookups.binById.get(s.binId)?.aisleId === aisleId,
    );
    if (remainingSegHasClosed || pendingStopInClosedAisle) {
      reroutedAnyWorker = true;
      rerouteSingleBatchWorker(
        next,
        worker,
        reservations,
        lookups.cache,
        lookups.skuById,
        lookups.binById,
        aisleId,
      );
    }
  }

  if (!reroutedAnyWorker) {
    const closeTrace: DecisionTrace = {
      ruleChecksPassed: ['AISLE_CLOSURE_REROUTE'],
      ruleChecksFailed: [],
      reason: `Aisle ${aisleId} closed; future scans and routes exclude ${aisleId}.`,
      timestampSec: next.tickSec,
    };
    pushTrace(next, 'aisle_closure', closeTrace.reason, closeTrace);
  }

  next.reservations = reservations.getAll();
  return next;
}

export function runPipelineSpotAudit(inputState: PipelineSimState): PipelineSimState {
  const next = clonePipelineState(inputState);
  const auditSeed = next.rngSeed + next.tickSec * 31 + 777;
  const result = next.stock.length > 0
    ? simulateSpotAudit(next.stock, auditSeed)
    : { before: 100, after: 100, auditedBins: 0 };

  next.lastAuditResult = {
    before: Number(result.before.toFixed(1)),
    after: Number(result.after.toFixed(1)),
    auditedBins: result.auditedBins,
    tickSec: next.tickSec,
  };

  const trace: DecisionTrace = {
    ruleChecksPassed: ['SEEDED_50PCT_AUDIT', 'STOCK_RECORDS_VERIFIED'],
    ruleChecksFailed: [],
    reason: `Audited ${result.auditedBins} bin(s): accuracy ${result.before.toFixed(1)}% before, ${result.after.toFixed(1)}% after.`,
    timestampSec: next.tickSec,
  };
  pushTrace(next, 'audit', `50% Spot Audit: ${trace.reason}`, trace);
  return next;
}

export function getPipelineWorkerWorldPosition(
  state: PipelineSimState,
  worker: PipelineWorkerState,
): { x: number; y: number } {
  const currentNode = state.layout.nodes.find((n) => n.id === worker.currentNodeId);
  const batch = worker.activeBatch;
  if (!batch || batch.segmentIndex >= batch.plannedSegmentIds.length) {
    return currentNode ? { x: currentNode.x, y: currentNode.y } : { x: 60, y: 420 };
  }
  const seg = state.layout.segments.find((s) => s.id === batch.plannedSegmentIds[batch.segmentIndex]);
  const from = state.layout.nodes.find((n) => n.id === batch.plannedPathNodeIds[batch.segmentIndex]);
  const to = state.layout.nodes.find((n) => n.id === batch.plannedPathNodeIds[batch.segmentIndex + 1]);
  if (!seg || !from || !to || seg.lengthMeters <= 0) {
    return currentNode ? { x: currentNode.x, y: currentNode.y } : { x: 60, y: 420 };
  }
  const t = Math.max(0, Math.min(1, batch.segmentProgressMeters / seg.lengthMeters));
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
  };
}
