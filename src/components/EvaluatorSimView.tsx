import { useEffect, useMemo, useState } from 'react';
import { Pause, Play, RotateCcw, ShieldAlert, SkipForward } from 'lucide-react';
import { simulateSpotAudit } from '../modules/inventory';
import {
  createSimulation,
  getMachineWorldPosition,
  getWorkerWorldPosition,
  stepSimulation,
  toggleSimulationAisle,
  type SimulationConfig,
  type SimulationEngine,
} from '../modules/routing';
import type { PolicyId, ScenarioId, WarehouseLayout, ZoneId } from '../types';
import { HighlightWord } from './ui/Primitives';

export interface EvaluatorSimViewProps {
  layout: WarehouseLayout;
  onToggleAisle: (aisleId: string) => void;
}

const SCENARIOS: { id: ScenarioId; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'seasonal_surge', label: 'Seasonal Surge (+30%)' },
  { id: 'aisle_closure_crossing', label: 'Aisle Closure + Crossing' },
];

const POLICIES: { id: PolicyId; label: string }[] = [
  { id: 'coupled_omashu', label: 'Coupled Omashu' },
  { id: 'baseline_champion', label: 'Simple-Policy Baseline' },
  { id: 'adaptive_storage_only', label: 'Adaptive Storage Only' },
  { id: 'adaptive_retrieval_only', label: 'Adaptive Retrieval Only' },
];

const EPSILONS = [0, 0.05, 0.1] as const;

function buildSandboxSimulation(
  baseLayout: WarehouseLayout,
  config: SimulationConfig,
  warmupTicks = 0,
): SimulationEngine {
  const cleanLayout: WarehouseLayout = {
    ...baseLayout,
    segments: baseLayout.segments.map((seg) => ({ ...seg, status: 'OPEN' })),
  };
  let sim = createSimulation(cleanLayout, config);
  for (let i = 0; i < warmupTicks; i++) {
    sim = stepSimulation(sim);
  }
  return sim;
}

export function EvaluatorSimView({ layout, onToggleAisle }: EvaluatorSimViewProps) {
  const [scenario, setScenario] = useState<ScenarioId>('aisle_closure_crossing');
  const [policy, setPolicy] = useState<PolicyId>('coupled_omashu');
  const [workerCount, setWorkerCount] = useState<4 | 5 | 6>(4);
  const [machineCount, setMachineCount] = useState<1 | 2>(1);
  const [freezeWeights, setFreezeWeights] = useState(false);
  const [epsilon, setEpsilon] = useState<number>(0.05);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 5>(1);
  const [auditMessage, setAuditMessage] = useState<string | null>(null);
  const [auditSeed, setAuditSeed] = useState(42);

  const [engine, setEngine] = useState<SimulationEngine>(() =>
    buildSandboxSimulation(
      layout,
      {
        seed: 42,
        scenario: 'aisle_closure_crossing',
        policy: 'coupled_omashu',
        workerCount: 4,
        machineCount: 1,
        freezeWeights: false,
        epsilon: 0.05,
        closureTickSec: 20,
      },
      14,
    ),
  );

  const restartSimulation = (
    overrides: Partial<{
      scenario: ScenarioId;
      policy: PolicyId;
      workerCount: 4 | 5 | 6;
      machineCount: 1 | 2;
      freezeWeights: boolean;
      epsilon: number;
    }> = {},
    warmupTicks = 0,
  ) => {
    setIsPlaying(false);
    setEngine(
      buildSandboxSimulation(
        layout,
        {
          seed: 42,
          scenario: overrides.scenario ?? scenario,
          policy: overrides.policy ?? policy,
          workerCount: overrides.workerCount ?? workerCount,
          machineCount: overrides.machineCount ?? machineCount,
          freezeWeights: overrides.freezeWeights ?? freezeWeights,
          epsilon: overrides.epsilon ?? epsilon,
          closureTickSec: 20,
        },
        warmupTicks,
      ),
    );
  };

  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setEngine((prev) => stepSimulation(prev));
    }, 1000 / speed);
    return () => window.clearInterval(id);
  }, [isPlaying, speed]);

  const aisles = useMemo(
    () => Array.from(new Set(engine.layout.bins.map((bin) => bin.aisleId))),
    [engine.layout.bins],
  );

  const zoneWeightMeans = useMemo(() => {
    const entries = Object.values(engine.state.weights);
    if (entries.length === 0) return { Z1: 0.5, Z2: 0.5, Z3: 0.5 };
    const totals: Record<ZoneId, number> = { Z1: 0, Z2: 0, Z3: 0 };
    for (const row of entries) {
      totals.Z1 += row.Z1;
      totals.Z2 += row.Z2;
      totals.Z3 += row.Z3;
    }
    return {
      Z1: totals.Z1 / entries.length,
      Z2: totals.Z2 / entries.length,
      Z3: totals.Z3 / entries.length,
    };
  }, [engine.state.weights]);

  const activeBinIds = useMemo(
    () =>
      new Set(
        engine.state.tasks
          .filter((task) => task.status === 'IN_PROGRESS' || task.status === 'WAITING')
          .map((task) => task.binId),
      ),
    [engine.state.tasks],
  );

  const latestTrace = useMemo(() => {
    const waiting = engine.state.workers.find((w) => w.waitingSecRemaining > 0 && w.lastTrace);
    if (waiting?.lastTrace) return waiting.lastTrace;
    const active = engine.state.workers.find((w) => w.lastTrace);
    return active?.lastTrace;
  }, [engine.state.workers]);

  const completedOrders = engine.stats.completedOrderDurationsSec.length;
  const meanWaitSec = completedOrders
    ? (engine.stats.totalWaitSec / completedOrders).toFixed(1)
    : engine.stats.totalWaitSec.toFixed(1);

  const handleToggleAisle = (aisleId: string) => {
    setEngine((prev) => toggleSimulationAisle(prev, aisleId));
    onToggleAisle(aisleId);
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-24 pt-6 sm:px-8 lg:px-20 lg:pb-16">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[13px] font-medium uppercase tracking-wider text-[#4b4c49]">
            Evaluator Lab · Simulation
          </p>
          <h1 className="mt-1 font-display text-[32px] font-semibold tracking-[-0.03em] text-[#0d0e10] sm:text-[42px]">
            Live <HighlightWord>simulation</HighlightWord> sandbox
          </h1>
        </div>

        {/* Playback bar */}
        <div className="flex flex-wrap items-center gap-2 rounded-full border border-[#dcdcd3] bg-white p-1.5 shadow-sm">
          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#d4ff3a] px-4 py-2 text-[14px] font-semibold text-[#0d0e10]"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setEngine((prev) => stepSimulation(prev));
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#dcdcd3] px-3.5 py-2 text-[13px] font-medium text-[#0d0e10] hover:border-[#0d0e10]"
          >
            <SkipForward className="h-3.5 w-3.5" />
            <span>Step +1</span>
          </button>
          <button
            type="button"
            onClick={() => restartSimulation({}, 0)}
            aria-label="Reset simulation"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#dcdcd3] text-[#4b4c49] hover:border-[#0d0e10]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <div className="flex items-center gap-1 pl-1">
            {([1, 2, 5] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSpeed(s)}
                className={`rounded-full px-2.5 py-1 text-[12px] font-semibold ${
                  speed === s ? 'bg-[#0d0e10] text-white' : 'text-[#4b4c49]'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Scenario, Policy & Simulation Controls */}
      <div className="mt-6 space-y-4 rounded-[24px] border border-[#dcdcd3] bg-white p-5 shadow-sm">
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <p className="text-[12px] font-semibold uppercase tracking-wider text-[#4b4c49]">
              Scenario preset
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {SCENARIOS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setScenario(s.id);
                    restartSimulation({ scenario: s.id }, s.id === 'aisle_closure_crossing' ? 14 : 1);
                  }}
                  className={`rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition ${
                    scenario === s.id
                      ? 'border-[#0d0e10] bg-[#0d0e10] text-white'
                      : 'border-[#dcdcd3] bg-[#eeeee8]/60 text-[#0d0e10]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5">
            <p className="text-[12px] font-semibold uppercase tracking-wider text-[#4b4c49]">
              Policy mode
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {POLICIES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setPolicy(p.id);
                    restartSimulation({ policy: p.id }, 1);
                  }}
                  className={`rounded-full border px-3 py-1.5 text-[13px] font-medium transition ${
                    policy === p.id
                      ? 'border-[#0d0e10] bg-[#d4ff3a] text-[#0d0e10]'
                      : 'border-[#dcdcd3] bg-white text-[#4b4c49]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-end lg:col-span-2 lg:justify-end">
            <button
              type="button"
              onClick={() => {
                const nextSeed = auditSeed;
                setAuditSeed((s) => s + 1);
                const result = simulateSpotAudit(engine.stock, nextSeed);
                setAuditMessage(
                  `Count accuracy: ${result.before.toFixed(1)}% before and ${result.after.toFixed(1)}% after auditing ${result.auditedBins} bins.`,
                );
              }}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-[#ff3e88] bg-[#ff3e88]/10 px-4 py-2 text-[13px] font-semibold text-[#b91c1c] hover:bg-[#ff3e88]/20"
            >
              <ShieldAlert className="h-4 w-4" />
              <span>Seed 10% + Audit</span>
            </button>
          </div>
        </div>

        {/* Agent & Learning Parameters */}
        <div className="flex flex-wrap items-center gap-4 border-t border-[#eeeee8] pt-4 text-[13px]">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-[#4b4c49]">Workers</span>
            {([4, 5, 6] as const).map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => {
                  setWorkerCount(count);
                  restartSimulation({ workerCount: count }, 1);
                }}
                className={`rounded-full border px-3 py-1 font-mono font-semibold ${
                  workerCount === count
                    ? 'border-[#0d0e10] bg-[#0d0e10] text-white'
                    : 'border-[#dcdcd3] bg-white text-[#4b4c49]'
                }`}
              >
                {count}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="font-semibold text-[#4b4c49]">Machines</span>
            {([1, 2] as const).map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => {
                  setMachineCount(count);
                  restartSimulation({ machineCount: count }, 1);
                }}
                className={`rounded-full border px-3 py-1 font-mono font-semibold ${
                  machineCount === count
                    ? 'border-[#0d0e10] bg-[#7c3aed] text-white'
                    : 'border-[#dcdcd3] bg-white text-[#4b4c49]'
                }`}
              >
                {count}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="font-semibold text-[#4b4c49]">Epsilon</span>
            {EPSILONS.map((eps) => (
              <button
                key={eps}
                type="button"
                onClick={() => {
                  setEpsilon(eps);
                  restartSimulation({ epsilon: eps }, 1);
                }}
                className={`rounded-full border px-3 py-1 font-mono font-semibold ${
                  epsilon === eps
                    ? 'border-[#0d0e10] bg-[#0d0e10] text-white'
                    : 'border-[#dcdcd3] bg-white text-[#4b4c49]'
                }`}
              >
                {eps}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-pressed={freezeWeights}
            onClick={() => {
              const next = !freezeWeights;
              setFreezeWeights(next);
              restartSimulation({ freezeWeights: next }, 1);
            }}
            className={`rounded-full border px-3.5 py-1 font-medium transition ${
              freezeWeights
                ? 'border-[#0d0e10] bg-[#d4ff3a] text-[#0d0e10]'
                : 'border-[#dcdcd3] bg-[#eeeee8]/60 text-[#4b4c49]'
            }`}
          >
            {freezeWeights ? 'Freeze weights: ON' : 'Freeze weights: OFF'}
          </button>
        </div>
      </div>

      {auditMessage && (
        <div className="mt-4 flex items-center justify-between rounded-2xl bg-[#1e6a49] px-5 py-3 text-[14px] font-medium text-white">
          <span>{auditMessage}</span>
          <button type="button" onClick={() => setAuditMessage(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Simulation Map + Trace */}
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <div className="rounded-[24px] border border-[#dcdcd3] bg-white p-5 shadow-sm lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[14px]">
            <span className="font-semibold text-[#0d0e10]">
              Tick {engine.state.tickSec}s · Wave {engine.state.wave} · {engine.state.workers.length} workers ·{' '}
              {engine.state.machines.length} machine{engine.state.machines.length === 1 ? '' : 's'}
            </span>
            <span className="font-mono text-[13px] text-[#4b4c49]">
              Orders: {completedOrders}/{engine.orders.length} · Avg wait: {meanWaitSec}s · Conflicts:{' '}
              {engine.stats.conflictEntries}
            </span>
          </div>

          <div className="overflow-x-auto rounded-[18px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-2">
            <svg
              viewBox={`0 0 ${engine.layout.width} ${engine.layout.height}`}
              className="min-w-[600px] w-full rounded-xl bg-white"
            >
              <rect x="105" y="65" width="180" height="340" rx="12" fill="#eeeee8" opacity="0.5" />
              <rect x="325" y="65" width="180" height="340" rx="12" fill="#eeeee8" opacity="0.5" />
              <rect x="545" y="65" width="180" height="340" rx="12" fill="#eeeee8" opacity="0.5" />
              <text x="175" y="54" className="fill-[#4b4c49] text-[12px] font-semibold">ZONE Z1</text>
              <text x="395" y="54" className="fill-[#4b4c49] text-[12px] font-semibold">ZONE Z2</text>
              <text x="615" y="54" className="fill-[#4b4c49] text-[12px] font-semibold">ZONE Z3</text>

              {engine.layout.segments.map((seg) => {
                const from = engine.layout.nodes.find((n) => n.id === seg.from);
                const to = engine.layout.nodes.find((n) => n.id === seg.to);
                if (!from || !to) return null;
                return (
                  <line
                    key={seg.id}
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
                    onClick={() => seg.aisleId && handleToggleAisle(seg.aisleId)}
                    className={seg.aisleId ? 'cursor-pointer' : ''}
                    stroke={
                      seg.status === 'CLOSED'
                        ? '#ff3e88'
                        : seg.isSharedCrossing
                          ? '#7c3aed'
                          : '#cbd5e1'
                    }
                    strokeWidth={seg.status === 'CLOSED' ? 6 : 4}
                    strokeDasharray={seg.isSharedCrossing ? '7 5' : undefined}
                  />
                );
              })}

              {/* Active worker planned paths */}
              {engine.state.workers.map((worker) => {
                if (worker.plannedPathNodeIds.length < 2) return null;
                const points = worker.plannedPathNodeIds
                  .map((id) => engine.layout.nodes.find((n) => n.id === id))
                  .filter((n): n is NonNullable<typeof n> => Boolean(n))
                  .map((n) => `${n.x},${n.y}`)
                  .join(' ');
                return (
                  <polyline
                    key={`path-${worker.id}`}
                    points={points}
                    fill="none"
                    stroke={worker.waitingSecRemaining > 0 ? '#ff3e88' : '#0d9488'}
                    strokeWidth="3"
                    strokeOpacity="0.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              })}

              {engine.layout.bins.map((bin) => {
                const targeted = activeBinIds.has(bin.id);
                return (
                  <rect
                    key={bin.id}
                    x={bin.x - 16}
                    y={bin.y - 10}
                    width={32}
                    height={20}
                    rx={4}
                    fill={targeted ? '#d4ff3a' : '#1e6a49'}
                    stroke={targeted ? '#0d0e10' : 'none'}
                    strokeWidth={targeted ? 1.5 : 0}
                  />
                );
              })}

              {/* Receiving & Dispatch Stations */}
              {engine.layout.nodes
                .filter((n) => n.kind === 'receiving' || n.kind === 'dispatch')
                .map((node) => (
                  <g key={node.id}>
                    <rect x={node.x - 26} y={node.y - 16} width={52} height={32} rx={7} fill="#0d0e10" />
                    <text x={node.x} y={node.y + 4} textAnchor="middle" className="fill-white text-[9px] font-semibold">
                      {node.label}
                    </text>
                  </g>
                ))}

              {/* Line-Following Machines */}
              {engine.state.machines.map((mState) => {
                const machine = engine.layout.machines.find((m) => m.id === mState.id);
                if (!machine) return null;
                const pos = getMachineWorldPosition(engine.layout, machine, mState);
                return (
                  <g key={machine.id} transform={`translate(${pos.x}, ${pos.y})`}>
                    <circle r="18" fill="#7c3aed" opacity="0.16" />
                    <rect x="-12" y="-10" width="24" height="20" rx="5" fill="#7c3aed" />
                    <text y="3" textAnchor="middle" className="fill-white text-[9px] font-bold">
                      {machine.id}
                    </text>
                  </g>
                );
              })}

              {/* Simulated Workers */}
              {engine.state.workers.map((worker) => {
                const pos = getWorkerWorldPosition(engine, worker);
                const waiting = worker.waitingSecRemaining > 0;
                return (
                  <g key={worker.id} transform={`translate(${pos.x}, ${pos.y})`}>
                    <circle
                      r="10"
                      fill={waiting ? '#ff3e88' : '#0d9488'}
                      stroke="#ffffff"
                      strokeWidth="2"
                    />
                    <text y="-14" textAnchor="middle" className="fill-[#0d0e10] text-[10px] font-semibold">
                      {worker.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {aisles.map((aisleId) => {
              const isClosed = engine.layout.segments.some(
                (seg) => seg.aisleId === aisleId && seg.status === 'CLOSED',
              );
              return (
                <button
                  key={aisleId}
                  type="button"
                  onClick={() => handleToggleAisle(aisleId)}
                  className={`rounded-full border px-3 py-1 text-[12px] font-medium transition ${
                    isClosed
                      ? 'border-[#ff3e88] bg-[#ff3e88]/10 text-[#b91c1c]'
                      : 'border-[#dcdcd3] bg-[#eeeee8]/60 text-[#0d0e10] hover:border-[#0d0e10]'
                  }`}
                >
                  {aisleId} {isClosed ? 'closed · Reopen' : 'open'}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-4 rounded-[24px] border border-[#dcdcd3] bg-white p-5 shadow-sm lg:col-span-4">
          <h2 className="font-display text-[22px] font-semibold text-[#0d0e10]">
            Decision trace
          </h2>

          <div className="rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/45 p-4 text-[14px]">
            <p className="font-mono text-[12px] font-semibold uppercase text-[#1e6a49]">
              {latestTrace?.ruleChecksFailed.length ? 'DMN / Coordinator alert' : 'DMN rules passed'}
            </p>
            {latestTrace ? (
              <>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-[#0d0e10]">
                  {latestTrace.ruleChecksPassed.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                  {latestTrace.ruleChecksFailed.map((r) => (
                    <li key={r} className="text-[#b91c1c]">
                      Failed: {r}
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-[#4b4c49]">{latestTrace.reason}</p>
              </>
            ) : (
              <p className="mt-2 text-[#4b4c49]">
                Wave {engine.state.wave} queued. Press Play or Step +1 to dispatch workers.
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-[#dcdcd3] bg-white p-4">
            <div className="flex items-center justify-between">
              <p className="text-[12px] font-medium uppercase tracking-wider text-[#4b4c49]">
                Mycelium w_next weights
              </p>
              <span className="rounded-full bg-[#eeeee8] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#0d0e10]">
                {engine.state.freezeWeights ? 'Frozen' : `Wave ${engine.state.wave}`}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center font-mono text-[13px]">
              {(['Z1', 'Z2', 'Z3'] as const).map((zone) => (
                <div key={zone} className="rounded-xl bg-[#eeeee8]/55 px-2 py-2">
                  <div className="text-[11px] text-[#4b4c49]">{zone}</div>
                  <div className="font-semibold text-[#0d0e10]">{zoneWeightMeans[zone].toFixed(3)}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-[#dcdcd3] bg-white p-4">
            <p className="text-[12px] font-medium uppercase tracking-wider text-[#4b4c49]">
              Crossing clearance
            </p>
            <p className="mt-1 text-[14px] text-[#0d0e10]">
              {engine.layout.machines.length} machine track{engine.layout.machines.length === 1 ? '' : 's'} active ·{' '}
              4s clearance buffer · {engine.stats.crossingEntries} crossings checked.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
