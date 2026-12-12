import { createDefaultLayout } from '../../data/defaultWarehouse';
import type {
  GraphSegment,
  MachinePath,
  RackBin,
  SizeEnvelope,
  WarehouseLayout,
  ZoneId,
} from '../../types';

import { physicalRackId } from './shelves';

export const GRID_SIZE = 24;
export const snapToGrid = (value: number) => Math.round(value / GRID_SIZE) * GRID_SIZE;

function unique(layout: WarehouseLayout, id: string): void {
  if ([...layout.nodes, ...layout.segments, ...layout.bins, ...layout.machines].some((item) => item.id === id)) {
    throw new Error(`Duplicate layout ID: ${id}`);
  }
}

function point(layout: WarehouseLayout, x: number, y: number) {
  const position = { x: snapToGrid(x), y: snapToGrid(y) };
  if (position.x < 0 || position.y < 0 || position.x > layout.width || position.y > layout.height) {
    throw new Error('Position is outside the warehouse.');
  }
  return position;
}

export function addRack(layout: WarehouseLayout, bin: RackBin): WarehouseLayout {
  unique(layout, bin.id);
  if (!layout.nodes.some((node) => node.id === bin.accessNodeId)) throw new Error('Rack access node is missing.');
  if (!Number.isSafeInteger(bin.maxCapacityUnits) || bin.maxCapacityUnits < 1) throw new Error('Invalid rack capacity.');
  return { ...layout, bins: [...layout.bins, { ...bin, ...point(layout, bin.x, bin.y) }] };
}

export function moveRack(layout: WarehouseLayout, id: string, x: number, y: number): WarehouseLayout {
  if (!layout.bins.some((bin) => bin.id === id)) throw new Error('Rack is missing.');
  const position = point(layout, x, y);
  return { ...layout, bins: layout.bins.map((bin) => physicalRackId(bin) === physicalRackId(layout.bins.find(row => row.id === id)!) ? { ...bin, ...position } : bin) };
}

export function resizeRack(layout: WarehouseLayout, id: string, capacity: number): WarehouseLayout {
  if (!layout.bins.some((bin) => bin.id === id)) throw new Error('Rack is missing.');
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new Error('Invalid rack capacity.');
  return { ...layout, bins: layout.bins.map((bin) => bin.id === id ? { ...bin, maxCapacityUnits: capacity } : bin) };
}

export function deleteRack(layout: WarehouseLayout, id: string): WarehouseLayout {
  if (!layout.bins.some((bin) => bin.id === id)) throw new Error('Rack is missing.');
  return { ...layout, bins: layout.bins.filter((bin) => physicalRackId(bin) !== physicalRackId(layout.bins.find(row => row.id === id)!)) };
}

export function addAisle(layout: WarehouseLayout, segment: GraphSegment): WarehouseLayout {
  unique(layout, segment.id);
  if (segment.from === segment.to || !layout.nodes.some((node) => node.id === segment.from)
    || !layout.nodes.some((node) => node.id === segment.to) || segment.lengthMeters <= 0) {
    throw new Error('Aisle requires two existing nodes and a positive length.');
  }
  return { ...layout, segments: [...layout.segments, { ...segment }] };
}

export function deleteAisle(layout: WarehouseLayout, id: string): WarehouseLayout {
  const segment = layout.segments.find((item) => item.id === id);
  if (!segment) throw new Error('Aisle is missing.');
  if (layout.machines.some((machine) => machine.segmentIds.includes(id))) {
    throw new Error('Remove the machine track using this aisle first.');
  }
  return { ...layout, segments: layout.segments.filter((item) => item.id !== id) };
}

/** Explicitly confirmed removal; keep whole remaining machine routes valid. */
export function deleteAisleAndTracks(layout: WarehouseLayout, id: string): WarehouseLayout {
  return deleteAisle({ ...layout, machines: layout.machines.filter(machine => !machine.segmentIds.includes(id)) }, id);
}

export function addMachineTrack(layout: WarehouseLayout, machine: MachinePath): WarehouseLayout {
  unique(layout, machine.id);
  if (!machine.segmentIds.length || machine.segmentIds.some((id) => !layout.segments.some((segment) => segment.id === id))
    || machine.cycleSeconds <= 0 || machine.clearanceBufferSeconds < 0) throw new Error('Invalid machine track.');
  return { ...layout, machines: [...layout.machines, { ...machine, segmentIds: [...machine.segmentIds] }] };
}

export function deleteMachineTrack(layout: WarehouseLayout, id: string): WarehouseLayout {
  if (!layout.machines.some((machine) => machine.id === id)) throw new Error('Machine track is missing.');
  return { ...layout, machines: layout.machines.filter((machine) => machine.id !== id) };
}

export function moveStation(layout: WarehouseLayout, kind: 'receiving' | 'dispatch', x: number, y: number): WarehouseLayout {
  const station = layout.nodes.find((node) => node.kind === kind);
  if (!station) throw new Error('Station is missing.');
  return moveLayoutNode(layout, station.id, x, y);
}

/** Move a connected point without changing graph or shelf identity. */
export function moveLayoutNode(layout: WarehouseLayout, id: string, x: number, y: number): WarehouseLayout {
  const source = layout.nodes.find(node => node.id === id);
  if (!source) throw new Error('Junction is missing.');
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Position must be finite.');
  const position = point(layout, x, y);
  if (position.x === source.x && position.y === source.y) return layout;
  if (layout.nodes.some(node => node.id !== id && node.x === position.x && node.y === position.y)) {
    throw new Error('Junctions cannot overlap. Connect them with an aisle instead.');
  }
  const dx = position.x - source.x, dy = position.y - source.y;
  const bins = layout.bins.map(bin => bin.accessNodeId === id ? { ...bin, x: bin.x + dx, y: bin.y + dy } : bin);
  if (bins.some(bin => bin.x < 0 || bin.y < 0 || bin.x > layout.width || bin.y > layout.height)) {
    throw new Error('Moving this junction would put a rack outside the warehouse.');
  }
  const nodes = layout.nodes.map(node => node.id === id ? { ...node, ...position } : node);
  const segments = layout.segments.map(segment => {
    if (segment.from !== id && segment.to !== id) return segment;
    const other = layout.nodes.find(node => node.id === (segment.from === id ? segment.to : segment.from));
    if (!other) throw new Error('Connected junction is missing.');
    const before = Math.hypot(source.x - other.x, source.y - other.y);
    const after = Math.hypot(position.x - other.x, position.y - other.y);
    if (!after) throw new Error('Connected junctions cannot overlap.');
    // Preserve each segment's configured map-to-metre scale.
    return { ...segment, lengthMeters: segment.lengthMeters * after / (before || 12) };
  });
  return { ...layout, nodes, bins, segments };
}

export function validateConnectivity(layout: WarehouseLayout): { connected: boolean; unreachableBinIds: string[] } {
  const receiving = layout.nodes.find((node) => node.kind === 'receiving');
  const dispatch = layout.nodes.find((node) => node.kind === 'dispatch');
  if (!receiving || !dispatch) return { connected: false, unreachableBinIds: layout.bins.map((bin) => bin.id) };
  const visited = new Set([receiving.id]);
  const queue = [receiving.id];
  while (queue.length) {
    const current = queue.shift()!;
    for (const segment of layout.segments) {
      if (segment.status === 'CLOSED') continue;
      const next = segment.from === current ? segment.to : segment.to === current ? segment.from : null;
      if (next && !visited.has(next)) { visited.add(next); queue.push(next); }
    }
  }
  return {
    connected: visited.has(dispatch.id),
    unreachableBinIds: layout.bins.filter((bin) => !visited.has(bin.accessNodeId)).map((bin) => bin.id),
  };
}

export interface LayoutHistory {
  present: WarehouseLayout;
  past: WarehouseLayout[];
  future: WarehouseLayout[];
}

export const createLayoutHistory = (layout: WarehouseLayout): LayoutHistory => ({ present: layout, past: [], future: [] });
export function editLayout(history: LayoutHistory, edit: (layout: WarehouseLayout) => WarehouseLayout): LayoutHistory {
  const next = edit(history.present);
  return next === history.present ? history : { present: next, past: [...history.past, history.present], future: [] };
}
export function undoLayout(history: LayoutHistory): LayoutHistory {
  if (!history.past.length) return history;
  return { present: history.past[history.past.length - 1], past: history.past.slice(0, -1), future: [history.present, ...history.future] };
}
export function redoLayout(history: LayoutHistory): LayoutHistory {
  if (!history.future.length) return history;
  return { present: history.future[0], past: [...history.past, history.present], future: history.future.slice(1) };
}

const DARAZ_AISLES = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'] as const;
const DARAZ_SLOT_ENVELOPES: readonly SizeEnvelope[] = ['S', 'M', 'M', 'L', 'L', 'XL', 'XXL', 'XXL'];
const DARAZ_SLOT_ROWS_Y = [144, 144, 192, 192, 288, 288, 336, 336] as const;
const DARAZ_BIN_CAPACITY = 150;
const ENVELOPE_RANK: readonly SizeEnvelope[] = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL'];

/**
 * Builds a 500-package Daraz warehouse layout preset (48 open bins, 7,200 units capacity)
 * without mutating `base` or `createDefaultLayout()`.
 */
export function createDaraz500LayoutPreset(base: WarehouseLayout = createDefaultLayout()): WarehouseLayout {
  const existingBins = new Map(base.bins.map((bin) => [bin.id, bin]));
  const cloned: WarehouseLayout = {
    ...base,
    id: 'daraz-500-preset',
    name: 'Daraz 500-Package 6-Aisle / 3-Zone Warehouse',
    zones: [...base.zones],
    nodes: base.nodes.map((node) => ({ ...node })),
    segments: base.segments.map((segment) => ({ ...segment })),
    machines: base.machines.map((machine) => ({
      ...machine,
      segmentIds: [...machine.segmentIds],
    })),
    bins: [],
  };

  const bins: RackBin[] = [];
  DARAZ_AISLES.forEach((aisleId, idx) => {
    const accessNode = cloned.nodes.find(
      (node) => node.kind === 'rack_access' && (node.id === `MID_${aisleId}` || node.label === aisleId),
    ) ?? cloned.nodes.find((node) => node.id === `MID_${aisleId}`);

    if (!accessNode) {
      throw new Error(`Missing rack access node for aisle ${aisleId}.`);
    }

    const zoneId: ZoneId = accessNode.zoneId ?? (idx < 2 ? 'Z1' : idx < 4 ? 'Z2' : 'Z3');
    const centerX = snapToGrid(accessNode.x);

    for (let slot = 0; slot < DARAZ_SLOT_ENVELOPES.length; slot++) {
      const slotNumber = slot + 1;
      const binId = `${aisleId}-B0${slotNumber}`;
      const existing = existingBins.get(binId);
      if (existing?.rackId) {
        bins.push(...base.bins.filter(bin => bin.rackId === existing.rackId).map(bin => ({...bin})));
        continue;
      }
      const specEnvelope = DARAZ_SLOT_ENVELOPES[slot];
      const maxEnvelope =
        existing && ENVELOPE_RANK.indexOf(existing.maxEnvelope) > ENVELOPE_RANK.indexOf(specEnvelope)
          ? existing.maxEnvelope
          : specEnvelope;
      const maxCapacityUnits = existing
        ? Math.max(DARAZ_BIN_CAPACITY, existing.maxCapacityUnits)
        : DARAZ_BIN_CAPACITY;
      const xOffset = slot % 2 === 0 ? -GRID_SIZE : GRID_SIZE;
      const position = point(cloned, centerX + xOffset, DARAZ_SLOT_ROWS_Y[slot]);

      bins.push({
        id: binId,
        zoneId,
        aisleId,
        accessNodeId: accessNode.id,
        x: position.x,
        y: position.y,
        maxEnvelope,
        maxCapacityUnits,
        status: 'OPEN',
      });
    }
  });

  return {
    ...cloned,
    bins,
  };
}
