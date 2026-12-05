import type { DecisionTrace, WarehouseLayout } from '../../types';

export interface RouteResult {
  pathNodeIds: string[];
  totalMeters: number;
  reachable: boolean;
  trace: DecisionTrace;
}

/**
 * [W3] Dijkstra shortest-path stub respecting CLOSED segments.
 * Dev 3 extends this with nearest-neighbour stop sequencing, segment reservations,
 * and fish-schooling local yielding at shared crossings.
 */
export function findShortestPath(
  layout: WarehouseLayout,
  startNodeId: string,
  endNodeId: string,
  timestampSec = 0,
): RouteResult {
  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const unvisited = new Set<string>();

  for (const node of layout.nodes) {
    dist.set(node.id, node.id === startNodeId ? 0 : Infinity);
    prev.set(node.id, null);
    unvisited.add(node.id);
  }

  while (unvisited.size > 0) {
    let current: string | null = null;
    let best = Infinity;
    for (const id of unvisited) {
      const d = dist.get(id) ?? Infinity;
      if (d < best) {
        best = d;
        current = id;
      }
    }
    if (!current || best === Infinity || current === endNodeId) break;
    unvisited.delete(current);

    for (const seg of layout.segments) {
      if (seg.status === 'CLOSED') continue;
      const neighbor = seg.from === current ? seg.to : seg.to === current ? seg.from : null;
      if (!neighbor || !unvisited.has(neighbor)) continue;

      const alt = best + seg.lengthMeters;
      if (alt < (dist.get(neighbor) ?? Infinity)) {
        dist.set(neighbor, alt);
        prev.set(neighbor, current);
      }
    }
  }

  const totalMeters = dist.get(endNodeId) ?? Infinity;
  if (totalMeters === Infinity) {
    return {
      pathNodeIds: [],
      totalMeters: Infinity,
      reachable: false,
      trace: {
        ruleChecksPassed: [],
        ruleChecksFailed: ['GRAPH_REACHABLE'],
        reason: `No open path from ${startNodeId} to ${endNodeId} (aisle blocked).`,
        timestampSec,
      },
    };
  }

  const pathNodeIds: string[] = [];
  let step: string | null = endNodeId;
  while (step) {
    pathNodeIds.unshift(step);
    step = prev.get(step) ?? null;
  }

  return {
    pathNodeIds,
    totalMeters,
    reachable: true,
    trace: {
      ruleChecksPassed: ['GRAPH_REACHABLE', 'NO_CLOSED_SEGMENTS'],
      ruleChecksFailed: [],
      reason: `Shortest open route (${totalMeters}m) via ${pathNodeIds.length} nodes.`,
      timestampSec,
    },
  };
}
