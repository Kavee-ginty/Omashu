import { createRng } from '../../data/defaultWarehouse';
import type { DecisionTrace, GraphSegment, RackBin, SeedMetrics, SegmentReservation, SKU, WarehouseLayout } from '../../types';
import { findShortestPath } from '../routing';
import { evaluatePlacementFeasibility, type PlacementFeasibilityOptions } from '../storage/placement';

type BaselineStorage = 'random' | 'nearest_open' | 'abc';
type BaselineRouting = 's_shape' | 'return';

export interface BaselinePolicy {
  readonly storage: BaselineStorage;
  readonly routing: BaselineRouting;
}

const STORAGE_POLICIES: readonly BaselineStorage[] = ['random', 'nearest_open', 'abc'];
const ROUTING_POLICIES: readonly BaselineRouting[] = ['s_shape', 'return'];

export const BASELINE_POLICIES: readonly BaselinePolicy[] = STORAGE_POLICIES.flatMap(
  (storage) => ROUTING_POLICIES.map((routing) => ({ storage, routing })),
);

interface BaselinePlacement {
  binId: string;
  trace: DecisionTrace;
}

export function chooseBaselinePlacement(
  policy: BaselineStorage,
  sku: SKU,
  bins: readonly RackBin[],
  options: PlacementFeasibilityOptions & { seed?: number; rng?: ReturnType<typeof createRng> } = {},
) {
  const { eligible, rejected } = evaluatePlacementFeasibility(sku, bins, options);
  eligible.sort((a, b) => a.distance - b.distance || a.bin.id.localeCompare(b.bin.id));

  let recommendation: BaselinePlacement | null = null;
  if (eligible.length > 0) {
    const lastIndex = eligible.length - 1;
    const classRank = { A: 0, B: Math.floor(lastIndex / 2), C: lastIndex };
    const rng = options.rng ?? createRng(options.seed ?? 42);
    const index = policy === 'random' ? Math.floor(rng() * eligible.length)
      : policy === 'abc' ? classRank[sku.abcClass] : 0;
    const chosen = eligible[index];
    const reasons = {
      random: 'Seeded selection from eligible bins.',
      nearest_open: 'Closest eligible bin to Dispatch.',
      abc: `Class ${sku.abcClass} uses its distance rank among eligible bins.`,
    };
    recommendation = {
      binId: chosen.bin.id,
      trace: {
        ruleChecksPassed: chosen.ruleChecksPassed,
        ruleChecksFailed: [],
        reason: reasons[policy],
        timestampSec: options.timestampSec ?? 0,
      },
    };
  }
  return { recommendation, rejected };
}

interface RouteLeg {
  pathNodeIds: string[];
  segments: GraphSegment[];
  totalMeters: number;
}

export interface BaselinePickRoute extends RouteLeg {
  reachable: boolean;
  stopNodeIds: string[];
  trace: DecisionTrace;
}

function routeLeg(layout: WarehouseLayout, from: string, to: string): RouteLeg | undefined {
  const route = findShortestPath(layout, from, to);
  if (!route.reachable) return undefined;

  const segments: GraphSegment[] = [];
  for (let i = 1; i < route.pathNodeIds.length; i += 1) {
    const previous = route.pathNodeIds[i - 1];
    const next = route.pathNodeIds[i];
    const segment = layout.segments
      .filter((edge) => edge.status === 'OPEN' &&
        ((edge.from === previous && edge.to === next) || (edge.to === previous && edge.from === next)))
      .sort((a, b) => a.lengthMeters - b.lengthMeters || a.id.localeCompare(b.id))[0];
    if (!segment) return undefined;
    segments.push(segment);
  }
  return { pathNodeIds: route.pathNodeIds, segments, totalMeters: route.totalMeters };
}

function appendLeg(route: RouteLeg, leg: RouteLeg): void {
  route.pathNodeIds.push(...leg.pathNodeIds.slice(1));
  route.segments.push(...leg.segments);
  route.totalMeters += leg.totalMeters;
}

/** Build conventional S-shape or Return routes on the rectangular benchmark layout. */
export function buildBaselinePickRoute(
  policy: BaselineRouting,
  layout: WarehouseLayout,
  pickBins: readonly RackBin[],
  options: { startNodeId?: string; timestampSec?: number } = {},
): BaselinePickRoute {
  const dispatch = layout.nodes.find((node) => node.kind === 'dispatch');
  const start = layout.nodes.find((node) => node.id === (options.startNodeId ?? dispatch?.id));
  const timestampSec = options.timestampSec ?? 0;
  const blocked = (reason: string): BaselinePickRoute => ({
    pathNodeIds: [],
    segments: [],
    totalMeters: Infinity,
    reachable: false,
    stopNodeIds: [],
    trace: { ruleChecksPassed: [], ruleChecksFailed: ['BASELINE_ROUTE_REACHABLE'], reason, timestampSec },
  });
  if (!start || !dispatch) return blocked('A valid starting point and Dispatch station are required.');

  const aisles = new Map<string, { x: number; stops: Set<string> }>();
  for (const bin of pickBins) {
    if (bin.status !== 'OPEN') return blocked(`Bin ${bin.id} is restricted.`);
    const aisle = aisles.get(bin.aisleId) ?? { x: bin.x, stops: new Set<string>() };
    aisle.stops.add(bin.accessNodeId);
    aisles.set(bin.aisleId, aisle);
  }
  const ordered = [...aisles].sort(([a, left], [b, right]) =>
    Math.abs(start.x - left.x) - Math.abs(start.x - right.x) || a.localeCompare(b),
  );
  const crossAisles = { ...layout, segments: layout.segments.filter((segment) => !segment.aisleId) };
  const crossNodes = new Set(crossAisles.segments.flatMap(({ from, to }) => [from, to]));
  const route: RouteLeg = { pathNodeIds: [start.id], segments: [], totalMeters: 0 };
  const stopNodeIds: string[] = [];
  let current = start.id;

  for (const [index, [aisleId, { stops }]] of ordered.entries()) {
    const aisle = { ...layout, segments: layout.segments.filter((segment) => segment.aisleId === aisleId) };
    const entrances = [...new Set(aisle.segments.flatMap(({ from, to }) => [from, to]))]
      .filter((node) => crossNodes.has(node));
    const approaches = entrances.flatMap((node) => {
      const approach = routeLeg(crossAisles, current, node);
      return approach ? [{ node, approach }] : [];
    }).sort((a, b) => a.approach.totalMeters - b.approach.totalMeters || a.node.localeCompare(b.node));

    let chosen: { approach: RouteLeg; passes: RouteLeg[]; exit: string } | undefined;
    const finalAisle = index === ordered.length - 1;
    for (const { node, approach } of approaches) {
      if (policy === 's_shape') {
        for (const exit of entrances.filter((entrance) => entrance !== node)) {
          const through = routeLeg(aisle, node, exit);
          if (through && [...stops].every((stop) => through.pathNodeIds.includes(stop)) &&
              (!finalAisle || routeLeg(crossAisles, exit, dispatch.id))) {
            chosen = { approach, passes: [through], exit };
            break;
          }
        }
      }
      if (chosen) break;

      // Return enters and leaves at the same cross-aisle. S-shape uses this when a through leg is infeasible.
      const legs = [...stops].map((stop) => routeLeg(aisle, node, stop));
      if (legs.some((leg) => !leg) || (finalAisle && !routeLeg(crossAisles, node, dispatch.id))) continue;
      const farthest = legs.reduce<RouteLeg | undefined>(
        (longest, leg) => leg && (!longest || leg.totalMeters > longest.totalMeters) ? leg : longest,
        undefined,
      );
      if (!farthest || ![...stops].every((stop) => farthest.pathNodeIds.includes(stop))) continue;
      const reverse = routeLeg(aisle, farthest.pathNodeIds[farthest.pathNodeIds.length - 1], node);
      if (reverse) {
        chosen = { approach, passes: [farthest, reverse], exit: node };
        break;
      }
    }
    if (!chosen) return blocked(`No feasible ${policy} pass was found for aisle ${aisleId}.`);
    appendLeg(route, chosen.approach);
    for (const pass of chosen.passes) appendLeg(route, pass);
    for (const stop of chosen.passes[0].pathNodeIds) {
      if (stops.has(stop)) stopNodeIds.push(stop);
    }
    current = chosen.exit;
  }

  const back = routeLeg(crossAisles, current, dispatch.id);
  if (!back) return blocked('Dispatch cannot be reached by an open cross-aisle.');
  appendLeg(route, back);
  return {
    ...route,
    stopNodeIds,
    reachable: true,
    trace: {
      ruleChecksPassed: ['BASELINE_ROUTE_REACHABLE', 'NO_CLOSED_SEGMENTS'],
      ruleChecksFailed: [],
      reason: `${policy === 'return' ? 'Return' : 'S-shape'} route covers ${stopNodeIds.length} pick stops.`,
      timestampSec,
    },
  };
}

/** Delay dispatch until the fixed route clears existing reservations, including supplied machine buffers. */
export function scheduleBaselineDispatch(
  route: BaselinePickRoute,
  readyAtSec: number,
  reservations: readonly Pick<SegmentReservation, 'segmentId' | 'startSec' | 'endSec'>[],
  walkMetersPerSecond = 1,
  serviceSecondsByNode: Readonly<Record<string, number>> = {},
) {
  if (!route.reachable) return null;
  if (!Number.isFinite(walkMetersPerSecond) || walkMetersPerSecond <= 0) {
    throw new RangeError('Walking speed must be positive and finite.');
  }

  const forbidden: { from: number; until: number }[] = [];
  const pendingStops = new Set(route.stopNodeIds);
  const serviceAt = (node: string): number => {
    if (!pendingStops.delete(node)) return 0;
    const seconds = serviceSecondsByNode[node] ?? 0;
    if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError('Pick service time must be nonnegative and finite.');
    return seconds;
  };

  let offset = serviceAt(route.pathNodeIds[0]);
  for (const [index, segment] of route.segments.entries()) {
    const service = serviceAt(route.pathNodeIds[index + 1]);
    const exit = offset + segment.lengthMeters / walkMetersPerSecond + service;
    for (const reservation of reservations) {
      if (reservation.segmentId === segment.id && reservation.startSec < reservation.endSec) {
        forbidden.push({ from: reservation.startSec - exit, until: reservation.endSec - offset });
      }
    }
    offset = exit;
  }

  let startSec = readyAtSec;
  for (const { from, until } of forbidden.sort((a, b) => a.from - b.from)) {
    if (startSec <= from) break;
    startSec = Math.max(startSec, until);
  }
  return { startSec, waitSec: startSec - readyAtSec, finishSec: startSec + offset };
}

type CalibrationMetrics = Pick<SeedMetrics, 'unfinishedOrders' | 'meanOrderCompletionSec' | 'totalHandlingPersonMin'>;

/** Pick the winner on calibration seeds once, then reuse it on held-out runs. */
export function calibrateBaselineChampion(
  seeds: readonly number[],
  run: (policy: BaselinePolicy, seed: number) => CalibrationMetrics,
) {
  if (seeds.length === 0 || new Set(seeds).size !== seeds.length || seeds.some((seed) => !Number.isSafeInteger(seed))) {
    throw new RangeError('Supply at least one distinct integer calibration seed.');
  }

  const scores = BASELINE_POLICIES.map((policy) => {
    let unfinishedOrders = 0;
    let completionSec = 0;
    let handlingPersonMin = 0;
    for (const seed of seeds) {
      const result = run(policy, seed);
      if (![result.unfinishedOrders, result.meanOrderCompletionSec, result.totalHandlingPersonMin]
        .every((value) => Number.isFinite(value) && value >= 0)) {
        throw new RangeError('Calibration metrics must be finite and nonnegative.');
      }
      unfinishedOrders += result.unfinishedOrders;
      completionSec += result.meanOrderCompletionSec;
      handlingPersonMin += result.totalHandlingPersonMin;
    }
    return {
      policy,
      unfinishedOrders,
      meanOrderCompletionSec: completionSec / seeds.length,
      meanHandlingPersonMin: handlingPersonMin / seeds.length,
    };
  }).sort((a, b) => a.unfinishedOrders - b.unfinishedOrders ||
    a.meanOrderCompletionSec - b.meanOrderCompletionSec || a.meanHandlingPersonMin - b.meanHandlingPersonMin);

  return { champion: scores[0].policy, scores, calibrationSeeds: [...seeds] };
}
