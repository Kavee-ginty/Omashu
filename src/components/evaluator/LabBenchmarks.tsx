import type { LabJob } from '../../api/evaluatorLab';
const labels: Record<string, string> = { baseline: 'Locked simple-policy baseline', coupled_omashu: 'Coupled Omashu',
  adaptive_storage_only: 'Adaptive storage', adaptive_retrieval_only: 'Adaptive retrieval', frozen_weights: 'Frozen weights', unbatched: 'Single-item trips' };
export function downloadLabResult(job: LabJob, format: 'json' | 'csv') {
  if (!job.result) return;
  const result = job.result;
  if (format === 'csv' && result.seasonal) {
    const fields = ['policy', 'storingDuration', 'storingMeters', 'storingUnfinished', 'storingOutcome', 'rushStarted', 'duration', 'meters', 'waitSeconds', 'picked', 'loaded', 'unfinished', 'outcome'] as const;
    const content = fields.join(',') + '\n' + result.seasonal.runs.map(r => { const row = { ...r, storingDuration: r.storing.duration, storingMeters: r.storing.meters, storingUnfinished: r.storing.unfinished, storingOutcome: r.storing.outcome }; return fields.map(f => JSON.stringify(row[f])).join(','); }).join('\n');
    const url = URL.createObjectURL(new Blob([content], {type: 'text/csv'}));
    const a = document.createElement('a'); a.href = url; a.download = result.seasonal.comparisonKind === 'placement' ? 'omashu-placement-comparison.csv' : 'omashu-seasonal-comparison.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); return;
  }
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
  if (result?.seasonal?.comparisonKind === 'placement') {
    const paired = result.seasonal;
    const omashu = paired.runs.find(r => r.policy === 'Omashu')!;
    const baseline = paired.runs.find(r => r.policy === 'Simple placement')!;
    const storingComplete = paired.runs.every(r => r.storing.outcome === 'complete' && r.storing.unfinished === 0);
    const pickupComplete = storingComplete && paired.runs.every(r => r.rushStarted && r.outcome === 'complete' && r.unfinished === 0);
    const rows = [
      { label: 'Storing time', values: [baseline.storing.duration, omashu.storing.duration], unit: ' s', comparable: storingComplete },
      { label: 'Storing distance', values: [baseline.storing.meters, omashu.storing.meters], unit: ' m', comparable: storingComplete },
      { label: 'Packages stored', values: [baseline.storing.stored, omashu.storing.stored], unit: '', comparable: false },
      { label: 'Pickup and lorry loading time', values: [baseline.duration, omashu.duration], unit: ' s', comparable: pickupComplete },
      { label: 'Pickup distance', values: [baseline.meters, omashu.meters], unit: ' m', comparable: pickupComplete },
      { label: 'Pickup waiting', values: [baseline.waitSeconds, omashu.waitSeconds], unit: ' s', comparable: pickupComplete },
      { label: 'Packages loaded', values: [baseline.loaded ?? 0, omashu.loaded ?? 0], unit: '', comparable: false },
      { label: 'Pickup packages unfinished', values: [baseline.unfinished, omashu.unfinished], unit: '', comparable: false },
    ];
    return <div className="lab-results">
      <div className="lab-results-heading"><div><h2>Does smarter storing make pickup faster?</h2><p>Same delivery, opening stock, {paired.orders.length} pickup orders and conditions. Only the storing method changes; both use the same pickup rules.</p></div><div className="lab-button-row"><button onClick={() => downloadLabResult(job!, 'json')}>Export JSON</button><button onClick={() => downloadLabResult(job!, 'csv')}>Export CSV</button></div></div>
      <div className="lab-table-scroll"><table><caption>One reproducible paired simulation. Negative differences mean less time or distance for Omashu. No savings are calculated for incomplete work.</caption><thead><tr><th>Measurement</th><th>Simple placement</th><th>Omashu</th><th>Difference</th></tr></thead><tbody>
        {rows.map(row => <tr key={row.label}><th>{row.label}</th>{row.values.map((n, i) => <td key={i}>{row.label.startsWith('Pickup') && row.unit !== '' && ![baseline, omashu][i].rushStarted ? 'Not started' : `${n.toFixed(row.unit === ' m' ? 1 : 0)}${row.unit}`}</td>)}<td>{row.comparable ? `${(row.values[1] - row.values[0]).toFixed(1)}${row.unit}` : 'Not compared'}</td></tr>)}
        <tr><th>Storing outcome</th>{[baseline, omashu].map(r => <td key={r.policy}>{r.storing.outcome === 'complete' ? 'Complete' : 'Time limit reached'} · {r.storing.unfinished} unfinished</td>)}<td /></tr>
        <tr><th>Pickup outcome</th>{[baseline, omashu].map(r => <td key={r.policy}>{!r.rushStarted ? 'Not started' : r.outcome === 'complete' ? 'Complete' : 'Time limit reached'}</td>)}<td /></tr>
      </tbody></table></div>
      <p>Simple placement uses the first available eligible shelf in shelf ID order, without seasonal scoring. Omashu uses the shared storage decision engine. Both use identical shelf capacities and safety rules.</p>
      <div className="lab-table-scroll"><table><caption>Mean single-package pickup round trip from the assigned cart dock. This measures placement accessibility, not shelf depth.</caption><thead><tr><th>Stored items</th><th>Simple placement</th><th>Omashu</th></tr></thead><tbody>{paired.accessByTheme.map(row => <tr key={row.theme}><th>{row.theme.replace('_', ' ')}</th><td>{row.normalMeters.toFixed(2)} m</td><td>{row.awareMeters.toFixed(2)} m</td></tr>)}</tbody></table></div>
      <p>Simulation · Synthetic data. A single paired scenario may show no improvement. Shelf-depth obstruction and packages moved aside are not modelled.</p>
      <details><summary>Inputs and assumptions</summary><p>Engine {result.engineVersion} · Simulator {result.simulationVersion} · Seed {result.configuration.seed}. Export JSON for exact inputs, starting stock and placement decisions.</p><dl>{Object.entries(result.assumptions).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl></details>
    </div>;
  }
  if (result?.seasonal) return <div className="lab-results">
    <div className="lab-results-heading"><div><h2>Does seasonal preparation help this rush?</h2><p>Same delivery, opening stock, {result.seasonal.orders.length} retrieval orders and traffic. Only seasonal demand awareness changes.</p></div><div className="lab-button-row"><button onClick={() => downloadLabResult(job!, 'json')}>Export JSON</button><button onClick={() => downloadLabResult(job!, 'csv')}>Export CSV</button></div></div>
    <p>{result.seasonal.events.length ? result.seasonal.events.map(e => `${e.theme.replace('_', ' ')} in ${e.days} ${e.days === 1 ? 'day' : 'days'}`).join(' · ') : 'No upcoming rush enabled. Both runs use normal demand.'}</p>
    <div className="lab-table-scroll"><table><caption>Actual simulated retrieval after storing. A single paired scenario may show no improvement.</caption><thead><tr><th>Preparation</th><th>Stored</th><th>Storing travel</th><th>Storing time</th><th>Rush distance</th><th>Rush waiting</th><th>Rush time</th><th>Collected</th><th>Unfinished</th><th>Outcome</th></tr></thead><tbody>{result.seasonal.runs.map(r => <tr key={r.policy}><th>{r.policy}</th><td>{r.storing.stored}</td><td>{r.storing.meters.toFixed(1)} m</td><td>{r.storing.duration}s</td><td>{r.rushStarted ? `${r.meters.toFixed(1)} m` : 'Not started'}</td><td>{r.rushStarted ? `${r.waitSeconds}s` : 'Not started'}</td><td>{r.rushStarted ? `${r.duration}s` : 'Not started'}</td><td>{r.picked}</td><td>{r.unfinished}</td><td>{r.outcome === 'complete' ? 'Complete' : 'Time limit reached'}</td></tr>)}</tbody></table></div>
    <p><strong>{result.seasonal.changedPlacements} of {result.seasonal.pairedPlacements} paired placements changed.</strong> Both warehouses have 8-carton shelves and identical opening stock.</p>
    <div className="lab-table-scroll"><table><caption>Mean single-carton pick round trip from its actual cart dock. Full batched trips and traffic are measured above.</caption><thead><tr><th>Stored theme</th><th>Cartons</th><th>Seasonal preparation</th><th>Normal demand</th></tr></thead><tbody>{result.seasonal.accessByTheme.map(row => <tr key={row.theme}><th>{row.theme.replace('_', ' ')}</th><td>{row.units}</td><td>{row.awareMeters.toFixed(2)} m</td><td>{row.normalMeters.toFixed(2)} m</td></tr>)}</tbody></table></div>
    <p>Simulated Data · Synthetic Warehouse Profile. Calendar multipliers and rush-order weights are declared scenario assumptions, not a forecast learned from operational data.</p>
    <p>Engine {result.engineVersion} · {result.computeSeconds.toFixed(2)} s computation. Export JSON for the exact manifest, orders, placement decisions and assumptions.</p>
  </div>;
  if (!result) return <div className="lab-benchmark-empty"><img src="/assets/evaluator/forklift-loaded.svg" alt="" width="85" height="130" />
    <h2>{running ? 'Running the warehouse experiments' : 'See what the engine changes'}</h2>
    <p>{running ? `${job?.progress ?? 0}% complete. Every policy runs the same seeded workload.` : 'Start a simulation to begin its paired benchmarks. Reports are saved in this browser. Results use synthetic warehouse data.'}</p>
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
  const waves = Array.from({ length: Number(result.assumptions.waves ?? 2) }, (_, i) => i + 1);
  const waveRows = result.summaries.filter(r => ['coupled_omashu', 'frozen_weights'].includes(r.policy)).map(row => ({
    ...row, waves: waves.map(wave => {
      const values = result.runs.filter(r => r.policy === row.policy && r.scenario === row.scenario)
        .flatMap(r => r.waves.filter(w => w.wave === wave).map(w => w.duration));
      return { count: values.length, mean: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null };
    }),
  }));
  return <div className="lab-results">
    <div className="lab-results-heading"><div><h2>{result.kind === 'pick' ? 'Pickup routing comparison' : 'Measured warehouse runs'}</h2><p>{result.configuration.layout} · {result.configuration.load} · 10 paired seeds · {waves.length} {waves.length === 1 ? 'wave' : 'waves'}</p></div>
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
      <div className="lab-table-scroll"><table><thead><tr><th>Policy / scenario</th>{waves.map(wave => <th key={wave}>Wave {wave}</th>)}</tr></thead><tbody>{waveRows.map(row => <tr key={`${row.scenario}-${row.policy}`}><th>{labels[row.policy]}<small>{scenarioLabel(row.scenario)}</small></th>{row.waves.map((w, i) => <td key={i}>{w.mean === null ? 'Unavailable' : `${w.mean.toFixed(1)} s`}<small>{w.count}/10 waves</small></td>)}</tr>)}</tbody></table></div>
    </details>
    <details><summary>Run provenance and assumptions</summary><p>Python engine {result.engineVersion} · {result.computeSeconds.toFixed(2)} s computation</p><p>Positive paired differences mean lower duration than the baseline. Network time and evaluator click delays are excluded. A timeout is a censored run, not completed work; interpret comparisons alongside unfinished units.</p>
      <dl>{Object.entries(result.assumptions).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </details>
  </div>;
}
