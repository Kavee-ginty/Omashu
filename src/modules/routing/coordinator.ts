import type { DecisionTrace, GraphSegment, MachinePath, SegmentReservation, WarehouseLayout } from '../../types';
import { findShortestPath, type RouteResult } from './pathfinder';

export const DEFAULT_WORKER_SPEED_MPS = 1.2;

export interface MachineOccupancyWindow {
  machineId: string;
  segmentId: string;
  startSec: number;
  endSec: number;
}

export interface MachineClearanceWindow extends MachineOccupancyWindow {
  clearanceStartSec: number;
  clearanceEndSec: number;
}

export class SegmentReservationTable {
  private reservations: SegmentReservation[] = [];
  private readonly segmentById: Map<string, GraphSegment>;

  constructor(layout?: WarehouseLayout) {
    this.segmentById = new Map((layout?.segments ?? []).map((segment) => [segment.id, segment]));
  }

  reserve(reservation: SegmentReservation): void {
    if (
      !Number.isFinite(reservation.startSec) ||
      !Number.isFinite(reservation.endSec) ||
      reservation.endSec < reservation.startSec
    ) {
      throw new RangeError('Reservation times must be finite and end at or after start.');
    }
    this.reservations.push({ ...reservation });
  }

  releaseAgent(agentId: string): void {
    this.reservations = this.reservations.filter((reservation) => reservation.agentId !== agentId);
  }

  pruneBefore(timestampSec: number): void {
    if (!Number.isFinite(timestampSec)) throw new RangeError('Prune time must be finite.');
    this.reservations = this.reservations.filter((reservation) => reservation.endSec > timestampSec);
  }

  getConflicts(candidate: SegmentReservation, isSharedCrossing?: boolean): SegmentReservation[] {
    if (
      !Number.isFinite(candidate.startSec) ||
      !Number.isFinite(candidate.endSec) ||
      candidate.endSec < candidate.startSec
    ) {
      throw new RangeError('Conflict check times must be finite and end at or after start.');
    }
    const shared = isSharedCrossing ?? this.segmentById.get(candidate.segmentId)?.isSharedCrossing ?? false;
    return this.reservations.filter((reservation) => {
      if (reservation.segmentId !== candidate.segmentId || reservation.agentId === candidate.agentId) return false;
      const overlaps = candidate.startSec < reservation.endSec && candidate.endSec > reservation.startSec;
      return overlaps && (shared || reservation.direction !== candidate.direction);
    }).map((reservation) => ({ ...reservation }));
  }

  getAll(): SegmentReservation[] {
    return this.reservations.map((reservation) => ({ ...reservation }));
  }
}

function validateTimeRange(startSec: number, endSec: number): void {
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec < startSec) {
    throw new RangeError('Timetable range must be finite and end at or after start.');
  }
}

export function getMachineTimetable(
  layout: WarehouseLayout,
  startSec: number,
  endSec: number,
): MachineOccupancyWindow[] {
  validateTimeRange(startSec, endSec);
  const windows: MachineOccupancyWindow[] = [];

  for (const machine of layout.machines) {
    if (!Number.isFinite(machine.cycleSeconds) || machine.cycleSeconds <= 0 || machine.segmentIds.length === 0) {
      continue;
    }

    const segmentDuration = machine.cycleSeconds / machine.segmentIds.length;
    const firstCycle = Math.floor(startSec / machine.cycleSeconds) - 1;
    const lastCycle = Math.ceil(endSec / machine.cycleSeconds);
    for (let cycle = firstCycle; cycle <= lastCycle; cycle++) {
      for (let index = 0; index < machine.segmentIds.length; index++) {
        const segmentStart = cycle * machine.cycleSeconds + index * segmentDuration;
        const segmentEnd = segmentStart + segmentDuration;
        if (segmentStart >= endSec || segmentEnd <= startSec) continue;
        windows.push({
          machineId: machine.id,
          segmentId: machine.segmentIds[index],
          startSec: segmentStart,
          endSec: segmentEnd,
        });
      }
    }
  }

  return windows.sort((a, b) => a.startSec - b.startSec || a.machineId.localeCompare(b.machineId));
}

export function getMachineClearanceWindows(
  layout: WarehouseLayout,
  startSec: number,
  endSec: number,
): MachineClearanceWindow[] {
  validateTimeRange(startSec, endSec);
  const maxBuffer = Math.max(0, ...layout.machines.map((machine) =>
    Number.isFinite(machine.clearanceBufferSeconds) ? machine.clearanceBufferSeconds : 0,
  ));
  return getMachineTimetable(layout, startSec - maxBuffer, endSec + maxBuffer)
    .flatMap((window) => {
      const machine: MachinePath | undefined = layout.machines.find((candidate) => candidate.id === window.machineId);
      if (!machine) return [];
      const buffer = Number.isFinite(machine.clearanceBufferSeconds)
        ? Math.max(0, machine.clearanceBufferSeconds)
        : 0;
      const clearanceStartSec = window.startSec - buffer;
      const clearanceEndSec = window.endSec + buffer;
      if (clearanceStartSec > endSec || clearanceEndSec < startSec) return [];
      return [{ ...window, clearanceStartSec, clearanceEndSec }];
    });
}

export type SegmentEntryAction = 'PROCEED' | 'WAIT' | 'REPLAN' | 'BLOCKED';

export interface EvaluateSegmentEntryOptions {
  layout: WarehouseLayout;
  segmentId: string;
  fromNodeId: string;
  toNodeId: string;
  agentId: string;
  timestampSec: number;
  reservations: SegmentReservationTable;
  workerSpeedMps?: number;
}

export interface SegmentEntryDecision {
  action: SegmentEntryAction;
  segmentId: string;
  waitSeconds: number;
  waitCost: number;
  replanCost: number;
  replanRoute?: RouteResult;
  reservation?: SegmentReservation;
  trace: DecisionTrace;
}

function makeTrace(timestampSec: number, passed: string[], failed: string[], reason: string): DecisionTrace {
  return { ruleChecksPassed: passed, ruleChecksFailed: failed, reason, timestampSec };
}

function overlaps(startA: number, endA: number, startB: number, endB: number): boolean {
  return startA < endB && endA > startB;
}

function directionFor(segment: GraphSegment, fromNodeId: string, toNodeId: string): SegmentReservation['direction'] | null {
  if (segment.from === fromNodeId && segment.to === toNodeId) return 'FORWARD';
  if (segment.to === fromNodeId && segment.from === toNodeId) return 'REVERSE';
  return null;
}

function earliestAvailableStart(
  layout: WarehouseLayout,
  table: SegmentReservationTable,
  segment: GraphSegment,
  agentId: string,
  direction: SegmentReservation['direction'],
  startSec: number,
  durationSec: number,
): number {
  let candidateStart = startSec;
  for (let attempt = 0; attempt < 10_000; attempt++) {
    const candidate: SegmentReservation = {
      segmentId: segment.id,
      agentId,
      startSec: candidateStart,
      endSec: candidateStart + durationSec,
      direction,
    };
    let nextStart = candidateStart;
    for (const conflict of table.getConflicts(candidate, segment.isSharedCrossing)) {
      nextStart = Math.max(nextStart, conflict.endSec);
    }
    for (const window of getMachineClearanceWindows(layout, candidate.startSec, candidate.endSec)) {
      if (
        window.segmentId === segment.id &&
        overlaps(candidate.startSec, candidate.endSec, window.clearanceStartSec, window.clearanceEndSec)
      ) {
        nextStart = Math.max(nextStart, window.clearanceEndSec);
      }
    }
    if (nextStart === candidateStart) return candidateStart;
    candidateStart = nextStart;
  }
  return Infinity;
}

function reserveAt(
  table: SegmentReservationTable,
  segment: GraphSegment,
  agentId: string,
  direction: SegmentReservation['direction'],
  startSec: number,
  speedMps: number,
): SegmentReservation {
  const reservation: SegmentReservation = {
    segmentId: segment.id,
    agentId,
    startSec,
    endSec: startSec + segment.lengthMeters / speedMps,
    direction,
  };
  table.reserve(reservation);
  return reservation;
}

export function evaluateSegmentEntry(options: EvaluateSegmentEntryOptions): SegmentEntryDecision {
  const {
    layout,
    segmentId,
    fromNodeId,
    toNodeId,
    agentId,
    timestampSec,
    reservations,
  } = options;
  const speedMps = options.workerSpeedMps ?? DEFAULT_WORKER_SPEED_MPS;
  if (!Number.isFinite(timestampSec)) throw new RangeError('Entry time must be finite.');
  if (!Number.isFinite(speedMps) || speedMps <= 0) throw new RangeError('Worker speed must be a positive finite number.');

  const segment = layout.segments.find((candidate) => candidate.id === segmentId);
  if (!segment) {
    return {
      action: 'BLOCKED', segmentId, waitSeconds: 0, waitCost: Infinity, replanCost: Infinity,
      trace: makeTrace(timestampSec, [], ['SEGMENT_EXISTS'], `Segment ${segmentId} does not exist.`),
    };
  }
  if (segment.status === 'CLOSED') {
    return {
      action: 'BLOCKED', segmentId, waitSeconds: 0, waitCost: Infinity, replanCost: Infinity,
      trace: makeTrace(timestampSec, [], ['SEGMENT_OPEN'], `Segment ${segmentId} is closed.`),
    };
  }
  const direction = directionFor(segment, fromNodeId, toNodeId);
  if (!direction) {
    return {
      action: 'BLOCKED', segmentId, waitSeconds: 0, waitCost: Infinity, replanCost: Infinity,
      trace: makeTrace(timestampSec, ['SEGMENT_OPEN'], ['SEGMENT_MATCHES_ROUTE'], `Segment ${segmentId} does not connect ${fromNodeId} to ${toNodeId}.`),
    };
  }
  if (!Number.isFinite(segment.lengthMeters) || segment.lengthMeters < 0) {
    return {
      action: 'BLOCKED', segmentId, waitSeconds: 0, waitCost: Infinity, replanCost: Infinity,
      trace: makeTrace(timestampSec, ['SEGMENT_OPEN'], ['SEGMENT_LENGTH_VALID'], `Segment ${segmentId} has an invalid length.`),
    };
  }

  const durationSec = segment.lengthMeters / speedMps;
  if (!Number.isFinite(durationSec) || !Number.isFinite(timestampSec + durationSec)) {
    return {
      action: 'BLOCKED', segmentId, waitSeconds: 0, waitCost: Infinity, replanCost: Infinity,
      trace: makeTrace(timestampSec, ['SEGMENT_OPEN'], ['RESERVATION_DURATION_VALID'], `Segment ${segmentId} cannot be reserved with the configured worker speed.`),
    };
  }
  const requestedReservation: SegmentReservation = {
    segmentId,
    agentId,
    startSec: timestampSec,
    endSec: timestampSec + durationSec,
    direction,
  };
  const workerConflicts = reservations.getConflicts(requestedReservation, segment.isSharedCrossing);
  const machineConflicts = getMachineClearanceWindows(layout, requestedReservation.startSec, requestedReservation.endSec)
    .filter((window) => window.segmentId === segmentId && overlaps(
      requestedReservation.startSec,
      requestedReservation.endSec,
      window.clearanceStartSec,
      window.clearanceEndSec,
    ));

  if (workerConflicts.length === 0 && machineConflicts.length === 0) {
    const reservation = reserveAt(reservations, segment, agentId, direction, timestampSec, speedMps);
    return {
      action: 'PROCEED', segmentId, waitSeconds: 0, waitCost: 0, replanCost: Infinity, reservation,
      trace: makeTrace(timestampSec, ['SEGMENT_OPEN', 'WORKER_RESERVATION_CLEAR', 'MACHINE_CLEARANCE_CLEAR', 'SEGMENT_RESERVED'], [], `Proceed through ${segmentId}; the segment is clear for ${durationSec.toFixed(2)}s.`),
    };
  }

  const availableStart = earliestAvailableStart(layout, reservations, segment, agentId, direction, timestampSec, durationSec);
  const waitSeconds = Number.isFinite(availableStart) ? availableStart - timestampSec : Infinity;
  const waitCost = Number.isFinite(waitSeconds) ? waitSeconds + durationSec : Infinity;
  const alternateRoute = findShortestPath(layout, fromNodeId, toNodeId, timestampSec, {
    avoidSegmentIds: new Set([segmentId]),
  });
  let alternateStart = timestampSec;
  let replanCost = Infinity;
  let alternateFirstSegment: GraphSegment | undefined;
  let alternateDirection: SegmentReservation['direction'] | null = null;
  if (alternateRoute.reachable) {
    const firstSegmentId = alternateRoute.segmentIds[0];
    if (firstSegmentId) {
      alternateFirstSegment = layout.segments.find((candidate) => candidate.id === firstSegmentId);
      const firstFrom = alternateRoute.pathNodeIds[0];
      const firstTo = alternateRoute.pathNodeIds[1];
      if (alternateFirstSegment) {
        alternateDirection = directionFor(alternateFirstSegment, firstFrom, firstTo);
      }
      if (!alternateFirstSegment || !alternateDirection) {
        alternateFirstSegment = undefined;
      } else {
        alternateStart = earliestAvailableStart(
          layout,
          reservations,
          alternateFirstSegment,
          agentId,
          alternateDirection,
          timestampSec,
          alternateFirstSegment.lengthMeters / speedMps,
        );
        if (Number.isFinite(alternateStart)) {
          replanCost = alternateRoute.totalMeters / speedMps + alternateStart - timestampSec;
        }
      }
    } else {
      replanCost = 0;
    }
  }

  if (Number.isFinite(replanCost) && replanCost < waitCost) {
    let reservation: SegmentReservation | undefined;
    if (alternateFirstSegment && alternateDirection) {
      reservation = reserveAt(reservations, alternateFirstSegment, agentId, alternateDirection, alternateStart, speedMps);
    }
    return {
      action: 'REPLAN', segmentId, waitSeconds: alternateStart - timestampSec, waitCost, replanCost,
      replanRoute: alternateRoute, reservation,
      trace: makeTrace(
        timestampSec,
        ['SEGMENT_OPEN', 'ALT_ROUTE_REACHABLE', 'ALTERNATE_SEGMENT_CLEAR', 'SEGMENT_RESERVED'],
        ['CURRENT_SEGMENT_CONFLICT_FREE'],
        `Reroute via ${alternateRoute.pathNodeIds.join(' -> ')}; replan cost ${replanCost.toFixed(2)}s is below wait cost ${waitCost.toFixed(2)}s.`,
      ),
    };
  }

  if (Number.isFinite(availableStart)) {
    const reservation = reserveAt(reservations, segment, agentId, direction, availableStart, speedMps);
    const failed = [
      ...(workerConflicts.length > 0 ? ['WORKER_RESERVATION_CLEAR'] : []),
      ...(machineConflicts.length > 0 ? ['MACHINE_CLEARANCE_CLEAR'] : []),
    ];
    return {
      action: 'WAIT', segmentId, waitSeconds, waitCost, replanCost,
      ...(alternateRoute.reachable ? { replanRoute: alternateRoute } : {}),
      reservation,
      trace: makeTrace(
        timestampSec,
        ['SEGMENT_OPEN', 'WAIT_OUTSIDE_CONFLICT_WINDOW', 'SEGMENT_RESERVED'],
        failed,
        `Wait ${waitSeconds.toFixed(2)}s for ${segmentId}; wait cost ${waitCost.toFixed(2)}s is no greater than the available replan cost.`,
      ),
    };
  }

  return {
    action: 'BLOCKED', segmentId, waitSeconds: 0, waitCost, replanCost,
    ...(alternateRoute.reachable ? { replanRoute: alternateRoute } : {}),
    trace: makeTrace(
      timestampSec,
      ['SEGMENT_OPEN'],
      ['WAIT_FEASIBLE', ...(alternateRoute.reachable ? ['ALTERNATE_SEGMENT_CLEAR'] : ['ALT_ROUTE_REACHABLE'])],
      `No safe wait window or feasible alternate route is available for ${segmentId}.`,
    ),
  };
}
