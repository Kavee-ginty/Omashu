import { useEffect, useMemo, useState } from 'react';
import { Pause, Play, RotateCcw, ShieldAlert, SkipForward } from 'lucide-react';
import { simulateSpotAudit } from '../modules/inventory';
import {
  createPipelineSimulation,
  createSimulation,
  getMachineWorldPosition,
  getPipelineWorkerWorldPosition,
  getWorkerWorldPosition,
  runPipelineSpotAudit,
  stepPipelineSimulation,
  stepSimulation,
  togglePipelineAisle,
  toggleSimulationAisle,
  type PipelineMode,
  type PipelineSimState,
  type PipelineTraceEntry,
  type SimulationConfig,
  type SimulationEngine,
} from '../modules/routing';
import type { PolicyId, ScenarioId, WarehouseLayout, ZoneId } from '../types';
import { HighlightWord, SimChip } from './ui/Primitives';

export interface EvaluatorSimViewProps {
  layout: WarehouseLayout;
  onToggleAisle: (aisleId: string) => void;
}

type EvaluatorScenario = ScenarioId | 'daraz_500_intake';

const SCENARIOS: { id: EvaluatorScenario; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'seasonal_surge', label: 'Seasonal Surge (+30%)' },
  { id: 'aisle_closure_crossing', label: 'Aisle Closure + Crossing' },
  { id: 'daraz_500_intake', label: '500-Pkg Night Intake' },
];

const POLICIES: { id: PolicyId; label: string }[] = [
  { id: 'coupled_omashu', label: 'Coupled Omashu' },
  { id: 'baseline_champion', label: 'Simple-Policy Baseline' },
  { id: 'adaptive_storage_only', label: 'Adaptive Storage Only' },
  { id: 'adaptive_retrieval_only', label: 'Adaptive Retrieval Only' },
];

const PIPELINE_MODES: { id: PipelineMode; label: string }[] = [
  { id: 'zone_lane_batched', label: 'Zone-Lane Batched' },
  { id: 'unbatched_single', label: 'Unbatched 1-by-1' },
];

const EPSILONS = [0, 0.05, 0.1] as const;
const ZONES: readonly ZoneId[] = ['Z1', 'Z2', 'Z3'];

const TRACE_CATEGORY_LABELS: Record<PipelineTraceEntry['category'], string> = {
  placement: 'DMN Placement',
  dispatch: 'Batch Dispatch',
  routing: 'Fish-Schooling Yield',
  learning: 'Mycelium Learning',
  aisle_closure: 'Aisle Reroute',
  audit: '50% Spot Audit',
};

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

function buildPipelineSandbox(
  options: {
    workerCount: number;
    machineCount: number;
    epsilon: number;
    mode: PipelineMode;
  },
  warmupTicks = 0,
): PipelineSimState {
  let sim = createPipelineSimulation({
    seed: 42,
    packageCount: 500,
    cartCapacity: 25,
    workerCount: options.workerCount,
    machineCount: options.machineCount,
    epsilon: options.epsilon,
    mode: options.mode,
  });
  for (let i = 0; i < warmupTicks; i++) {
    sim = stepPipelineSimulation(sim);
  }
  return sim;
}

function computeZoneWeightMeans(weights: Record<string, Record<ZoneId, number>>): Record<ZoneId, number> {
  const entries = Object.values(weights);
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
}

export function EvaluatorSimView({ layout, onToggleAisle }: EvaluatorSimViewProps) {
  const [scenario, setScenario] = useState<EvaluatorScenario>('aisle_closure_crossing');
  const [policy, setPolicy] = useState<PolicyId>('coupled_omashu');
  const [pipelineMode, setPipelineMode] = useState<PipelineMode>('zone_lane_batched');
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

  const [pipelineState, setPipelineState] = useState<PipelineSimState>(() =>
    buildPipelineSandbox(
      {
        workerCount: 4,
        machineCount: 1,
        epsilon: 0.05,
        mode: 'zone_lane_batched',
      },
      14,
    ),
  );

  const isPipelineScenario = scenario === 'daraz_500_intake';

  const restartStandardSimulation = (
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
    setAuditMessage(null);
    const activeStandardScenario =
      overrides.scenario ?? (scenario === 'daraz_500_intake' ? 'aisle_closure_crossing' : scenario);
    setEngine(
      buildSandboxSimulation(
        layout,
        {
          seed: 42,
          scenario: activeStandardScenario,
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

  const restartPipelineSimulation = (
    overrides: Partial<{
      workerCount: 4 | 5 | 6;
      machineCount: 1 | 2;
      epsilon: number;
      mode: PipelineMode;
    }> = {},
    warmupTicks = 0,
  ) => {
    setIsPlaying(false);
    setAuditMessage(null);
    setPipelineState(
      buildPipelineSandbox(
        {
          workerCount: overrides.workerCount ?? workerCount,
          machineCount: overrides.machineCount ?? machineCount,
          epsilon: overrides.epsilon ?? epsilon,
          mode: overrides.mode ?? pipelineMode,
        },
        warmupTicks,
      ),
    );
  };

  useEffect(() => {
    if (!isPlaying) return;
    if (isPipelineScenario && pipelineState.done) {
      setIsPlaying(false);
      return;
    }
    const id = window.setInterval(() => {
      if (isPipelineScenario) {
        setPipelineState((prev) => (prev.done ? prev : stepPipelineSimulation(prev)));
      } else {
        setEngine((prev) => stepSimulation(prev));
      }
    }, 1000 / speed);
    return () => window.clearInterval(id);
  }, [isPlaying, isPipelineScenario, pipelineState.done, speed]);

  const activeLayout = isPipelineScenario ? pipelineState.layout : engine.layout;

  const aisles = useMemo(
    () => Array.from(new Set(activeLayout.bins.map((bin) => bin.aisleId))),
    [activeLayout.bins],
  );

  const zoneWeightMeans = useMemo(
    () => computeZoneWeightMeans(isPipelineScenario ? pipelineState.weights : engine.state.weights),
    [engine.state.weights, isPipelineScenario, pipelineState.weights],
  );

  const learnedSkuCount = useMemo(() => {
    if (!isPipelineScenario) return 0;
    let count = 0;
    for (const row of Object.values(pipelineState.weights)) {
      if (row.Z1 !== 0.5 || row.Z2 !== 0.5 || row.Z3 !== 0.5) count += 1;
    }
    return count;
  }, [isPipelineScenario, pipelineState.weights]);

  const activeBinIds = useMemo(() => {
    if (!isPipelineScenario) {
      return new Set(
        engine.state.tasks
          .filter((task) => task.status === 'IN_PROGRESS' || task.status === 'WAITING')
          .map((task) => task.binId),
      );
    }
    const ids = new Set<string>();
    if (pipelineState.lastScanDirective) {
      ids.add(pipelineState.lastScanDirective.targetBinId);
    }
    for (const worker of pipelineState.workers) {
      if (!worker.activeBatch) continue;
      for (const stop of worker.activeBatch.stops) {
        if (stop.status === 'PENDING') ids.add(stop.binId);
      }
    }
    return ids;
  }, [engine.state.tasks, isPipelineScenario, pipelineState.lastScanDirective, pipelineState.workers]);

  const pipelineStockByBin = useMemo(() => {
    const byBin = new Map<string, number>();
    if (!isPipelineScenario) return byBin;
    for (const row of pipelineState.stock) {
      if (row.quantity > 0) {
        byBin.set(row.binId, (byBin.get(row.binId) ?? 0) + row.quantity);
      }
    }
    return byBin;
  }, [isPipelineScenario, pipelineState.stock]);

  const closedAisleSet = useMemo(() => {
    const closed = new Set<string>();
    for (const seg of activeLayout.segments) {
      if (seg.aisleId && seg.status === 'CLOSED') closed.add(seg.aisleId);
    }
    return closed;
  }, [activeLayout.segments]);

  const latestTrace = useMemo(() => {
    const waiting = engine.state.workers.find((w) => w.waitingSecRemaining > 0 && w.lastTrace);
    if (waiting?.lastTrace) return waiting.lastTrace;
    const active = engine.state.workers.find((w) => w.lastTrace);
    return active?.lastTrace;
  }, [engine.state.workers]);

  const latestPipelineTrace = useMemo(() => {
    if (pipelineState.traces.length === 0) return null;
    const priority = [...pipelineState.traces]
      .reverse()
      .find((entry) => entry.trace.ruleChecksFailed.length > 0 || entry.category !== 'placement');
    return priority ?? pipelineState.traces[pipelineState.traces.length - 1];
  }, [pipelineState.traces]);

  const recentPipelineTraces = useMemo(
    () => pipelineState.traces.slice(-5).reverse(),
    [pipelineState.traces],
  );

  const recentScanTraces = useMemo(
    () =>
      pipelineState.traces
        .filter((entry) => entry.category === 'placement')
        .slice(-4)
        .reverse(),
    [pipelineState.traces],
  );

  const completedOrders = isPipelineScenario
    ? pipelineState.stats.completedOrders
    : engine.stats.completedOrderDurationsSec.length;
  const totalOrdersCount = isPipelineScenario
    ? pipelineState.stats.totalOrdersGenerated
    : engine.orders.length;
  const meanWaitSec = isPipelineScenario
    ? pipelineState.stats.aisleWaitingPerOrderSec.toFixed(1)
    : completedOrders
      ? (engine.stats.totalWaitSec / completedOrders).toFixed(1)
      : engine.stats.totalWaitSec.toFixed(1);

  const handleToggleAisle = (aisleId: string) => {
    if (isPipelineScenario) {
      setPipelineState((prev) => togglePipelineAisle(prev, aisleId));
      return;
    }
    setEngine((prev) => toggleSimulationAisle(prev, aisleId));
    onToggleAisle(aisleId);
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-24 pt-6 sm:px-8 lg:px-20 lg:pb-16">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <p className="font-mono text-[13px] font-medium uppercase tracking-wider text-[#4b4c49]">
              Evaluator Lab · Simulation
            </p>
            <SimChip label="Simulated Data · Synthetic Warehouse Profile" className="py-1 text-[12px]" />
          </div>
          <h1 className="mt-1 font-display text-[32px] font-semibold tracking-[-0.03em] text-[#0d0e10] sm:text-[42px]">
            Live <HighlightWord>simulation</HighlightWord> sandbox
          </h1>
        </div>

        {/* Playback bar */}
        <div className="flex flex-wrap items-center gap-2 rounded-full border border-[#dcdcd3] bg-white p-1.5 shadow-sm">
          <button
            type="button"
            disabled={isPipelineScenario && pipelineState.done}
            onClick={() => setIsPlaying((p) => !p)}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#d4ff3a] px-4 py-2 text-[14px] font-semibold text-[#0d0e10] disabled:opacity-50"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            <span>{isPlaying ? 'Pause' : isPipelineScenario && pipelineState.done ? 'Completed' : 'Play'}</span>
          </button>
          <button
            type="button"
            disabled={isPipelineScenario && pipelineState.done}
            onClick={() => {
              setIsPlaying(false);
              if (isPipelineScenario) {
                setPipelineState((prev) => stepPipelineSimulation(prev));
              } else {
                setEngine((prev) => stepSimulation(prev));
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#dcdcd3] px-3.5 py-2 text-[13px] font-medium text-[#0d0e10] hover:border-[#0d0e10] disabled:opacity-50"
          >
            <SkipForward className="h-3.5 w-3.5" />
            <span>Step +1</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (isPipelineScenario) {
                restartPipelineSimulation({}, 0);
              } else {
                restartStandardSimulation({}, 0);
              }
            }}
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
                    if (s.id === 'daraz_500_intake') {
                      restartPipelineSimulation({}, 14);
                    } else {
                      restartStandardSimulation(
                        { scenario: s.id },
                        s.id === 'aisle_closure_crossing' ? 14 : 1,
                      );
                    }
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
              {isPipelineScenario ? 'Pipeline intake mode' : 'Policy mode'}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {isPipelineScenario
                ? PIPELINE_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setPipelineMode(m.id);
                        restartPipelineSimulation({ mode: m.id }, 14);
                      }}
                      className={`rounded-full border px-3 py-1.5 text-[13px] font-medium transition ${
                        pipelineMode === m.id
                          ? 'border-[#0d0e10] bg-[#d4ff3a] text-[#0d0e10]'
                          : 'border-[#dcdcd3] bg-white text-[#4b4c49]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))
                : POLICIES.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setPolicy(p.id);
                        restartStandardSimulation({ policy: p.id }, 1);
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
            {isPipelineScenario ? (
              <button
                type="button"
                onClick={() => {
                  const next = runPipelineSpotAudit(pipelineState);
                  setPipelineState(next);
                  if (next.lastAuditResult) {
                    setAuditMessage(
                      `50% Spot Audit at ${next.lastAuditResult.tickSec}s: ${next.lastAuditResult.before.toFixed(1)}% before, ${next.lastAuditResult.after.toFixed(1)}% after across ${next.lastAuditResult.auditedBins} bin(s).`,
                    );
                  }
                }}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-[#ff3e88] bg-[#ff3e88]/10 px-4 py-2 text-[13px] font-semibold text-[#b91c1c] hover:bg-[#ff3e88]/20"
              >
                <ShieldAlert className="h-4 w-4" />
                <span>50% Spot Audit</span>
              </button>
            ) : (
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
            )}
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
                  if (isPipelineScenario) {
                    restartPipelineSimulation({ workerCount: count }, 14);
                  } else {
                    restartStandardSimulation({ workerCount: count }, 1);
                  }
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
                  if (isPipelineScenario) {
                    restartPipelineSimulation({ machineCount: count }, 14);
                  } else {
                    restartStandardSimulation({ machineCount: count }, 1);
                  }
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
                  if (isPipelineScenario) {
                    restartPipelineSimulation({ epsilon: eps }, 14);
                  } else {
                    restartStandardSimulation({ epsilon: eps }, 1);
                  }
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

          {!isPipelineScenario ? (
            <button
              type="button"
              aria-pressed={freezeWeights}
              onClick={() => {
                const next = !freezeWeights;
                setFreezeWeights(next);
                restartStandardSimulation({ freezeWeights: next }, 1);
              }}
              className={`rounded-full border px-3.5 py-1 font-medium transition ${
                freezeWeights
                  ? 'border-[#0d0e10] bg-[#d4ff3a] text-[#0d0e10]'
                  : 'border-[#dcdcd3] bg-[#eeeee8]/60 text-[#4b4c49]'
              }`}
            >
              {freezeWeights ? 'Freeze weights: ON' : 'Freeze weights: OFF'}
            </button>
          ) : (
            <span className="rounded-full bg-[#eeeee8] px-3 py-1 font-mono text-[12px] font-semibold text-[#0d0e10]">
              {pipelineState.layout.bins.length} bins · {pipelineState.targetPackages} pkgs · Cart cap {pipelineState.config.cartCapacity}u
            </span>
          )}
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

      {/* Conveyor Scan Feed & 3 Zone Lane Cart Gauges (500-Pkg Night Intake) */}
      {isPipelineScenario && (
        <div className="mt-6 grid gap-6 lg:grid-cols-12">
          <div className="rounded-[24px] border border-[#dcdcd3] bg-white p-5 shadow-sm lg:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-[20px] font-semibold text-[#0d0e10]">
                Conveyor scan feed
              </h2>
              <span className="rounded-full bg-[#1e6a49] px-3 py-0.5 font-mono text-[12px] font-semibold text-white">
                {pipelineState.scannedCount} / {pipelineState.targetPackages} pkgs
              </span>
            </div>

            {pipelineState.lastScanDirective ? (
              <div className="mt-3 rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/50 p-4">
                <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#4b4c49]">
                  Latest directive
                </p>
                <p className="mt-1 font-display text-[19px] font-semibold text-[#0d0e10]">
                  {pipelineState.lastScanDirective.item.skuId} -&gt; LANE {pipelineState.lastScanDirective.zoneId} · Bin{' '}
                  {pipelineState.lastScanDirective.targetBinId}
                </p>
                <p className="mt-1 text-[13px] text-[#4b4c49]">
                  {pipelineState.lastScanDirective.item.skuName ?? pipelineState.lastScanDirective.item.skuId} · Qty{' '}
                  {pipelineState.lastScanDirective.item.quantity} · Cart #
                  {(pipelineState.lastScanDirective.rolledOverCart ?? pipelineState.lastScanDirective.cart).cartNumber}
                </p>
                {pipelineState.lastScanDirective.rolledOverCart && (
                  <p className="mt-2 inline-block rounded-full bg-[#1e6a49] px-3 py-1 text-[12px] font-semibold text-white">
                    Cart #{pipelineState.lastScanDirective.rolledOverCart.cartNumber} rolled over (
                    {pipelineState.lastScanDirective.rolledOverCart.totalUnits}u) to worker putaway
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-3 rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/45 p-4 text-[13px] text-[#4b4c49]">
                Press Play or Step +1 to start conveyor intake scanning.
              </p>
            )}

            {recentScanTraces.length > 0 && (
              <ul className="mt-3 space-y-1.5 font-mono text-[12px] text-[#4b4c49]">
                {recentScanTraces.map((entry) => (
                  <li key={entry.id} className="truncate rounded-lg bg-[#eeeee8]/45 px-2.5 py-1 text-[#0d0e10]">
                    [{entry.tickSec}s] {entry.summary}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-[24px] border border-[#dcdcd3] bg-white p-5 shadow-sm lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-[20px] font-semibold text-[#0d0e10]">
                Zone lane cart gauges
              </h2>
              <span className="font-mono text-[12px] text-[#4b4c49]">
                {pipelineMode === 'zone_lane_batched'
                  ? `Rollover threshold: ${pipelineState.config.cartCapacity} units · Completed carts: ${pipelineState.completedCartsCount}`
                  : `Unbatched 1-by-1 direct trips · Completed: ${pipelineState.completedCartsCount}`}
              </span>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {ZONES.map((zoneId) => {
                const cart = pipelineState.zoneCarts[zoneId];
                const cap = Math.max(1, pipelineState.config.cartCapacity);
                const fillPct = Math.min(100, Math.round((cart.totalUnits / cap) * 100));
                const queuedCount = pipelineState.queuedCarts.filter(
                  (c) => c.zoneId === zoneId && (c.status === 'READY' || c.status === 'DISPATCHED'),
                ).length;
                const doneCount = pipelineState.queuedCarts.filter(
                  (c) => c.zoneId === zoneId && c.status === 'COMPLETED',
                ).length;
                return (
                  <div key={zoneId} className="rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/35 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-[16px] font-semibold text-[#0d0e10]">
                        LANE {zoneId}
                      </span>
                      <span className="rounded-full border border-[#dcdcd3] bg-white px-2.5 py-0.5 font-mono text-[12px] font-semibold text-[#0d0e10]">
                        {cart.totalUnits}/{cap}u
                      </span>
                    </div>
                    <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-[#dcdcd3]/70">
                      <div
                        className="h-full rounded-full bg-[#1e6a49] transition-all"
                        style={{ width: `${fillPct}%` }}
                      />
                    </div>
                    <p className="mt-2 text-[12px] font-medium text-[#0d0e10]">
                      {pipelineMode === 'zone_lane_batched'
                        ? `Cart #${cart.cartNumber} · ${cart.items.length} scan(s)`
                        : 'Direct 1-by-1 dispatch'}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-[#4b4c49]">
                      In flight: {queuedCount} · Done: {doneCount}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Simulation Map + Trace */}
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <div className="rounded-[24px] border border-[#dcdcd3] bg-white p-5 shadow-sm lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[14px]">
            <span className="font-semibold text-[#0d0e10]">
              {isPipelineScenario
                ? `Tick ${pipelineState.tickSec}s · Putaway trips ${pipelineState.stats.totalPutawayTrips} · ${pipelineState.workers.length} workers · ${pipelineState.machines.length} machine${pipelineState.machines.length === 1 ? '' : 's'}`
                : `Tick ${engine.state.tickSec}s · Wave ${engine.state.wave} · ${engine.state.workers.length} workers · ${engine.state.machines.length} machine${engine.state.machines.length === 1 ? '' : 's'}`}
            </span>
            <span className="font-mono text-[13px] text-[#4b4c49]">
              Orders: {completedOrders}/{totalOrdersCount} · Avg wait: {meanWaitSec}s · Conflicts:{' '}
              {isPipelineScenario ? pipelineState.stats.conflictEntries : engine.stats.conflictEntries}
            </span>
          </div>

          <div className="overflow-x-auto rounded-[18px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-2">
            <svg
              viewBox={`0 0 ${activeLayout.width} ${activeLayout.height}`}
              className="min-w-[600px] w-full rounded-xl bg-white"
            >
              <rect x="96" y="65" width="192" height="340" rx="12" fill="#eeeee8" opacity="0.5" />
              <rect x="312" y="65" width="216" height="340" rx="12" fill="#eeeee8" opacity="0.5" />
              <rect x="528" y="65" width="216" height="340" rx="12" fill="#eeeee8" opacity="0.5" />
              <text x="172" y="54" className="fill-[#4b4c49] text-[12px] font-semibold">ZONE Z1</text>
              <text x="398" y="54" className="fill-[#4b4c49] text-[12px] font-semibold">ZONE Z2</text>
              <text x="614" y="54" className="fill-[#4b4c49] text-[12px] font-semibold">ZONE Z3</text>

              {activeLayout.segments.map((seg) => {
                const from = activeLayout.nodes.find((n) => n.id === seg.from);
                const to = activeLayout.nodes.find((n) => n.id === seg.to);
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
              {(isPipelineScenario ? pipelineState.workers : engine.state.workers).map((worker) => {
                if (worker.plannedPathNodeIds.length < 2) return null;
                const points = worker.plannedPathNodeIds
                  .map((id) => activeLayout.nodes.find((n) => n.id === id))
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

              {activeLayout.bins.map((bin) => {
                const targeted = activeBinIds.has(bin.id);
                const closed = closedAisleSet.has(bin.aisleId);
                const stockUnits = isPipelineScenario ? (pipelineStockByBin.get(bin.id) ?? 0) : 0;
                const fill = targeted
                  ? '#d4ff3a'
                  : closed
                    ? '#fda4af'
                    : isPipelineScenario && stockUnits === 0
                      ? '#e2e8f0'
                      : '#1e6a49';
                return (
                  <rect
                    key={bin.id}
                    x={bin.x - 16}
                    y={bin.y - 10}
                    width={32}
                    height={20}
                    rx={4}
                    fill={fill}
                    stroke={targeted ? '#0d0e10' : isPipelineScenario && stockUnits === 0 ? '#94a3b8' : 'none'}
                    strokeWidth={targeted ? 1.5 : isPipelineScenario && stockUnits === 0 ? 0.75 : 0}
                  >
                    <title>
                      {isPipelineScenario
                        ? `${bin.id} (${bin.zoneId}) · ${stockUnits}/${bin.maxCapacityUnits} units`
                        : `${bin.id} (${bin.zoneId})`}
                    </title>
                  </rect>
                );
              })}

              {/* Receiving & Dispatch Stations */}
              {activeLayout.nodes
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
              {(isPipelineScenario ? pipelineState.machines : engine.state.machines).map((mState) => {
                const machine = activeLayout.machines.find((m) => m.id === mState.id);
                if (!machine) return null;
                const pos = getMachineWorldPosition(activeLayout, machine, mState);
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
              {isPipelineScenario
                ? pipelineState.workers.map((worker) => {
                    const pos = getPipelineWorkerWorldPosition(pipelineState, worker);
                    const waiting = worker.waitingSecRemaining > 0;
                    const pendingStops = worker.activeBatch
                      ? worker.activeBatch.stops.filter((s) => s.status === 'PENDING').length
                      : 0;
                    const fill = waiting
                      ? '#ff3e88'
                      : worker.activeBatch?.kind === 'putaway'
                        ? '#1e6a49'
                        : '#0d9488';
                    return (
                      <g key={worker.id} transform={`translate(${pos.x}, ${pos.y})`}>
                        <circle r="10" fill={fill} stroke="#ffffff" strokeWidth="2" />
                        <text y="-14" textAnchor="middle" className="fill-[#0d0e10] text-[10px] font-semibold">
                          {worker.activeBatch
                            ? `${worker.label} (${worker.activeBatch.kind === 'putaway' ? 'PUT' : 'PCK'} ${pendingStops})`
                            : worker.label}
                        </text>
                      </g>
                    );
                  })
                : engine.state.workers.map((worker) => {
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
              const isClosed = activeLayout.segments.some(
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

          {isPipelineScenario && (
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {pipelineState.workers.map((worker) => {
                const batch = worker.activeBatch;
                const pendingCount = batch ? batch.stops.filter((s) => s.status === 'PENDING').length : 0;
                const totalStops = batch ? batch.stops.length : 0;
                return (
                  <div
                    key={worker.id}
                    className="flex items-center justify-between rounded-xl border border-[#dcdcd3] bg-[#eeeee8]/35 px-3 py-2 text-[12px]"
                  >
                    <span className="font-mono font-semibold text-[#0d0e10]">
                      {worker.label} · {worker.currentNodeId}
                    </span>
                    <span className="font-mono text-[#4b4c49]">
                      {worker.waitingSecRemaining > 0
                        ? `Yielding (${worker.waitingSecRemaining}s)`
                        : batch
                          ? `${batch.taskId} (${batch.kind}) · ${pendingCount}/${totalStops} stops`
                          : 'Idle at station'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="space-y-4 rounded-[24px] border border-[#dcdcd3] bg-white p-5 shadow-sm lg:col-span-4">
          <h2 className="font-display text-[22px] font-semibold text-[#0d0e10]">
            Decision trace
          </h2>

          {isPipelineScenario ? (
            <>
              <div className="rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/45 p-4 text-[14px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-[12px] font-semibold uppercase text-[#1e6a49]">
                    {latestPipelineTrace?.trace.ruleChecksFailed.length
                      ? 'DMN / Coordinator alert'
                      : 'DMN rules passed'}
                  </p>
                  {latestPipelineTrace && (
                    <span className="rounded-full bg-[#1e6a49] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                      {TRACE_CATEGORY_LABELS[latestPipelineTrace.category]}
                    </span>
                  )}
                </div>
                {latestPipelineTrace ? (
                  <>
                    <ul className="mt-2 list-disc space-y-1 pl-4 text-[#0d0e10]">
                      {latestPipelineTrace.trace.ruleChecksPassed.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                      {latestPipelineTrace.trace.ruleChecksFailed.map((r) => (
                        <li key={r} className="text-[#b91c1c]">
                          Failed: {r}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-3 text-[#4b4c49]">{latestPipelineTrace.trace.reason}</p>
                  </>
                ) : (
                  <p className="mt-2 text-[#4b4c49]">
                    Pipeline ready. Press Play or Step +1 to inspect DMN, Mycelium, and Fish-Schooling traces.
                  </p>
                )}
              </div>

              {recentPipelineTraces.length > 0 && (
                <div className="rounded-2xl border border-[#dcdcd3] bg-white p-4">
                  <p className="text-[12px] font-medium uppercase tracking-wider text-[#4b4c49]">
                    Recent trace stream
                  </p>
                  <ul className="mt-2 space-y-1.5 text-[12px] text-[#0d0e10]">
                    {recentPipelineTraces.map((entry) => (
                      <li key={entry.id} className="rounded-lg bg-[#eeeee8]/45 px-2.5 py-1.5">
                        <span className="font-mono font-semibold text-[#1e6a49]">
                          [{entry.tickSec}s · {TRACE_CATEGORY_LABELS[entry.category]}]
                        </span>{' '}
                        {entry.summary}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="rounded-2xl border border-[#dcdcd3] bg-white p-4">
                <div className="flex items-center justify-between">
                  <p className="text-[12px] font-medium uppercase tracking-wider text-[#4b4c49]">
                    Mycelium w_next weights
                  </p>
                  <span className="rounded-full bg-[#eeeee8] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#0d0e10]">
                    {learnedSkuCount} SKU(s) updated
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center font-mono text-[13px]">
                  {ZONES.map((zone) => (
                    <div key={zone} className="rounded-xl bg-[#eeeee8]/55 px-2 py-2">
                      <div className="text-[11px] text-[#4b4c49]">{zone}</div>
                      <div className="font-semibold text-[#0d0e10]">{zoneWeightMeans[zone].toFixed(3)}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-[#dcdcd3] bg-white p-4">
                <p className="text-[12px] font-medium uppercase tracking-wider text-[#4b4c49]">
                  Fish-schooling crossing clearance
                </p>
                <p className="mt-1 text-[14px] text-[#0d0e10]">
                  {pipelineState.layout.machines.length} machine track
                  {pipelineState.layout.machines.length === 1 ? '' : 's'} · 4s buffer ·{' '}
                  {pipelineState.stats.crossingEntries} crossings · {pipelineState.stats.conflictEntries} yields ·{' '}
                  {pipelineState.stats.rerouteCount} reroutes.
                </p>
              </div>
            </>
          ) : (
            <>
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
                  {ZONES.map((zone) => (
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
            </>
          )}
        </div>
      </div>
    </div>
  );
}
