import { useState } from 'react';
import { AlertTriangle, Check, Clock, Pause, Play, Route } from 'lucide-react';
import { HighlightWord } from './ui/Primitives';

export type WorkerTaskKind = 'Pick' | 'Putaway' | 'Move';
export type WorkerTaskStep = 'Assigned' | 'Started' | 'Waiting' | 'Arrived' | 'Completed' | 'Blocked';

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
}

export interface FloorWorkerViewProps {
  tasks: WorkerFeedTask[];
  onAdvanceStep: (taskId: string) => void;
  onWait: (taskId: string) => void;
  onReportBlocked: (taskId: string) => void;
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

export function FloorWorkerView({
  tasks,
  onAdvanceStep,
  onWait,
  onReportBlocked,
}: FloorWorkerViewProps) {
  const [filter, setFilter] = useState<'All' | 'Pick' | 'Putaway'>('All');

  const visibleTasks = tasks.filter((task) => {
    if (filter === 'All') return true;
    if (filter === 'Pick') return task.kind === 'Pick';
    return isPutawayTask(task);
  });
  const activeTask = visibleTasks.find((task) => !isTerminalStep(task.step));
  const queuedTasks = visibleTasks.filter((t) => t.id !== activeTask?.id);

  const primaryLabel = (task: WorkerFeedTask) => {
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
            <div className="flex items-center gap-2.5">
              <span className="rounded-full bg-[#eeeee8] px-3 py-1 font-mono text-[13px] font-medium text-[#0d0e10]">
                {activeTask.id}
              </span>
              <span className="rounded-full bg-[#0d0e10] px-3 py-1 text-[13px] font-medium text-white">
                {activeTask.kind}
              </span>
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

          <h2 className="mt-5 font-display text-[26px] font-semibold leading-snug tracking-[-0.02em] text-[#0d0e10] sm:text-[34px]">
            Go to {activeTask.zoneLabel} · {activeTask.aisleLabel} ·{' '}
            <HighlightWord>Bin {activeTask.binId}</HighlightWord> · {activeTask.quantityLabel} of{' '}
            {activeTask.skuName}
          </h2>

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

          <div className="mt-6 grid gap-4 rounded-[18px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-4 md:grid-cols-3 md:items-center">
            <div className="md:col-span-2">
              <div className="flex items-center gap-2 text-[14px] font-medium text-[#4b4c49]">
                <Route className="h-4 w-4 text-[#0d9488]" />
                <span>{activeTask.routeSummary}</span>
              </div>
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
              onClick={() => onReportBlocked(activeTask.id)}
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
              onClick={() => onAdvanceStep(activeTask.id)}
              disabled={isTerminalStep(activeTask.step)}
              className={`inline-flex items-center gap-2 rounded-full px-7 py-3.5 text-[16px] font-semibold transition ${
                activeTask.step === 'Completed'
                  ? 'bg-[#1e6a49] text-white'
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
                    {t.kind} · {t.step === 'Completed' ? completionLabel(t) : t.step}
                  </span>
                </div>
                <p className="text-[16px] font-medium text-[#0d0e10]">
                  {t.zoneLabel} · {t.aisleLabel} · Bin {t.binId}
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
            onClick={() => onReportBlocked(activeTask.id)}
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
            onClick={() => onAdvanceStep(activeTask.id)}
            disabled={isTerminalStep(activeTask.step)}
            className={`flex h-12 flex-1 items-center justify-center gap-2 rounded-full text-[15px] font-semibold ${
              activeTask.step === 'Completed'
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
