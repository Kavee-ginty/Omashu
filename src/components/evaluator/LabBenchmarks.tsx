import type { LabJob } from '../../api/evaluatorLab';
const labels: Record<string, string> = { baseline: 'Locked simple-policy baseline', coupled_omashu: 'Coupled Omashu',
  adaptive_storage_only: 'Adaptive storage', adaptive_retrieval_only: 'Adaptive retrieval', frozen_weights: 'Frozen weights', unbatched: 'Single-item trips' };
export function downloadLabResult(job: LabJob, format: 'json' | 'csv') {
  if (!job.result) return;
  const result = job.result;
  const fields = ['scenario', 'policy', 'seeds', 'duration', 'meters', 'waitSeconds', 'effortMinutes', 'conflictsPer100', 'unfinished', 'timeouts', 'difference', 'ci95'] as const;
  const content = format === 'json' ? JSON.stringify(result, null, 2) :
    `# engine=${result.engineVersion}; seed workloads and assumptions are in the JSON export\n` + fields.join(',') + '\n' +
    result.summaries.map(row => fields.map(f => JSON.stringify(Array.isArray(row[f]) ? (row[f] as number[]).join(';') : row[f])).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([content], { type: format === 'json' ? 'application/json' : 'text/csv' }));
  const a = document.createElement('a'); a.href = url; a.download = `omashu-lab-${result.configuration.layout}.${format}`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function LabBenchmarks({ job, running }: { job: LabJob | null; running: boolean }) {
  const result = job?.result;
  if (!result) return <div className="lab-benchmark-empty"><img src="/assets/evaluator/forklift-loaded.svg" alt="" width="85" height="130" />
    <h2>{running ? 'Running the warehouse experiments' : 'See what the engine changes'}</h2>
    <p>{running ? `${job?.progress ?? 0}% complete. Every policy runs the same seeded workload.` : 'Start a simulation. Its paired benchmarks run automatically when it finishes or stops. Results use synthetic warehouse data.'}</p>
    {running && <progress max={100} value={job?.progress ?? 0} />}
    {job?.error && <p role="alert">{job.error}</p>}
  </div>;
  const scenarioLabel = (name: string) => {
    const flags = result.scope === 'comparison' ? result.configuration.conditions : undefined;
    if (!flags) return name.replaceAll('_', ' ');
    return [flags.blockedAisles?.length ? `Blocked aisles: ${flags.blockedAisles.join(', ')}` : flags.blockedAisle && 'Blocked aisle', flags.machineCrossing && 'Machine crossing',
      flags.christmasNextWeek && 'Christmas next week'].filter(Boolean).join(', ') || 'No added situations';
  };
  const max = Math.max(...result.summaries.map(r => r.duration), 1);
  const waveRows = result.summaries.filter(r => ['coupled_omashu', 'frozen_weights'].includes(r.policy)).map(row => ({
    ...row, waves: [1, 2].map(wave => {
      const values = result.runs.filter(r => r.policy === row.policy && r.scenario === row.scenario)
        .flatMap(r => r.waves.filter(w => w.wave === wave).map(w => w.duration));
      return { count: values.length, mean: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null };
    }),
  }));
  return <div className="lab-results">
    <div className="lab-results-heading"><div><h2>Measured warehouse runs</h2><p>{result.configuration.layout} · {result.configuration.load} · 10 paired seeds · 2 waves</p></div>
      <div className="lab-button-row"><button onClick={() => downloadLabResult(job, 'csv')}>Export CSV</button><button onClick={() => downloadLabResult(job, 'json')}>Export JSON</button></div>
    </div>
    <div className="lab-chart" aria-label="Mean simulated completion duration by policy">
      {result.summaries.map(r => <div key={`${r.scenario}-${r.policy}`} className="lab-chart-row">
        <span>{labels[r.policy] ?? r.policy}<small>{scenarioLabel(r.scenario)}</small></span>
        <div><div className={`lab-chart-bar ${r.policy === 'coupled_omashu' ? 'omashu' : ''}`} style={{ width: `${r.duration / max * 100}%` }} /></div>
        <strong>{r.duration.toFixed(0)}s</strong>
      </div>)}
    </div>
    <div className="lab-table-scroll"><table><caption>Simulated durations and distances. Unfinished runs remain in the results.</caption><thead><tr><th>Policy / scenario</th><th>Distance</th><th>Waiting</th><th>Effort</th><th>Conflicts / 100</th><th>Unfinished units</th><th>Timeouts</th><th>Paired difference, 95% CI</th></tr></thead>
      <tbody>{result.summaries.map(r => <tr key={`${r.scenario}-${r.policy}`}><th>{labels[r.policy]}<small>{scenarioLabel(r.scenario)}</small></th><td>{r.meters.toFixed(1)} m</td><td>{r.waitSeconds.toFixed(1)} s</td><td>{r.effortMinutes.toFixed(1)} min</td><td>{r.conflictsPer100.toFixed(1)}</td><td>{r.unfinished}</td><td>{r.timeouts}/10</td><td>{r.difference.toFixed(1)} s<br /><small>[{r.ci95.map(n => n.toFixed(1)).join(', ')}]</small></td></tr>)}</tbody></table></div>
    <details><summary>Wave learning comparison</summary><p>Mean duration per completed wave. The full suite includes frozen weights to isolate learning. A missing wave remains unavailable.</p>
      <div className="lab-table-scroll"><table><thead><tr><th>Policy / scenario</th><th>Wave 1</th><th>Wave 2</th></tr></thead><tbody>{waveRows.map(row => <tr key={`${row.scenario}-${row.policy}`}><th>{labels[row.policy]}<small>{scenarioLabel(row.scenario)}</small></th>{row.waves.map((w, i) => <td key={i}>{w.mean === null ? 'Unavailable' : `${w.mean.toFixed(1)} s`}<small>{w.count}/10 waves</small></td>)}</tr>)}</tbody></table></div>
    </details>
    <details><summary>Run provenance and assumptions</summary><p>Python engine {result.engineVersion} · {result.computeSeconds.toFixed(2)} s computation</p><p>Positive paired differences mean lower duration than the baseline. Network time and evaluator click delays are excluded. A timeout is a censored run, not completed work; interpret comparisons alongside unfinished units.</p>
      <dl>{Object.entries(result.assumptions).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </details>
  </div>;
}
