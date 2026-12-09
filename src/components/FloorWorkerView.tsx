import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, Check, Clock, Pause, Play, Route, Volume2, VolumeX, X } from 'lucide-react';
import type { TaskStop } from '../types';
import { formatBatchStopLabel } from './pipelineHelpers';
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

export interface WorkerFeedTask {
  id: string;
  kind: WorkerTaskKind;
  skuName: string;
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
  cartId?: string | null;
  currentNodeId?: string | null;
  stops?: TaskStop[];
  activeStop?: TaskStop | null;
  pathNodeIds?: string[];
}

export interface FloorWorkerViewProps {
  tasks: WorkerFeedTask[];
  onAdvanceStep: (taskId: string) => void;
  onWait: (taskId: string) => void;
  onReportBlocked: (taskId: string, blockedAisleId?: string) => void;
  onConfirmStop?: (taskId: string, stopId: string) => void;
  liveAlerts?: WorkerFeedAlert[];
  onDismissAlert?: (id: string) => void;
}

function isPutawayTask(task: WorkerFeedTask): boolean {
  return task.kind === 'Putaway' || task.kind === 'Move';
}

function completionLabel(task: WorkerFeedTask): string {
  if (task.kind === 'Pick') return 'Picked';
  return task.kind === 'Move' ? 'Moved' : 'Put away';
}

function isTerminalStep(step: WorkerTaskStep): boolean {
  return step === 'Completed' || step === 'Blocked';
}

function isBatchTask(task: WorkerFeedTask): boolean {
  return Boolean(task.isBatch && task.stops && task.stops.length > 0);
}

function batchHeaderLabel(task: WorkerFeedTask): string {
  if (task.kind === 'Putaway') return 'Putaway Batch';
  if (task.kind === 'Pick') return 'Pick Order';
  return 'Move Batch';
}

function deriveBlockedAisleId(task: WorkerFeedTask, activeStop: TaskStop | null): string | undefined {
  const aisleMatch = /^Aisle\s+(\d+)$/i.exec(task.aisleLabel.trim());
  if (aisleMatch) return `A${aisleMatch[1]}`;
  if (task.aisleLabel && task.aisleLabel !== 'Aisle') return task.aisleLabel;
  const binId = activeStop?.binId ?? task.binId;
  const binMatch = /^([a-zA-Z0-9_]+)-B\d+$/.exec(binId);
  return binMatch?.[1];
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
  tasks,
  onAdvanceStep,
  onWait,
  onReportBlocked,
  onConfirmStop,
  liveAlerts = [],
  onDismissAlert,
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

  const visibleTasks = tasks.filter((task) => {
    if (filter === 'All') return true;
    if (filter === 'Pick') return task.kind === 'Pick';
    return isPutawayTask(task);
  });
  const activeTask = visibleTasks.find((task) => !isTerminalStep(task.step));
  const queuedTasks = visibleTasks.filter((t) => t.id !== activeTask?.id);

  const activeIsBatch = activeTask ? isBatchTask(activeTask) : false;
  const activeStops = activeTask?.stops ?? [];
  const activeBatchStop = activeIsBatch
    ? (activeTask?.activeStop ?? activeStops.find((stop) => stop.status === 'PENDING') ?? null)
    : null;
  const resolvedStopCount = activeStops.filter((stop) => stop.status !== 'PENDING').length;

  const primaryLabel = (task: WorkerFeedTask): string => {
    if (isBatchTask(task)) {
      const stops = task.stops ?? [];
      const pendingStop = task.activeStop ?? stops.find((s) => s.status === 'PENDING') ?? null;
      if (task.step === 'Assigned') return 'Start Batch';
      if (task.step === 'Waiting') return 'Resume';
      if (task.step === 'Completed') return completionLabel(task);
      if (task.step === 'Blocked') return 'Aisle blocked';
      if (pendingStop) return formatBatchStopLabel(task, pendingStop);
      return 'Complete Batch';
    }

    if (task.step === 'Assigned') {
      if (task.kind === 'Pick') return 'Start pick';
      if (task.kind === 'Move') return 'Start move';
      return 'Start putaway';
    }
    if (task.step === 'Waiting') return 'Resume';
    if (task.step === 'Started') return `I'm at Bin ${task.binId}`;
    if (task.step === 'Arrived') {
      if (task.kind === 'Pick') return 'Mark picked';
      if (task.kind === 'Move') return 'Mark moved';
      return 'Mark put away';
    }
    if (task.step === 'Completed') return completionLabel(task);
    return 'Aisle blocked';
  };

  const triggerPrimaryAction = (task: WorkerFeedTask) => {
    if (isBatchTask(task) && task.step === 'Started') {
      const pendingStop = task.activeStop ?? task.stops?.find((s) => s.status === 'PENDING') ?? null;
      if (pendingStop && onConfirmStop) {
        onConfirmStop(task.id, pendingStop.id);
        return;
      }
    }
    onAdvanceStep(task.id);
  };

  const stepIndex = (step: WorkerTaskStep): number => {
    if (step === 'Assigned') return 0;
    if (step === 'Started' || step === 'Waiting') return 1;
    if (step === 'Arrived') return 2;
    return 3;
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-28 pt-6 sm:px-8 lg:px-20 lg:pb-16">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-[32px] font-semibold tracking-[-0.03em] text-[#0d0e10] sm:text-[40px]">
          Next tasks
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={chimeEnabled}
            onClick={handleToggleChime}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition ${
              chimeEnabled
                ? 'border-[#1e6a49] bg-[#1e6a49] text-white'
                : 'border-[#dcdcd3] bg-white text-[#4b4c49] hover:border-[#0d0e10] hover:text-[#0d0e10]'
            }`}
          >
            {chimeEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            <span>{chimeEnabled ? 'Chime: On' : 'Chime: Off'}</span>
          </button>

          <div className="inline-flex rounded-full border border-[#dcdcd3] bg-white p-1">
            {(['All', 'Pick', 'Putaway'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`rounded-full px-4 py-1.5 text-[14px] font-medium transition ${
                  filter === tab
                    ? 'bg-[#0d0e10] text-white'
                    : 'text-[#4b4c49] hover:text-[#0d0e10]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Live SSE Notification Alert Bar */}
      {visibleAlerts.length > 0 && (
        <div role="status" aria-live="polite" className="mt-4 space-y-2">
          {visibleAlerts.slice(0, 3).map((alert) => (
            <div
              key={alert.id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-[#1e6a49]/40 bg-white px-4 py-3 text-[14px] text-[#0d0e10] shadow-sm"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#1e6a49] text-white">
                  <Bell className="h-3.5 w-3.5" />
                </span>
                <span className="font-medium">{alert.message}</span>
              </div>
              <button
                type="button"
                aria-label="Dismiss alert"
                onClick={() => handleDismissAlert(alert.id)}
                className="inline-flex items-center gap-1 rounded-full border border-[#dcdcd3] px-3 py-1 text-[12px] font-medium text-[#4b4c49] hover:border-[#0d0e10] hover:text-[#0d0e10]"
              >
                <X className="h-3.5 w-3.5" />
                <span>Dismiss</span>
              </button>
            </div>
          ))}
        </div>
      )}

      {visibleTasks.length === 0 && (
        <p className="mt-8 text-[16px] text-[#4b4c49]">
          {tasks.length === 0
            ? 'No tasks assigned.'
            : filter === 'Pick'
              ? 'No pick tasks assigned.'
              : 'No putaway tasks assigned.'}
        </p>
      )}

      {activeTask && (
        <div className="mt-6 rounded-[24px] border border-[#dcdcd3] bg-white p-6 shadow-sm sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded-full bg-[#eeeee8] px-3 py-1 font-mono text-[13px] font-medium text-[#0d0e10]">
                {activeTask.id}
              </span>
              <span className="rounded-full bg-[#0d0e10] px-3 py-1 text-[13px] font-medium text-white">
                {activeIsBatch ? batchHeaderLabel(activeTask) : activeTask.kind}
              </span>
              {activeTask.orderRef && (
                <span className="rounded-full border border-[#dcdcd3] bg-white px-3 py-1 font-mono text-[12px] font-medium text-[#4b4c49]">
                  {activeTask.orderRef}
                </span>
              )}
              {activeIsBatch && (
                <span className="rounded-full border border-[#dcdcd3] bg-[#eeeee8]/60 px-3 py-1 text-[13px] font-semibold text-[#0d0e10]">
                  {activeBatchStop
                    ? `Stop ${Math.min(activeStops.length, resolvedStopCount + 1)} of ${activeStops.length}`
                    : `All ${activeStops.length} stops resolved`}
                </span>
              )}
            </div>
            <span
              className={`rounded-full px-3 py-1 text-[13px] font-semibold ${
                activeTask.step === 'Completed'
                  ? 'bg-[#1e6a49] text-white'
                  : activeTask.step === 'Blocked'
                    ? 'bg-[#ff3e88] text-white'
                    : 'bg-[#eeeee8] text-[#0d0e10]'
              }`}
            >
              {activeTask.step === 'Completed' ? completionLabel(activeTask) : activeTask.step}
            </span>
          </div>

          {activeIsBatch ? (
            <h2 className="mt-5 font-display text-[26px] font-semibold leading-snug tracking-[-0.02em] text-[#0d0e10] sm:text-[34px]">
              {activeBatchStop ? (
                <>
                  Go to {activeTask.zoneLabel} · {activeTask.aisleLabel} ·{' '}
                  <HighlightWord>Bin {activeBatchStop.binId}</HighlightWord> · {activeBatchStop.quantity} units of{' '}
                  {activeBatchStop.skuName ?? activeBatchStop.skuId}
                </>
              ) : (
                <>
                  All {activeStops.length} stops resolved · Finish at{' '}
                  <HighlightWord>{activeTask.kind === 'Pick' ? 'Dispatch' : 'Staging'}</HighlightWord>
                </>
              )}
            </h2>
          ) : (
            <h2 className="mt-5 font-display text-[26px] font-semibold leading-snug tracking-[-0.02em] text-[#0d0e10] sm:text-[34px]">
              Go to {activeTask.zoneLabel} · {activeTask.aisleLabel} ·{' '}
              <HighlightWord>Bin {activeTask.binId}</HighlightWord> · {activeTask.quantityLabel} of{' '}
              {activeTask.skuName}
            </h2>
          )}

          {/* Batch progress bar + checklist OR Legacy 4-step progress */}
          {activeIsBatch ? (
            <div className="mt-5 space-y-4">
              <div>
                <div className="mb-1.5 flex items-center justify-between text-[13px] font-medium text-[#4b4c49]">
                  <span>Batch progress</span>
                  <span>
                    {resolvedStopCount} / {activeStops.length} resolved
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#eeeee8]">
                  <div
                    className="h-full rounded-full bg-[#1e6a49] transition-all"
                    style={{
                      width: `${Math.round((resolvedStopCount / Math.max(1, activeStops.length)) * 100)}%`,
                    }}
                  />
                </div>
              </div>

              <div className="rounded-[18px] border border-[#dcdcd3] bg-[#eeeee8]/30 p-4">
                <p className="text-[13px] font-semibold uppercase tracking-wider text-[#4b4c49]">
                  Ordered stop checklist
                </p>
                <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
                  {activeStops.map((stop) => {
                    const isCurrent = activeBatchStop?.id === stop.id;
                    return (
                      <li
                        key={stop.id}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[14px] ${
                          isCurrent
                            ? 'border-[#0d0e10] bg-white shadow-sm'
                            : 'border-[#dcdcd3] bg-white/75'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-mono text-[12px] font-semibold text-[#4b4c49]">
                            #{stop.stopIndex + 1}
                          </span>
                          <span className="font-semibold text-[#0d0e10]">Bin {stop.binId}</span>
                          <span className="text-[#4b4c49]">
                            {stop.quantity}x {stop.skuName ?? stop.skuId}
                          </span>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            stop.status === 'CONFIRMED'
                              ? 'bg-[#1e6a49] text-white'
                              : stop.status === 'BLOCKED'
                                ? 'bg-[#ff3e88] text-white'
                                : stop.status === 'SKIPPED'
                                  ? 'bg-[#dcdcd3] text-[#0d0e10]'
                                  : isCurrent
                                    ? 'bg-[#d4ff3a] text-[#0d0e10]'
                                    : 'bg-[#eeeee8] text-[#4b4c49]'
                          }`}
                        >
                          {stop.status === 'PENDING' && isCurrent ? 'NEXT' : stop.status}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          ) : (
            <div className="mt-6 flex items-center gap-2">
              {['Assigned', 'Started', 'Arrived', completionLabel(activeTask)].map((label, idx) => {
                const currentIdx = stepIndex(activeTask.step);
                const done = idx <= currentIdx && activeTask.step !== 'Blocked';
                return (
                  <div key={`${label}-${idx}`} className="flex flex-1 items-center gap-2">
                    <div className="flex flex-col items-center gap-1.5">
                      <span
                        className={`flex h-8 w-8 items-center justify-center rounded-full text-[13px] font-semibold ${
                          activeTask.step === 'Completed'
                            ? 'bg-[#1e6a49] text-white'
                            : done
                              ? 'bg-[#0d0e10] text-white'
                              : 'bg-[#dcdcd3] text-[#4b4c49]'
                        }`}
                      >
                        {activeTask.step === 'Completed' && idx === 3 ? (
                          <Check className="h-4 w-4" />
                        ) : (
                          idx + 1
                        )}
                      </span>
                      <span className="text-[12px] font-medium text-[#4b4c49]">{label}</span>
                    </div>
                    {idx < 3 && (
                      <div
                        className={`mb-5 h-1 flex-1 rounded-full ${
                          idx < currentIdx ? 'bg-[#0d0e10]' : 'bg-[#dcdcd3]'
                        }`}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Dijkstra Route Preview + Distance / ETA */}
          <div className="mt-6 grid gap-4 rounded-[18px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-4 md:grid-cols-3 md:items-center">
            <div className="md:col-span-2">
              <div className="flex items-center gap-2 text-[14px] font-medium text-[#4b4c49]">
                <Route className="h-4 w-4 shrink-0 text-[#0d9488]" />
                <span>{activeTask.routeSummary}</span>
              </div>
              {activeTask.pathNodeIds && activeTask.pathNodeIds.length > 0 && (
                <p className="mt-2 font-mono text-[12px] text-[#4b4c49]">
                  {activeTask.pathNodeIds.join(' -> ')}
                </p>
              )}
              <svg viewBox="0 0 320 72" className="mt-3 h-16 w-full max-w-[320px]">
                <rect x="8" y="8" width="44" height="56" rx="6" fill="#dcdcd3" />
                <rect x="76" y="8" width="44" height="56" rx="6" fill="#dcdcd3" />
                <rect x="144" y="8" width="44" height="56" rx="6" fill="#d4ff3a" stroke="#0d0e10" strokeWidth="1.5" />
                <rect x="212" y="8" width="44" height="56" rx="6" fill="#dcdcd3" />
                <path
                  d="M 18 62 L 18 46 L 132 46 L 132 28 L 144 28"
                  fill="none"
                  stroke="#0d9488"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="18" cy="62" r="5" fill="#0d0e10" />
                <circle cx="144" cy="28" r="5" fill="#1e6a49" />
              </svg>
            </div>
            <div className="flex gap-6 md:justify-end">
              <div>
                <p className="text-[12px] font-medium uppercase tracking-wider text-[#4b4c49]">
                  Distance
                </p>
                <p className="font-display text-[24px] font-semibold text-[#0d0e10]">
                  {activeTask.distanceMeters}m
                </p>
              </div>
              <div>
                <p className="text-[12px] font-medium uppercase tracking-wider text-[#4b4c49]">
                  Est. time
                </p>
                <p className="flex items-center gap-1 font-display text-[24px] font-semibold text-[#0d0e10]">
                  <Clock className="h-4 w-4 text-[#4b4c49]" />
                  {activeTask.etaSeconds}s
                </p>
              </div>
            </div>
          </div>

          <div className="mt-6 hidden flex-wrap items-center justify-between gap-3 sm:flex">
            <button
              type="button"
              onClick={() => onReportBlocked(activeTask.id, deriveBlockedAisleId(activeTask, activeBatchStop))}
              disabled={isTerminalStep(activeTask.step)}
              className="inline-flex items-center gap-2 rounded-full border border-[#dcdcd3] bg-white px-5 py-3 text-[15px] font-medium text-[#0d0e10] transition hover:border-[#ff3e88] hover:text-[#b91c1c] disabled:opacity-40"
            >
              <AlertTriangle className="h-4 w-4" />
              <span>Report blocked aisle</span>
            </button>

            {activeTask.step === 'Started' && (
              <button
                type="button"
                onClick={() => onWait(activeTask.id)}
                className="inline-flex items-center gap-2 rounded-full border border-[#dcdcd3] bg-white px-5 py-3 text-[15px] font-medium text-[#0d0e10] transition hover:border-[#0d0e10]"
              >
                <Pause className="h-4 w-4" />
                <span>Wait</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => triggerPrimaryAction(activeTask)}
              disabled={isTerminalStep(activeTask.step)}
              className={`inline-flex items-center gap-2 rounded-full px-7 py-3.5 text-[16px] font-semibold transition ${
                activeTask.step === 'Completed' || (activeIsBatch && activeTask.step === 'Started')
                  ? 'bg-[#1e6a49] text-white hover:brightness-95 disabled:opacity-50'
                  : 'bg-[#d4ff3a] text-[#0d0e10] hover:brightness-95 disabled:opacity-50'
              }`}
            >
              {activeTask.step === 'Completed' && <Check className="h-4 w-4" />}
              {activeTask.step === 'Waiting' && <Play className="h-4 w-4" />}
              <span>{primaryLabel(activeTask)}</span>
            </button>
          </div>
        </div>
      )}

      {visibleTasks.length > 0 && !activeTask && (
        <p className="mt-8 rounded-[18px] border border-[#dcdcd3] bg-white px-5 py-4 text-[15px] font-medium text-[#1e6a49]">
          All visible tasks are complete or awaiting supervisor review.
        </p>
      )}

      {queuedTasks.length > 0 && (
        <div className="mt-8">
          <h3 className="font-display text-[20px] font-semibold text-[#0d0e10]">
            {activeTask ? 'Up next' : 'Task history'}
          </h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {queuedTasks.map((t) => (
              <div
                key={t.id}
                className="flex flex-col justify-between gap-3 rounded-[18px] border border-[#dcdcd3] bg-white p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[13px] font-medium text-[#4b4c49]">{t.id}</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${
                      t.step === 'Completed'
                        ? 'bg-[#1e6a49] text-white'
                        : t.step === 'Blocked'
                          ? 'bg-[#ff3e88] text-white'
                          : 'bg-[#eeeee8] text-[#0d0e10]'
                    }`}
                  >
                    {isBatchTask(t) ? batchHeaderLabel(t) : t.kind} · {t.step === 'Completed' ? completionLabel(t) : t.step}
                  </span>
                </div>
                <p className="text-[16px] font-medium text-[#0d0e10]">
                  {isBatchTask(t)
                    ? `${t.stops?.length ?? 0} stops · ${t.zoneLabel} · Bin ${t.binId}`
                    : `${t.zoneLabel} · ${t.aisleLabel} · Bin ${t.binId}`}
                </p>
                <p className="text-[14px] text-[#4b4c49]">
                  {t.quantityLabel} of {t.skuName} · {t.distanceMeters}m
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTask && (
        <div className="fixed inset-x-0 bottom-0 z-30 flex items-center gap-2 border-t border-[#dcdcd3] bg-white/95 p-3 backdrop-blur sm:hidden">
          <button
            type="button"
            onClick={() => onReportBlocked(activeTask.id, deriveBlockedAisleId(activeTask, activeBatchStop))}
            disabled={isTerminalStep(activeTask.step)}
            aria-label="Report blocked aisle"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[#dcdcd3] bg-white text-[#0d0e10] disabled:opacity-40"
          >
            <AlertTriangle className="h-5 w-5" />
          </button>
          {activeTask.step === 'Started' && (
            <button
              type="button"
              onClick={() => onWait(activeTask.id)}
              aria-label="Wait"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[#dcdcd3] bg-white text-[#0d0e10]"
            >
              <Pause className="h-5 w-5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => triggerPrimaryAction(activeTask)}
            disabled={isTerminalStep(activeTask.step)}
            className={`flex h-12 flex-1 items-center justify-center gap-2 rounded-full text-[15px] font-semibold ${
              activeTask.step === 'Completed' || (activeIsBatch && activeTask.step === 'Started')
                ? 'bg-[#1e6a49] text-white'
                : 'bg-[#d4ff3a] text-[#0d0e10]'
            }`}
          >
            {activeTask.step === 'Completed' && <Check className="h-4 w-4" />}
            {activeTask.step === 'Waiting' && <Play className="h-4 w-4" />}
            <span>{primaryLabel(activeTask)}</span>
          </button>
        </div>
      )}
    </div>
  );
}
