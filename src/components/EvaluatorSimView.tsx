import { useEffect, useState } from 'react';
import { Pause, Play, RotateCcw, ShieldAlert, SkipForward } from 'lucide-react';
import { findShortestPath } from '../modules/routing';
import { createInitialStock, createSyntheticSKUs } from '../data/defaultWarehouse';
import { simulateSpotAudit } from '../modules/inventory';
import type { PolicyId, ScenarioId, WarehouseLayout } from '../types';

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

export function EvaluatorSimView({ layout, onToggleAisle }: EvaluatorSimViewProps) {
  const [scenario, setScenario] = useState<ScenarioId>('aisle_closure_crossing');
  const [policy, setPolicy] = useState<PolicyId>('coupled_omashu');
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 5>(1);
  const [tick, setTick] = useState(14);
  const [auditMessage, setAuditMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setTick((t) => (t + 1) % 60);
    }, 1000 / speed);
    return () => window.clearInterval(id);
  }, [isPlaying, speed]);

  const route = findShortestPath(layout, 'RECEIVING', 'MID_A4', tick);
  const machineProgress = (tick % 14) / 14;
  const machineX = 110 + machineProgress * 580;

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-24 pt-6 sm:px-8 lg:px-20 lg:pb-16">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[13px] font-medium uppercase tracking-wider text-[#4b4c49]">
            Evaluator Lab · Simulation
          </p>
          <h1 className="mt-1 font-display text-[32px] font-semibold tracking-[-0.03em] text-[#0d0e10] sm:text-[42px]">
            Live simulation sandbox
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
            onClick={() => setTick((t) => t + 1)}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#dcdcd3] px-3.5 py-2 text-[13px] font-medium text-[#0d0e10] hover:border-[#0d0e10]"
          >
            <SkipForward className="h-3.5 w-3.5" />
            <span>Step +1</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setTick(0);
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

      {/* Scenario & Policy Controls */}
      <div className="mt-6 grid gap-4 rounded-[24px] border border-[#dcdcd3] bg-white p-5 shadow-sm lg:grid-cols-12">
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
                  if (s.id === 'aisle_closure_crossing') onToggleAisle('A3');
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
                onClick={() => setPolicy(p.id)}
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
            onClick={() =>
              {
                const result = simulateSpotAudit(createInitialStock(createSyntheticSKUs(), layout));
                setAuditMessage(`Count accuracy: ${result.before.toFixed(1)}% before and ${result.after.toFixed(1)}% after auditing ${result.auditedBins} bins.`);
              }
            }
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-[#ff3e88] bg-[#ff3e88]/10 px-4 py-2 text-[13px] font-semibold text-[#b91c1c] hover:bg-[#ff3e88]/20"
          >
            <ShieldAlert className="h-4 w-4" />
            <span>Seed 10% + Audit</span>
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
          <div className="mb-3 flex items-center justify-between text-[14px]">
            <span className="font-semibold text-[#0d0e10]">
              Tick {tick}s · 4 workers · 1 line-following machine
            </span>
            <span className="font-mono text-[13px] text-[#4b4c49]">
              Route: {route.reachable ? `${route.totalMeters}m` : 'Blocked'}
            </span>
          </div>

          <div className="overflow-x-auto rounded-[18px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-2">
            <svg viewBox={`0 0 ${layout.width} ${layout.height}`} className="min-w-[600px] w-full rounded-xl bg-white">
              {layout.segments.map((seg) => {
                const from = layout.nodes.find((n) => n.id === seg.from);
                const to = layout.nodes.find((n) => n.id === seg.to);
                if (!from || !to) return null;
                return (
                  <line
                    key={seg.id}
                    x1={from.x}
                    y1={from.y}
                    x2={to.x}
                    y2={to.y}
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

              {/* Highlighted Dijkstra Route */}
              {route.reachable &&
                route.pathNodeIds.slice(0, -1).map((id, idx) => {
                  const a = layout.nodes.find((n) => n.id === id);
                  const b = layout.nodes.find((n) => n.id === route.pathNodeIds[idx + 1]);
                  if (!a || !b) return null;
                  return (
                    <line
                      key={`${id}-${b.id}`}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke="#0d9488"
                      strokeWidth="5"
                      strokeLinecap="round"
                    />
                  );
                })}

              {layout.bins.map((bin) => (
                <rect
                  key={bin.id}
                  x={bin.x - 16}
                  y={bin.y - 10}
                  width={32}
                  height={20}
                  rx={4}
                  fill="#1e6a49"
                />
              ))}

              {/* Simulated Line-Following Machine M1 */}
              <g transform={`translate(${machineX}, 380)`}>
                <circle r="18" fill="#7c3aed" opacity="0.16" />
                <rect x="-12" y="-10" width="24" height="20" rx="5" fill="#7c3aed" />
                <text y="3" textAnchor="middle" className="fill-white text-[9px] font-bold">
                  M1
                </text>
              </g>

              {/* Simulated Worker W1 */}
              <g transform={`translate(${140 + ((tick * 15) % 320)}, 90)`}>
                <circle r="10" fill="#0d9488" stroke="#ffffff" strokeWidth="2" />
                <text y="-14" textAnchor="middle" className="fill-[#0d0e10] text-[10px] font-semibold">
                  W1
                </text>
              </g>
            </svg>
          </div>
        </div>

        <div className="space-y-4 rounded-[24px] border border-[#dcdcd3] bg-white p-5 shadow-sm lg:col-span-4">
          <h2 className="font-display text-[22px] font-semibold text-[#0d0e10]">
            Decision trace
          </h2>
          <div className="rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/45 p-4 text-[14px]">
            <p className="font-mono text-[12px] font-semibold uppercase text-[#1e6a49]">
              DMN rules passed
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-4 text-[#0d0e10]">
              {route.trace.ruleChecksPassed.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <p className="mt-3 text-[#4b4c49]">{route.trace.reason}</p>
          </div>

          <div className="rounded-2xl border border-[#dcdcd3] bg-white p-4">
            <p className="text-[12px] font-medium uppercase tracking-wider text-[#4b4c49]">
              Crossing clearance
            </p>
            <p className="mt-1 text-[14px] text-[#0d0e10]">
              Machine M1 on bottom cross-aisle · 4s clearance window active.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
