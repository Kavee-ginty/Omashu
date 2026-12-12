import { seededLabWorkload } from '../data/seasonalCargo';
import { labWorkload, type LabConfig } from '../data/evaluatorWorkloads';
export interface LabTrace { ruleChecksPassed: string[]; ruleChecksFailed: string[]; reason: string; timestampSec: number }
export interface LabItem { skuId: string; quantity: number; binId: string }
export interface LabBlockSite { id: string; label: string; location: string; segmentId: string; segmentIds: string[]; x: number; y: number; barrierWidth: number }
export interface LabVehicle {
  id: string; zoneId: string; node: string; home: string; x: number; y: number; heading: number;
  status: 'loading' | 'ready' | 'traveling' | 'blocked'; kind: 'putaway' | 'pick';
  items: LabItem[]; route: string[]; routeIndex: number; bubble: string; bubbleUntil: number;
  cargo?: LabItem[]; routeClaimed?: boolean; reservedPathNodeIds?: string[];
  workerStanding?: boolean;
  cartHandling?: { kind: 'load' | 'unload' | 'putaway' | 'pick' | 'board'; startedAt: number; duration: number; binId?: string; parcelId?: string; dismount?: boolean };
  approval: boolean; taskId: string | null;
}
export interface LabState {
  catalogue?: Record<string, { name: string; sizeEnvelope: 'S' | 'M' | 'L'; theme?: string }>;
  latestPlacement?: { tick: number; id: string; skuId: string; theme: string; binId: string; alternatives: string[]; reason: string; demand: number; baseDemand: number } | null;
  machine?: { id: string; x: number; y: number; heading: number; route: string[]; status: string; held?: boolean } | null;
  outbound?: { id: string; skuId?: string; enteredAt: number; startDistance: number }[];
  loader?: { x: number; y: number; heading: number; carrying: boolean; status: string };
  loaded?: number;
  outboundStarted?: boolean;
  simulationVersion?: string;
  frames?: Partial<LabState>[];
  revision: number; tick: number; config: LabConfig; engineVersion: string; workloadHash: string;
  layout: { id: string; nodes: { id: string; x: number; y: number }[];
    blockSites?: LabBlockSite[];
    segments: { id: string; from: string; to: string; status: string }[];
    racks: { id: string; x: number; y: number; width: number; height: number; zoneId: string }[];
    bins: { id: string; rackId: string; rackNumber: number; shelfNumber: number; zoneId: string; accessNodeId: string; maxCapacityUnits: number }[] };
  vehicles: LabVehicle[]; scanned: number; parcels: { id: string; skuId?: string; enteredAt: number; scannedAt?: number; zoneId?: string; binId?: string }[];
  stock: LabItem[]; events: { id: number; tick: number; category: string; actor?: string; trace: LabTrace }[];
  weights: Record<string, Record<string, number>>; phase: string; wave: number;
  lorry: string; dockedAt: number | null; waiting: string; closure: string | null; closures?: string[];
  stats: { putaway: number; picked: number; meters: number; waitSeconds: number; trips: number; yields: number; reroutes: number; learningUpdates: number };
}
export interface LabSession { id: string; token: string; state: LabState }
export interface LabSummary {
  scenario: string; policy: string; seeds: number; duration: number; meters: number;
  waitSeconds: number; unfinished: number; timeouts: number; difference: number; ci95: [number, number];
  effortMinutes: number; conflictsPer100: number;
}
export interface BenchmarkResult {
  seasonal?: {comparisonKind?: 'seasonal' | 'placement'; changedPlacements: number; pairedPlacements: number; accessByTheme: {theme: string; units: number; awareMeters: number; normalMeters: number}[]; runs: {policy: string; rushStarted: boolean; storing: {duration: number; stored: number; meters: number; waitSeconds?: number; unfinished?: number; outcome?: string}; duration: number; meters: number; waitSeconds: number; picked: number; loaded?: number; unfinished: number; outcome: string}[]; orders: string[]; events: {theme: string; days: number}[]};
  engineVersion: string; simulationVersion: string; presetVersion: number; computeSeconds: number;
  scope: string; configuration: LabConfig; summaries: LabSummary[];
  runs: { seed: number; policy: string; scenario: string; duration: number; unfinished: number;
    outcome: string; workloadHash: string; waves: { wave: number; duration: number; meters: number }[] }[];
  kind?: 'delivery' | 'pick';
  assumptions: Record<string, string | number>;
}
export interface LabJob { id: string; status: string; progress: number; error?: string; result?: BenchmarkResult }
export class LabApiError extends Error {
  constructor(message: string, public code: string) { super(message); }
}
const BASE = (import.meta.env.VITE_LAB_API_URL || import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
async function request<T>(path: string, token?: string, body?: unknown, base = `${BASE}/api/lab`): Promise<T> {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`${base}${path}`, {
      method: body === undefined ? 'GET' : 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const value = await response.json().catch(() => null);
    if (!response.ok) throw new LabApiError(value?.error?.message || 'The Lab request could not be completed.', value?.error?.code || 'REQUEST_FAILED');
    return value as T;
  } catch (error) {
    if (error instanceof LabApiError) throw error;
    throw new LabApiError('The hosted Lab is not reachable. Reconnect and retry.', 'NETWORK');
  } finally { clearTimeout(timer); }
}
export const evaluatorLab = {
  create: (config: LabConfig) => request<LabSession>('/sessions', undefined, config),
  get: (session: LabSession) => request<LabState>(`/sessions/${session.id}`, session.token),
  command: (session: LabSession, action: string, vehicle?: string, ticks = 1, key: string = crypto.randomUUID(), config?: LabConfig) =>
    request<LabState>(`/sessions/${session.id}/commands`, session.token, { action, vehicle, ticks, revision: session.state.revision, key, config }),
  benchmarks: (session: LabSession, workloads: LabConfig[], scope: string, calibration: LabConfig[]) =>
    request<LabJob>(`/sessions/${session.id}/benchmarks`, session.token, { workloads, scope, calibration }),
  job: (session: LabSession, job: string) => request<LabJob>(`/sessions/${session.id}/benchmarks/${job}`, session.token),
  cancel: (session: LabSession, job: string) => request(`/sessions/${session.id}/benchmarks/${job}/cancel`, session.token, {}),
};


export type LabIdentity = Pick<LabSession, 'id' | 'token'>;
export interface LabOpeningState { stock: LabItem[]; weights: LabState['weights'] }
const BENCHMARK_BASE = (import.meta.env.VITE_LAB_BENCHMARK_URL || '/api/lab-benchmarks').replace(/\/+$/, '');
// Never fall back to the simulation host: a worker outage must not affect playback.
export const labBenchmarkWorker = {
  capabilities: () => request<{ dedicatedBenchmarkWorker: boolean }>('/capabilities', undefined, undefined, BENCHMARK_BASE),
  create: (config: LabConfig) => request<LabSession>('/sessions', undefined, config, BENCHMARK_BASE),
  start: (session: LabIdentity, config: LabConfig, initialState: LabOpeningState, kind: 'delivery' | 'pick', key: string) =>
    request<LabJob>(`/sessions/${session.id}/benchmarks`, session.token, {
      workloads: Array.from({ length: 10 }, (_, i) => config.cargo ? seededLabWorkload(config, i + 1) : labWorkload(config.layout, config.load, config.scenario, i + 1, config.conditions, config.cartCount)),
      calibration: [101, 102].map(seed => config.cargo ? seededLabWorkload(config, seed) : labWorkload(config.layout, config.load, config.scenario, seed, config.conditions, config.cartCount)), scope: 'comparison', initialState, kind, key,
    }, BENCHMARK_BASE),
  placement: (session: LabIdentity, initialState: LabOpeningState, key: string) =>
    request<LabJob>(`/sessions/${session.id}/seasonal-comparison`, session.token, { key, initialState, comparison: 'placement' }, BENCHMARK_BASE),
  seasonal: (session: LabIdentity, initialState: LabOpeningState, key: string) =>
    request<LabJob>(`/sessions/${session.id}/seasonal-comparison`, session.token, { key, initialState }, BENCHMARK_BASE),
  job: (session: LabIdentity, id: string) => request<LabJob>(`/sessions/${session.id}/benchmarks/${id}`, session.token, undefined, BENCHMARK_BASE),
};
