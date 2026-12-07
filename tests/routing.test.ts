import { describe, expect, it } from 'vitest';
import type { GraphNode, GraphSegment, MachinePath, WarehouseLayout } from '../src/types';
import {
  evaluateSegmentEntry,
  getMachineClearanceWindows,
  getMachineTimetable,
  SegmentReservationTable,
} from '../src/modules/routing';
import { findShortestPath, sequencePickStops } from '../src/modules/routing';

function makeLayout(
  segments: GraphSegment[],
  machines: MachinePath[] = [],
  nodeIds = ['A', 'B', 'C', 'D', 'E'],
): WarehouseLayout {
  const nodes: GraphNode[] = nodeIds.map((id, index) => ({
    id,
    x: index * 10,
    y: 0,
    kind: 'intersection',
    zoneId: index < 2 ? 'Z1' : index < 4 ? 'Z2' : 'Z3',
  }));
  return {
    id: 'routing-test',
    name: 'Routing test layout',
    width: 100,
    height: 100,
    zones: ['Z1'],
    nodes,
    segments,
    bins: [],
    machines,
  };
}

function segment(
  id: string,
  from: string,
  to: string,
  lengthMeters: number,
  options: Partial<Pick<GraphSegment, 'status' | 'isSharedCrossing'>> = {},
): GraphSegment {
  return {
    id,
    from,
    to,
    lengthMeters,
    isSharedCrossing: options.isSharedCrossing ?? false,
    status: options.status ?? 'OPEN',
  };
}

function reservation(
  segmentId: string,
  agentId: string,
  startSec: number,
  endSec: number,
  direction: 'FORWARD' | 'REVERSE',
) {
  return { segmentId, agentId, startSec, endSec, direction };
}

describe('routing pathfinder', () => {
  it('returns the shortest open route and its segment IDs', () => {
    const layout = makeLayout([
      segment('AB', 'A', 'B', 1),
      segment('BD', 'B', 'D', 2),
      segment('AC', 'A', 'C', 2),
      segment('CD', 'C', 'D', 2),
      segment('AD_CLOSED', 'A', 'D', 0.5, { status: 'CLOSED' }),
    ]);

    const route = findShortestPath(layout, 'A', 'D', 9);
    expect(route).toMatchObject({
      pathNodeIds: ['A', 'B', 'D'],
      segmentIds: ['AB', 'BD'],
      totalMeters: 3,
      reachable: true,
    });
    expect(route.trace.ruleChecksPassed).toContain('NO_CLOSED_SEGMENTS');
    expect(route.trace.timestampSec).toBe(9);
  });

  it('applies nonnegative penalties and avoids requested segments', () => {
    const layout = makeLayout([
      segment('AB', 'A', 'B', 1),
      segment('BD', 'B', 'D', 1),
      segment('AC', 'A', 'C', 2),
      segment('CD', 'C', 'D', 2),
    ]);

    const penalized = findShortestPath(layout, 'A', 'D', 0, {
      segmentPenalties: new Map([['BD', 5]]),
    });
    const avoiding = findShortestPath(layout, 'A', 'D', 0, {
      avoidSegmentIds: new Set(['AB', 'BD']),
    });
    expect(penalized.segmentIds).toEqual(['AC', 'CD']);
    expect(avoiding.segmentIds).toEqual(['AC', 'CD']);
    expect(avoiding.totalMeters).toBe(4);
  });

  it('returns an explicit unreachable trace when nodes are disconnected', () => {
    const layout = makeLayout([segment('AB', 'A', 'B', 2)]);
    const route = findShortestPath(layout, 'A', 'D', 4);

    expect(route.reachable).toBe(false);
    expect(route.pathNodeIds).toEqual([]);
    expect(route.segmentIds).toEqual([]);
    expect(route.totalMeters).toBe(Infinity);
    expect(route.trace.ruleChecksFailed).toContain('GRAPH_REACHABLE');
    expect(route.trace.timestampSec).toBe(4);
  });

  it('sequences reachable stops by nearest neighbour and retains unreachable stops', () => {
    const layout = makeLayout([
      segment('SA', 'A', 'B', 2),
      segment('SB', 'A', 'C', 1),
      segment('CB', 'C', 'B', 1),
      segment('BD', 'B', 'D', 2),
    ], [], ['A', 'B', 'C', 'D', 'E']);

    const sequence = sequencePickStops(layout, 'A', ['B', 'C', 'E'], 'D', 3);
    expect(sequence.stopNodeIds).toEqual(['C', 'B']);
    expect(sequence.legs.map((leg) => leg.route.pathNodeIds)).toEqual([['A', 'C'], ['C', 'B']]);
    expect(sequence.returnRoute?.pathNodeIds).toEqual(['B', 'D']);
    expect(sequence.unreachableStops).toHaveLength(1);
    expect(sequence.unreachableStops[0].stopNodeId).toBe('E');
    expect(sequence.unreachableStops[0].trace.ruleChecksFailed).toContain('GRAPH_REACHABLE');
    expect(sequence.trace.ruleChecksFailed).toContain('ALL_STOPS_REACHABLE');
  });
});

describe('segment reservations and machine timetable', () => {
  it('detects opposing-direction conflicts and any overlap at shared crossings', () => {
    const layout = makeLayout([
      segment('NARROW', 'A', 'B', 2),
      segment('CROSSING', 'B', 'C', 2, { isSharedCrossing: true }),
    ]);
    const table = new SegmentReservationTable(layout);
    table.reserve(reservation('NARROW', 'worker-1', 2, 5, 'FORWARD'));
    table.reserve(reservation('CROSSING', 'worker-2', 2, 5, 'FORWARD'));

    expect(table.getConflicts(reservation('NARROW', 'worker-3', 3, 4, 'FORWARD'))).toHaveLength(0);
    expect(table.getConflicts(reservation('NARROW', 'worker-3', 3, 4, 'REVERSE'))).toHaveLength(1);
    expect(table.getConflicts(reservation('CROSSING', 'worker-3', 3, 4, 'FORWARD'))).toHaveLength(1);
    expect(table.getConflicts(reservation('NARROW', 'worker-1', 3, 4, 'REVERSE'))).toHaveLength(0);
  });

  it('releases agents and prunes reservations that have ended', () => {
    const table = new SegmentReservationTable();
    table.reserve(reservation('AB', 'old-worker', 0, 4, 'FORWARD'));
    table.reserve(reservation('AB', 'active-worker', 3, 8, 'REVERSE'));
    table.pruneBefore(4);
    expect(table.getAll().map((item) => item.agentId)).toEqual(['active-worker']);
    table.releaseAgent('active-worker');
    expect(table.getAll()).toEqual([]);
  });

  it('builds a periodic machine loop with buffered clearance windows', () => {
    const machine: MachinePath = {
      id: 'M1',
      name: 'Test tugger',
      segmentIds: ['AB', 'BC'],
      cycleSeconds: 10,
      clearanceBufferSeconds: 2,
    };
    const layout = makeLayout([
      segment('AB', 'A', 'B', 3),
      segment('BC', 'B', 'C', 3),
    ], [machine]);

    expect(getMachineTimetable(layout, 4, 11)).toEqual([
      { machineId: 'M1', segmentId: 'AB', startSec: 0, endSec: 5 },
      { machineId: 'M1', segmentId: 'BC', startSec: 5, endSec: 10 },
      { machineId: 'M1', segmentId: 'AB', startSec: 10, endSec: 15 },
    ]);
    expect(getMachineClearanceWindows(layout, 4, 6).map(({ segmentId, clearanceStartSec, clearanceEndSec }) => ({
      segmentId,
      clearanceStartSec,
      clearanceEndSec,
    }))).toEqual([
      { segmentId: 'AB', clearanceStartSec: -2, clearanceEndSec: 7 },
      { segmentId: 'BC', clearanceStartSec: 3, clearanceEndSec: 12 },
    ]);
  });
});

describe('local yielding', () => {
  it('uses a configured worker speed to reserve the segment duration', () => {
    const layout = makeLayout([segment('AB', 'A', 'B', 6)]);
    const result = evaluateSegmentEntry({
      layout,
      segmentId: 'AB',
      fromNodeId: 'A',
      toNodeId: 'B',
      agentId: 'worker-1',
      timestampSec: 5,
      reservations: new SegmentReservationTable(layout),
      workerSpeedMps: 3,
    });

    expect(result.action).toBe('PROCEED');
    expect(result.reservation).toMatchObject({ startSec: 5, endSec: 7, direction: 'FORWARD' });
  });

  it('blocks closed segments before evaluating route alternatives', () => {
    const layout = makeLayout([
      segment('AB', 'A', 'B', 2, { status: 'CLOSED' }),
      segment('AC', 'A', 'C', 2),
      segment('CB', 'C', 'B', 2),
    ]);
    const result = evaluateSegmentEntry({
      layout,
      segmentId: 'AB',
      fromNodeId: 'A',
      toNodeId: 'B',
      agentId: 'worker-1',
      timestampSec: 0,
      reservations: new SegmentReservationTable(layout),
    });

    expect(result.action).toBe('BLOCKED');
    expect(result.trace.ruleChecksFailed).toContain('SEGMENT_OPEN');
  });

  it('replans around machine clearance when the alternate route costs less than waiting', () => {
    const machine: MachinePath = {
      id: 'M1',
      name: 'Test tugger',
      segmentIds: ['AB', 'BD'],
      cycleSeconds: 12,
      clearanceBufferSeconds: 1,
    };
    const layout = makeLayout([
      segment('AB', 'A', 'B', 2, { isSharedCrossing: true }),
      segment('BD', 'B', 'D', 2),
      segment('AC', 'A', 'C', 2),
      segment('CB', 'C', 'B', 2),
    ], [machine]);
    const table = new SegmentReservationTable(layout);
    const result = evaluateSegmentEntry({
      layout,
      segmentId: 'AB',
      fromNodeId: 'A',
      toNodeId: 'B',
      agentId: 'worker-1',
      timestampSec: 0,
      reservations: table,
    });

    expect(result.action).toBe('REPLAN');
    expect(result.replanRoute?.segmentIds).toEqual(['AC', 'CB']);
    expect(result.replanCost).toBeLessThan(result.waitCost);
    expect(result.reservation?.segmentId).toBe('AC');
    expect(result.trace.ruleChecksFailed).toContain('CURRENT_SEGMENT_CONFLICT_FREE');
  });

  it('waits past machine clearance when waiting costs less than the detour', () => {
    const machine: MachinePath = {
      id: 'M1',
      name: 'Test tugger',
      segmentIds: ['AB', 'BD'],
      cycleSeconds: 12,
      clearanceBufferSeconds: 1,
    };
    const layout = makeLayout([
      segment('AB', 'A', 'B', 2, { isSharedCrossing: true }),
      segment('BD', 'B', 'D', 2),
      segment('AC', 'A', 'C', 18),
      segment('CB', 'C', 'B', 18),
    ], [machine]);
    const table = new SegmentReservationTable(layout);
    const result = evaluateSegmentEntry({
      layout,
      segmentId: 'AB',
      fromNodeId: 'A',
      toNodeId: 'B',
      agentId: 'worker-1',
      timestampSec: 0,
      reservations: table,
    });

    expect(result.action).toBe('WAIT');
    expect(result.waitSeconds).toBe(7);
    expect(result.reservation?.startSec).toBe(7);
    expect(result.reservation?.startSec).toBeGreaterThanOrEqual(7);
  });

  it('waits for opposing worker traffic when that costs less than rerouting', () => {
    const layout = makeLayout([
      segment('AB', 'A', 'B', 2),
      segment('AC', 'A', 'C', 18),
      segment('CB', 'C', 'B', 18),
    ]);
    const table = new SegmentReservationTable(layout);
    table.reserve(reservation('AB', 'worker-2', 0, 10, 'REVERSE'));
    const result = evaluateSegmentEntry({
      layout,
      segmentId: 'AB',
      fromNodeId: 'A',
      toNodeId: 'B',
      agentId: 'worker-1',
      timestampSec: 0,
      reservations: table,
    });

    expect(result.action).toBe('WAIT');
    expect(result.waitSeconds).toBe(10);
    expect(result.reservation?.startSec).toBe(10);
  });
});
