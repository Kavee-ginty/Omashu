export type SizeEnvelope = 'XXS' | 'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL';

export const SIZE_ENVELOPE_ORDER: Record<SizeEnvelope, number> = {
  XXS: 1,
  XS: 2,
  S: 3,
  M: 4,
  L: 5,
  XL: 6,
  XXL: 7,
};

export type HandlingUnit = 'item' | 'carton' | 'pallet' | 'roll';

export type ZoneId = 'Z1' | 'Z2' | 'Z3';

export type SegmentStatus = 'OPEN' | 'CLOSED';

export interface GraphNode {
  id: string;
  x: number;
  y: number;
  kind: 'receiving' | 'dispatch' | 'intersection' | 'rack_access';
  zoneId?: ZoneId;
  label?: string;
}

export interface GraphSegment {
  id: string;
  from: string;
  to: string;
  lengthMeters: number;
  aisleId?: string;
  zoneId?: ZoneId;
  isSharedCrossing: boolean;
  status: SegmentStatus;
}

export interface RackBin {
  /** Shelves share a rack footprint and access point. Absent on legacy layouts. */
  rackId?: string;
  rackNumber?: number;
  /** Numbered from the bottom, starting at 1. */
  shelfNumber?: number;
  /** Synthetic/configured service effort, not a physical safety certification. */
  handlingSeconds?: number;
  allowedHandlingUnits?: HandlingUnit[];
  id: string;
  zoneId: ZoneId;
  aisleId: string;
  accessNodeId: string;
  x: number;
  y: number;
  maxEnvelope: SizeEnvelope;
  maxCapacityUnits: number;
  status: 'OPEN' | 'RESTRICTED';
}

export interface MachinePath {
  id: string;
  name: string;
  segmentIds: string[];
  cycleSeconds: number;
  clearanceBufferSeconds: number;
}

export interface WarehouseLayout {
  id: string;
  name: string;
  width: number;
  height: number;
  zones: ZoneId[];
  nodes: GraphNode[];
  segments: GraphSegment[];
  bins: RackBin[];
  machines: MachinePath[];
}
