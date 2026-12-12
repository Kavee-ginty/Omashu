import type { DecisionTrace, GraphSegment, WarehouseLayout } from '../../types';

export interface RouteResult {
  pathNodeIds: string[];
  segmentIds: string[];
  totalMeters: number;
  reachable: boolean;
  trace: DecisionTrace;
}

export interface FindShortestPathOptions {
  avoidSegmentIds?: Set<string>;
  segmentPenalties?: Map<string, number>;
}

export interface UnreachableStop {
  stopNodeId: string;
  trace: DecisionTrace;
}

export interface StopSequenceLeg {
  fromNodeId: string;
  toNodeId: string;
  route: RouteResult;
}

export interface StopSequenceResult {
  stopNodeIds: string[];
  legs: StopSequenceLeg[];
  returnRoute: RouteResult | null;
  unreachableStops: UnreachableStop[];
  totalMeters: number;
  trace: DecisionTrace;
}

export interface LayoutTopologySnapshot {
  nodeCount: number;
  nodeIds: string[];
  segCount: number;
  segIds: string[];
  segFrom: string[];
  segTo: string[];
  segAisleIds: (string | undefined)[];
  segStatuses: string[];
  segLengths: number[];
}

/** Capture node IDs and segment geometry/statuses to detect in-place layout mutations cheaply. */
export function captureTopologySnapshot(layout: WarehouseLayout): LayoutTopologySnapshot {
  const nodes = layout.nodes;
  const segs = layout.segments;
  const nodeIds = new Array<string>(nodes.length);
  for (let i = 0; i < nodes.length; i++) nodeIds[i] = nodes[i].id;

  const segIds = new Array<string>(segs.length);
  const segFrom = new Array<string>(segs.length);
  const segTo = new Array<string>(segs.length);
  const segAisleIds = new Array<string | undefined>(segs.length);
  const segStatuses = new Array<string>(segs.length);
  const segLengths = new Array<number>(segs.length);
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    segIds[i] = s.id;
    segFrom[i] = s.from;
    segTo[i] = s.to;
    segAisleIds[i] = s.aisleId;
    segStatuses[i] = s.status;
    segLengths[i] = s.lengthMeters;
  }

  return {
    nodeCount: nodes.length,
    nodeIds,
    segCount: segs.length,
    segIds,
    segFrom,
    segTo,
    segAisleIds,
    segStatuses,
    segLengths,
  };
}

/** Verify a layout against a captured topology snapshot without string allocations. */
export function matchesTopologySnapshot(layout: WarehouseLayout, snap: LayoutTopologySnapshot): boolean {
  const nodes = layout.nodes;
  const segs = layout.segments;
  if (nodes.length !== snap.nodeCount || segs.length !== snap.segCount) return false;
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i].id !== snap.nodeIds[i]) return false;
  }
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (
      s.id !== snap.segIds[i] ||
      s.from !== snap.segFrom[i] ||
      s.to !== snap.segTo[i] ||
      s.aisleId !== snap.segAisleIds[i] ||
      s.status !== snap.segStatuses[i] ||
      s.lengthMeters !== snap.segLengths[i]
    ) {
      return false;
    }
  }
  return true;
}

/** Build a deterministic structural cache key from layout nodes and segments. */
export function topologySignature(layout: WarehouseLayout): string {
  const nodeKey = layout.nodes.map((n) => n.id).join(',');
  const segKey = layout.segments
    .map((s) => `${s.id}:${s.from}:${s.to}:${s.aisleId ?? ''}:${s.status}:${s.lengthMeters}`)
    .join('|');
  return `${nodeKey}#${segKey}`;
}

function unreachableTrace(startNodeId: string, endNodeId: string, timestampSec: number): DecisionTrace {
  return {
    ruleChecksPassed: [],
    ruleChecksFailed: ['GRAPH_REACHABLE'],
    reason: `No open path from ${startNodeId} to ${endNodeId}.`,
    timestampSec,
  };
}

interface CompiledGraph {
  snapshot: LayoutTopologySnapshot;
  nodeIds: string[];
  nodeIndexById: Map<string, number>;
  adjTo: number[][];
  adjSegId: string[][];
  adjMeters: number[][];
  costs: Float64Array;
  distances: Float64Array;
  prevNode: Int32Array;
  prevSegId: (string | undefined)[];
  visited: Uint8Array;
}

interface ShortestTree {
  distances: Float64Array;
  prevNode: Int32Array;
  prevSegId: (string | undefined)[];
}

interface TopologyEntry {
  compiled: CompiledGraph;
  trees: Map<number, ShortestTree>;
  singleAvoidRoutes: Map<string, RouteResult>;
}

const layoutCache = new WeakMap<WarehouseLayout, TopologyEntry>();
const topologyCache = new Map<string, TopologyEntry>();
const MAX_TOPOLOGY_CACHE = 32;

function compileGraph(layout: WarehouseLayout): CompiledGraph {
  const nodeIndexById = new Map<string, number>();
  const nodeIds: string[] = [];
  for (const node of layout.nodes) {
    if (!nodeIndexById.has(node.id)) {
      nodeIndexById.set(node.id, nodeIds.length);
      nodeIds.push(node.id);
    }
  }

  const N = nodeIds.length;
  const adjTo: number[][] = Array.from({ length: N }, () => []);
  const adjSegId: string[][] = Array.from({ length: N }, () => []);
  const adjMeters: number[][] = Array.from({ length: N }, () => []);

  const segs: readonly GraphSegment[] = layout.segments;
  for (let i = 0; i < segs.length; i++) {
    const segment = segs[i];
    if (segment.status === 'CLOSED') continue;
    const fromIdx = nodeIndexById.get(segment.from);
    const toIdx = nodeIndexById.get(segment.to);
    if (fromIdx === undefined || toIdx === undefined) continue;

    const meters = segment.lengthMeters;
    if (!Number.isFinite(meters) || meters < 0) continue;

    adjTo[fromIdx].push(toIdx);
    adjSegId[fromIdx].push(segment.id);
    adjMeters[fromIdx].push(meters);

    adjTo[toIdx].push(fromIdx);
    adjSegId[toIdx].push(segment.id);
    adjMeters[toIdx].push(meters);
  }

  return {
    snapshot: captureTopologySnapshot(layout),
    nodeIds,
    nodeIndexById,
    adjTo,
    adjSegId,
    adjMeters,
    costs: new Float64Array(N),
    distances: new Float64Array(N),
    prevNode: new Int32Array(N),
    prevSegId: new Array<string | undefined>(N),
    visited: new Uint8Array(N),
  };
}

function getTopologyEntry(layout: WarehouseLayout): TopologyEntry {
  const existing = layoutCache.get(layout);
  if (existing && matchesTopologySnapshot(layout, existing.compiled.snapshot)) {
    return existing;
  }

  const sig = topologySignature(layout);
  let entry = topologyCache.get(sig);
  if (!entry) {
    entry = {
      compiled: compileGraph(layout),
      trees: new Map(),
      singleAvoidRoutes: new Map(),
    };
    if (topologyCache.size >= MAX_TOPOLOGY_CACHE) {
      const oldestKey = topologyCache.keys().next().value;
      if (oldestKey !== undefined) topologyCache.delete(oldestKey);
    }
    topologyCache.set(sig, entry);
  }
  layoutCache.set(layout, entry);
  return entry;
}

function buildShortestTree(compiled: CompiledGraph, startIdx: number): ShortestTree {
  const N = compiled.nodeIds.length;
  const costs = new Float64Array(N);
  const prevNode = new Int32Array(N);
  const prevSegId = new Array<string | undefined>(N);
  const visited = compiled.visited;

  costs.fill(Infinity);
  prevNode.fill(-1);
  visited.fill(0);
  costs[startIdx] = 0;

  for (let step = 0; step < N; step++) {
    let current = -1;
    let bestCost = Infinity;
    for (let i = 0; i < N; i++) {
      if (visited[i] === 0 && costs[i] < bestCost) {
        bestCost = costs[i];
        current = i;
      }
    }
    if (current === -1 || bestCost === Infinity) break;
    visited[current] = 1;

    const neighbors = compiled.adjTo[current];
    const segIds = compiled.adjSegId[current];
    const metersList = compiled.adjMeters[current];
    for (let j = 0; j < neighbors.length; j++) {
      const next = neighbors[j];
      if (visited[next] !== 0) continue;
      const nextCost = bestCost + metersList[j];
      if (nextCost < costs[next]) {
        costs[next] = nextCost;
        prevNode[next] = current;
        prevSegId[next] = segIds[j];
      }
    }
  }

  return { distances: costs, prevNode, prevSegId };
}

function getTreeForStart(entry: TopologyEntry, startIdx: number): ShortestTree {
  let tree = entry.trees.get(startIdx);
  if (!tree) {
    tree = buildShortestTree(entry.compiled, startIdx);
    entry.trees.set(startIdx, tree);
  }
  return tree;
}

function reconstructRoute(
  startIdx: number,
  endIdx: number,
  startNodeId: string,
  endNodeId: string,
  totalMeters: number,
  timestampSec: number,
  prevNode: Int32Array,
  prevSegId: (string | undefined)[],
  nodeIds: string[],
): RouteResult {
  const revNodes: string[] = [endNodeId];
  const revSegs: string[] = [];
  let step = endIdx;
  while (step !== startIdx) {
    const pNode = prevNode[step];
    const pSeg = prevSegId[step];
    if (pNode === -1 || !pSeg) {
      return {
        pathNodeIds: [],
        segmentIds: [],
        totalMeters: Infinity,
        reachable: false,
        trace: unreachableTrace(startNodeId, endNodeId, timestampSec),
      };
    }
    revSegs.push(pSeg);
    revNodes.push(nodeIds[pNode]);
    step = pNode;
  }
  revNodes.reverse();
  revSegs.reverse();
  return {
    pathNodeIds: revNodes,
    segmentIds: revSegs,
    totalMeters,
    reachable: true,
    trace: {
      ruleChecksPassed: ['GRAPH_REACHABLE', 'NO_CLOSED_SEGMENTS'],
      ruleChecksFailed: [],
      reason: `Shortest open route (${totalMeters}m) via ${revSegs.length} segments.`,
      timestampSec,
    },
  };
}

/** Return the shortest open path distance in meters between two node IDs without allocating route arrays. */
export function findShortestDistance(
  layout: WarehouseLayout,
  startNodeId: string,
  endNodeId: string,
): number {
  const entry = getTopologyEntry(layout);
  const startIdx = entry.compiled.nodeIndexById.get(startNodeId);
  const endIdx = entry.compiled.nodeIndexById.get(endNodeId);
  if (startIdx === undefined || endIdx === undefined) return Infinity;
  return getTreeForStart(entry, startIdx).distances[endIdx];
}

export function findShortestPath(
  layout: WarehouseLayout,
  startNodeId: string,
  endNodeId: string,
  timestampSec = 0,
  options: FindShortestPathOptions = {},
): RouteResult {
  const entry = getTopologyEntry(layout);
  const compiled = entry.compiled;
  const startIdx = compiled.nodeIndexById.get(startNodeId);
  const endIdx = compiled.nodeIndexById.get(endNodeId);
  if (startIdx === undefined || endIdx === undefined) {
    return {
      pathNodeIds: [],
      segmentIds: [],
      totalMeters: Infinity,
      reachable: false,
      trace: unreachableTrace(startNodeId, endNodeId, timestampSec),
    };
  }

  const avoid = options.avoidSegmentIds;
  const penalties = options.segmentPenalties;
  const canCache = (!avoid || avoid.size === 0) && (!penalties || penalties.size === 0);

  if (canCache) {
    const tree = getTreeForStart(entry, startIdx);
    const totalMeters = tree.distances[endIdx];
    if (totalMeters === Infinity) {
      return {
        pathNodeIds: [],
        segmentIds: [],
        totalMeters: Infinity,
        reachable: false,
        trace: unreachableTrace(startNodeId, endNodeId, timestampSec),
      };
    }
    return reconstructRoute(
      startIdx,
      endIdx,
      startNodeId,
      endNodeId,
      totalMeters,
      timestampSec,
      tree.prevNode,
      tree.prevSegId,
      compiled.nodeIds,
    );
  }

  const singleAvoidId = avoid && avoid.size === 1 && (!penalties || penalties.size === 0)
    ? avoid.values().next().value as string
    : undefined;
  const singleAvoidKey = singleAvoidId ? `${singleAvoidId}\0${startNodeId}\0${endNodeId}` : undefined;

  if (singleAvoidKey) {
    const cached = entry.singleAvoidRoutes.get(singleAvoidKey);
    if (cached) {
      return {
        ...cached,
        pathNodeIds: [...cached.pathNodeIds],
        segmentIds: [...cached.segmentIds],
        trace: {
          ...cached.trace,
          ruleChecksPassed: [...cached.trace.ruleChecksPassed],
          ruleChecksFailed: [...cached.trace.ruleChecksFailed],
          timestampSec,
        },
      };
    }
  }

  const N = compiled.nodeIds.length;
  const { costs, distances, prevNode, prevSegId, visited } = compiled;
  costs.fill(Infinity);
  distances.fill(Infinity);
  prevNode.fill(-1);
  visited.fill(0);
  costs[startIdx] = 0;
  distances[startIdx] = 0;

  while (true) {
    let current = -1;
    let bestCost = Infinity;
    for (let i = 0; i < N; i++) {
      if (visited[i] === 0 && costs[i] < bestCost) {
        bestCost = costs[i];
        current = i;
      }
    }
    if (current === -1 || bestCost === Infinity) break;
    visited[current] = 1;
    if (current === endIdx) break;

    const neighbors = compiled.adjTo[current];
    const segIds = compiled.adjSegId[current];
    const metersList = compiled.adjMeters[current];
    const currDist = distances[current];

    for (let j = 0; j < neighbors.length; j++) {
      const next = neighbors[j];
      if (visited[next] !== 0) continue;
      const segId = segIds[j];
      if (avoid && avoid.has(segId)) continue;
      const meters = metersList[j];
      const penalty = penalties ? (penalties.get(segId) ?? 0) : 0;
      const edgeCost = meters + penalty;
      if (!Number.isFinite(penalty) || penalty < 0 || !Number.isFinite(edgeCost)) continue;
      const nextCost = bestCost + edgeCost;
      if (nextCost < costs[next]) {
        costs[next] = nextCost;
        distances[next] = currDist + meters;
        prevNode[next] = current;
        prevSegId[next] = segId;
      }
    }
  }

  const result = costs[endIdx] === Infinity
    ? {
        pathNodeIds: [],
        segmentIds: [],
        totalMeters: Infinity,
        reachable: false,
        trace: unreachableTrace(startNodeId, endNodeId, timestampSec),
      }
    : reconstructRoute(
        startIdx,
        endIdx,
        startNodeId,
        endNodeId,
        distances[endIdx],
        timestampSec,
        prevNode,
        prevSegId,
        compiled.nodeIds,
      );

  if (singleAvoidKey) {
    entry.singleAvoidRoutes.set(singleAvoidKey, {
      ...result,
      pathNodeIds: [...result.pathNodeIds],
      segmentIds: [...result.segmentIds],
      trace: {
        ...result.trace,
        ruleChecksPassed: [...result.trace.ruleChecksPassed],
        ruleChecksFailed: [...result.trace.ruleChecksFailed],
      },
    });
  }
  return result;
}

export function sequencePickStops(
  layout: WarehouseLayout,
  startNodeId: string,
  stopNodeIds: string[],
  returnNodeId?: string,
  timestampSec = 0,
): StopSequenceResult {
  const unvisited = [...new Set(stopNodeIds)];
  const sequence: string[] = [];
  const legs: StopSequenceLeg[] = [];
  const unreachableStops: UnreachableStop[] = [];
  let currentNodeId = startNodeId;
  let totalMeters = 0;

  while (unvisited.length > 0) {
    const routes = unvisited.map((stopNodeId) => ({
      stopNodeId,
      route: findShortestPath(layout, currentNodeId, stopNodeId, timestampSec),
    }));
    const reachable = routes.filter(({ route }) => route.reachable);

    if (reachable.length === 0) {
      unreachableStops.push(...routes.map(({ stopNodeId, route }) => ({ stopNodeId, trace: route.trace })));
      break;
    }

    let nearest = reachable[0];
    for (const candidate of reachable.slice(1)) {
      if (candidate.route.totalMeters < nearest.route.totalMeters) nearest = candidate;
    }

    sequence.push(nearest.stopNodeId);
    legs.push({ fromNodeId: currentNodeId, toNodeId: nearest.stopNodeId, route: nearest.route });
    totalMeters += nearest.route.totalMeters;
    currentNodeId = nearest.stopNodeId;
    unvisited.splice(unvisited.indexOf(nearest.stopNodeId), 1);
  }

  let returnRoute: RouteResult | null = null;
  if (returnNodeId) {
    returnRoute = findShortestPath(layout, currentNodeId, returnNodeId, timestampSec);
    if (returnRoute.reachable) totalMeters += returnRoute.totalMeters;
  }

  const allStopsReachable = unreachableStops.length === 0;
  return {
    stopNodeIds: sequence,
    legs,
    returnRoute,
    unreachableStops,
    totalMeters,
    trace: {
      ruleChecksPassed: ['NEAREST_NEIGHBOUR_SEQUENCE', ...(allStopsReachable ? ['ALL_STOPS_REACHABLE'] : [])],
      ruleChecksFailed: allStopsReachable ? [] : ['ALL_STOPS_REACHABLE'],
      reason: allStopsReachable
        ? `Sequenced ${sequence.length} stop${sequence.length === 1 ? '' : 's'} by nearest reachable route.`
        : `Sequenced ${sequence.length} reachable stop${sequence.length === 1 ? '' : 's'}; ${unreachableStops.length} stop${unreachableStops.length === 1 ? '' : 's'} could not be reached.`,
      timestampSec,
    },
  };
}
