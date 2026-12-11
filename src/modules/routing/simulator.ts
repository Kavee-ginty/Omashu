import { handlingSeconds } from '../layout/shelves';
import { createInitialWeights, createRng, createSyntheticSKUs } from '../../data/defaultWarehouse';
import type {
  ConfirmationEvent,
  DecisionTrace,
  GraphSegment,
  MachineAgentState,
  MachinePath,
  MyceliumWeights,
  Order,
  PickTask,
  PolicyId,
  RackBin,
  ScenarioId,
  SeedMetrics,
  SKU,
  SimState,
  StockRecord,
  WarehouseLayout,
  WorkerAgentState,
  ZoneId,
} from '../../types';
import { buildBaselinePickRoute, chooseBaselinePlacement, type BaselinePolicy } from '../evaluation/baselines';
import { applyStockDelta, fitsSizeEnvelope } from '../inventory';
import { toggleAisleStatus } from '../layout';
import { recommendPlacement, updateMyceliumWeights, type CompletedPickObservation, type DemandHoliday } from '../storage';
import {
  DEFAULT_WORKER_SPEED_MPS,
  evaluateSegmentEntry,
  getMachineClearanceWindows,
  getMaxMachineClearanceEnd,
  SegmentReservationTable,
} from './coordinator';
import { findShortestDistance, findShortestPath, sequencePickStops } from './pathfinder';

export interface SimulationConfig {
  seed?: number;
  policy?: PolicyId;
  scenario?: ScenarioId;
  workerCount?: number;
  machineCount?: number;
  skuCount?: number;
  freezeWeights?: boolean;
  epsilon?: number;
  waveCount?: number;
  ordersPerWave?: number;
  travelServiceMultiplier?: number;
  machineHeadwayMultiplier?: number;
  demandConcentration?: 'low' | 'normal' | 'high';
  workerSpeedMps?: number;
  serviceSecondsPerStop?: number;
  dtSec?: number;
  closureTickSec?: number;
  maxTicksSec?: number;
  baselineChampion?: BaselinePolicy;
  holidayEvents?: readonly DemandHoliday[];
  planningDate?: string;
}

export interface NormalizedSimConfig {
  seed: number;
  policy: PolicyId;
  scenario: ScenarioId;
  workerCount: number;
  machineCount: number;
  skuCount: number;
  freezeWeights: boolean;
  epsilon: number;
  waveCount?: number;
  ordersPerWave: number;
  travelServiceMultiplier: number;
  machineHeadwayMultiplier: number;
  demandConcentration: 'low' | 'normal' | 'high';
  workerSpeedMps: number;
  serviceSecondsPerStop: number;
  dtSec: number;
  closureTickSec: number;
  maxTicksSec: number;
  baselineChampion: BaselinePolicy;
  holidayEvents: readonly DemandHoliday[];
  planningDate: string;
}

export interface WaveSummary {
  wave: number;
  completedOrders: number;
  meanCompletionSec: number;
  meanWaitSec: number;
  handlingPersonMin: number;
  conflictsPer100: number;
}

interface WorkerRuntime {
  orderId?: string;
  taskIds: string[];
  stopTaskQueues: Record<string, string[]>;
  plannedPathNodeIds: string[];
  plannedSegmentIds: string[];
  segmentIndex: number;
  segmentProgressMeters: number;
  serviceRemainingSec: number;
  currentSegmentReserved: boolean;
}

interface SimStats {
  completedOrderDurationsSec: number[];
  totalWaitSec: number;
  totalWorkerActiveSec: number;
  putawayHandlingMin: number;
  crossingEntries: number;
  conflictEntries: number;
  conflictWaitSec: number;
  waveOrderStartIdx: number;
  waveWaitStartSec: number;
  waveActiveStartSec: number;
  wavePutawayStartMin: number;
  waveCrossingStart: number;
  waveConflictStart: number;
}

export interface SimulationEngine {
  config: NormalizedSimConfig;
  layout: WarehouseLayout;
  skus: SKU[];
  stock: StockRecord[];
  orders: Order[];
  state: SimState;
  workerRuntime: Record<string, WorkerRuntime>;
  stats: SimStats;
  waveSummaries: WaveSummary[];
  stepCounter: number;
  done: boolean;
}

export interface SimulationResult {
  engine: SimulationEngine;
  metrics: SeedMetrics;
  waveSummaries: WaveSummary[];
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function positive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function usesAdaptiveStorage(policy: PolicyId): boolean {
  return policy === 'adaptive_storage_only' || policy === 'coupled_omashu' || policy === 'coupled_frozen_weights';
}

function usesAdaptiveRetrieval(policy: PolicyId): boolean {
  return policy === 'adaptive_retrieval_only' || policy === 'coupled_omashu' || policy === 'coupled_frozen_weights';
}

function cloneLayout(layout: WarehouseLayout): WarehouseLayout {
  return {
    ...layout,
    zones: [...layout.zones],
    nodes: layout.nodes.map((node) => ({ ...node })),
    segments: layout.segments.map((seg) => ({ ...seg })),
    bins: layout.bins.map((bin) => ({ ...bin })),
    machines: layout.machines.map((machine) => ({ ...machine, segmentIds: [...machine.segmentIds] })),
  };
}

function buildSimLayout(base: WarehouseLayout, machineCount: number, headwayMult: number): WarehouseLayout {
  const layout = cloneLayout(base);
  layout.machines = layout.machines.slice(0, machineCount).map((machine) => ({
    ...machine,
    cycleSeconds: Math.max(8, Number((machine.cycleSeconds * headwayMult).toFixed(2))),
  }));

  if (machineCount >= 2 && layout.machines.length < 2) {
    const topSegments = layout.segments.filter((seg) => !seg.aisleId && seg.id.startsWith('SEG_TOP_'));
    for (const seg of topSegments) seg.isSharedCrossing = true;
    if (topSegments.length > 0) {
      layout.machines.push({
        id: 'M2',
        name: 'Line-Following Tugger M2',
        segmentIds: topSegments.map((seg) => seg.id),
        cycleSeconds: Math.max(8, Number((36 * headwayMult).toFixed(2))),
        clearanceBufferSeconds: 4,
      });
    }
  }
  return layout;
}

function createSimulationSKUs(count: number, seed: number, concentration: 'low' | 'normal' | 'high', surge: boolean): SKU[] {
  const base = createSyntheticSKUs(count, seed);
  return base.map((sku) => {
    let demand = sku.expectedDemand;
    if (concentration === 'high' || surge) {
      demand = sku.abcClass === 'A' ? Math.min(1, demand * 1.2) : sku.abcClass === 'C' ? demand * 0.65 : demand;
    } else if (concentration === 'low') {
      demand = 0.35 + (demand - 0.35) * 0.4;
    }
    return { ...sku, expectedDemand: Number(Math.max(0.05, Math.min(1, demand)).toFixed(2)) };
  });
}

function applyStockDeltaInPlace(records: StockRecord[], skuId: string, binId: string, delta: number): StockRecord[] {
  if (delta === 0) return records;
  const idx = records.findIndex((record) => record.skuId === skuId && record.binId === binId);
  const quantity = (records[idx]?.quantity ?? 0) + delta;
  if (quantity < 0 || !Number.isSafeInteger(quantity)) return applyStockDelta(records, skuId, binId, delta);
  if (idx === -1 && delta > 0) {
    records.push({ skuId, binId, quantity: delta, confirmed: true });
    return records;
  }
  if (quantity === 0) {
    records.splice(idx, 1);
  } else {
    records[idx].quantity = quantity;
    records[idx].confirmed = true;
  }
  return records;
}

function buildSegmentPenalties(
  layout: WarehouseLayout,
  reservations: SegmentReservationTable,
  tickSec: number,
  segmentById?: Map<string, GraphSegment>,
): Map<string, number> {
  const penalties = new Map<string, number>();
  const raw = reservations.getRawReservations();
  for (let i = 0; i < raw.length; i++) {
    const res = raw[i];
    if (res.endSec > tickSec) {
      penalties.set(res.segmentId, (penalties.get(res.segmentId) ?? 0) + 2);
    }
  }
  const machineWindows = getMachineClearanceWindows(layout, tickSec, tickSec + 6);
  for (let i = 0; i < machineWindows.length; i++) {
    const win = machineWindows[i];
    const seg = segmentById
      ? segmentById.get(win.segmentId)
      : layout.segments.find((s) => s.id === win.segmentId);
    if (seg && seg.status === 'OPEN') {
      penalties.set(win.segmentId, (penalties.get(win.segmentId) ?? 0) + 3);
    }
  }
  return penalties;
}

function sequenceAdaptiveStops(
  layout: WarehouseLayout,
  startNodeId: string,
  stopNodeIds: readonly string[],
  tickSec: number,
  segmentPenalties: Map<string, number>,
): { pathNodeIds: string[]; segmentIds: string[]; trace: DecisionTrace; feasible: boolean } {
  const unvisited = [...new Set(stopNodeIds)];
  const pathNodeIds = [startNodeId];
  const segmentIds: string[] = [];
  let current = startNodeId;
  let totalMeters = 0;

  while (unvisited.length > 0) {
    let bestIdx = -1;
    let bestRoute: ReturnType<typeof findShortestPath> | null = null;
    for (let i = 0; i < unvisited.length; i++) {
      const candidate = findShortestPath(layout, current, unvisited[i], tickSec, { segmentPenalties });
      if (candidate.reachable && (!bestRoute || candidate.totalMeters < bestRoute.totalMeters)) {
        bestIdx = i;
        bestRoute = candidate;
      }
    }
    if (bestIdx === -1 || !bestRoute) {
      return {
        pathNodeIds: [startNodeId],
        segmentIds: [],
        trace: {
          ruleChecksPassed: [],
          ruleChecksFailed: ['ALL_STOPS_REACHABLE'],
          reason: `Stop ${unvisited[0]} is unreachable from ${current}.`,
          timestampSec: tickSec,
        },
        feasible: false,
      };
    }
    pathNodeIds.push(...bestRoute.pathNodeIds.slice(1));
    segmentIds.push(...bestRoute.segmentIds);
    totalMeters += bestRoute.totalMeters;
    current = unvisited[bestIdx];
    unvisited.splice(bestIdx, 1);
  }

  const back = findShortestPath(layout, current, 'DISPATCH', tickSec, { segmentPenalties });
  if (!back.reachable) {
    return { pathNodeIds: [startNodeId], segmentIds: [], trace: back.trace, feasible: false };
  }
  pathNodeIds.push(...back.pathNodeIds.slice(1));
  segmentIds.push(...back.segmentIds);
  totalMeters += back.totalMeters;

  return {
    pathNodeIds,
    segmentIds,
    trace: {
      ruleChecksPassed: ['NEAREST_NEIGHBOUR_SEQUENCE', 'ALL_STOPS_REACHABLE', 'CONGESTION_AWARE_DIJKSTRA'],
      ruleChecksFailed: [],
      reason: `Congestion-aware route (${totalMeters}m) avoiding busy crossings.`,
      timestampSec: tickSec,
    },
    feasible: true,
  };
}

function createSimulationStock(skus: readonly SKU[], layout: WarehouseLayout, seed: number): StockRecord[] {
  const rng = createRng(seed + 101);
  const occupied = new Map<string, number>();
  const stock: StockRecord[] = [];
  const openBins = layout.bins.filter((bin) => bin.status === 'OPEN');

  for (let i = 0; i < skus.length; i++) {
    const sku = skus[i];
    // Legacy pre-optimization slotting leaves Z3 partially occupied (~60%) with slow/mixed items, pushing many A/B items to Z1/Z2.
    const fitting = openBins.filter((bin) => fitsSizeEnvelope(sku, bin) && (occupied.get(bin.id) ?? 0) + 20 <= bin.maxCapacityUnits);
    if (fitting.length === 0) continue;
    const z3Pool = fitting.filter((bin) => bin.zoneId === 'Z3' && (occupied.get(bin.id) ?? 0) < 72);
    const legacyPool = fitting.filter((bin) => bin.zoneId !== 'Z3');
    const useZ3 = sku.abcClass === 'C' && z3Pool.length > 0 && rng() < 0.7;
    const pool = useZ3 ? z3Pool : (legacyPool.length > 0 ? legacyPool : fitting);
    const chosen = pool[(i + Math.floor(rng() * pool.length)) % pool.length];
    const quantity = useZ3 ? 22 : 8 + Math.floor(rng() * 5);
    occupied.set(chosen.id, (occupied.get(chosen.id) ?? 0) + quantity);
    stock.push({ skuId: sku.id, binId: chosen.id, quantity, confirmed: true });

    // Seed secondary backup stock if stocked in A3 or if Class A so single-aisle closures stay recoverable.
    if (sku.abcClass === 'A' || chosen.aisleId === 'A3') {
      const backup = fitting.find((bin) => bin.aisleId !== chosen.aisleId && bin.aisleId !== 'A3' && bin.zoneId !== 'Z3' && (occupied.get(bin.id) ?? 0) + 14 <= bin.maxCapacityUnits);
      if (backup) {
        occupied.set(backup.id, (occupied.get(backup.id) ?? 0) + 12);
        stock.push({ skuId: sku.id, binId: backup.id, quantity: 12, confirmed: true });
      }
    }
  }
  return stock;
}

function computeZonePressure(layout: WarehouseLayout, tasks: readonly PickTask[]): Partial<Record<ZoneId, number>> {
  const counts: Record<ZoneId, number> = { Z1: 0, Z2: 0, Z3: 0 };
  for (const task of tasks) {
    if (task.status === 'IN_PROGRESS' || task.status === 'WAITING') {
      counts[task.zoneId] += 1;
    }
  }
  const maxCount = Math.max(1, counts.Z1, counts.Z2, counts.Z3, layout.bins.length ? 0 : 1);
  return {
    Z1: counts.Z1 / maxCount,
    Z2: counts.Z2 / maxCount,
    Z3: counts.Z3 / maxCount,
  };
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

function findSegmentBetween(
  layout: WarehouseLayout,
  fromNodeId: string,
  toNodeId: string,
): GraphSegment | undefined {
  return layout.segments.find(
    (seg) => seg.status === 'OPEN' && ((seg.from === fromNodeId && seg.to === toNodeId) || (seg.to === fromNodeId && seg.from === toNodeId)),
  );
}

function segmentIdsForPath(layout: WarehouseLayout, pathNodeIds: readonly string[]): string[] {
  const ids: string[] = [];
  for (let i = 0; i < pathNodeIds.length - 1; i++) {
    const seg = findSegmentBetween(layout, pathNodeIds[i], pathNodeIds[i + 1]);
    if (seg) ids.push(seg.id);
  }
  return ids;
}

function spawnWaveOrdersAndPutaways(
  config: NormalizedSimConfig,
  layout: WarehouseLayout,
  skus: readonly SKU[],
  initialStock: StockRecord[],
  weights: MyceliumWeights,
  activeTasks: readonly PickTask[],
  wave: number,
  tickSec: number,
  existingOrderCount: number,
  existingTaskCount: number,
): {
  orders: Order[];
  tasks: PickTask[];
  stock: StockRecord[];
  putawayHandlingMin: number;
  events: ConfirmationEvent[];
} {
  const rng = createRng(config.seed + wave * 997);
  let stock = initialStock.map((row) => ({ ...row }));
  const events: ConfirmationEvent[] = [];
  let putawayHandlingMin = 0;

  const binById = new Map<string, RackBin>();
  const dispatchDistByBinId = new Map<string, number>();
  for (let i = 0; i < layout.bins.length; i++) {
    const bin = layout.bins[i];
    binById.set(bin.id, bin);
    if (bin.status !== 'OPEN') continue;
    const dist = findShortestDistance(layout, 'DISPATCH', bin.accessNodeId);
    if (Number.isFinite(dist)) dispatchDistByBinId.set(bin.id, dist);
  }

  // Replenishment putaways from wave 2 onward receive a mixed C/B/A batch of incoming SKUs.
  if (wave > 1) {
    const zonePressure = computeZonePressure(layout, activeTasks);
    const lowSkus = skus.filter((s) => s.abcClass === 'C').slice(0, 3);
    const midSkus = skus.filter((s) => s.abcClass === 'B').slice(0, 2);
    const hotSkus = skus.filter((s) => s.abcClass === 'A').slice(0, 3);
    const incomingBatch = [...lowSkus, ...midSkus, ...hotSkus];

    for (let i = 0; i < incomingBatch.length; i++) {
      const sku = incomingBatch[i];
      const quantity = 20;
      let binId: string | null = null;
      let zoneId: ZoneId = 'Z1';

      if (usesAdaptiveStorage(config.policy)) {
        const result = recommendPlacement(sku, layout.bins, weights, {
          layout,
          stock,
          quantity,
          zonePressure,
          epsilon: config.epsilon,
          seed: config.seed + wave * 131 + i,
          timestampSec: tickSec,
          holidayEvents: config.holidayEvents,
          planningDate: config.planningDate,
          skipTraces: true,
        });
        if (result.recommendation) {
          binId = result.recommendation.binId;
          zoneId = result.recommendation.zoneId;
        }
      } else {
        const result = chooseBaselinePlacement(config.baselineChampion.storage, sku, layout.bins, {
          layout,
          stock,
          quantity,
          seed: config.seed + wave * 131 + i,
          timestampSec: tickSec,
          skipTraces: true,
        });
        if (result.recommendation) {
          binId = result.recommendation.binId;
          zoneId = binById.get(binId)?.zoneId ?? 'Z1';
        }
      }

      if (binId) {
        stock = applyStockDeltaInPlace(stock, sku.id, binId, quantity);
        const dist = dispatchDistByBinId.get(binId) ?? 25;
        putawayHandlingMin += (dist / config.workerSpeedMps) / 60 + 0.08;
        events.push({
          id: `EVT-PUT-${wave}-${i}`,
          taskId: `PUT-${wave}-${i}`,
          skuId: sku.id,
          zoneId,
          action: 'COMPLETE',
          timestampSec: tickSec,
          note: `Storing ${quantity} of ${sku.id} at ${binId}`,
        });
      }
    }

    // Relocate hot A/B SKUs from slow Z1/Z2 to Z3 only when learned score (including M(i,l)) beats staying.
    if (usesAdaptiveStorage(config.policy) && !config.freezeWeights) {
      let relocations = 0;
      const ordered = [...skus].sort((a, b) => b.expectedDemand - a.expectedDemand);
      const dispatchMaxDist = Math.max(1, ...dispatchDistByBinId.values());
      for (const sku of ordered.slice(0, 15)) {
        if (relocations >= 3) break;
        const alreadyInZ3 = stock.some((row) => row.skuId === sku.id && row.quantity >= 6 && binById.get(row.binId)?.zoneId === 'Z3');
        if (alreadyInZ3) continue;
        const sourceRow = stock.find((row) => {
          const bin = binById.get(row.binId);
          return row.skuId === sku.id && row.quantity >= 6 && bin && bin.zoneId !== 'Z3';
        });
        if (!sourceRow) continue;
        const srcBin = binById.get(sourceRow.binId);
        if (!srcBin) continue;
        const movePlan = recommendPlacement(sku, layout.bins, weights, {
          layout,
          stock,
          quantity: 6,
          fromBinId: sourceRow.binId,
          zonePressure,
          epsilon: 0,
          timestampSec: tickSec,
          holidayEvents: config.holidayEvents,
          planningDate: config.planningDate,
          skipTraces: true,
        });
        const dest = movePlan.recommendation;
        const srcDist = dispatchDistByBinId.get(srcBin.id) ?? dispatchMaxDist;
        const stayScore = (weights[sku.id]?.[srcBin.zoneId] ?? 0.5) - 0.35 * sku.expectedDemand * (srcDist / dispatchMaxDist);
        if (dest && dest.zoneId === 'Z3' && dest.score > stayScore) {
          stock = applyStockDeltaInPlace(applyStockDeltaInPlace(stock, sku.id, sourceRow.binId, -6), sku.id, dest.binId, 6);
          const dstBin = binById.get(dest.binId);
          const moveDist = dstBin ? findShortestDistance(layout, srcBin.accessNodeId, dstBin.accessNodeId) : Infinity;
          putawayHandlingMin += (Number.isFinite(moveDist) ? (moveDist / config.workerSpeedMps) / 60 : 0.25) + 0.05;
          relocations += 1;
        }
      }
    }
  }

  const pickableStock = stock.filter((row) => row.quantity > 0 && dispatchDistByBinId.has(row.binId));
  const bestBinBySku = new Map<string, StockRecord>();
  for (const row of pickableStock) {
    const prev = bestBinBySku.get(row.skuId);
    const dist = dispatchDistByBinId.get(row.binId) ?? Infinity;
    const prevDist = prev ? (dispatchDistByBinId.get(prev.binId) ?? Infinity) : Infinity;
    if (!prev || dist < prevDist) bestBinBySku.set(row.skuId, row);
  }

  const weightedPool: StockRecord[] = [];
  const skuMap = new Map(skus.map((s) => [s.id, s]));
  for (const row of bestBinBySku.values()) {
    const sku = skuMap.get(row.skuId);
    const weight = Math.max(1, Math.round(((sku?.expectedDemand ?? 0.3) ** 3) * 40));
    for (let k = 0; k < weight; k++) weightedPool.push(row);
  }

  const orderCount = Math.max(1, Math.round(config.ordersPerWave * (config.scenario === 'seasonal_surge' ? 1.3 : 1)));
  const orders: Order[] = [];
  const tasks: PickTask[] = [];
  let taskNum = existingTaskCount;

  for (let o = 0; o < orderCount; o++) {
    if (weightedPool.length === 0) break;
    const orderId = `ORD-${String(existingOrderCount + o + 1).padStart(4, '0')}`;
    const lineCount = 2 + Math.floor(rng() * 2);
    const chosenBins = new Set<string>();
    const lines: Order['lines'] = [];

    for (let l = 0; l < lineCount; l++) {
      const candidate = weightedPool[Math.floor(rng() * weightedPool.length)];
      if (!candidate) continue;
      // Avoid creating duplicate tasks on the exact same bin within one order.
      if (chosenBins.has(`${candidate.skuId}:${candidate.binId}`)) continue;
      chosenBins.add(`${candidate.skuId}:${candidate.binId}`);
      const bin = binById.get(candidate.binId);
      if (!bin) continue;

      const qty = Math.min(candidate.quantity, 1 + Math.floor(rng() * 3));
      lines.push({ skuId: candidate.skuId, quantity: qty });
      taskNum += 1;
      tasks.push({
        id: `TSK-${String(taskNum).padStart(4, '0')}`,
        orderId,
        skuId: candidate.skuId,
        binId: bin.id,
        zoneId: bin.zoneId,
        quantity: qty,
        status: 'PENDING',
        waitSeconds: 0,
      });
    }

    if (lines.length > 0) {
      orders.push({
        id: orderId,
        wave,
        lines,
        urgency: Number(rng().toFixed(2)),
        createdAtSec: tickSec + o * 8,
      });
    }
  }

  return { orders, tasks, stock, putawayHandlingMin, events };
}

function planOrderRoute(
  layout: WarehouseLayout,
  startNodeId: string,
  orderTasks: readonly PickTask[],
  policy: PolicyId,
  baselineRouting: BaselinePolicy['routing'],
  tickSec: number,
  segmentPenalties?: Map<string, number>,
): {
  pathNodeIds: string[];
  segmentIds: string[];
  stopTaskQueues: Record<string, string[]>;
  trace: DecisionTrace;
  feasible: boolean;
} {
  const bins = orderTasks
    .map((task) => ({ task, bin: layout.bins.find((b) => b.id === task.binId) }))
    .filter((pair): pair is { task: PickTask; bin: RackBin } => Boolean(pair.bin));

  const stopTaskQueues: Record<string, string[]> = {};
  for (const { task, bin } of bins) {
    stopTaskQueues[bin.accessNodeId] = [...(stopTaskQueues[bin.accessNodeId] ?? []), task.id];
  }

  if (bins.length === 0) {
    return {
      pathNodeIds: [startNodeId],
      segmentIds: [],
      stopTaskQueues: {},
      trace: {
        ruleChecksPassed: [],
        ruleChecksFailed: ['BIN_EXISTS'],
        reason: 'No valid pick bins for order.',
        timestampSec: tickSec,
      },
      feasible: false,
    };
  }

  if (usesAdaptiveRetrieval(policy)) {
    const stopNodes = [...new Set(bins.map(({ bin }) => bin.accessNodeId))];
    if (segmentPenalties && segmentPenalties.size > 0) {
      const seq = sequenceAdaptiveStops(layout, startNodeId, stopNodes, tickSec, segmentPenalties);
      return { ...seq, stopTaskQueues };
    }
    const seq = sequencePickStops(layout, startNodeId, stopNodes, 'DISPATCH', tickSec);
    if (seq.unreachableStops.length > 0 || !seq.returnRoute?.reachable) {
      return {
        pathNodeIds: [startNodeId],
        segmentIds: [],
        stopTaskQueues,
        trace: seq.trace,
        feasible: false,
      };
    }
    const pathNodeIds = [startNodeId];
    for (const leg of seq.legs) pathNodeIds.push(...leg.route.pathNodeIds.slice(1));
    pathNodeIds.push(...seq.returnRoute.pathNodeIds.slice(1));
    return {
      pathNodeIds,
      segmentIds: segmentIdsForPath(layout, pathNodeIds),
      stopTaskQueues,
      trace: seq.trace,
      feasible: true,
    };
  }

  const pickBins = bins.map(({ bin }) => bin);
  const route = buildBaselinePickRoute(baselineRouting, layout, pickBins, {
    startNodeId,
    timestampSec: tickSec,
  });
  return {
    pathNodeIds: route.reachable ? route.pathNodeIds : [startNodeId],
    segmentIds: route.reachable ? route.segments.map((s) => s.id) : [],
    stopTaskQueues,
    trace: route.trace,
    feasible: route.reachable,
  };
}

function replanRemainingRoute(
  layout: WarehouseLayout,
  currentNodeId: string,
  remainingStopNodeIds: readonly string[],
  policy: PolicyId,
  baselineRouting: BaselinePolicy['routing'],
  tickSec: number,
): { pathNodeIds: string[]; segmentIds: string[]; trace: DecisionTrace; feasible: boolean } {
  const uniqueStops = [...new Set(remainingStopNodeIds)];
  if (uniqueStops.length === 0) {
    const back = findShortestPath(layout, currentNodeId, 'DISPATCH', tickSec);
    return {
      pathNodeIds: back.reachable ? back.pathNodeIds : [currentNodeId],
      segmentIds: back.reachable ? back.segmentIds : [],
      trace: back.trace,
      feasible: back.reachable,
    };
  }
  if (usesAdaptiveRetrieval(policy)) {
    const seq = sequencePickStops(layout, currentNodeId, uniqueStops, 'DISPATCH', tickSec);
    if (seq.unreachableStops.length > 0 || !seq.returnRoute?.reachable) {
      return { pathNodeIds: [currentNodeId], segmentIds: [], trace: seq.trace, feasible: false };
    }
    const pathNodeIds = [currentNodeId];
    for (const leg of seq.legs) pathNodeIds.push(...leg.route.pathNodeIds.slice(1));
    pathNodeIds.push(...seq.returnRoute.pathNodeIds.slice(1));
    return {
      pathNodeIds,
      segmentIds: segmentIdsForPath(layout, pathNodeIds),
      trace: seq.trace,
      feasible: true,
    };
  }

  const stopBins = uniqueStops
    .map((nodeId) => layout.bins.find((b) => b.accessNodeId === nodeId && b.status === 'OPEN'))
    .filter((bin): bin is RackBin => Boolean(bin));
  // Baseline S-shape/Return requires starting from a cross-aisle node; step to the nearest aisle exit first if inside an aisle.
  const currentNodeObj = layout.nodes.find((n) => n.id === currentNodeId);
  let crossStart = currentNodeId;
  let exitPath: string[] = [];
  let exitSegs: string[] = [];
  if (currentNodeObj?.kind === 'rack_access' && currentNodeObj.label) {
    const botNode = `BOT_${currentNodeObj.label}`;
    const topNode = `TOP_${currentNodeObj.label}`;
    const toBot = findSegmentBetween(layout, currentNodeId, botNode);
    const toTop = findSegmentBetween(layout, currentNodeId, topNode);
    const exitSeg = toBot ?? toTop;
    if (exitSeg) {
      crossStart = exitSeg.from === currentNodeId ? exitSeg.to : exitSeg.from;
      exitPath = [currentNodeId, crossStart];
      exitSegs = [exitSeg.id];
    }
  }
  const route = buildBaselinePickRoute(baselineRouting, layout, stopBins, {
    startNodeId: crossStart,
    timestampSec: tickSec,
  });
  return {
    pathNodeIds: route.reachable ? [...(exitPath.length ? exitPath.slice(0, -1) : []), ...route.pathNodeIds] : [currentNodeId],
    segmentIds: route.reachable ? [...exitSegs, ...route.segments.map((s) => s.id)] : [],
    trace: route.trace,
    feasible: route.reachable,
  };
}

function applyBaselineSegmentCheck(
  layout: WarehouseLayout,
  reservations: SegmentReservationTable,
  segment: GraphSegment,
  fromNodeId: string,
  toNodeId: string,
  agentId: string,
  tickSec: number,
  speedMps: number,
): { action: 'PROCEED' | 'WAIT' | 'BLOCKED'; waitSeconds: number; trace: DecisionTrace } {
  if (segment.status === 'CLOSED') {
    return {
      action: 'BLOCKED',
      waitSeconds: 0,
      trace: {
        ruleChecksPassed: [],
        ruleChecksFailed: ['SEGMENT_OPEN'],
        reason: `Baseline path blocked at closed segment ${segment.id}.`,
        timestampSec: tickSec,
      },
    };
  }
  const direction = segment.from === fromNodeId && segment.to === toNodeId ? 'FORWARD' : 'REVERSE';
  const duration = segment.lengthMeters / speedMps;
  const candidate = {
    segmentId: segment.id,
    agentId,
    startSec: tickSec,
    endSec: tickSec + duration,
    direction,
  } as const;
  const workerEnd = reservations.getMaxConflictEnd(candidate, segment.isSharedCrossing);
  const machineEnd = getMaxMachineClearanceEnd(layout, segment.id, candidate.startSec, candidate.endSec);

  if (workerEnd === -Infinity && machineEnd === -Infinity) {
    reservations.reserve(candidate);
    return {
      action: 'PROCEED',
      waitSeconds: 0,
      trace: {
        ruleChecksPassed: ['SEGMENT_OPEN', 'WORKER_RESERVATION_CLEAR', 'MACHINE_CLEARANCE_CLEAR'],
        ruleChecksFailed: [],
        reason: `Baseline route proceeding through ${segment.id}.`,
        timestampSec: tickSec,
      },
    };
  }

  let resumeAt = tickSec + 1;
  if (workerEnd > resumeAt) resumeAt = workerEnd;
  if (machineEnd > resumeAt) resumeAt = machineEnd;
  const waitSeconds = Math.max(1, Math.ceil(resumeAt - tickSec));
  return {
    action: 'WAIT',
    waitSeconds,
    trace: {
      ruleChecksPassed: ['SEGMENT_OPEN'],
      ruleChecksFailed: [
        ...(workerEnd > -Infinity ? ['WORKER_RESERVATION_CLEAR'] : []),
        ...(machineEnd > -Infinity ? ['MACHINE_CLEARANCE_CLEAR'] : []),
      ],
      reason: `Baseline route waiting ${waitSeconds}s at ${segment.id} for crossing clearance.`,
      timestampSec: tickSec,
    },
  };
}

export function createSimulation(baseLayout: WarehouseLayout, rawConfig: SimulationConfig = {}): SimulationEngine {
  const seed = rawConfig.seed ?? 42;
  const policy: PolicyId = rawConfig.policy ?? 'coupled_omashu';
  const scenario: ScenarioId = rawConfig.scenario ?? 'normal';
  const travelServiceMultiplier = positive(rawConfig.travelServiceMultiplier ?? 1, 1);
  const machineHeadwayMultiplier = positive(rawConfig.machineHeadwayMultiplier ?? 1, 1);
  const config: NormalizedSimConfig = {
    seed,
    policy,
    scenario,
    workerCount: clampInt(rawConfig.workerCount ?? 4, 4, 6),
    machineCount: clampInt(rawConfig.machineCount ?? 1, 1, 2),
    skuCount: clampInt(rawConfig.skuCount ?? 60, 50, 100),
    freezeWeights: policy === 'coupled_frozen_weights' ? true : (rawConfig.freezeWeights ?? false),
    epsilon: Math.max(0, Math.min(1, rawConfig.epsilon ?? 0.05)),
    waveCount: rawConfig.waveCount,
    ordersPerWave: clampInt(rawConfig.ordersPerWave ?? 5, 1, 20),
    travelServiceMultiplier,
    machineHeadwayMultiplier,
    demandConcentration: rawConfig.demandConcentration ?? 'normal',
    workerSpeedMps: positive(rawConfig.workerSpeedMps ?? DEFAULT_WORKER_SPEED_MPS, DEFAULT_WORKER_SPEED_MPS) / travelServiceMultiplier,
    serviceSecondsPerStop: positive(rawConfig.serviceSecondsPerStop ?? 4, 4) * travelServiceMultiplier,
    dtSec: positive(rawConfig.dtSec ?? 1, 1),
    closureTickSec: Math.max(1, rawConfig.closureTickSec ?? 30),
    maxTicksSec: Math.max(10, rawConfig.maxTicksSec ?? 3600),
    baselineChampion: rawConfig.baselineChampion ?? { storage: 'abc', routing: 'return' },
    holidayEvents: rawConfig.holidayEvents ?? (scenario === 'seasonal_surge'
      ? [
          { id: 'surge-festive', name: 'Festive Peak', date: '2026-12-25', seasonTag: 'festive', multiplier: 1.3, source: 'calendar_api' },
          { id: 'surge-year-end', name: 'Year-End Peak', date: '2026-12-25', seasonTag: 'year_end', multiplier: 1.3, source: 'calendar_api' },
        ]
      : []),
    planningDate: rawConfig.planningDate ?? '2026-12-08',
  };

  const layout = buildSimLayout(baseLayout, config.machineCount, config.machineHeadwayMultiplier);
  const skus = createSimulationSKUs(config.skuCount, seed, config.demandConcentration, scenario === 'seasonal_surge');
  const initialStock = createSimulationStock(skus, layout, seed);
  const weights = createInitialWeights(skus);

  const workers: WorkerAgentState[] = Array.from({ length: config.workerCount }, (_, index) => ({
    id: `W${index + 1}`,
    label: `W${index + 1}`,
    available: true,
    currentNodeId: 'DISPATCH',
    plannedPathNodeIds: ['DISPATCH'],
    waitingSecRemaining: 0,
  }));

  const workerRuntime: Record<string, WorkerRuntime> = {};
  for (const worker of workers) {
    workerRuntime[worker.id] = {
      taskIds: [],
      stopTaskQueues: {},
      plannedPathNodeIds: ['DISPATCH'],
      plannedSegmentIds: [],
      segmentIndex: 0,
      segmentProgressMeters: 0,
      serviceRemainingSec: 0,
      currentSegmentReserved: false,
    };
  }

  const waveOne = spawnWaveOrdersAndPutaways(config, layout, skus, initialStock, weights, [], 1, 0, 0, 0);

  return {
    config,
    layout,
    skus,
    stock: waveOne.stock,
    orders: waveOne.orders,
    state: {
      tickSec: 0,
      wave: 1,
      isRunning: false,
      freezeWeights: config.freezeWeights,
      demandSurgeMultiplier: scenario === 'seasonal_surge' ? 1.3 : 1,
      workers,
      machines: computeMachineStates(layout, 0),
      tasks: waveOne.tasks,
      reservations: [],
      events: waveOne.events,
      weights,
    },
    workerRuntime,
    stats: {
      completedOrderDurationsSec: [],
      totalWaitSec: 0,
      totalWorkerActiveSec: 0,
      putawayHandlingMin: waveOne.putawayHandlingMin,
      crossingEntries: 0,
      conflictEntries: 0,
      conflictWaitSec: 0,
      waveOrderStartIdx: 0,
      waveWaitStartSec: 0,
      waveActiveStartSec: 0,
      wavePutawayStartMin: 0,
      waveCrossingStart: 0,
      waveConflictStart: 0,
    },
    waveSummaries: [],
    stepCounter: 0,
    done: false,
  };
}

function cloneRuntime(runtime: Record<string, WorkerRuntime>): Record<string, WorkerRuntime> {
  const copy: Record<string, WorkerRuntime> = {};
  for (const [id, entry] of Object.entries(runtime)) {
    const stopQueues: Record<string, string[]> = {};
    for (const [nodeId, taskIds] of Object.entries(entry.stopTaskQueues)) {
      stopQueues[nodeId] = [...taskIds];
    }
    copy[id] = {
      ...entry,
      taskIds: [...entry.taskIds],
      stopTaskQueues: stopQueues,
      plannedPathNodeIds: [...entry.plannedPathNodeIds],
      plannedSegmentIds: [...entry.plannedSegmentIds],
    };
  }
  return copy;
}

function findAlternateStockBin(
  layout: WarehouseLayout,
  stock: readonly StockRecord[],
  skuId: string,
  excludeBinId: string,
  quantity: number,
  fromNodeId: string,
): RackBin | undefined {
  for (const row of stock) {
    if (row.skuId !== skuId || row.quantity < quantity || row.binId === excludeBinId) continue;
    const bin = layout.bins.find((b) => b.id === row.binId);
    if (bin && bin.status === 'OPEN' && findShortestPath(layout, fromNodeId, bin.accessNodeId).reachable) {
      return bin;
    }
  }
  return undefined;
}

function finishWorkerOrder(
  worker: WorkerAgentState,
  rt: WorkerRuntime,
  orders: readonly Order[],
  reservations: SegmentReservationTable,
  stats: SimStats,
  tickSec: number,
): void {
  const order = orders.find((o) => o.id === rt.orderId);
  if (order) stats.completedOrderDurationsSec.push(Math.max(1, tickSec - order.createdAtSec));
  reservations.releaseAgent(worker.id);
  rt.orderId = undefined;
  rt.taskIds = [];
  rt.stopTaskQueues = {};
  rt.plannedPathNodeIds = [worker.currentNodeId];
  rt.plannedSegmentIds = [];
  rt.segmentIndex = 0;
  rt.segmentProgressMeters = 0;
  rt.currentSegmentReserved = false;
  worker.activeTaskId = undefined;
  worker.plannedPathNodeIds = [worker.currentNodeId];
  worker.waitingSecRemaining = 0;
}

export function toggleSimulationAisle(engine: SimulationEngine, aisleId: string): SimulationEngine {
  const layout = toggleAisleStatus(engine.layout, aisleId);
  const workerRuntime = cloneRuntime(engine.workerRuntime);
  const tasks = engine.state.tasks.map((task) => ({ ...task }));
  let stock = engine.stock.map((row) => ({ ...row }));
  const events = [...engine.state.events];

  const workers = engine.state.workers.map((worker) => {
    const rt = workerRuntime[worker.id];
    if (!rt.orderId || rt.plannedPathNodeIds.length <= 1) return { ...worker };

    const remainingPathHasClosed = rt.plannedSegmentIds
      .slice(rt.segmentIndex)
      .some((segId) => layout.segments.find((seg) => seg.id === segId)?.status === 'CLOSED');

    if (!remainingPathHasClosed) return { ...worker };

    let currentNode = rt.plannedPathNodeIds[rt.segmentIndex] ?? worker.currentNodeId;
    if (currentNode === `MID_${aisleId}`) {
      const botId = `BOT_${aisleId}`;
      currentNode = layout.nodes.some((n) => n.id === botId) ? botId : 'DISPATCH';
    }
    const remainingStops = Object.entries(rt.stopTaskQueues)
      .filter(([, ids]) => ids.length > 0)
      .map(([nodeId]) => nodeId);

    const replanned = replanRemainingRoute(
      layout,
      currentNode,
      remainingStops,
      engine.config.policy,
      engine.config.baselineChampion.routing,
      engine.state.tickSec,
    );

    if (replanned.feasible) {
      rt.plannedPathNodeIds = replanned.pathNodeIds;
      rt.plannedSegmentIds = replanned.segmentIds;
      rt.segmentIndex = 0;
      rt.segmentProgressMeters = 0;
      rt.currentSegmentReserved = false;
      return {
        ...worker,
        currentNodeId: currentNode,
        plannedPathNodeIds: replanned.pathNodeIds,
        lastTrace: replanned.trace,
      };
    }

    // Reassign closed-aisle task to an open bin holding the same SKU when available; otherwise mark infeasible.
    const nextTaskIds: string[] = [];
    for (const taskId of rt.taskIds) {
      const task = tasks.find((t) => t.id === taskId);
      if (!task || task.status === 'COMPLETED') continue;
      const altBin = findAlternateStockBin(layout, stock, task.skuId, task.binId, task.quantity, currentNode);
      if (altBin) {
        const oldBin = layout.bins.find((b) => b.id === task.binId);
        if (oldBin && rt.stopTaskQueues[oldBin.accessNodeId]) {
          rt.stopTaskQueues[oldBin.accessNodeId] = rt.stopTaskQueues[oldBin.accessNodeId].filter((id) => id !== task.id);
        }
        task.binId = altBin.id;
        task.zoneId = altBin.zoneId;
        rt.stopTaskQueues[altBin.accessNodeId] = [...(rt.stopTaskQueues[altBin.accessNodeId] ?? []), task.id];
        nextTaskIds.push(task.id);
      } else {
        task.status = 'INFEASIBLE';
        task.trace = replanned.trace;
        events.push({
          id: `EVT-INF-${engine.state.tickSec}-${task.id}`,
          taskId: task.id,
          skuId: task.skuId,
          zoneId: task.zoneId,
          action: 'EXCEPTION',
          timestampSec: engine.state.tickSec,
          note: `Aisle ${aisleId} closed with no alternate bin for ${task.skuId}`,
        });
      }
    }
    rt.taskIds = nextTaskIds;
    const updatedStops = Object.entries(rt.stopTaskQueues)
      .filter(([, ids]) => ids.length > 0)
      .map(([nodeId]) => nodeId);
    const retryPlan = replanRemainingRoute(
      layout,
      currentNode,
      updatedStops,
      engine.config.policy,
      engine.config.baselineChampion.routing,
      engine.state.tickSec,
    );
    rt.plannedPathNodeIds = retryPlan.feasible ? retryPlan.pathNodeIds : [currentNode];
    rt.plannedSegmentIds = retryPlan.feasible ? retryPlan.segmentIds : [];
    rt.segmentIndex = 0;
    rt.segmentProgressMeters = 0;
    rt.currentSegmentReserved = false;

    return {
      ...worker,
      currentNodeId: currentNode,
      plannedPathNodeIds: rt.plannedPathNodeIds,
      lastTrace: retryPlan.trace,
    };
  });

  // Also ensure any still-pending tasks avoid the newly closed aisle if an alternate bin exists.
  for (const task of tasks) {
    if (task.status !== 'PENDING') continue;
    const bin = layout.bins.find((b) => b.id === task.binId);
    if (bin && findShortestPath(layout, 'DISPATCH', bin.accessNodeId).reachable) continue;
    const candidateBin = findAlternateStockBin(layout, stock, task.skuId, task.binId, task.quantity, 'DISPATCH');
    if (candidateBin) {
      task.binId = candidateBin.id;
      task.zoneId = candidateBin.zoneId;
    }
  }

  return {
    ...engine,
    layout,
    stock,
    workerRuntime,
    state: {
      ...engine.state,
      workers,
      tasks,
      events,
    },
  };
}

function cloneEngineForStep(engine: SimulationEngine): SimulationEngine {
  return {
    ...engine,
    stock: engine.stock.map((row) => ({ ...row })),
    orders: [...engine.orders],
    workerRuntime: cloneRuntime(engine.workerRuntime),
    stats: {
      ...engine.stats,
      completedOrderDurationsSec: [...engine.stats.completedOrderDurationsSec],
    },
    waveSummaries: [...engine.waveSummaries],
    state: {
      ...engine.state,
      workers: engine.state.workers.map((w) => ({ ...w })),
      tasks: engine.state.tasks.map((t) => ({ ...t })),
      reservations: engine.state.reservations.map((r) => ({ ...r })),
      events: [...engine.state.events],
    },
  };
}

interface FastLookupCache {
  layoutRef: WarehouseLayout;
  segmentById: Map<string, GraphSegment>;
  binById: Map<string, RackBin>;
  tasksLength: number;
  taskById: Map<string, PickTask>;
  tasksByOrderId: Map<string, PickTask[]>;
  tasksByWave: Map<number, PickTask[]>;
  orderWaveById: Map<string, number>;
  firstPendingOrderIdx: number;
}

function buildFastCache(engine: SimulationEngine): FastLookupCache {
  const taskById = new Map<string, PickTask>();
  const tasksByOrderId = new Map<string, PickTask[]>();
  const tasksByWave = new Map<number, PickTask[]>();
  const orderWaveById = new Map<string, number>();
  for (const order of engine.orders) orderWaveById.set(order.id, order.wave);
  for (const t of engine.state.tasks) {
    taskById.set(t.id, t);
    let list = tasksByOrderId.get(t.orderId);
    if (!list) {
      list = [];
      tasksByOrderId.set(t.orderId, list);
    }
    list.push(t);
    const waveNum = orderWaveById.get(t.orderId);
    if (waveNum !== undefined) {
      let wList = tasksByWave.get(waveNum);
      if (!wList) {
        wList = [];
        tasksByWave.set(waveNum, wList);
      }
      wList.push(t);
    }
  }
  return {
    layoutRef: engine.layout,
    segmentById: new Map(engine.layout.segments.map((seg) => [seg.id, seg])),
    binById: new Map(engine.layout.bins.map((bin) => [bin.id, bin])),
    tasksLength: engine.state.tasks.length,
    taskById,
    tasksByOrderId,
    tasksByWave,
    orderWaveById,
    firstPendingOrderIdx: 0,
  };
}

function stepSimulationInPlace(
  engine: SimulationEngine,
  reservations: SegmentReservationTable,
  syncPerStepState: boolean,
  fastCache?: FastLookupCache,
): SimulationEngine {
  if (engine.done) return engine;

  const tickSec = engine.state.tickSec + engine.config.dtSec;

  if (
    engine.config.scenario === 'aisle_closure_crossing' &&
    engine.state.tickSec < engine.config.closureTickSec &&
    tickSec >= engine.config.closureTickSec &&
    engine.layout.segments.some((seg) => seg.aisleId === 'A3' && seg.status === 'OPEN')
  ) {
    const toggled = toggleSimulationAisle(engine, 'A3');
    engine.layout = toggled.layout;
    engine.stock = toggled.stock;
    engine.workerRuntime = toggled.workerRuntime;
    engine.state.workers = toggled.state.workers;
    engine.state.tasks = toggled.state.tasks;
    engine.state.events = toggled.state.events;
    const prevReservations = reservations.getAll();
    reservations = new SegmentReservationTable(engine.layout);
    for (const res of prevReservations) reservations.reserve(res);
    if (fastCache) {
      Object.assign(fastCache, buildFastCache(engine));
    }
  }

  const layout = engine.layout;
  reservations.pruneBefore(tickSec);

  const cache = fastCache && fastCache.layoutRef === layout && fastCache.tasksLength === engine.state.tasks.length
    ? fastCache
    : buildFastCache(engine);
  const { segmentById, binById, taskById, tasksByOrderId, tasksByWave } = cache;
  const tasks = engine.state.tasks;

  const workerRuntime = engine.workerRuntime;
  const orders = engine.orders;
  let stock = engine.stock;
  const events = engine.state.events;
  const stats = engine.stats;
  const workers = engine.state.workers;

  // 1. Assign idle workers to the next unassigned order in the current wave.
  if (cache.firstPendingOrderIdx < orders.length) {
    for (let wi = 0; wi < workers.length; wi++) {
      const worker = workers[wi];
      const rt = workerRuntime[worker.id];
      if (!worker.available || rt.orderId) continue;

    let nextOrder: Order | undefined;
    let orderTasks: PickTask[] = [];
    for (let oi = cache.firstPendingOrderIdx; oi < orders.length; oi++) {
      const order = orders[oi];
      const oTasks = tasksByOrderId.get(order.id) ?? [];
      let hasUnassigned = false;
      let hasPending = false;
      for (let ti = 0; ti < oTasks.length; ti++) {
        const t = oTasks[ti];
        if (t.status === 'PENDING') {
          hasPending = true;
          if (!t.assignedWorkerId) {
            hasUnassigned = true;
            break;
          }
        }
      }
      if (!hasPending && oi === cache.firstPendingOrderIdx) {
        cache.firstPendingOrderIdx = oi + 1;
      }
      if (order.createdAtSec <= tickSec && hasUnassigned) {
        nextOrder = order;
        orderTasks = oTasks.filter((t) => t.status === 'PENDING');
        break;
      }
    }
    if (!nextOrder) continue;

    const penalties = usesAdaptiveRetrieval(engine.config.policy)
      ? buildSegmentPenalties(layout, reservations, tickSec, segmentById)
      : undefined;
    const plan = planOrderRoute(
      layout,
      worker.currentNodeId,
      orderTasks,
      engine.config.policy,
      engine.config.baselineChampion.routing,
      tickSec,
      penalties,
    );

    if (!plan.feasible) {
      for (const t of orderTasks) {
        t.status = 'INFEASIBLE';
        t.trace = plan.trace;
      }
      worker.lastTrace = plan.trace;
      continue;
    }

    for (const t of orderTasks) {
      t.assignedWorkerId = worker.id;
      t.status = 'IN_PROGRESS';
      t.startedAtSec = tickSec;
      t.trace = plan.trace;
      events.push({
        id: `EVT-START-${tickSec}-${t.id}`,
        taskId: t.id,
        skuId: t.skuId,
        zoneId: t.zoneId,
        action: 'START',
        timestampSec: tickSec,
      });
    }

    rt.orderId = nextOrder.id;
    rt.taskIds = orderTasks.map((t) => t.id);
    rt.stopTaskQueues = plan.stopTaskQueues;
    rt.plannedPathNodeIds = plan.pathNodeIds;
    rt.plannedSegmentIds = plan.segmentIds;
    rt.segmentIndex = 0;
    rt.segmentProgressMeters = 0;
    rt.serviceRemainingSec = 0;
    rt.currentSegmentReserved = false;

    worker.activeTaskId = orderTasks[0]?.id;
    worker.plannedPathNodeIds = plan.pathNodeIds;
    worker.lastTrace = plan.trace;
    }
  }

  // 2. Advance active workers along planned segments or shelf picking service.
  for (let wi = 0; wi < workers.length; wi++) {
    const worker = workers[wi];
    const rt = workerRuntime[worker.id];
    if (!rt.orderId) continue;
    stats.totalWorkerActiveSec += engine.config.dtSec;

    if (rt.serviceRemainingSec > 0) {
      rt.serviceRemainingSec = Math.max(0, rt.serviceRemainingSec - engine.config.dtSec);
      if (rt.serviceRemainingSec > 0) continue;

      const arrivedNodeId = worker.currentNodeId;
      const pickedHere = rt.stopTaskQueues[arrivedNodeId] ?? [];
      for (const taskId of pickedHere) {
        const task = taskById.get(taskId);
        if (!task || task.status === 'INFEASIBLE') continue;
        task.status = 'COMPLETED';
        task.completedAtSec = tickSec;
        const available = stock.find((row) => row.skuId === task.skuId && row.binId === task.binId)?.quantity ?? 0;
        if (available >= task.quantity) {
          stock = applyStockDeltaInPlace(stock, task.skuId, task.binId, -task.quantity);
        }
        events.push({
          id: `EVT-COMP-${tickSec}-${task.id}`,
          taskId: task.id,
          skuId: task.skuId,
          zoneId: task.zoneId,
          action: 'COMPLETE',
          timestampSec: tickSec,
        });
      }
      delete rt.stopTaskQueues[arrivedNodeId];
      const nextActive = rt.taskIds.find((id) => taskById.get(id)?.status !== 'COMPLETED');
      worker.activeTaskId = nextActive;
    }

    if (rt.segmentIndex >= rt.plannedSegmentIds.length) {
      finishWorkerOrder(worker, rt, orders, reservations, stats, tickSec);
      continue;
    }

    if (worker.waitingSecRemaining > 0) {
      const waitTick = Math.min(worker.waitingSecRemaining, engine.config.dtSec);
      worker.waitingSecRemaining = Math.max(0, worker.waitingSecRemaining - engine.config.dtSec);
      stats.totalWaitSec += waitTick;
      stats.conflictWaitSec += waitTick;
      const activeTask = worker.activeTaskId ? taskById.get(worker.activeTaskId) : undefined;
      if (activeTask) activeTask.waitSeconds += waitTick;
      if (worker.waitingSecRemaining > 0) continue;
    }

    const fromNodeId = rt.plannedPathNodeIds[rt.segmentIndex];
    const toNodeId = rt.plannedPathNodeIds[rt.segmentIndex + 1];
    const segmentId = rt.plannedSegmentIds[rt.segmentIndex];
    const segment = segmentById.get(segmentId);

    if (!segment || !fromNodeId || !toNodeId) {
      rt.segmentIndex = rt.plannedSegmentIds.length;
      continue;
    }

    if (rt.segmentProgressMeters === 0 && !rt.currentSegmentReserved) {
      if (segment.isSharedCrossing) stats.crossingEntries += 1;

      if (usesAdaptiveRetrieval(engine.config.policy)) {
        const decision = evaluateSegmentEntry({
          layout,
          segmentId: segment.id,
          fromNodeId,
          toNodeId,
          agentId: worker.id,
          timestampSec: tickSec,
          reservations,
          workerSpeedMps: engine.config.workerSpeedMps,
        });
        worker.lastTrace = decision.trace;

        if (decision.action === 'REPLAN' && decision.replanRoute?.reachable) {
          if (segment.isSharedCrossing) stats.conflictEntries += 1;
          const tailNodes = rt.plannedPathNodeIds.slice(rt.segmentIndex + 2);
          const tailSegments = rt.plannedSegmentIds.slice(rt.segmentIndex + 1);
          rt.plannedPathNodeIds = [...decision.replanRoute.pathNodeIds, ...tailNodes];
          rt.plannedSegmentIds = [...decision.replanRoute.segmentIds, ...tailSegments];
          rt.segmentIndex = 0;
          rt.segmentProgressMeters = 0;
          rt.currentSegmentReserved = Boolean(decision.reservation);
          worker.plannedPathNodeIds = rt.plannedPathNodeIds;
          const activeTask = worker.activeTaskId ? taskById.get(worker.activeTaskId) : undefined;
          if (activeTask) activeTask.trace = decision.trace;
          if (decision.waitSeconds > 0) {
            const waitWholeSec = Math.ceil(decision.waitSeconds);
            worker.waitingSecRemaining = waitWholeSec;
            if (activeTask) activeTask.waitSeconds += Math.min(waitWholeSec, engine.config.dtSec);
            stats.totalWaitSec += engine.config.dtSec;
            stats.conflictWaitSec += engine.config.dtSec;
            continue;
          }
        } else if (decision.action === 'WAIT') {
          if (segment.isSharedCrossing) stats.conflictEntries += 1;
          const waitWholeSec = Math.max(1, Math.ceil(decision.waitSeconds));
          worker.waitingSecRemaining = waitWholeSec;
          rt.currentSegmentReserved = Boolean(decision.reservation);
          const activeTask = worker.activeTaskId ? taskById.get(worker.activeTaskId) : undefined;
          if (activeTask) {
            activeTask.status = 'WAITING';
            activeTask.waitSeconds += Math.min(waitWholeSec, engine.config.dtSec);
            activeTask.trace = decision.trace;
            events.push({
              id: `EVT-WAIT-${tickSec}-${activeTask.id}`,
              taskId: activeTask.id,
              skuId: activeTask.skuId,
              zoneId: activeTask.zoneId,
              action: 'WAIT',
              timestampSec: tickSec,
              note: decision.trace.reason,
            });
          }
          stats.totalWaitSec += engine.config.dtSec;
          stats.conflictWaitSec += engine.config.dtSec;
          continue;
        } else if (decision.action === 'BLOCKED') {
          const closedAisle = segment.aisleId ?? 'unknown';
          const updated = toggleSimulationAisle(engine, closedAisle);
          engine.layout = updated.layout;
          stock = updated.stock;
          engine.workerRuntime = updated.workerRuntime;
          engine.state.workers = updated.state.workers;
          engine.state.tasks = updated.state.tasks;
          engine.state.events = updated.state.events;
          if (fastCache) Object.assign(fastCache, buildFastCache(engine));
          const updatedRt = updated.workerRuntime[worker.id];
          workerRuntime[worker.id] = updatedRt;
          worker.plannedPathNodeIds = updatedRt.plannedPathNodeIds;
          worker.lastTrace = decision.trace;
          continue;
        } else {
          rt.currentSegmentReserved = true;
        }
      } else {
        const baselineCheck = applyBaselineSegmentCheck(
          layout,
          reservations,
          segment,
          fromNodeId,
          toNodeId,
          worker.id,
          tickSec,
          engine.config.workerSpeedMps,
        );
        worker.lastTrace = baselineCheck.trace;
        if (baselineCheck.action === 'WAIT') {
          if (segment.isSharedCrossing) stats.conflictEntries += 1;
          worker.waitingSecRemaining = baselineCheck.waitSeconds;
          const activeTask = worker.activeTaskId ? taskById.get(worker.activeTaskId) : undefined;
          if (activeTask) {
            activeTask.status = 'WAITING';
            activeTask.waitSeconds += engine.config.dtSec;
            activeTask.trace = baselineCheck.trace;
          }
          stats.totalWaitSec += engine.config.dtSec;
          stats.conflictWaitSec += engine.config.dtSec;
          continue;
        }
        rt.currentSegmentReserved = true;
      }
    }

    const activeSegmentId = rt.plannedSegmentIds[rt.segmentIndex];
    const activeSegment = segmentById.get(activeSegmentId);
    const activeToNodeId = rt.plannedPathNodeIds[rt.segmentIndex + 1];
    if (!activeSegment || !activeToNodeId) {
      rt.segmentIndex = rt.plannedSegmentIds.length;
      continue;
    }

    const activeTask = worker.activeTaskId ? taskById.get(worker.activeTaskId) : undefined;
    if (activeTask && activeTask.status === 'WAITING') {
      activeTask.status = 'IN_PROGRESS';
    }

    rt.segmentProgressMeters += engine.config.workerSpeedMps * engine.config.dtSec;
    if (rt.segmentProgressMeters >= activeSegment.lengthMeters) {
      worker.currentNodeId = activeToNodeId;
      rt.segmentIndex += 1;
      rt.segmentProgressMeters = 0;
      rt.currentSegmentReserved = false;

      if ((rt.stopTaskQueues[activeToNodeId]?.length ?? 0) > 0) {
        rt.serviceRemainingSec = engine.config.serviceSecondsPerStop + (rt.stopTaskQueues[activeToNodeId] ?? []).reduce((sum, id) => {
          const task = taskById.get(id), bin = task && layout.bins.find(bin => bin.id === task.binId);
          return sum + (bin ? handlingSeconds(bin) : 0);
        }, 0);
        for (const taskId of rt.stopTaskQueues[activeToNodeId]) {
          const stoppedTask = taskById.get(taskId);
          if (stoppedTask) {
            events.push({
              id: `EVT-ARR-${tickSec}-${stoppedTask.id}`,
              taskId: stoppedTask.id,
              skuId: stoppedTask.skuId,
              zoneId: stoppedTask.zoneId,
              action: 'ARRIVED',
              timestampSec: tickSec,
            });
          }
        }
      } else if (rt.segmentIndex >= rt.plannedSegmentIds.length) {
        finishWorkerOrder(worker, rt, orders, reservations, stats, tickSec);
      }
    }
  }

  // 3. Wave completion check -> Mycelium w_next update + next wave generation.
  let wave = engine.state.wave;
  let weights = engine.state.weights;
  let allOrders = orders;
  let allTasks = tasks;
  let done = false;

  let allWorkersIdle = true;
  for (let wi = 0; wi < workers.length; wi++) {
    if (workerRuntime[workers[wi].id].orderId) {
      allWorkersIdle = false;
      break;
    }
  }
  const waveTasks = allWorkersIdle ? (tasksByWave.get(wave) ?? []) : [];
  const waveFinished = allWorkersIdle && waveTasks.every((t) => t.status === 'COMPLETED' || t.status === 'INFEASIBLE');

  if (waveFinished) {
    const waveDurations = stats.completedOrderDurationsSec.slice(stats.waveOrderStartIdx);
    const waveWaitDelta = stats.totalWaitSec - stats.waveWaitStartSec;
    const waveActiveDelta = stats.totalWorkerActiveSec - stats.waveActiveStartSec;
    const wavePutawayDelta = stats.putawayHandlingMin - stats.wavePutawayStartMin;
    const waveCrossingDelta = stats.crossingEntries - stats.waveCrossingStart;
    const waveConflictDelta = stats.conflictEntries - stats.waveConflictStart;

    const meanCompletion = waveDurations.length
      ? waveDurations.reduce((sum, val) => sum + val, 0) / waveDurations.length
      : 0;
    engine.waveSummaries.push({
      wave,
      completedOrders: waveDurations.length,
      meanCompletionSec: Number(meanCompletion.toFixed(2)),
      meanWaitSec: Number((waveDurations.length ? waveWaitDelta / waveDurations.length : 0).toFixed(2)),
      handlingPersonMin: Number((waveActiveDelta / 60 + wavePutawayDelta).toFixed(2)),
      conflictsPer100: Number((waveCrossingDelta > 0 ? (waveConflictDelta / waveCrossingDelta) * 100 : 0).toFixed(2)),
    });

    stats.waveOrderStartIdx = stats.completedOrderDurationsSec.length;
    stats.waveWaitStartSec = stats.totalWaitSec;
    stats.waveActiveStartSec = stats.totalWorkerActiveSec;
    stats.wavePutawayStartMin = stats.putawayHandlingMin;
    stats.waveCrossingStart = stats.crossingEntries;
    stats.waveConflictStart = stats.conflictEntries;

    const observations: CompletedPickObservation[] = [];
    for (const t of waveTasks) {
      if (t.status !== 'COMPLETED') continue;
      const bin = binById.get(t.binId);
      const distMeters = bin ? findShortestDistance(layout, 'DISPATCH', bin.accessNodeId) : Infinity;
      const zoneTravelSec = Number.isFinite(distMeters)
        ? (2 * distMeters) / engine.config.workerSpeedMps
        : Math.max(1, (t.completedAtSec ?? tickSec) - (t.startedAtSec ?? tickSec) - t.waitSeconds);
      observations.push({
        taskId: t.id,
        skuId: t.skuId,
        zoneId: t.zoneId,
        travelSeconds: zoneTravelSec,
        waitSeconds: t.waitSeconds,
      });
    }

    if (usesAdaptiveStorage(engine.config.policy) && !engine.state.freezeWeights) {
      weights = updateMyceliumWeights(weights, observations, { freezeWeights: false, costScaleSeconds: 18 });
    }

    if (engine.config.waveCount !== undefined && wave >= engine.config.waveCount) {
      done = true;
    } else {
      wave += 1;
      const nextWave = spawnWaveOrdersAndPutaways(
        engine.config,
        layout,
        engine.skus,
        stock,
        weights,
        allTasks,
        wave,
        tickSec,
        allOrders.length,
        allTasks.length,
      );
      stock = nextWave.stock;
      allOrders = [...allOrders, ...nextWave.orders];
      allTasks = [...allTasks, ...nextWave.tasks];
      if (fastCache) {
        for (const o of nextWave.orders) fastCache.orderWaveById.set(o.id, o.wave);
        for (const t of nextWave.tasks) {
          fastCache.taskById.set(t.id, t);
          const list = fastCache.tasksByOrderId.get(t.orderId);
          if (list) list.push(t);
          else fastCache.tasksByOrderId.set(t.orderId, [t]);
          const waveNum = fastCache.orderWaveById.get(t.orderId);
          if (waveNum !== undefined) {
            const wList = fastCache.tasksByWave.get(waveNum);
            if (wList) wList.push(t);
            else fastCache.tasksByWave.set(waveNum, [t]);
          }
        }
        fastCache.tasksLength = allTasks.length;
      }
      stats.putawayHandlingMin += nextWave.putawayHandlingMin;
      events.push(...nextWave.events);
    }
  }

  // Keep binById referenced only if needed; avoid unused var warning.
  void binById;

  engine.stock = stock;
  engine.orders = allOrders;
  engine.stepCounter += 1;
  engine.done = done;
  engine.state.tickSec = tickSec;
  engine.state.wave = wave;
  engine.state.tasks = allTasks;
  if (syncPerStepState) {
    engine.state.machines = computeMachineStates(layout, tickSec);
    engine.state.reservations = reservations.getAll();
  }
  engine.state.weights = weights;
  return engine;
}

export function stepSimulation(inputEngine: SimulationEngine): SimulationEngine {
  if (inputEngine.done) return inputEngine;
  const copy = cloneEngineForStep(inputEngine);
  const reservations = new SegmentReservationTable(copy.layout);
  for (const res of copy.state.reservations) reservations.reserve(res);
  return stepSimulationInPlace(copy, reservations, true);
}

export function buildSeedMetrics(engine: SimulationEngine): SeedMetrics {
  const { completedOrderDurationsSec, totalWaitSec, totalWorkerActiveSec, putawayHandlingMin, crossingEntries, conflictEntries, conflictWaitSec } = engine.stats;
  const completedCount = completedOrderDurationsSec.length;
  const meanOrderCompletionSec = completedCount
    ? completedOrderDurationsSec.reduce((sum, val) => sum + val, 0) / completedCount
    : 0;
  const orderDone = new Map<string, { total: number; done: number }>();
  for (const t of engine.state.tasks) {
    const entry = orderDone.get(t.orderId) ?? { total: 0, done: 0 };
    entry.total += 1;
    if (t.status === 'COMPLETED') entry.done += 1;
    orderDone.set(t.orderId, entry);
  }
  let completedOrdersCount = 0;
  for (const order of engine.orders) {
    const entry = orderDone.get(order.id);
    if (entry && entry.total > 0 && entry.done === entry.total) completedOrdersCount += 1;
  }
  const unfinishedOrders = engine.orders.length - completedOrdersCount;
  const lateWave = engine.waveSummaries.at(-1);

  return {
    seed: engine.config.seed,
    policy: engine.config.policy,
    scenario: engine.config.scenario,
    meanOrderCompletionSec: Number(meanOrderCompletionSec.toFixed(2)),
    aisleWaitingPerOrderSec: Number((completedCount ? totalWaitSec / completedCount : 0).toFixed(2)),
    totalHandlingPersonMin: Number((totalWorkerActiveSec / 60 + putawayHandlingMin).toFixed(2)),
    unfinishedOrders,
    crossingConflictsPer100: Number((crossingEntries > 0 ? (conflictEntries / crossingEntries) * 100 : 0).toFixed(2)),
    conflictInducedWaitingSec: Number(conflictWaitSec.toFixed(2)),
    lateWaveCost: lateWave ? lateWave.meanCompletionSec : undefined,
  };
}

export function runSimulation(baseLayout: WarehouseLayout, config: SimulationConfig = {}): SimulationResult {
  const engine = createSimulation(baseLayout, {
    waveCount: 4,
    ...config,
  });
  const reservations = new SegmentReservationTable(engine.layout);
  const fastCache = buildFastCache(engine);

  while (!engine.done && engine.state.tickSec < engine.config.maxTicksSec) {
    stepSimulationInPlace(engine, reservations, false, fastCache);
  }
  engine.state.machines = computeMachineStates(engine.layout, engine.state.tickSec);
  engine.state.reservations = reservations.getAll();

  return {
    engine,
    metrics: buildSeedMetrics(engine),
    waveSummaries: engine.waveSummaries,
  };
}

export function getMachineWorldPosition(
  layout: WarehouseLayout,
  machine: MachinePath,
  state: MachineAgentState,
): { x: number; y: number } {
  const segmentId = machine.segmentIds[state.currentSegmentIndex];
  const segment = layout.segments.find((seg) => seg.id === segmentId);
  const from = segment ? layout.nodes.find((n) => n.id === segment.from) : undefined;
  const to = segment ? layout.nodes.find((n) => n.id === segment.to) : undefined;
  if (!from || !to) return { x: 110, y: 380 };
  const t = Math.max(0, Math.min(1, state.progress));
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
  };
}

export function getWorkerWorldPosition(
  engine: SimulationEngine,
  worker: WorkerAgentState,
): { x: number; y: number } {
  const rt = engine.workerRuntime[worker.id];
  const currentNode = engine.layout.nodes.find((n) => n.id === worker.currentNodeId);
  if (!rt || rt.segmentIndex >= rt.plannedSegmentIds.length) {
    return currentNode ? { x: currentNode.x, y: currentNode.y } : { x: 740, y: 420 };
  }
  const seg = engine.layout.segments.find((s) => s.id === rt.plannedSegmentIds[rt.segmentIndex]);
  const from = engine.layout.nodes.find((n) => n.id === rt.plannedPathNodeIds[rt.segmentIndex]);
  const to = engine.layout.nodes.find((n) => n.id === rt.plannedPathNodeIds[rt.segmentIndex + 1]);
  if (!seg || !from || !to || seg.lengthMeters <= 0) {
    return currentNode ? { x: currentNode.x, y: currentNode.y } : { x: 740, y: 420 };
  }
  const t = Math.max(0, Math.min(1, rt.segmentProgressMeters / seg.lengthMeters));
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
  };
}
