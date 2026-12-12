import { useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, SkipForward, ZoomIn, ZoomOut, Settings, Square } from 'lucide-react';
import { evaluatorLab, LabApiError, type LabJob, type LabSession } from '../../api/evaluatorLab';
import { LAB_LAYOUTS, LAB_LOADS, labWorkload, normaliseLabConditions, toggleBlockedAisle, type LabLayout, type LabLoad, type LabScenario, type LabConditions, type LabConfig } from '../../data/evaluatorWorkloads';
import { WarehouseScene } from './WarehouseScene';
import { LabBenchmarks } from './LabBenchmarks';
import { BlockControls } from './BlockControls';
import './evaluator.css';

const SESSION_KEY = 'omashu.lab.session.v1';
const JOB_KEY = 'omashu.lab.job.v1';
type Pending = { session: LabSession; action: string; vehicle?: string; key: string; config?: LabConfig; ticks: number };
export function EvaluatorLab({ tab }: { tab: 'simulation' | 'benchmarks' }) {
  const [session, setSession] = useState<LabSession | null>(null);
  const [layout, setLayout] = useState<LabLayout>('compact');
  const [cartCount, setCartCount] = useState(3);
  const [load, setLoad] = useState<LabLoad>('mixed');
  const [scenario, setScenario] = useState<LabScenario>('normal');
  const [conditions, setConditions] = useState<LabConditions>({ blockedAisle: false, machineCrossing: false, christmasNextWeek: false, blockedAisles: [] });
  const [settingsOpen, setSettingsOpen] = useState(true);
  const [fitKey, setFitKey] = useState(0);
  const [seed, setSeed] = useState(42);
  const [selected, setSelected] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const playRef = useRef(playing); playRef.current = playing;
  const [speed, setSpeed] = useState(2);
  const [zoom, setZoom] = useState(1);
  const routes = false;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<LabJob | null>(null);
  const benchmarkRequest = useRef<LabConfig | null>(null);
  const locked = useRef(false);
  const current = useRef(session); current.current = session;
  const pending = useRef<Pending | null>(null);
  const mounted = useRef(true);
  const state = session?.state ?? null;
  const running = job?.status === 'running' || job?.status === 'queued';
  const setupLocked = Boolean(state && state.lorry !== 'parked' && !['stopped', 'complete', 'timeout'].includes(state.phase));
  const accept = useCallback((next: LabSession) => {
    if (!mounted.current) return;
    current.current = next; setSession(next);
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ id: next.id, token: next.token }));
  }, []);

  const reset = useCallback(async () => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setPlaying(false); setError('');
    try {
      const next = await evaluatorLab.create(labWorkload(layout, load, scenario, seed, conditions, cartCount));
      accept(next); setSelected(null); pending.current = null; setJob(null); sessionStorage.removeItem(JOB_KEY);
    } catch (e) { if (mounted.current) setError((e as Error).message); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }, [layout, load, scenario, seed, conditions, cartCount, accept]);

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    const open = async () => {
      setBusy(true); locked.current = true;
      try {
        let restored: LabSession | null = null;
        const saved = sessionStorage.getItem(SESSION_KEY);
        if (saved) {
          try { const identity = JSON.parse(saved); restored = { ...identity, state: await evaluatorLab.get(identity) }; }
          catch (e) { if (e instanceof LabApiError && e.code === 'LAB_SESSION_NOT_FOUND') sessionStorage.removeItem(SESSION_KEY); else throw e; }
        }
        const next = restored ?? await evaluatorLab.create(labWorkload('compact', 'mixed', 'normal', 42, { blockedAisle: false, machineCrossing: false, christmasNextWeek: false, blockedAisles: [] }));
        if (cancelled) return;
        accept(next); setLayout(next.state.config.layout); setLoad(next.state.config.load); setCartCount(next.state.config.cartCount ?? 3); setScenario(next.state.config.scenario); setSeed(next.state.config.seed); setConditions(normaliseLabConditions(next.state.config.conditions, next.state.config.scenario));
        const savedJob = sessionStorage.getItem(JOB_KEY);
        if (savedJob) {
          try {
            const previous = JSON.parse(savedJob);
            if (previous.session === next.id) {
              const restoredJob = await evaluatorLab.job(next, previous.id);
              if (!cancelled) setJob(restoredJob);
            }
          } catch { sessionStorage.removeItem(JOB_KEY); }
        }
      } catch (e) { if (!cancelled) setError((e as Error).message); }
      finally { if (!cancelled) { setBusy(false); locked.current = false; } }
    };
    void open();
    return () => { cancelled = true; mounted.current = false; };
  }, [accept]);

  const mutate = useCallback(async (action: string, vehicle?: string, retry = false, config?: LabConfig, ticks = 1): Promise<void> => {
    if (!mounted.current || !current.current) return;
    if (locked.current) { if (action !== 'advance') setTimeout(() => { void mutate(action, vehicle, retry, config, ticks); }, 30); return; }
    const command = retry && pending.current ? pending.current : { session: current.current, action, vehicle, key: crypto.randomUUID(), config, ticks };
    pending.current = command; locked.current = true; if (action !== 'advance') setBusy(true); setError('');
    const animate = action === 'advance' && playRef.current;
    try {
      const next = await evaluatorLab.command(command.session, command.action, command.vehicle, command.ticks, command.key, command.config);
      if (!animate) delete next.frames;
      accept({ ...command.session, state: next }); pending.current = null;
      if (next.phase === 'complete' || next.phase === 'timeout' || next.phase === 'stopped') setPlaying(false);
      else if (command.action === 'dispatch' || command.action === 'approve') setPlaying(true);
    } catch (e) {
      if (!mounted.current) return;
      setPlaying(false); setError((e as Error).message);
      if (e instanceof LabApiError && e.code === 'LAB_SESSION_NOT_FOUND') {
        pending.current = null; sessionStorage.removeItem(SESSION_KEY); current.current = null; setSession(null);
      }
      if (e instanceof LabApiError && e.code === 'STALE_SESSION') {
        try { accept({ ...command.session, state: await evaluatorLab.get(command.session) }); pending.current = null; }
        catch { /* Keep the failed action available for explicit retry. */ }
      }
    } finally { locked.current = false; if (mounted.current && action !== 'advance') setBusy(false); }
  }, [accept]);

  useEffect(() => {
    if (!playing) return;
    let cancelled = false; let timer = 0;
    const advance = async () => {
      const started = performance.now();
      await mutate('advance', undefined, false, undefined, speed);
      // A slow response should not lose the next whole interval.
      if (!cancelled) timer = window.setTimeout(() => { void advance(); }, Math.max(0, 1000 - (performance.now() - started)));
    };
    timer = window.setTimeout(() => { void advance(); }, 1000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [playing, speed, mutate]);

  useEffect(() => {
    if (!session || setupLocked || busy) return;
    const config = labWorkload(layout, load, scenario, seed, conditions, cartCount);
    if (config.cartCount !== (session.state.config.cartCount ?? 3) || config.layout !== session.state.config.layout || config.load !== session.state.config.load || config.scenario !== session.state.config.scenario || config.seed !== session.state.config.seed || JSON.stringify(config.conditions) !== JSON.stringify(session.state.config.conditions)) void mutate('configure', undefined, false, config);
  }, [layout, load, scenario, seed, conditions, cartCount, session, setupLocked, busy, mutate]);

  useEffect(() => {
    if (session && job) sessionStorage.setItem(JOB_KEY, JSON.stringify({ session: session.id, id: job.id }));
  }, [session?.id, job?.id]);

  useEffect(() => {
    if (!running || !session || !job) return;
    let active = true;
    const id = window.setInterval(() => {
      void evaluatorLab.job(session, job.id).then(next => { if (active) setJob(next); })
        .catch(e => { if (active) setError((e as Error).message); });
    }, 1500);
    return () => { active = false; clearInterval(id); };
  }, [running, session?.id, job?.id]); // retain the session capability for this job

  useEffect(() => {
    if (!session || !benchmarkRequest.current || !['complete', 'stopped', 'timeout'].includes(session.state.phase)) return;
    const config = benchmarkRequest.current;
    benchmarkRequest.current = null;
    const workloads = Array.from({ length: 10 }, (_, i) => labWorkload(config.layout, config.load, config.scenario, i + 1, config.conditions, config.cartCount));
    void evaluatorLab.benchmarks(session, workloads, 'comparison', [101, 102].map(n => labWorkload(config.layout, config.load, config.scenario, n, config.conditions, config.cartCount)))
      .then(next => { if (mounted.current) setJob(next); })
      .catch(e => { if (mounted.current) setError((e as Error).message); });
  }, [session]);
  const toggleBlock = (id: string) => {
    if (setupLocked || busy) return;
    setConditions(previous => toggleBlockedAisle(previous, id));
  };
  return <div className={`lab-root lab-fullscreen ${tab === 'benchmarks' ? 'is-benchmarks' : ''}`}>
    <button className="lab-settings-toggle" title="Warehouse settings" aria-label="Warehouse settings" aria-expanded={settingsOpen} aria-controls="lab-settings" onClick={() => setSettingsOpen(v => !v)}><Settings size={20} /></button>
    {error && <div className="lab-error" role="alert"><span>{error}</span>
      <button onClick={() => pending.current ? void mutate('', undefined, true) : void reset()} disabled={busy}>Retry {pending.current ? 'action' : 'connection'}</button></div>}
    <div className="lab-workspace">
      <div className="lab-main">
        {tab === 'simulation' ? <>
          <div className="lab-scene-wrap"><WarehouseScene state={state} selected={selected} onSelect={setSelected}
            onDispatch={() => {}} zoom={zoom} onZoomChange={setZoom} fitKey={fitKey} playing={playing} speed={speed} showRoutes={routes}
            showBlockSites={!setupLocked && state?.layout.id === layout} blockSitesDisabled={busy}
            blockedAisles={conditions.blockedAisles ?? []} onToggleBlockSite={toggleBlock} />
            <div className="lab-world-tools"><button aria-label="Zoom out" onClick={() => setZoom(z => Math.max(.5, z - .25))}><ZoomOut size={16} /></button><button onClick={() => { setZoom(1); setFitKey(k => k + 1); }}>Fit</button><button aria-label="Zoom in" onClick={() => setZoom(z => Math.min(5, z + .25))}><ZoomIn size={16} /></button></div>
            {!state && <div className="lab-scene-loading">{busy ? 'Preparing your warehouse' : 'Connect to the hosted engine to start'}</div>}
          </div>
          <div className="lab-playback"><div className="lab-button-row">
            <button className="lab-primary" title={playing ? 'Pause' : 'Start simulation'} aria-label={playing ? 'Pause' : 'Start simulation'} disabled={!state || busy || state.phase === 'timeout'} onClick={async () => {
              if (state?.lorry === 'parked' || ['stopped', 'complete'].includes(state?.phase ?? '')) {
                if (running && session && job) await evaluatorLab.cancel(session, job.id);
                if (state?.lorry !== 'parked') await mutate('configure', undefined, false, labWorkload(layout, load, scenario, seed, conditions, cartCount));
                benchmarkRequest.current = labWorkload(layout, load, scenario, seed, conditions, cartCount);
                await mutate('dock'); if (!pending.current) setPlaying(true);
              } else setPlaying(p => !p);
            }}>{playing ? <Pause size={19} /> : <Play size={19} />}</button>
            <button title="Stop" aria-label="Stop" disabled={busy || !state || !setupLocked} onClick={() => { setPlaying(false); void mutate('stop'); }}><Square size={18} /></button>
            <button title="Advance one step" aria-label="Advance one step" disabled={busy || !state || playing || state.lorry === 'parked' || ['stopped', 'complete', 'timeout'].includes(state.phase)} onClick={() => void mutate('advance')}><SkipForward size={19} /></button>
            {[[1, 2], [2, 4], [5, 10], [30, 30]].map(([label, rate]) => <button className={speed === rate ? 'is-active' : ''} key={label} onClick={() => setSpeed(rate)} aria-pressed={speed === rate}>{label}x</button>)}
          </div><span className="lab-clock">{Math.floor((state?.tick ?? 0) / 60)}:{String((state?.tick ?? 0) % 60).padStart(2, '0')}</span></div>
          <div className="lab-stat-row">{[['Stored', state?.stats.putaway ?? 0], ['Picked', state?.stats.picked ?? 0], ['Travel', `${(state?.stats.meters ?? 0).toFixed(0)} m`], ['Trip waiting', `${state?.stats.waitSeconds ?? 0} s`]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
        </> : <LabBenchmarks job={job} running={running} />}
      </div>
      <aside id="lab-settings" hidden={!settingsOpen} className="lab-sidebar" aria-label="Warehouse presets and test controls">
        <section><div className="lab-section-heading"><h2>Configure your warehouse and see Omashu at work.</h2><button className="lab-icon-button" aria-label="Reset synthetic warehouse" disabled={busy || setupLocked} onClick={() => { if (!state || window.confirm('Reset this synthetic warehouse? Current trips and stock will be cleared.')) void reset(); }}><RotateCcw size={15} /></button></div>
          <label htmlFor="lab-layout">Layout</label><select id="lab-layout" value={layout} disabled={busy || setupLocked} onChange={e => { setLayout(e.target.value as LabLayout); setConditions(previous => ({ ...previous, blockedAisle: false, blockedAisles: [] })); }}>{LAB_LAYOUTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
          <img className="lab-layout-preview" src={`/assets/evaluator/layout-${layout}.svg`} alt={`${LAB_LAYOUTS.find(r => r[0] === layout)?.[1]} layout preview`} />
          <label htmlFor="lab-load">Lorry load</label><select id="lab-load" value={load} disabled={busy || setupLocked} onChange={e => setLoad(e.target.value as LabLoad)}>{LAB_LOADS.map(([id, label, count]) => <option key={id} value={id}>{label} · {count} parcels</option>)}</select>
          <label htmlFor="lab-cart-count">Number of carts</label><select id="lab-cart-count" value={cartCount} disabled={busy || setupLocked} onChange={e => setCartCount(Number(e.target.value))}>{[1, 2, 3].map(count => <option key={count} value={count}>{count} {count === 1 ? 'cart' : 'carts'}</option>)}</select>
          <fieldset disabled={busy || setupLocked}><legend>Situations</legend>{([
            ['machineCrossing', 'Machine crossing'], ['christmasNextWeek', 'Christmas next week'],
          ] as const).map(([key, label]) => <label className="lab-check" key={key}><input type="checkbox" checked={conditions[key]} onChange={e => { const next = { ...conditions, [key]: e.target.checked }; setConditions(next); setScenario(next.blockedAisle ? 'aisle_closure_crossing' : next.christmasNextWeek ? 'seasonal_surge' : 'normal'); }} />{label}</label>)}</fieldset>
          {state?.machine?.held && <p role="status">Machine waiting in a clear holding spot.</p>}
          <BlockControls sites={state?.layout.blockSites ?? []} selected={conditions.blockedAisles ?? []}
            disabled={busy || setupLocked || state?.layout.id !== layout} onToggle={toggleBlock} />
          {setupLocked && <p>Stop the run to change setup.</p>}
          {state && <p>{Math.max(0, state.config.manifest.length - state.scanned)} parcels left on lorry · {state.parcels.length} on conveyor</p>}
        </section>
        <section><h2>Loading lanes</h2>{state?.vehicles.map(v => <div className={`lab-lane ${selected === v.id ? 'selected' : ''}`} key={v.id}>
          <button className="lab-lane-select" onClick={() => setSelected(v.id)}><span><i className={`lab-zone-${v.zoneId}`} />{v.zoneId}</span><strong>{v.items.length}/6</strong><small>{v.status === 'ready' ? 'Ready to dispatch' : v.status === 'traveling' ? (v.items.length ? 'On trip' : 'Returning') : v.status === 'blocked' ? 'Blocked' : 'Loading'}</small></button>

          {v.approval && <button className="lab-dispatch" disabled={busy} onClick={() => void mutate('approve', v.id)}>Approve reroute</button>}
        </div>)}
          {state?.closure && <button className="lab-wide" disabled={busy} onClick={() => { setConditions(previous => ({ ...previous, blockedAisle: false, blockedAisles: [] })); void mutate('reopen'); }}>Reopen blocked aisles</button>}
          {state?.phase === 'complete' && <><p className="lab-complete">All trips returned to the dock.</p><div className="lab-button-row"><button disabled={busy || !state.stock.some(r => r.quantity > 0)} onClick={async () => { benchmarkRequest.current = labWorkload(layout, load, scenario, seed, conditions, cartCount); await mutate('pick'); if (!pending.current) setPlaying(true); }}>Collect goods from racks</button><button disabled={busy} onClick={async () => { await mutate('delivery'); }}>Bring another lorry</button></div></>}
          {state?.phase === 'timeout' && <p role="status">Run stopped at its time limit. Reset to start a new test.</p>}
        </section>
      </aside>
    </div>
  </div>;
}
