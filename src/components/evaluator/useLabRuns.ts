import { useEffect, useRef, useState } from 'react';
import { LabApiError, labBenchmarkWorker } from '../../api/evaluatorLab';
import { claimLabBenchmark, listLabRuns, saveLabReport, updateLabRun, watchLabHistory, type LabRun } from '../../data/labRunHistory';

export function useLabRuns() {
  const [runs, setRuns] = useState<LabRun[]>([]);
  const [storageError, setStorageError] = useState('');
  const [ready, setReady] = useState(false);
  const pumping = useRef(false);
  const owner = useRef(crypto.randomUUID());
  useEffect(() => {
    let active = true;
    let workerVerified = false;
    const refresh = async () => {
      try { const rows = await listLabRuns(); if (active) { setRuns(rows); setReady(true); setStorageError(''); } }
      catch (error) { if (active) setStorageError((error as Error).message); }
    };
    const pump = async () => {
      if (pumping.current) return;
      pumping.current = true;
      let claimed: LabRun | undefined;
      try {
        const rows = await listLabRuns();
        const next = rows.filter(run => run.status !== 'starting' &&
          ['pending', 'preparing', 'queued', 'running'].includes(run.benchmark.status) &&
          (run.benchmark.nextAttemptAt ?? 0) <= Date.now() &&
          (!run.benchmark.lease || run.benchmark.lease.until < Date.now()))
          .sort((a, b) => (a.benchmark.checkedAt ?? 0) - (b.benchmark.checkedAt ?? 0))[0];
        if (!next) return;
        // One lease per run prevents two tabs from creating two worker jobs.
        claimed = await claimLabBenchmark(next.id, owner.current, Date.now());
        if (!claimed) return;
        let run: LabRun = claimed;
        if (!run.benchmark.job) {
          if (!workerVerified) {
            const capabilities = await labBenchmarkWorker.capabilities();
            if (!capabilities.dedicatedBenchmarkWorker) throw new Error('A dedicated benchmark worker is required. Simulation playback is unaffected.');
            workerVerified = true;
          }
          if (!run.benchmark.identity) {
            const session = await labBenchmarkWorker.create(run.config);
            const identity = { id: session.id, token: session.token };
            await updateLabRun(run.id, current => ({ ...current, benchmark: { ...current.benchmark, identity, status: 'preparing' } }));
            run = { ...run, benchmark: { ...run.benchmark, identity } };
          }
          const job = run.experiment === 'placement' ? await labBenchmarkWorker.placement(run.benchmark.identity!, run.initial, run.benchmark.key)
            : run.experiment === 'seasonal' ? await labBenchmarkWorker.seasonal(run.benchmark.identity!, run.initial, run.benchmark.key)
            : await labBenchmarkWorker.start(run.benchmark.identity!, run.config, run.initial, run.kind, run.benchmark.key);
          await updateLabRun(run.id, current => ({ ...current, benchmark: { ...current.benchmark,
            job, status: job.status === 'complete' ? 'queued' : job.status === 'cancelled' ? 'interrupted' : job.status as LabRun['benchmark']['status'], error: undefined, checkedAt: Date.now(), nextAttemptAt: undefined } }));
        } else {
          const job = await labBenchmarkWorker.job(run.benchmark.identity!, run.benchmark.job.id);
          if (job.status === 'complete') await saveLabReport(run.id, job);
          else await updateLabRun(run.id, current => ({ ...current, benchmark: { ...current.benchmark,
            job, status: job.status === 'cancelled' ? 'interrupted' : job.status as LabRun['benchmark']['status'], error: job.error, checkedAt: Date.now(), nextAttemptAt: undefined } }));
        }
      } catch (error) {
        if (claimed) {
          const transient = error instanceof LabApiError && ['NETWORK', 'LAB_RATE_LIMIT', 'BENCHMARK_BUSY'].includes(error.code);
          const lost = error instanceof LabApiError && ['LAB_SESSION_NOT_FOUND', 'JOB_NOT_FOUND'].includes(error.code);
          try { await updateLabRun(claimed.id, run => ({ ...run, benchmark: { ...run.benchmark,
            status: transient ? run.benchmark.status : lost ? 'interrupted' : 'failed', error: (error as Error).message,
            checkedAt: Date.now(), nextAttemptAt: transient ? Date.now() + 15000 : undefined } })); }
          catch (storage) { if (active) setStorageError((storage as Error).message); }
        } else if (active) setStorageError((error as Error).message);
      } finally {
        if (claimed) {
          try { await updateLabRun(claimed.id, run => run.benchmark.lease?.owner === owner.current
            ? { ...run, benchmark: { ...run.benchmark, lease: undefined } } : run); }
          catch (error) { if (active) setStorageError((error as Error).message); }
        }
        pumping.current = false;
      }
    };
    const changed = () => { void refresh(); void pump(); };
    const unwatch = watchLabHistory(changed);
    void refresh(); void pump();
    const timer = window.setInterval(() => { void pump(); }, 2500);
    return () => { active = false; unwatch(); clearInterval(timer); };
  }, []);
  const retry = (id: string) => updateLabRun(id, run => {
    const terminal = ['failed', 'interrupted'].includes(run.benchmark.status);
    return { ...run, benchmark: terminal ? { status: 'pending', key: `benchmark-${crypto.randomUUID()}` }
      : { ...run.benchmark, nextAttemptAt: 0, error: undefined } };
  });
  return { runs, ready, storageError, retry };
}
