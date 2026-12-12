import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, SkipForward, ZoomIn, ZoomOut, Settings, Square } from 'lucide-react';
import { evaluatorLab, labBenchmarkWorker, LabApiError, type LabState, type LabSession } from '../../api/evaluatorLab';
import { LAB_LAYOUTS, normaliseLabConditions, toggleBlockedAisle, type LabLayout, type LabConditions, type LabConfig } from '../../data/evaluatorWorkloads';
import { WarehouseScene } from './WarehouseScene';
import { LabRunHistory } from './LabRunHistory';
import { RunCompleteDialog } from './RunCompleteDialog';
import { useLabRuns } from './useLabRuns';
import { completionCandidate, finishLabRun, newLabRun, saveLabRun, updateLabRun, type SettledLabPlayback } from '../../data/labRunHistory';
import { BlockControls } from './BlockControls';
import { CargoBuilder } from './CargoBuilder';
import { balancedCargo, cargoTotal, cargoWorkload, pickupWorkload, defaultCalendar, deliverySetupChanged, warehouseSetupChanged, type Cargo, type RushCalendar } from '../../data/seasonalCargo';
import './evaluator.css';

const SESSION_KEY = 'omashu.lab.session.v1';
type Pending = { session: LabSession; action: string; vehicle?: string; key: string; config?: LabConfig; ticks: number };
export function EvaluatorLab({ tab, onSelectTab }: { tab: 'simulation' | 'benchmarks'; onSelectTab: (tab: 'simulation' | 'benchmarks') => void }) {
  const [session, setSession] = useState<LabSession | null>(null);
  const [layout, setLayout] = useState<LabLayout>('compact');
  const [cartCount, setCartCount] = useState(3);
  const [mode, setMode] = useState<'storing' | 'pickup'>('storing');
  const [pickupOrder, setPickupOrder] = useState<Cargo>(balancedCargo);
  const [pickupCalendar, setPickupCalendar] = useState<RushCalendar>(defaultCalendar);
  const [cargo, setCargo] = useState<Cargo>(balancedCargo);
  const [calendar, setCalendar] = useState<RushCalendar>(defaultCalendar);
  const [comparing, setComparing] = useState(false);
  const comparingRef = useRef(false);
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
  const history = useLabRuns();
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const activeRun = useRef<string | null>(null);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
  const [completionId, setCompletionId] = useState<string | null>(null);
  const [settledPlayback, setSettledPlayback] = useState<SettledLabPlayback | null>(null);
  const shownCompletions = useRef(new Set<string>());
  const starting = useRef(false);
  const [startingRun, setStartingRun] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const locked = useRef(false);
  const current = useRef(session); current.current = session;
  const pending = useRef<Pending | null>(null);
  const mounted = useRef(true);
  const state = session?.state ?? null;
  const isPickup = mode === 'pickup';
  const order = isPickup ? pickupOrder : cargo;
  const runCalendar = isPickup ? pickupCalendar : calendar;
  const buildWorkload = isPickup ? pickupWorkload : cargoWorkload;
  const setupLocked = Boolean(state && state.lorry !== 'parked' && !['stopped', 'complete', 'timeout'].includes(state.phase));
  const controlsLocked = busy || setupLocked || startingRun || comparing;
  const accept = useCallback((next: LabSession) => {
    if (!mounted.current) return;
    current.current = next; setSession(next);
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ id: next.id, token: next.token }));
  }, []);

  const reset = useCallback(async () => {
    if (locked.current) return;
    locked.current = true; setBusy(true); setPlaying(false); setError('');
    try {
      const next = await evaluatorLab.create(buildWorkload(layout, seed, conditions, cargoTotal(order) ? order : balancedCargo(), runCalendar, cartCount));
      accept(next); setSelected(null); pending.current = null; activeRun.current = null; setActiveRunId(null); setCompletionId(null);
    } catch (e) { if (mounted.current) setError((e as Error).message); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }, [layout, order, runCalendar, buildWorkload, seed, conditions, cartCount, accept]);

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
        const next = restored ?? await evaluatorLab.create(cargoWorkload('compact', 42, { blockedAisle: false, machineCrossing: false, christmasNextWeek: false, blockedAisles: [] }, balancedCargo(), defaultCalendar(), 3));
        if (cancelled) return;
        accept(next); setLayout(next.state.config.layout); setCartCount(next.state.config.cartCount ?? 3); setSeed(next.state.config.seed); setConditions(normaliseLabConditions(next.state.config.conditions, next.state.config.scenario));
        setMode(next.state.config.mode ?? 'storing');
        if (next.state.config.cargo) (next.state.config.mode === 'pickup' ? setPickupOrder : setCargo)(next.state.config.cargo);
        if (next.state.config.calendar) (next.state.config.mode === 'pickup' ? setPickupCalendar : setCalendar)(next.state.config.calendar);

      } catch (e) { if (!cancelled) setError((e as Error).message); }
      finally { if (!cancelled) { setBusy(false); locked.current = false; } }
    };
    void open();
    return () => { cancelled = true; mounted.current = false; };
  }, [accept]);

  const mutate = useCallback(async (action: string, vehicle?: string, retry = false, config?: LabConfig, ticks = 1): Promise<LabState | undefined> => {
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
      if (activeRun.current) {
        try {
          await updateLabRun(activeRun.current, run => {
            if (['dock', 'pick', 'rush'].includes(command.action) && run.status === 'starting') return { ...run, status: 'running' };
            if (run.status !== 'running') return run;
            if (['configure', 'delivery'].includes(command.action)) return finishLabRun(run, { ...command.session.state, phase: 'stopped' }, new Date().toISOString());
            if (['advance', 'stop'].includes(command.action)) return finishLabRun(run, next, new Date().toISOString());
            if (['approve', 'reopen'].includes(command.action)) return { ...run, interventions: [...run.interventions, { action: command.action, tick: next.tick }] };
            return run;
          });
        } catch (storage) { setHistoryError((storage as Error).message); }
      }
      return next;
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

  const geometryConfig = useMemo(() => buildWorkload(layout, seed, conditions, balancedCargo(), defaultCalendar(), cartCount), [layout, seed, conditions, cartCount, buildWorkload]);
  useEffect(() => {
    if (!session || setupLocked || busy || startingRun || comparing) return;
    if (warehouseSetupChanged(session.state.config, geometryConfig)) void mutate('configure', undefined, false, geometryConfig);
  }, [geometryConfig, session, setupLocked, busy, startingRun, comparing, mutate]);

  // Recover the matching run without replacing reports from earlier sessions.
  useEffect(() => {
    if (!session || !history.ready || activeRun.current) return;
    const previous = history.runs.find(run => run.sessionId === session.id);
    if (!previous) return;
    activeRun.current = previous.id; setActiveRunId(previous.id);
    if (previous.status === 'starting' || previous.status === 'running') {
      void updateLabRun(previous.id, run => {
        if (session.state.lorry === 'parked' || (run.status === 'starting' && session.state.phase === 'complete' && session.state.tick === run.startTick)) return { ...run, status: 'interrupted', benchmark: { ...run.benchmark, status: 'interrupted', error: 'The simulation did not start. Start a new run.' } };
        return finishLabRun({ ...run, status: 'running' }, session.state, new Date().toISOString());
      }).catch(e => setHistoryError((e as Error).message));
    }
  }, [session, history.ready, history.runs]);

  const playbackComplete = useCallback((tick: number, revision: number) => {
    const next = current.current;
    if (!next || next.state.tick !== tick || next.state.revision !== revision) return;
    setSettledPlayback(previous => previous?.sessionId === next.id && previous.revision === revision && previous.tick === tick
      ? previous : { sessionId: next.id, revision, tick });
  }, []);
  useEffect(() => {
    // The final frame and IndexedDB acknowledgement can arrive in either order.
    // Keep the settled frame and retry when run history becomes available.
    const settled = tab === 'benchmarks' && session?.state.phase === 'complete'
      ? { sessionId: session.id, revision: session.state.revision, tick: session.state.tick } : settledPlayback;
    const run = completionCandidate(history.runs, session, activeRunId, settled, shownCompletions.current);
    if (!run || !session) return;
    shownCompletions.current.add(run.id); setCompletionId(run.id);
    void updateLabRun(run.id, saved => ({ ...finishLabRun(saved, session.state, new Date().toISOString()), popupSeen: true }))
      .catch(e => setHistoryError((e as Error).message));
  }, [tab, session, history.runs, activeRunId, settledPlayback]);

  const startRun = async (kind: 'delivery' | 'pick') => {
    if (starting.current || pending.current || !history.ready || !current.current || cargoTotal(order) === 0) return;
    starting.current = true; setStartingRun(true); setHistoryError(''); setCompletionId(null);
    try {
      const draft = buildWorkload(layout, seed, conditions, order, runCalendar, cartCount);
      if (isPickup || (kind === 'delivery' && (current.current.state.lorry !== 'parked' || deliverySetupChanged(current.current.state.config, draft)))) {
        const prepared = await mutate('configure', undefined, false, draft);
        if (!prepared) return;
      }
      const record = newLabRun(current.current, kind, crypto.randomUUID(), new Date().toISOString());
      await saveLabRun(record);
      activeRun.current = record.id; setActiveRunId(record.id); setSelectedHistoryId(record.id);
      const started = await mutate(kind === 'pick' ? (current.current.state.config.cargo ? 'rush' : 'pick') : 'dock');
      if (started) setPlaying(true);
    } catch (e) { setHistoryError((e as Error).message); }
    finally { starting.current = false; setStartingRun(false); }
  };
  const toggleBlock = useCallback((id: string) => {
    if (controlsLocked) return;
    setConditions(previous => toggleBlockedAisle(previous, id));
  }, [controlsLocked]);
  const previewRush = async () => {
    const run = history.runs.find(row => row.id === activeRun.current);
    if (run?.status === 'running') {
      const next = await mutate('rush'); if (next) setPlaying(true);
    } else await startRun('pick');
  };
  const compareSeasonal = async () => {
    if (comparingRef.current || busy || setupLocked || !history.ready || cargoTotal(cargo) === 0) return;
    const config = cargoWorkload(layout, seed, conditions, cargo, calendar, cartCount);
    const existing = history.runs.find(run => run.experiment === 'seasonal' &&
      (run.id === activeRun.current || run.status === 'comparison') && !deliverySetupChanged(run.config, config) && run.engineVersion === state?.engineVersion);
    if (existing) { setSelectedHistoryId(existing.id); onSelectTab('benchmarks'); return; }
    comparingRef.current = true; setComparing(true); setHistoryError('');
    try {
      if (!(await labBenchmarkWorker.capabilities()).dedicatedBenchmarkWorker) throw new Error('The dedicated comparison worker is unavailable.');
      const prepared = await labBenchmarkWorker.create(config);
      const record = newLabRun(prepared, 'delivery', crypto.randomUUID(), new Date().toISOString());
      record.status = 'comparison'; record.experiment = 'seasonal';
      record.benchmark.identity = { id: prepared.id, token: prepared.token };
      await saveLabRun(record); setSelectedHistoryId(record.id); onSelectTab('benchmarks');
    } catch (e) { setHistoryError((e as Error).message); }
    finally { comparingRef.current = false; setComparing(false); }
  };
  return <div className={`lab-root lab-fullscreen ${tab === 'benchmarks' ? 'is-benchmarks' : ''}`}>
    {tab === 'simulation' && <button className="lab-settings-toggle" title="Warehouse settings" aria-label="Warehouse settings" aria-expanded={settingsOpen} aria-controls="lab-settings" onClick={() => setSettingsOpen(v => !v)}><Settings size={20} /></button>}
    {(history.storageError || historyError) && <div className="lab-error" role="alert">{history.storageError || historyError}</div>}
    {completionId && <RunCompleteDialog ready={history.runs.find(run => run.id === completionId)?.benchmark.status === 'complete'}
      failed={['failed', 'interrupted'].includes(history.runs.find(run => run.id === completionId)?.benchmark.status ?? '')}
      onClose={() => setCompletionId(null)} onBenchmarks={() => { setSelectedHistoryId(completionId); setCompletionId(null); onSelectTab('benchmarks'); }} />}
    {error && <div className="lab-error" role="alert"><span>{error}</span>
      <button onClick={() => pending.current ? void mutate('', undefined, true) : void reset()} disabled={busy}>Retry {pending.current ? 'action' : 'connection'}</button></div>}
    <div className="lab-workspace">
      <div className="lab-main">
        {tab === 'simulation' ? <>
          <div className="lab-scene-wrap"><WarehouseScene state={state} selected={selected} onSelect={setSelected}
            zoom={zoom} onZoomChange={setZoom} fitKey={fitKey} playing={playing} speed={speed} showRoutes={routes} onPlaybackComplete={playbackComplete}
            showBlockSites={!setupLocked && state?.layout.id === layout} blockSitesDisabled={controlsLocked}
            blockedAisles={conditions.blockedAisles ?? []} onToggleBlockSite={toggleBlock} />
            <div className="lab-world-tools"><button aria-label="Zoom out" onClick={() => setZoom(z => Math.max(.5, z - .25))}><ZoomOut size={16} /></button><button onClick={() => { setZoom(1); setFitKey(k => k + 1); }}>Fit</button><button aria-label="Zoom in" onClick={() => setZoom(z => Math.min(5, z + .25))}><ZoomIn size={16} /></button></div>
            {!state && <div className="lab-scene-loading">{busy ? 'Preparing your warehouse' : 'Connect to the hosted engine to start'}</div>}
          </div>
          <div className="lab-playback"><div className="lab-button-row">
            <button className="lab-primary" title={playing ? 'Pause' : isPickup ? 'Start pickup' : state?.phase === 'complete' && state.config.cargo && !state.outboundStarted ? 'Preview the rush' : 'Start simulation'} aria-label={playing ? 'Pause' : isPickup ? 'Start pickup' : state?.phase === 'complete' && state.config.cargo && !state.outboundStarted ? 'Preview the rush' : 'Start simulation'} disabled={!state || busy || startingRun || comparing || !history.ready || Boolean(error && pending.current) || state.phase === 'timeout' || (cargoTotal(order) === 0 && (isPickup || !(state.config.cargo && state.phase === 'complete' && !state.outboundStarted)))} onClick={async () => {
              if (isPickup) { if (setupLocked) setPlaying(p => !p); else await startRun('pick'); }
              else if (state?.phase === 'complete' && state.config.cargo && !state.outboundStarted) await previewRush();
              else if (state?.lorry === 'parked' || ['stopped', 'complete'].includes(state?.phase ?? '')) await startRun('delivery');
              else setPlaying(p => !p);
            }}>{playing ? <Pause size={19} /> : <Play size={19} />}</button>
            <button title="Stop" aria-label="Stop" disabled={busy || startingRun || !state || (!setupLocked && !(!isPickup && state.config.cargo && state.phase === 'complete' && !state.outboundStarted))} onClick={() => { setPlaying(false); void mutate('stop'); }}><Square size={18} /></button>
            <button title="Advance one step" aria-label="Advance one step" disabled={busy || !state || playing || state.lorry === 'parked' || ['stopped', 'complete', 'timeout'].includes(state.phase)} onClick={() => void mutate('advance')}><SkipForward size={19} /></button>
            {[[1, 2], [2, 4], [5, 10], [30, 30]].map(([label, rate]) => <button className={speed === rate ? 'is-active' : ''} key={label} onClick={() => setSpeed(rate)} aria-pressed={speed === rate}>{label}x</button>)}
          </div><span className="lab-clock">{Math.floor((state?.tick ?? 0) / 60)}:{String((state?.tick ?? 0) % 60).padStart(2, '0')}</span></div>
          <div className="lab-stat-row">{[['Stored', state?.stats.putaway ?? 0], ['Picked', state?.stats.picked ?? 0], ['Travel', `${(state?.stats.meters ?? 0).toFixed(0)} m`], ['Trip waiting', `${state?.stats.waitSeconds ?? 0} s`]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
        </> : <LabRunHistory runs={history.runs} selectedId={selectedHistoryId} onSelect={setSelectedHistoryId} onRetry={history.retry} />}
      </div>
      <aside id="lab-settings" hidden={!settingsOpen || tab !== 'simulation'} className="lab-sidebar" aria-label="Warehouse presets and test controls">
        <section><div className="lab-section-heading"><h2>Configure your warehouse and see Omashu at work.</h2><button className="lab-icon-button" aria-label="Reset synthetic warehouse" disabled={controlsLocked} onClick={() => { if (!state || window.confirm('Reset this synthetic warehouse? Current trips and stock will be cleared.')) void reset(); }}><RotateCcw size={15} /></button></div>
          <div className="lab-mode-switch" role="group" aria-label="Simulation procedure">{(['storing', 'pickup'] as const).map(value => <button key={value} aria-pressed={mode === value} disabled={controlsLocked} onClick={() => { setPlaying(false); setMode(value); }}>{value === 'storing' ? 'Storing' : 'Pickup'}</button>)}</div>
          <label htmlFor="lab-layout">Layout</label><select id="lab-layout" value={layout} disabled={controlsLocked} onChange={e => { setLayout(e.target.value as LabLayout); setConditions(previous => ({ ...previous, blockedAisle: false, blockedAisles: [] })); }}>{LAB_LAYOUTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
          <img className="lab-layout-preview" src={`/assets/evaluator/layout-${layout}.svg`} alt={`${LAB_LAYOUTS.find(r => r[0] === layout)?.[1]} layout preview`} />
          <CargoBuilder cargo={order} calendar={runCalendar} onCargo={isPickup ? setPickupOrder : setCargo} onCalendar={isPickup ? setPickupCalendar : setCalendar} pickup={isPickup} disabled={busy || setupLocked || startingRun || comparing} />
          {isPickup && <p>Starts with stocked synthetic racks, 24 cartons per shelf. Rush items get priority in pickup batches.</p>}
          <label htmlFor="lab-cart-count">Number of carts</label><select id="lab-cart-count" value={cartCount} disabled={controlsLocked} onChange={e => setCartCount(Number(e.target.value))}>{[1, 2, 3].map(count => <option key={count} value={count}>{count} {count === 1 ? 'cart' : 'carts'}</option>)}</select>
          <fieldset disabled={controlsLocked}><legend>Situations</legend>{([
            ['machineCrossing', 'Machine crossing'],
          ] as const).map(([key, label]) => <label className="lab-check" key={key}><input type="checkbox" checked={conditions[key]} onChange={e => { const next = { ...conditions, [key]: e.target.checked }; setConditions(next); }} />{label}</label>)}</fieldset>
          {state?.machine?.held && <p role="status">Machine waiting in a clear holding spot.</p>}
          <BlockControls sites={state?.layout.blockSites ?? []} selected={conditions.blockedAisles ?? []}
            disabled={controlsLocked || state?.layout.id !== layout} onToggle={toggleBlock} />
          {setupLocked && <p>Stop the run to change setup.</p>}
          {state && <p>{isPickup ? `${cargoTotal(order)} cartons requested for pickup` : `${state.lorry === 'parked' ? cargoTotal(cargo) : Math.max(0, state.config.manifest.length - state.scanned)} parcels left on lorry · ${state.parcels.length} on conveyor`}</p>}
        </section>
        {!isPickup && state?.latestPlacement && <section className="lab-season-decision"><h2>Why this shelf?</h2><p>{state.latestPlacement.reason}</p></section>}
        <section>{!isPickup && <><h2>Seasonal preparation</h2><button disabled={busy || setupLocked || startingRun || comparing || !history.ready || cargoTotal(cargo) === 0} onClick={() => { void compareSeasonal(); }}>{comparing ? 'Preparing comparison...' : 'Compare seasonal preparation'}</button></>}<small>Simulated Data · Synthetic Warehouse Profile</small></section>
        <section><h2>{isPickup ? 'Pickup carts' : 'Loading lanes'}</h2>{state?.vehicles.map(v => <div className={`lab-lane ${selected === v.id ? 'selected' : ''}`} key={v.id}>
          <button className="lab-lane-select" onClick={() => setSelected(v.id)}><span><i className={`lab-zone-${v.zoneId}`} />{v.zoneId}</span><strong>{v.items.length}/6</strong><small>{v.status === 'ready' ? 'Ready to dispatch' : v.status === 'traveling' ? (v.items.length ? 'On trip' : 'Returning') : v.status === 'blocked' ? 'Blocked' : 'Loading'}</small></button>

          {v.approval && <button className="lab-dispatch" disabled={busy} onClick={() => void mutate('approve', v.id)}>Approve reroute</button>}
        </div>)}
          {state?.closure && <button className="lab-wide" disabled={busy} onClick={() => { setConditions(previous => ({ ...previous, blockedAisle: false, blockedAisles: [] })); void mutate('reopen'); }}>Reopen blocked aisles</button>}
          {state?.phase === 'complete' && (isPickup ? <p className="lab-complete">{state.outboundStarted ? 'Pickup completed. All orders loaded.' : 'Pickup stock is ready.'}</p> : <><p className="lab-complete">{state.config.cargo && !state.outboundStarted ? 'Delivery stored. Preview the rush to collect its orders.' : 'All trips returned to the dock.'}</p><div className="lab-button-row"><button disabled={busy || startingRun || !history.ready || (Boolean(state.config.cargo) && Boolean(state.outboundStarted)) || !state.stock.some(r => r.quantity > 0)} onClick={async () => { if (state.config.cargo) await previewRush(); else await startRun('pick'); }}>{state.config.cargo ? 'Preview the rush' : 'Collect goods from racks'}</button><button disabled={busy || cargoTotal(cargo) === 0} onClick={async () => { await mutate('delivery', undefined, false, cargoWorkload(layout, seed, conditions, cargo, calendar, cartCount)); }}>Bring another lorry</button></div></>)}
          {state?.phase === 'timeout' && <p role="status">Run stopped at its time limit. Reset to start a new test.</p>}
        </section>
      </aside>
    </div>
  </div>;
}
