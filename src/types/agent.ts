import type { HandlingUnit, SizeEnvelope, ZoneId } from './warehouse';

export interface SKU {
  id: string;
  barcode?: string;
  name: string;
  handlingUnit: HandlingUnit;
  sizeEnvelope: SizeEnvelope;
  expectedDemand: number; // normalized [0, 1]
  abcClass: 'A' | 'B' | 'C';
  seasonTags?: string[]; // pre-populated or auto-inferred; never entered manually by staff
}

export interface HolidayEvent {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
  seasonTag: string;
  multiplier: number;
  source: 'calendar_api' | 'manual';
}

export interface StockRecord {
  skuId: string;
  binId: string;
  quantity: number;
  confirmed: boolean;
}

export interface OrderLine {
  skuId: string;
  quantity: number;
}

export interface Order {
  id: string;
  wave: number;
  lines: OrderLine[];
  urgency: number; // [0, 1]
  createdAtSec: number;
}

export type RoleId = 'worker' | 'supervisor' | 'evaluator';

export type ConfirmationAction = 'START' | 'ARRIVED' | 'WAIT' | 'RESUME' | 'COMPLETE' | 'EXCEPTION';

export interface AttentionItem {
  id: string;
  kind: 'exception' | 'suggested_move';
  title: string;
  why: string;
  taskId?: string;
  skuId?: string;
  fromBinId?: string;
  toBinId?: string;
  status: 'PENDING' | 'APPROVED' | 'DISMISSED';
}

export interface ConfirmationEvent {
  id: string;
  taskId: string;
  skuId: string;
  zoneId: ZoneId;
  action: ConfirmationAction;
  timestampSec: number;
  note?: string;
}

export interface DecisionTrace {
  ruleChecksPassed: string[];
  ruleChecksFailed: string[];
  reason: string;
  timestampSec: number;
}

export interface PlacementScore {
  binId: string;
  zoneId: ZoneId;
  score: number;
  components: {
    w: number;
    demandDistancePenalty: number; // a * q(i) * D(l)
    pressurePenalty: number;       // b * P(z)
    relocationPenalty: number;     // c * M(i,l)
  };
  exploredRandomly: boolean;
  trace: DecisionTrace;
}

export type MyceliumWeights = Record<string, Record<ZoneId, number>>;

export interface SegmentReservation {
  segmentId: string;
  agentId: string;
  startSec: number;
  endSec: number;
  direction: 'FORWARD' | 'REVERSE';
}

export interface WorkerAgentState {
  id: string;
  label: string;
  available: boolean;
  currentNodeId: string;
  activeTaskId?: string;
  plannedPathNodeIds: string[];
  waitingSecRemaining: number;
  lastTrace?: DecisionTrace;
}

export interface MachineAgentState {
  id: string;
  currentSegmentIndex: number;
  progress: number; // [0, 1]
}

export interface PickTask {
  id: string;
  orderId: string;
  skuId: string;
  binId: string;
  zoneId: ZoneId;
  quantity: number;
  assignedWorkerId?: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'WAITING' | 'COMPLETED' | 'INFEASIBLE';
  startedAtSec?: number;
  completedAtSec?: number;
  waitSeconds: number;
  trace?: DecisionTrace;
}

export interface SimState {
  tickSec: number;
  wave: number;
  isRunning: boolean;
  freezeWeights: boolean;
  demandSurgeMultiplier: number;
  workers: WorkerAgentState[];
  machines: MachineAgentState[];
  tasks: PickTask[];
  reservations: SegmentReservation[];
  events: ConfirmationEvent[];
  weights: MyceliumWeights;
}
