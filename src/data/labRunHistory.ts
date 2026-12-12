import type { BenchmarkResult, LabIdentity, LabJob, LabOpeningState, LabSession, LabState, LabSummary } from '../api/evaluatorLab';
import type { LabConfig } from './evaluatorWorkloads';

export type RunStatus = 'starting' | 'running' | 'complete' | 'stopped' | 'timeout' | 'interrupted' | 'comparison';
export interface LabRun {
  version: 1; id: string; sessionId: string; startedAt: string; endedAt?: string;
  kind: 'delivery' | 'pick'; experiment?: 'baseline' | 'seasonal' | 'placement'; status: RunStatus; config: LabConfig; initial: LabOpeningState;
  engineVersion: string; simulationVersion?: string; startTick: number; startStats: LabState['stats'];
  observed?: { seconds: number; stats: LabState['stats']; loaded: number };
  startLoaded: number; popupSeen: boolean;
  interventions: { action: string; tick: number }[];
  benchmark: {
    status: 'pending' | 'preparing' | 'queued' | 'running' | 'complete' | 'failed' | 'interrupted';
    key: string; identity?: LabIdentity; job?: Omit<LabJob, 'result'>;
    error?: string; nextAttemptAt?: number; checkedAt?: number; summary?: LabSummary;
    lease?: { owner: string; until: number };
    seasonal?: BenchmarkResult['seasonal'];
  };
}

export function newLabRun(session: LabSession, kind: LabRun['kind'], id: string, now: string): LabRun {
  const s = session.state;
  return structuredClone({ version: 1, id, sessionId: session.id, kind, experiment: kind === 'delivery' && s.config.cargo ? 'placement' : 'baseline', startedAt: now, status: 'starting',
    config: s.config, initial: { stock: s.stock, weights: s.weights }, engineVersion: s.engineVersion,
    simulationVersion: s.simulationVersion, startTick: s.tick, startStats: s.stats, startLoaded: s.loaded ?? 0,
    popupSeen: false, interventions: [], benchmark: { status: 'pending', key: `benchmark-${id}` } });
}

export function outboundComplete(s: LabState): boolean {
  return s.phase === 'complete' && s.outboundStarted === true && s.lorry === 'empty' &&
    !s.outbound?.length && !s.loader?.carrying && s.vehicles.every(v => v.status === 'loading' && !v.items.length && !v.cargo?.length);
}

export function storingComplete(s: LabState): boolean {
  return s.phase === 'complete' && !s.outboundStarted && s.lorry === 'empty' &&
    s.scanned === s.config.manifest.length && !s.parcels.length && !s.outbound?.length && !s.loader?.carrying &&
    s.vehicles.every(v => v.status === 'loading' && !v.items.length && !v.cargo?.length);
}

export function runCanComplete(run: LabRun, state: LabState): boolean {
  return ['running', 'complete'].includes(run.status) && state.tick > run.startTick &&
    (outboundComplete(state) || (run.kind === 'delivery' && storingComplete(state)));
}

export interface SettledLabPlayback { sessionId: string; revision: number; tick: number }
export function completionCandidate(runs: LabRun[], session: LabSession | null, activeId: string | null,
  settled: SettledLabPlayback | null, shown: ReadonlySet<string>): LabRun | undefined {
  if (!session || !settled || settled.sessionId !== session.id || settled.revision !== session.state.revision || settled.tick !== session.state.tick) return;
  return runs.find(run => run.id === activeId && run.sessionId === session.id && !run.popupSeen && !shown.has(run.id) && runCanComplete(run, session.state));
}

export function finishLabRun(run: LabRun, state: LabState, now: string): LabRun {
  const status = runCanComplete(run, state) ? 'complete' : state.phase === 'stopped' ? 'stopped' : state.phase === 'timeout' ? 'timeout' : run.status;
  const stats = Object.fromEntries(Object.entries(state.stats).map(([key, value]) =>
    [key, Math.max(0, value - (run.startStats[key as keyof LabState['stats']] ?? 0))])) as LabState['stats'];
  return { ...run, status, endedAt: ['complete', 'stopped', 'timeout'].includes(status) ? now : run.endedAt,
    observed: { seconds: Math.max(0, state.tick - run.startTick), stats, loaded: Math.max(0, (state.loaded ?? 0) - run.startLoaded) } };
}

// Keep metadata small: reports are read only when opened, never on the playback polling loop.
const DB_NAME = 'omashu.lab.history.v1';
const CHANGED = 'omashu-lab-history-changed';
let database: Promise<IDBDatabase> | undefined;
let channel: BroadcastChannel | undefined;
function notify() {
  window.dispatchEvent(new Event(CHANGED));
  channel?.postMessage('changed');
}
function db(): Promise<IDBDatabase> {
  if (!database) database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('runs', { keyPath: 'id' });
      request.result.createObjectStore('reports');
    };
    request.onerror = () => reject(new Error('Browser run history could not be opened. Check browser storage permissions.'));
    request.onblocked = () => reject(new Error('Close other Lab tabs to update browser run history.'));
    request.onsuccess = () => {
      const result = request.result;
      result.onversionchange = () => { result.close(); database = undefined; };
      resolve(result);
    };
  }).catch(error => { database = undefined; throw error; });
  return database;
}
function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(new Error('Run history could not be saved. Browser storage may be full. Export saved reports before freeing space.'));
  });
}
export async function listLabRuns(): Promise<LabRun[]> {
  const connection = await db();
  return new Promise((resolve, reject) => {
    const request = connection.transaction('runs').objectStore('runs').getAll();
    request.onsuccess = () => resolve((request.result as LabRun[]).sort((a, b) => b.startedAt.localeCompare(a.startedAt)));
    request.onerror = () => reject(new Error('Saved run history could not be read.'));
  });
}
export async function saveLabRun(run: LabRun): Promise<void> {
  const connection = await db(); const tx = connection.transaction('runs', 'readwrite');
  const done = committed(tx); tx.objectStore('runs').add(run); await done; notify();
}
export async function updateLabRun(id: string, change: (run: LabRun) => LabRun): Promise<void> {
  const connection = await db(); const tx = connection.transaction('runs', 'readwrite');
  const done = committed(tx); const store = tx.objectStore('runs'); const request = store.get(id);
  request.onsuccess = () => { if (request.result) store.put(change(request.result as LabRun)); };
  await done; notify();
}
export async function claimLabBenchmark(id: string, owner: string, now: number): Promise<LabRun | undefined> {
  let claimed: LabRun | undefined;
  await updateLabRun(id, run => {
    if (run.status === 'starting' || !['pending', 'preparing', 'queued', 'running'].includes(run.benchmark.status) ||
      (run.benchmark.lease && run.benchmark.lease.until >= now)) return run;
    claimed = { ...run, benchmark: { ...run.benchmark, lease: { owner, until: now + 90000 } } };
    return claimed;
  });
  return claimed;
}
export function exportedLabRun(run: LabRun, result?: BenchmarkResult) {
  return { ...run, benchmark: { status: run.benchmark.status, error: run.benchmark.error, result } };
}
export async function saveLabReport(id: string, job: LabJob): Promise<void> {
  if (!job.result || job.status !== 'complete') throw new Error('The benchmark report is not complete.');
  const connection = await db(); const tx = connection.transaction(['runs', 'reports'], 'readwrite');
  const done = committed(tx); const store = tx.objectStore('runs'); const request = store.get(id);
  request.onsuccess = () => {
    const run = request.result as LabRun | undefined; if (!run) return;
    const { result, ...metadata } = job;
    tx.objectStore('reports').put(result, id);
    store.put({ ...run, benchmark: { status: 'complete', key: run.benchmark.key, job: metadata,
      summary: result!.summaries.find(row => row.policy === 'coupled_omashu'),
      seasonal: result!.seasonal ? { ...result!.seasonal, runs: result!.seasonal.runs.map(row => ({ ...row, placements: undefined })) } : undefined } });
  };
  await done; notify();
}
export async function readLabReport(id: string): Promise<BenchmarkResult | undefined> {
  const connection = await db();
  return new Promise((resolve, reject) => {
    const request = connection.transaction('reports').objectStore('reports').get(id);
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new Error('The saved report could not be read.'));
  });
}
export function watchLabHistory(listener: () => void): () => void {
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(DB_NAME);
    channel.onmessage = () => window.dispatchEvent(new Event(CHANGED));
  }
  window.addEventListener(CHANGED, listener);
  return () => window.removeEventListener(CHANGED, listener);
}
