import { useEffect, useState } from 'react';
import type { BenchmarkResult } from '../../api/evaluatorLab';
import { exportedLabRun, readLabReport, type LabRun } from '../../data/labRunHistory';
import { cargoTotal, THEMES, SIZES, themeLabel } from '../../data/seasonalCargo';
import { LAB_LAYOUTS, LAB_LOADS } from '../../data/evaluatorWorkloads';
import { LabBenchmarks } from './LabBenchmarks';

const statusLabels = { starting: 'Starting', running: 'In progress when last seen', complete: 'Completed', stopped: 'Stopped', timeout: 'Time limit reached', interrupted: 'Interrupted', comparison: 'Comparison only' };
export function runSettings(run: LabRun): string {
  const c = run.config; const flags = c.conditions;
  return [c.mode === 'pickup' ? 'Pickup' : 'Storing', LAB_LAYOUTS.find(r => r[0] === c.layout)?.[1] ?? c.layout, `${c.cartCount ?? 3} ${(c.cartCount ?? 3) === 1 ? 'cart' : 'carts'}`,
    c.cargo ? `${cargoTotal(c.cargo)} cartons: ${THEMES.map(t => `${themeLabel[t]} ${SIZES.reduce((n, size) => n + c.cargo![t][size], 0)}`).join(', ')}` : LAB_LOADS.find(r => r[0] === c.load)?.[1] ?? c.load,
    c.calendar && Object.entries(c.calendar).filter(([,event]) => event.enabled).map(([theme,event]) => `${themeLabel[theme as 'christmas' | 'new_year']} in ${event.days} days`).join(', '),
    flags?.blockedAisles?.length ? `Blocked: ${flags.blockedAisles.join(', ')}` : 'No blocked aisles',
    flags?.machineCrossing && 'Machine crossing', flags?.christmasNextWeek && 'Christmas next week'].filter(Boolean).join(' · ');
}
const date = (run: LabRun) => new Date(run.startedAt).toLocaleString();
const amount = (value: number | undefined, suffix = '') => value === undefined ? 'Pending' : `${value.toFixed(1)}${suffix}`;

export function RunComparison({ runs }: { runs: LabRun[] }) {
  if (runs.length !== 2) return null;
  const rows: [string, (run: LabRun) => string][] = [
    ['Settings', runSettings], ['Run type', r => r.status === 'comparison' ? 'Preparation comparison' : r.kind === 'pick' ? 'Pickup' : r.observed?.stats.picked ? 'Storing and pickup' : 'Storing'],
    ['Outcome', r => statusLabels[r.status]], ['Configured cartons', r => String(r.config.manifest.length)],
    ['Observed duration', r => r.status === 'comparison' ? 'Not run' : amount(r.observed?.seconds, ' s')],
    ['Stored / picked / loaded', r => r.status === 'comparison' ? 'Not run' : r.observed ? `${r.observed.stats.putaway} / ${r.observed.stats.picked} / ${r.observed.loaded}` : 'Pending'],
    ['Observed travel', r => r.status === 'comparison' ? 'Not run' : amount(r.observed?.stats.meters, ' m')],
    ['Observed waiting', r => r.status === 'comparison' ? 'Not run' : amount(r.observed?.stats.waitSeconds, ' s')],
    ['Loaded parcels per simulated minute', r => r.status === 'comparison' ? 'Not run' : r.observed && r.observed.seconds > 0 ? amount(r.observed.loaded * 60 / r.observed.seconds) : 'Pending'],
    ['Benchmark experiment', r => r.experiment === 'placement' ? '1 paired placement and pickup scenario' : r.experiment === 'seasonal' ? '1 paired seasonal scenario' : r.kind === 'pick' ? '10 seeds, 1 retrieval wave' : '10 seeds, 2 delivery/retrieval waves'],
    ['Benchmark mean duration', r => ['seasonal', 'placement'].includes(r.experiment ?? '') ? 'Paired scenario, not a multi-seed mean' : amount(r.benchmark.summary?.duration, ' s')],
    ['Paired pickup durations (report policy order)', r => r.benchmark.seasonal ? r.benchmark.seasonal.runs.map(row => `${row.duration} s`).join(' / ') : 'Not available'],
    ['Placement decisions changed', r => r.benchmark.seasonal ? `${r.benchmark.seasonal.changedPlacements} / ${r.benchmark.seasonal.pairedPlacements}` : 'Not available'],
    ['Benchmark unfinished / timeouts', r => r.benchmark.seasonal ? r.benchmark.seasonal.runs.map(row => `${row.unfinished} unfinished, ${row.outcome}`).join(' / ') : r.benchmark.summary ? `${r.benchmark.summary.unfinished} / ${r.benchmark.summary.timeouts}` : r.benchmark.status],
    ['Engine / simulator', r => `${r.engineVersion} / ${r.simulationVersion ?? 'Unavailable'}`],
  ];
  return <section className="lab-run-comparison"><h2>Compare runs</h2>
    <p>Observed measurements describe each simulation. Benchmark means describe repeated seeded experiments. Consider load sizes, run outcomes and settings together.</p>
    <div className="lab-table-scroll"><table><thead><tr><th>Measurement</th>{runs.map(r => <th key={r.id}>{date(r)}</th>)}</tr></thead>
      <tbody>{rows.map(([label, value]) => <tr key={label}><th>{label}</th>{runs.map(r => <td key={r.id}>{value(r)}</td>)}</tr>)}</tbody></table></div>
  </section>;
}

export function LabRunHistory({ runs, selectedId, onSelect, onRetry }: {
  runs: LabRun[]; selectedId: string | null; onSelect: (id: string) => void; onRetry: (id: string) => Promise<void>;
}) {
  const [comparison, setComparison] = useState<string[]>([]);
  const [limit, setLimit] = useState(10);
  const [report, setReport] = useState<{ id: string; value: BenchmarkResult } | null>(null);
  const [error, setError] = useState('');
  const selected = runs.find(r => r.id === selectedId) ?? runs[0];
  useEffect(() => {
    let active = true; setError('');
    if (selected?.benchmark.status === 'complete') {
      void readLabReport(selected.id).then(value => {
        if (!active) return;
        if (value) setReport({ id: selected.id, value }); else setError('The saved benchmark report is unavailable.');
      }).catch(e => { if (active) setError((e as Error).message); });
    }
    return () => { active = false; };
  }, [selected?.id, selected?.benchmark.status]);
  const exportRun = async () => {
    if (!selected) return;
    try {
      const result = await readLabReport(selected.id);
      // Export measurements, never the worker's capability token or polling lease.
      const body = exportedLabRun(selected, result);
      const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = `omashu-run-${selected.startedAt.replaceAll(':', '-')}.json`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError((e as Error).message); }
  };
  return <div className="lab-run-history">
    <aside className="lab-sidebar lab-benchmark-sidebar" aria-label="Benchmark run controls">
      <div className="lab-settings-content"><section>
      <header><h1>Saved runs</h1></header>
    {!runs.length ? <p>Start a simulation to save its settings, measurements and benchmarks here.</p> : <>
      <div className="lab-run-list" aria-label="Saved simulation runs">{runs.slice(0, limit).map(run => <article key={run.id} className={selected?.id === run.id ? 'is-selected' : ''}>
        <button className="lab-run-open" aria-pressed={selected?.id === run.id} onClick={() => onSelect(run.id)}>
          <strong>{date(run)}</strong><span>{runSettings(run)}</span>
          <small>{statusLabels[run.status]} · Benchmarks: {run.benchmark.status}{run.benchmark.job && ['queued', 'running'].includes(run.benchmark.status) ? ` ${run.benchmark.job.progress}%` : ''}</small>
        </button>
        <label><input type="checkbox" aria-label={`Compare run ${date(run)}`} checked={comparison.includes(run.id)}
          disabled={!comparison.includes(run.id) && comparison.length >= 2}
          onChange={() => setComparison(ids => ids.includes(run.id) ? ids.filter(id => id !== run.id) : [...ids, run.id])} />Compare</label>
      </article>)}</div>
      {runs.length > limit && <button onClick={() => setLimit(n => n + 10)}>Show more runs</button>}
    </>}
      </section></div>
    </aside>
    {!!runs.length && <>
      <RunComparison runs={runs.filter(r => comparison.includes(r.id))} />
      {selected && <section className="lab-run-detail" aria-label="Selected run report">
        <div className="lab-run-detail-heading"><h2>{date(selected)}</h2><button onClick={() => { void exportRun(); }}>Export run</button></div>
        <p>{runSettings(selected)}</p>
        <h3>{selected.status === 'comparison' ? 'Preparation comparison' : 'Observed simulation'}</h3>
        {selected.status === 'comparison' ? <p>This comparison leaves the visible warehouse unchanged.</p> : <p>{statusLabels[selected.status]} · {amount(selected.observed?.seconds, ' s')} · {amount(selected.observed?.stats.meters, ' m travel')} · {selected.observed?.loaded ?? 0} parcels loaded</p>}
        {selected.interventions.length > 0 && <p>{selected.interventions.length} evaluator interventions recorded. Seeded benchmark experiments approve reroutes automatically and retain the starting situation settings.</p>}
        {selected.benchmark.error && <p role="status">{selected.benchmark.error}</p>}
        {(selected.benchmark.error || ['failed', 'interrupted'].includes(selected.benchmark.status)) && <button onClick={() => { void onRetry(selected.id).catch(e => setError((e as Error).message)); }}>Retry benchmarks</button>}
        {error && <p role="alert">{error}</p>}
        {selected.benchmark.status === 'complete' && report?.id !== selected.id ? <p role="status">Opening saved benchmark report...</p> :
          <LabBenchmarks job={selected.benchmark.job ? { ...selected.benchmark.job, result: report?.id === selected.id ? report.value : undefined } : null}
            running={['pending', 'preparing', 'queued', 'running'].includes(selected.benchmark.status)} />}
      </section>}
    </>}
  </div>;
}
