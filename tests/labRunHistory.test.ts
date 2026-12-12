import { IDBFactory } from 'fake-indexeddb';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BenchmarkResult, LabSession, LabState } from '../src/api/evaluatorLab';
import { claimLabBenchmark, completionCandidate, exportedLabRun, finishLabRun, listLabRuns, newLabRun, outboundComplete, runCanComplete, readLabReport, saveLabReport, saveLabRun, updateLabRun } from '../src/data/labRunHistory';
import { RunComparison } from '../src/components/evaluator/LabRunHistory';
import { labWorkload } from '../src/data/evaluatorWorkloads';

const stats = { putaway: 2, picked: 1, meters: 30, waitSeconds: 4, trips: 1, yields: 0, reroutes: 0, learningUpdates: 0 };
function session(): LabSession {
  return { id: 'synthetic-session', token: 'not-for-history', state: { config: labWorkload('compact', 'mixed', 'normal'), tick: 100, revision: 7,
    stats, stock: [{ skuId: 'LAB-03', binId: 'R01-S1', quantity: 4 }], weights: {}, engineVersion: 'engine-test', simulationVersion: 'sim-test',
    loaded: 1, vehicles: [{ status: 'loading', items: [], cargo: [] }], phase: 'picking', lorry: 'empty', outboundStarted: true,
    outbound: [], loader: { carrying: false } } as unknown as LabState };
}
const run = (id = 'run-1') => newLabRun(session(), 'delivery', id, '2026-12-12T05:00:00.000Z');
beforeAll(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('window', new EventTarget()); });
beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('omashu.lab.history.v1', 1);
    open.onupgradeneeded = () => { open.result.createObjectStore('runs', { keyPath: 'id' }); open.result.createObjectStore('reports'); };
    open.onsuccess = () => { const db = open.result; const tx = db.transaction(['runs', 'reports'], 'readwrite');
      tx.objectStore('runs').clear(); tx.objectStore('reports').clear(); tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
  });
});

it('reconciles a final animation frame that arrives before saved history and start acknowledgement', async () => {
  const source = session();
  const finished = { ...source, state: { ...source.state, phase: 'complete', tick: 150, revision: 8 } };
  const settled = { sessionId: source.id, revision: 8, tick: 150 };
  const shown = new Set<string>();
  expect(completionCandidate([], finished, 'delayed', settled, shown)).toBeUndefined();
  await saveLabRun(newLabRun(source, 'pick', 'delayed', 'now'));
  expect(completionCandidate(await listLabRuns(), finished, 'delayed', settled, shown)).toBeUndefined();
  await updateLabRun('delayed', saved => ({ ...saved, status: 'running' }));
  const candidate = completionCandidate(await listLabRuns(), finished, 'delayed', settled, shown);
  expect(candidate?.id).toBe('delayed');
  // Pending benchmarks do not suppress successful simulation completion.
  expect(candidate?.benchmark.status).toBe('pending');
  shown.add('delayed');
  expect(completionCandidate(await listLabRuns(), finished, 'delayed', settled, shown)).toBeUndefined();
});

it('waits for the current session revision to finish displaying and rejects stale or already-seen completion', () => {
  const source = session();
  const finished = { ...source, state: { ...source.state, phase: 'complete', tick: 150, revision: 8 } };
  const saved = { ...run(), status: 'complete' as const };
  const settled = { sessionId: source.id, revision: 8, tick: 150 };
  const find = (stamp: typeof settled | null, rows = [saved], next = finished) => completionCandidate(rows, next, saved.id, stamp, new Set());
  expect(find(null)).toBeUndefined();
  expect(find({ ...settled, revision: 7 })).toBeUndefined();
  expect(find({ ...settled, sessionId: 'previous-session' })).toBeUndefined();
  expect(find({ ...settled, tick: 149 })).toBeUndefined();
  expect(find(settled)?.id).toBe(saved.id);
  expect(find(settled, [{ ...saved, popupSeen: true }])).toBeUndefined();
  for (const phase of ['stopped', 'timeout']) expect(find(settled, [saved], { ...finished, state: { ...finished.state, phase } })).toBeUndefined();
  expect(find(settled, [saved], { ...finished, state: { ...finished.state, outboundStarted: false } })).toBeUndefined();
});

it('snapshots the opening warehouse without storing the simulation capability', () => {
  const source = session(); const saved = newLabRun(source, 'delivery', 'run-1', '2026-12-12T05:00:00Z');
  source.state.stock[0].quantity = 0;
  expect(saved.initial.stock[0].quantity).toBe(4);
  expect(JSON.stringify(saved)).not.toContain(source.token);
  expect(saved.status).toBe('starting');
});

it('requires final outbound loading, rather than a stopped or intermediate warehouse', () => {
  const state = { ...session().state, phase: 'complete' };
  expect(outboundComplete(state)).toBe(true);
  expect(outboundComplete({ ...state, phase: 'stopped' })).toBe(false);
  expect(outboundComplete({ ...state, outboundStarted: false })).toBe(false);
  expect(outboundComplete({ ...state, loader: { ...state.loader!, carrying: true } })).toBe(false);
  expect(outboundComplete({ ...state, outbound: [{ id: 'p', enteredAt: 1, startDistance: 1 }] })).toBe(false);
});

it('records per-run deltas and truthful stop/timeout outcomes', () => {
  const saved = { ...run(), status: 'running' as const }; const state = { ...session().state, phase: 'complete', tick: 150, loaded: 5, stats: { ...stats, putaway: 8, picked: 5, meters: 80 } };
  const complete = finishLabRun(saved, state, '2026-12-12T05:01:00Z');
  expect(complete.status).toBe('complete'); expect(complete.observed?.seconds).toBe(50);
  expect(complete.observed?.stats.meters).toBe(50); expect(complete.observed?.stats.putaway).toBe(6); expect(complete.observed?.loaded).toBe(4);
  expect(finishLabRun(saved, { ...state, phase: 'stopped' }, 'now').status).toBe('stopped');
  expect(finishLabRun(saved, { ...state, phase: 'timeout' }, 'now').status).toBe('timeout');
});

it('retains separate runs and rejects a duplicate start record', async () => {
  await saveLabRun(run()); await saveLabRun(run('run-2'));
  await expect(saveLabRun(run())).rejects.toThrow();
  expect((await listLabRuns()).map(r => r.id).sort()).toEqual(['run-1', 'run-2']);
});

it('grants one cross-tab job lease, recovers expired leases and never starts an unacknowledged run', async () => {
  await saveLabRun(run()); expect(await claimLabBenchmark('run-1', 'tab-1', 100)).toBeUndefined();
  await updateLabRun('run-1', r => ({ ...r, status: 'running' }));
  const claims = await Promise.all([claimLabBenchmark('run-1', 'tab-1', 100), claimLabBenchmark('run-1', 'tab-2', 100)]);
  expect(claims.filter(Boolean)).toHaveLength(1);
  expect(await claimLabBenchmark('run-1', 'tab-3', 1000)).toBeUndefined();
  expect((await claimLabBenchmark('run-1', 'tab-3', 90200))?.benchmark.lease?.owner).toBe('tab-3');
});

it('saves complete reports atomically and reads them independently of active sessions', async () => {
  await saveLabRun(run());
  const result = { configuration: run().config, summaries: [{ policy: 'coupled_omashu', duration: 100 }], runs: [] } as unknown as BenchmarkResult;
  await expect(saveLabReport('run-1', { id: 'job-1', status: 'running', progress: 10 })).rejects.toThrow();
  await updateLabRun('run-1', r => ({ ...r, benchmark: { ...r.benchmark, identity: { id: 'worker', token: 'worker-secret' } } }));
  await saveLabReport('run-1', { id: 'job-1', status: 'complete', progress: 100, result });
  const saved = (await listLabRuns())[0];
  expect(saved.benchmark.status).toBe('complete'); expect(saved.benchmark.identity).toBeUndefined();
  expect(saved.benchmark.summary?.duration).toBe(100);
  expect(await readLabReport('run-1')).toEqual(result);
  expect(JSON.stringify(saved)).not.toContain('summaries');
  expect(JSON.stringify(exportedLabRun({ ...run(), benchmark: { ...run().benchmark, identity: { id: 'worker', token: 'worker-secret' } } }, result))).not.toContain('worker-secret');
});

it('preserves concurrent benchmark and simulation updates without overwriting measurements', async () => {
  await saveLabRun(run());
  await Promise.all([
    updateLabRun('run-1', r => ({ ...r, status: 'complete', popupSeen: true })),
    updateLabRun('run-1', r => ({ ...r, benchmark: { ...r.benchmark, status: 'running', job: { id: 'job-1', status: 'running', progress: 50 } } })),
  ]);
  const saved = (await listLabRuns())[0]; expect(saved.popupSeen).toBe(true); expect(saved.status).toBe('complete'); expect(saved.benchmark.job?.progress).toBe(50);
});

it('compares settings and observed measurements separately from seeded benchmark means', () => {
  const first = run(); const second = { ...run('run-2'), config: { ...run().config, cartCount: 1 } };
  const html = renderToStaticMarkup(createElement(RunComparison, { runs: [first, second] }));
  expect(html).toContain('1 cart'); expect(html).toContain('Observed duration'); expect(html).toContain('Benchmark mean duration'); expect(html).toContain('Pending');
});


it('does not reuse the previous completed warehouse to finish a new retrieval run', () => {
  const previous = { ...session(), state: { ...session().state, phase: 'complete' } };
  const next = newLabRun(previous, 'pick', 'next-pick', '2026-12-12T05:02:00Z');
  expect(runCanComplete(next, previous.state)).toBe(false);
  expect(runCanComplete({ ...next, status: 'running' }, previous.state)).toBe(false);
  expect(finishLabRun(next, previous.state, 'now').status).toBe('starting');
  expect(runCanComplete({ ...next, status: 'running' }, { ...previous.state, tick: previous.state.tick + 10 })).toBe(true);
});


it('completes storing runs without requiring the optional pickup and links the finished run to its report', () => {
  const source=session();source.state.config={...source.state.config,cargo:{everyday:{small:1,standard:0,bulky:0},christmas:{small:0,standard:0,bulky:0},new_year:{small:0,standard:0,bulky:0}}};
  const delivery=newLabRun(source,'delivery','custom-delivery','now');
  expect(delivery.experiment).toBe('placement');
  expect(newLabRun(source,'pick','custom-pick','now').experiment).toBe('baseline');
  const stored={...source.state,phase:'complete',outboundStarted:false,tick:source.state.tick+10,
    scanned:source.state.config.manifest.length,parcels:[],loaded:0};
  const running={...delivery,status:'running' as const};
  expect(finishLabRun(running,stored,'later').status).toBe('complete');
  expect(runCanComplete(running,stored)).toBe(true);
  expect(runCanComplete({...running,kind:'pick'},stored)).toBe(false);
  expect(completionCandidate([running],{...source,state:stored},running.id,
    {sessionId:source.id,revision:stored.revision,tick:stored.tick},new Set())?.id).toBe(running.id);
  expect(runCanComplete(running,{...stored,scanned:0})).toBe(false);
  expect(runCanComplete(running,{...stored,parcels:[{id:'waiting',enteredAt:0}]})).toBe(false);
});

it('recognises the reported 14-stored, zero-picked completed session even while benchmarks are ready first', () => {
  const source=session();const saved={...newLabRun(source,'delivery','storing-14','now'),status:'running' as const};
  const finished={...source,state:{...source.state,phase:'complete',tick:323,revision:20,outboundStarted:false,
    scanned:source.state.config.manifest.length,parcels:[],loaded:0,stats:{...stats,putaway:14,picked:0,meters:190,waitSeconds:161}}};
  expect(finishLabRun(saved,finished.state,'later').status).toBe('complete');
  expect(completionCandidate([{...saved,benchmark:{...saved.benchmark,status:'complete'}}],finished,saved.id,
    {sessionId:source.id,revision:20,tick:323},new Set())?.id).toBe(saved.id);
});
