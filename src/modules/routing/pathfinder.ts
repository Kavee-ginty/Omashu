import type { DecisionTrace, WarehouseLayout } from '../../types';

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

function unreachableTrace(startNodeId: string, endNodeId: string, timestampSec: number): DecisionTrace {
  return {
    ruleChecksPassed: [],
    ruleChecksFailed: ['GRAPH_REACHABLE'],
    reason: `No open path from ${startNodeId} to ${endNodeId}.`,
    timestampSec,
  };
}

const shortestPathCache = new WeakMap<WarehouseLayout, { signature: string; routes: Map<string, RouteResult> }>();

function layoutSignature(layout: WarehouseLayout): string {
  return layout.segments.map((s) => `${s.id}:${s.status}:${s.lengthMeters}`).join('|');
}

export function findShortestPath(
  layout: WarehouseLayout,
  startNodeId: string,
  endNodeId: string,
  timestampSec = 0,
  options: FindShortestPathOptions = {},
): RouteResult {
  const canCache = !options.avoidSegmentIds?.size && !options.segmentPenalties?.size;
  if (canCache) {
    const signature = layoutSignature(layout);
    let entry = shortestPathCache.get(layout);
    if (!entry || entry.signature !== signature) {
      entry = { signature, routes: new Map() };
      shortestPathCache.set(layout, entry);
    }
    const cacheKey = `${startNodeId}\0${endNodeId}`;
    const cached = entry.routes.get(cacheKey);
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

  const nodeIds = new Set(layout.nodes.map((node) => node.id));
  if (!nodeIds.has(startNodeId) || !nodeIds.has(endNodeId)) {
    return {
      pathNodeIds: [],
      segmentIds: [],
      totalMeters: Infinity,
      reachable: false,
      trace: unreachableTrace(startNodeId, endNodeId, timestampSec),
    };
  }

  const adjacency = new Map<string, Array<{ nodeId: string; segmentId: string; meters: number; cost: number }>>();
  for (const node of layout.nodes) adjacency.set(node.id, []);

  for (const segment of layout.segments) {
    if (segment.status === 'CLOSED' || options.avoidSegmentIds?.has(segment.id)) continue;
    if (!nodeIds.has(segment.from) || !nodeIds.has(segment.to)) continue;

    const meters = segment.lengthMeters;
    const penalty = options.segmentPenalties?.get(segment.id) ?? 0;
    const cost = meters + penalty;
    if (!Number.isFinite(meters) || meters < 0 || !Number.isFinite(penalty) || penalty < 0 || !Number.isFinite(cost)) {
      continue;
    }

    adjacency.get(segment.from)?.push({ nodeId: segment.to, segmentId: segment.id, meters, cost });
    adjacency.get(segment.to)?.push({ nodeId: segment.from, segmentId: segment.id, meters, cost });
  }

  const costs = new Map<string, number>();
  const distances = new Map<string, number>();
  const previous = new Map<string, { nodeId: string; segmentId: string }>();
  const unvisited = new Set(nodeIds);
  for (const id of nodeIds) {
    costs.set(id, id === startNodeId ? 0 : Infinity);
    distances.set(id, id === startNodeId ? 0 : Infinity);
  }

  while (unvisited.size > 0) {
    let current: string | null = null;
    let bestCost = Infinity;
    for (const id of unvisited) {
      const cost = costs.get(id) ?? Infinity;
      if (cost < bestCost) {
        current = id;
        bestCost = cost;
      }
    }
    if (current === null || bestCost === Infinity) break;
    unvisited.delete(current);
    if (current === endNodeId) break;

    for (const edge of adjacency.get(current) ?? []) {
      if (!unvisited.has(edge.nodeId)) continue;
      const nextCost = bestCost + edge.cost;
      if (nextCost < (costs.get(edge.nodeId) ?? Infinity)) {
        costs.set(edge.nodeId, nextCost);
        distances.set(edge.nodeId, (distances.get(current) ?? Infinity) + edge.meters);
        previous.set(edge.nodeId, { nodeId: current, segmentId: edge.segmentId });
      }
    }
  }

  if ((costs.get(endNodeId) ?? Infinity) === Infinity) {
    return {
      pathNodeIds: [],
      segmentIds: [],
      totalMeters: Infinity,
      reachable: false,
      trace: unreachableTrace(startNodeId, endNodeId, timestampSec),
    };
  }

  const pathNodeIds = [endNodeId];
  const segmentIds: string[] = [];
  let step = endNodeId;
  while (step !== startNodeId) {
    const previousStep = previous.get(step);
    if (!previousStep) {
      return {
        pathNodeIds: [],
        segmentIds: [],
        totalMeters: Infinity,
        reachable: false,
        trace: unreachableTrace(startNodeId, endNodeId, timestampSec),
      };
    }
    segmentIds.unshift(previousStep.segmentId);
    pathNodeIds.unshift(previousStep.nodeId);
    step = previousStep.nodeId;
  }

  const totalMeters = distances.get(endNodeId) ?? 0;
  const result: RouteResult = {
    pathNodeIds,
    segmentIds,
    totalMeters,
    reachable: true,
    trace: {
      ruleChecksPassed: ['GRAPH_REACHABLE', 'NO_CLOSED_SEGMENTS'],
      ruleChecksFailed: [],
      reason: `Shortest open route (${totalMeters}m) via ${segmentIds.length} segments.`,
      timestampSec,
    },
  };
  if (canCache) {
    shortestPathCache.get(layout)?.routes.set(`${startNodeId}\0${endNodeId}`, result);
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
