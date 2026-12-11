import { currentShelfStops } from './workerShelf';
import { readableText } from './displayText';
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, Bell, Check, PackageCheck, Pause, Volume2, VolumeX, X } from 'lucide-react';
import type { TaskStop, WarehouseLayout } from '../types';
import { locationLabel, rackNumber } from '../modules/layout/shelves';
import { aisleName, taskRoute, warehouseAisles, WarehousePlan } from './WarehousePlan';
import type { WorkerPage } from './DailyNavigation';
import { HighlightWord } from './ui/Primitives';

export type WorkerTaskKind = 'Pick' | 'Putaway' | 'Move';
export type WorkerTaskStep = 'Assigned' | 'Started' | 'Waiting' | 'Arrived' | 'Completed' | 'Blocked';

export interface WorkerFeedAlert {
  id: string;
  type: string;
  message: string;
  timestamp: string;
  taskId?: string;
  aisleId?: string;
}

export interface QueuedWork {
  id: string;
  kind: 'Pick' | 'Putaway';
  units: number;
  stopCount: number | null;
  lineCount?: number;
  cartCount?: number;
  zones: string[];
  capacity?: number | null;
  orderRef?: string;
}

export type WorkerShelfItem = TaskStop & { barcode?: string };

function PackageLabels({skuId, barcode}: {skuId?: string; barcode?: string}) {
  return <div className="mt-1 text-sm font-normal text-[#475d50] break-all">{skuId && <p>Product ID: <span className="font-mono select-all">{skuId}</span></p>}{barcode && barcode !== skuId && <p>Barcode: <span className="font-mono select-all">{barcode}</span></p>}</div>;
}

export interface WorkerFeedTask {
  id: string;
  kind: WorkerTaskKind;
  skuName: string;
  skuId?: string;
  barcode?: string;
  quantityLabel: string;
  zoneLabel: string;
  aisleLabel: string;
  binId: string;
  routeSummary: string;
  distanceMeters: number;
  etaSeconds: number;
  step: WorkerTaskStep;
  isBatch?: boolean;
  orderId?: string | null;
  orderRef?: string | null;
  avoidedAisleId?: string | null;
  cartId?: string | null;
  currentNodeId?: string | null;
  stops?: WorkerShelfItem[];
  activeStop?: WorkerShelfItem | null;
  pathNodeIds?: string[];
  routeLegs?: { binIds: string[]; pathNodeIds: string[] }[];
  returnPathNodeIds?: string[];
  loadCapacity?: number | null;
  cartCount?: number;
}

export interface FloorWorkerViewProps {
  layout?: WarehouseLayout;
  page?: WorkerPage;
  tasks: WorkerFeedTask[];
  available?: boolean;
  onReadyForTasks?: () => Promise<void>;
  onAdvanceStep: (taskId: string) => void;
  onWait: (taskId: string) => void;
  onReportBlocked: (taskId: string, blockedAisleId?: string) => void;
  onConfirmStop?: (taskId: string, stopId: string, stopIds?: string[]) => void;
  liveAlerts?: WorkerFeedAlert[];
  onDismissAlert?: (id: string) => void;
  selectedTaskId?: string | null;
  queuedWork?: QueuedWork[];
  onOpenTask?: (taskId: string) => void;
  onRefresh?: () => void;
}

function formatQuantity(label: string) {
  return label.replace(/^(\d+) (roll|carton|pallet|item|unit)s?$/, (_, count: string, unit: string) => count + ' ' + unit + (count === '1' ? '' : 's'));
}

function playNotificationChime(ctxRef: { current: AudioContext | null }) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!ctxRef.current) {
      ctxRef.current = new AudioCtx();
    }
    const ctx = ctxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.06, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };
    playTone(587.33, now, 0.14);
    playTone(880, now + 0.12, 0.2);
  } catch {
    // Ignore browser audio restrictions when Web Audio is unavailable.
  }
}

export function FloorWorkerView({
  layout,
  page = 'job',
  tasks,
  available = true,
  onReadyForTasks,
  onAdvanceStep,
  onWait,
  onReportBlocked,
  onConfirmStop,
  liveAlerts = [],
  onDismissAlert,
  selectedTaskId,
  queuedWork = [],
  onOpenTask,
  onRefresh,
}: FloorWorkerViewProps) {
  const [filter, setFilter] = useState<'All' | 'Pick' | 'Putaway'>('All');
  const [chimeEnabled, setChimeEnabled] = useState(false);
  const [dismissedLocalIds, setDismissedLocalIds] = useState<string[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const seenAlertIdsRef = useRef<Set<string>>(new Set(liveAlerts.map((alert) => alert.id)));

  const visibleAlerts = liveAlerts.filter((alert) => !dismissedLocalIds.includes(alert.id));

  useEffect(() => {
    const unseen = liveAlerts.filter((alert) => !seenAlertIdsRef.current.has(alert.id));
    if (unseen.length > 0) {
      for (const alert of unseen) {
        seenAlertIdsRef.current.add(alert.id);
      }
      if (chimeEnabled) {
        playNotificationChime(audioCtxRef);
      }
    }
    const activeIds = new Set(liveAlerts.map((alert) => alert.id));
    for (const seenId of seenAlertIdsRef.current) {
      if (!activeIds.has(seenId)) {
        seenAlertIdsRef.current.delete(seenId);
      }
    }
  }, [chimeEnabled, liveAlerts]);

  const handleToggleChime = () => {
    const next = !chimeEnabled;
    setChimeEnabled(next);
    if (next) {
      playNotificationChime(audioCtxRef);
    }
  };

  const handleDismissAlert = (alertId: string) => {
    if (onDismissAlert) {
      onDismissAlert(alertId);
    } else {
      setDismissedLocalIds((prev) => [...prev, alertId]);
    }
  };

  const [reporting, setReporting] = useState(false);
  const [lastReport, setLastReport] = useState<{taskId: string; aisleId: string} | null>(null);
  const [blockedAisle, setBlockedAisle] = useState('');
  const task = tasks.find(t => t.id === selectedTaskId && t.step !== 'Completed') ?? tasks.find(t => ['Started','Waiting','Arrived','Blocked'].includes(t.step)) ?? tasks.find(t => t.step === 'Assigned');
  const shelfItems = currentShelfStops(task?.stops ?? []);
  const shelfBins = [...new Set(task?.stops?.map(s => s.binId) ?? [])];
  const completedShelves = shelfBins.filter(id => task?.stops?.filter(s=>s.binId===id).every(s=>s.status==='CONFIRMED')).length;
  const stop = task?.activeStop ?? task?.stops?.find(s => s.status === 'PENDING');
  const batch = Boolean(task?.isBatch && task.stops?.length);
  const heldGoods = task?.kind === 'Putaway' && !stop && task.stops?.some(s => s.status === 'BLOCKED' || s.status === 'SKIPPED');
  const returning = batch && !stop && !heldGoods;
  const arrived = task?.step === 'Arrived' || task?.step === 'Started';
  const binId = stop?.binId ?? task?.binId;
  const bin = layout?.bins.find(b => b.id === binId);
  const location = (id: string) => layout ? locationLabel(layout, id) : `Location ${id}`;
  const rack = bin && layout ? `Rack ${rackNumber(layout, bin)}` : `Location ${binId}`;
  const reported = task?.avoidedAisleId ?? liveAlerts.find(a => a.type === 'task_rerouted' && a.taskId === task?.id)?.aisleId;
  const path = task && layout ? taskRoute(layout, {...task, avoidedAisleId: reported}) : [];
  const dock = path.at(-1)?.kind === 'dispatch' ? 'Goods out' : 'Goods in';
  const waiting = task?.step === 'Waiting';
  const blocked = task?.step === 'Blocked' || heldGoods;
  const missingRoute = Boolean(task && !waiting && !blocked && !path.length);
  const reportAisle = blocked && task?.id === lastReport?.taskId ? lastReport?.aisleId : reported;
  const quantity = task && formatQuantity(task.quantityLabel);
  const rerouted = task?.step === 'Assigned' && (task.avoidedAisleId || liveAlerts.some(alert => alert.type === 'task_rerouted' && alert.taskId === task.id));
  const kind = task?.kind === 'Putaway' ? 'Put away' : task?.kind ?? 'Pick';
  const done = shelfItems.length > 1 ? task?.kind === 'Putaway' ? 'Confirm all items put away' : 'Confirm all items picked' : task?.kind === 'Putaway' ? 'Mark put away' : task?.kind === 'Move' ? 'Mark moved' : 'Mark picked';
  const label = !task ? '' : blocked ? 'Waiting for supervisor' : waiting ? 'Resume task' : rerouted ? 'Start updated route' : task.step === 'Assigned' ? task.kind === 'Putaway' ? 'Start loaded trip' : 'Start pick trip'
    : returning ? task.kind === 'Pick' ? 'Complete pick at Goods out' : 'Complete putaway at '+dock : arrived ? done : "I'm at "+rack;
  const advance = () => {
    if (!task || blocked) return;
    if (batch && task.step === 'Started' && stop) {
      if (onConfirmStop) {onConfirmStop(task.id, stop.id, shelfItems.map(s=>s.id)); return;}
    }
    onAdvanceStep(task.id);
  };
  const queue = tasks.filter(t => page === 'history' ? t.step === 'Completed' : t.step !== 'Completed');
  const waitingWork = queuedWork.filter(t => filter === 'All' || (filter === 'Pick' ? t.kind === 'Pick' : t.kind !== 'Pick'));
  const tripUnits = task?.stops?.reduce((sum, s) => sum + s.quantity, 0) ?? 0;
  const remainingUnits = task?.stops?.filter(s => s.status !== 'CONFIRMED').reduce((sum, s) => sum + s.quantity, 0) ?? 0;
  const checklist = (t: WorkerFeedTask) => <ol className="ops-trip-stops">{[...new Set(t.stops?.map(s=>s.binId))].map((id,index)=>{
    const items=t.stops?.filter(s=>s.binId===id) ?? [];
    const current=(t.activeStop ?? t.stops?.find(s=>s.status==='PENDING'))?.binId===id;
    return <li key={id} aria-current={current ? 'step' : undefined}><strong>{index+1}. {location(id)}</strong>{items.map(s=><p key={s.id}>{s.quantity} × {s.skuName ?? s.skuId} · {s.status==='CONFIRMED' ? 'Done' : s.status==='PENDING' ? 'To do' : s.status.toLowerCase()}</p>)}</li>;
  })}</ol>;
  const filtered = queue.filter(t => filter === 'All' || (filter === 'Pick' ? t.kind === 'Pick' : t.kind !== 'Pick'));
  const report = () => {
    setBlockedAisle(bin?.aisleId ?? (layout && warehouseAisles(layout)[0]) ?? '');
    setReporting(true);
  };
  useEffect(() => { setReporting(false); }, [task?.id, task?.step, page]);
  if (page !== 'job') return <section className="ops-page">
    <div className="ops-heading"><h1>{page === 'history' ? 'History' : 'Up next'}</h1>{onRefresh && <button className="ops-secondary" onClick={onRefresh}>Refresh tasks</button>}</div>
    <div className="ops-tabs" aria-label="Filter tasks">{(['All','Pick','Putaway'] as const).map(f =>
      <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f} ({queue.filter(t => f === 'All' || (f === 'Pick' ? t.kind === 'Pick' : t.kind !== 'Pick')).length})</button>)}</div>
    <div className="ops-card ops-list">{filtered.length ? filtered.map(t => {
      const bins=[...new Set(t.stops?.map(s=>s.binId))];
      const done=bins.filter(id=>t.stops?.filter(s=>s.binId===id).every(s=>s.status==='CONFIRMED')).length;
      const remaining=t.stops?.filter(s=>s.status!=='CONFIRMED').reduce((sum,s)=>sum+s.quantity,0) ?? 0;
      const units=t.stops?.reduce((sum,s)=>sum+s.quantity,0) ?? 0;
      return <article key={t.id} className="ops-queue-trip"><PackageCheck/><div className="ops-queue-summary"><strong>{t.isBatch ? t.kind+' trip · '+bins.length+' shelves' : t.skuName}</strong><p>{t.isBatch ? units+' units · '+done+' of '+bins.length+' shelves completed'+(t.step==='Completed' ? '' : ' · '+remaining+' remaining') : formatQuantity(t.quantityLabel)+' · '+location(t.binId)}</p><p>{readableText(t.id)}{t.orderRef && ' · '+t.orderRef}</p></div><small>{t.step==='Started' ? 'In progress' : t.step}</small>{t.step!=='Completed' && onOpenTask && <button className="ops-secondary" onClick={()=>onOpenTask(t.id)}>{t.step==='Started' ? 'Continue task' : 'View task'}</button>}{t.isBatch && <details className="ops-queue-contents"><summary>View shelves and items</summary>{checklist(t)}</details>}</article>;
    }) : <p>{page==='history' ? 'No completed tasks.' : 'No more tasks in this queue.'}</p>}</div>
    {page !== 'history' && waitingWork.length > 0 && <><h2 className="mt-6 mb-3 text-xl">Waiting for assignment</h2><p className="mb-3 text-sm">Shared released work. Trips are assigned when a worker is available.</p><div className="ops-card ops-list">{waitingWork.length ? waitingWork.map(t => <article key={t.id}><PackageCheck/><div><strong>{t.kind} trip{t.orderRef ? ' · '+t.orderRef : ''}</strong><p>{t.units} units · {t.stopCount === null ? t.lineCount+' item types' : t.stopCount+' stops'}{t.zones.length > 0 ? ' · '+t.zones.join(', ') : ''}</p></div><small>Waiting for an available worker</small></article>) : <p>No released work waiting.</p>}</div></>}
  </section>;
  return <section className="ops-page ops-worker">
    <div className="ops-heading"><h1>My task</h1><div className="ops-secondary-row">{onRefresh && <button className="ops-secondary" onClick={onRefresh}>Refresh tasks</button>}<button type="button" className="ops-secondary" aria-pressed={chimeEnabled} onClick={handleToggleChime}>{chimeEnabled ? <Volume2/> : <VolumeX/>} Sound {chimeEnabled ? 'on' : 'off'}</button></div></div>
    {visibleAlerts.slice(0,1).map(alert => <div key={alert.id} role="status" className="ops-alert"><Bell size={18}/>{readableText(alert.message)}{alert.taskId && onOpenTask && <button className="ops-secondary" onClick={() => { onOpenTask(alert.taskId!); onRefresh?.(); }}>View task</button>}<button aria-label="Dismiss alert" onClick={() => handleDismissAlert(alert.id)}><X size={17}/></button></div>)}
    {!available && <div className="ops-card" role="status"><h2>Assignments paused</h2><p>You are marked unavailable. Queued carts will wait until a worker is ready.</p>{onReadyForTasks && <button className="ops-primary" onClick={() => { void onReadyForTasks(); }}>Ready for tasks</button>}</div>}
    {!task && available ? <div className="ops-card ops-empty"><Check size={32}/><h2>{tasks.some(t => t.step === 'Completed') ? 'All tasks finished' : 'No task assigned'}</h2><p>Your next assignment will appear here.</p></div> :
    task && <div className="ops-worker-grid"><article className="ops-card ops-task">
      <header>{rerouted && !missingRoute && <p role="status" className="ops-rerouted">Your supervisor approved a new route.</p>}<span className="ops-type"><PackageCheck size={17}/>{kind}</span>
        <h2>{blocked ? 'Stop and wait here' : waiting ? 'Task paused' : missingRoute ? 'Route unavailable' : returning ? <>Return to <HighlightWord>{dock}</HighlightWord></> : arrived ? <>{kind} at <HighlightWord>{binId && location(binId)}</HighlightWord></> : <>Go to <HighlightWord>{binId && location(binId)}</HighlightWord></>}</h2>
        {!returning && (batch && shelfItems.length ? <section className="mt-4 rounded-xl border border-[#1e6a49] bg-[#eef7d8] p-4" aria-label="Items for this shelf" aria-live="polite"><h3 className="font-semibold">{task.kind === 'Putaway' ? 'Place these items' : 'Pick these items'}</h3><ul className="mt-2 space-y-2 text-xl">{shelfItems.map(s=><li key={s.id}><strong>{s.quantity} × {s.skuName ?? (s.id === stop?.id ? task.skuName : s.skuId)}</strong><PackageLabels skuId={s.skuId} barcode={s.barcode}/></li>)}</ul></section> : <div className="ops-item"><p>{quantity} of {task.skuName}</p><PackageLabels skuId={task.skuId} barcode={task.barcode}/></div>)}
      </header>
      {blocked || waiting || missingRoute ? <div className="ops-route-status" role="status"><AlertTriangle size={23}/><p>{heldGoods ? 'Some loaded goods still need an eligible destination. Report the remaining goods for supervisor review.' : blocked ? 'Your supervisor has your blockage report. Wait here for an updated route.' : waiting ? 'Resume when you are ready to continue.' : reported ? 'The route cannot be verified around '+aisleName(reported, layout)+'. Wait here and contact your supervisor.' : 'An open path to this stop is unavailable. Check with your supervisor.'}</p></div>
      : layout && <div className="ops-route-map"><WarehousePlan layout={layout} route={path} binId={returning ? undefined : binId} reportedAisle={reported}/>
        <div className="ops-map-key"><span><i className="start-dot"/>{path[0]?.kind === 'receiving' ? 'Start at Goods in' : path[0]?.kind === 'dispatch' ? 'Start at Goods out' : 'Last confirmed stop'}</span><span><i className="end-dot"/>Destination</span>{reported && <span><i className="closed-key"/>{aisleName(reported, layout)} reported blocked</span>}</div></div>}
      <div className="ops-task-controls">
        {!blocked && <button className="ops-primary" disabled={missingRoute} onClick={advance}>{arrived ? <Check/> : <ArrowRight/>}{label}</button>}
      </div>
    </article><aside className="ops-card ops-worker-support" aria-label="Trip information and support">
      <h2>Trip overview</h2>
        {batch && shelfBins.length > 1 && <p className="mt-3 font-semibold">{completedShelves} of {shelfBins.length} shelves completed · {remainingUnits} {remainingUnits === 1 ? 'unit' : 'units'} remaining</p>}
        {batch && task.stops!.length > 1 && <details className="mt-3"><summary className="cursor-pointer font-semibold">{task.step === 'Assigned' ? task.kind === 'Putaway' ? 'Load these goods before starting' : 'Pick stops and goods' : 'Trip stops and goods'} · {tripUnits} units</summary>{checklist(task)}</details>}
        {heldGoods && <button className="ops-secondary" onClick={report}>Report remaining goods</button>}
        {!blocked && <div className="ops-secondary-row">
          {task.step === 'Started' && <button className="ops-secondary" onClick={() => onWait(task.id)}><Pause/>Wait</button>}
          <button className="ops-secondary" onClick={report}><AlertTriangle/>Report blocked aisle</button>
        </div>}
      {reporting && <section className="ops-report" aria-label="Report blocked aisle"><h3>Which aisle is blocked?</h3><label>Aisle<select aria-label="Blocked aisle" value={blockedAisle} onChange={e=>setBlockedAisle(e.target.value)}>
        {(layout ? warehouseAisles(layout) : []).map(id => <option key={id} value={id}>{aisleName(id, layout)}</option>)}</select></label>
        <div className="ops-secondary-row"><button className="ops-primary" disabled={!blockedAisle} onClick={() => {setLastReport({taskId:task.id,aisleId:blockedAisle});onReportBlocked(task.id,blockedAisle);setReporting(false);}}>Send blockage report</button><button className="ops-secondary" onClick={()=>setReporting(false)}>Cancel</button></div></section>}
      <details className="ops-details"><summary>Task details</summary><p>{readableText(task.id)}{task.orderRef && ' · '+task.orderRef}</p>{reportAisle && <p>Reported obstruction: {aisleName(reportAisle, layout)}.</p>}{task.routeSummary && <p>{readableText(task.routeSummary)}</p>}
      {task.loadCapacity && <p>Trip capacity: {task.loadCapacity} handling units.</p>}</details>
    </aside></div>}
  </section>;
}
