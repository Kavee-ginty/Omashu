import { shelfLayout } from '../modules/layout/shelves';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Play, TrendingDown } from 'lucide-react';
import { createDefaultLayout } from '../data/defaultWarehouse';
import {
  exportBenchmarksCsv,
  exportBenchmarksJson,
  runBenchmarkSuite,
  runNightIntakeComparison,
  type BenchmarkSuiteResult,
} from '../modules/evaluation';
import type { PolicyId, ScenarioId } from '../types';
import { HighlightWord, SimChip } from './ui/Primitives';

const POLICY_LABELS: Record<PolicyId, string> = {
  baseline_champion: 'Simple-Policy Baseline',
  adaptive_storage_only: 'Adaptive Storage Only',
  adaptive_retrieval_only: 'Adaptive Retrieval Only',
  coupled_frozen_weights: 'Coupled (Frozen Weights)',
  coupled_omashu: 'Coupled Omashu',
};

const POLICY_ORDER: readonly PolicyId[] = [
  'baseline_champion',
  'adaptive_storage_only',
  'adaptive_retrieval_only',
  'coupled_frozen_weights',
  'coupled_omashu',
];

const SCENARIO_TABS: readonly { id: ScenarioId; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'seasonal_surge', label: 'Surge +30%' },
  { id: 'aisle_closure_crossing', label: 'Aisle closure' },
];

function downloadText(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function formatDelta(pct: number, positiveLabel: string, negativeLabel: string): string {
  const abs = Math.abs(pct).toFixed(1);
  return pct >= 0 ? `-${abs}% ${positiveLabel}` : `+${abs}% ${negativeLabel}`;
}

export function BenchmarkView() {
  const [scenario, setScenario] = useState<ScenarioId>('normal');
  const [suite, setSuite] = useState<BenchmarkSuiteResult | null>(null);
  const [isRunning, setIsRunning] = useState(true);
  const [intakePackageCount, setIntakePackageCount] = useState<250 | 500>(250);
  const [intakeRunNonce, setIntakeRunNonce] = useState(0);

  const nightIntake = useMemo(
    () => runNightIntakeComparison({ seeds: [1, 2, 3], packageCount: intakePackageCount }),
    [intakePackageCount, intakeRunNonce],
  );

  const executeSuite = useCallback((refreshIntake = false) => {
    setIsRunning(true);
    window.setTimeout(() => {
      const result = runBenchmarkSuite(shelfLayout(createDefaultLayout()), { includeSensitivity: true });
      setSuite(result);
      if (refreshIntake) {
        setIntakeRunNonce((n) => n + 1);
      }
      setIsRunning(false);
    }, 10);
  }, []);

  useEffect(() => {
    executeSuite(false);
  }, [executeSuite]);

  const rows = useMemo(() => {
    if (!suite) return [];
    const scenarioRows = suite.comparisons.filter((row) => row.scenario === scenario);
    return POLICY_ORDER.map((id) => scenarioRows.find((r) => r.policy === id)).filter(
      (row): row is NonNullable<typeof row> => Boolean(row),
    );
  }, [suite, scenario]);

  const paired = useMemo(
    () => suite?.pairedComparisons.find((item) => item.scenario === scenario) ?? null,
    [suite, scenario],
  );

  const coupledRow = rows.find((r) => r.policy === 'coupled_omashu') ?? null;
  const maxComp = Math.max(1, ...rows.map((r) => r.meanCompletionSec));
  const wavePoints = suite?.waveCurves[scenario] ?? [];

  const waveGeometry = useMemo(() => {
    if (wavePoints.length === 0) return { coupledPts: '', frozenPts: '', minVal: 0, maxVal: 0 };
    const values = wavePoints.flatMap((p) => [p.coupledCompletionSec, p.frozenCompletionSec]);
    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const span = Math.max(1, maxVal - minVal);
    const toPoint = (idx: number, val: number) => {
      const x = wavePoints.length === 1 ? 180 : 28 + (idx / (wavePoints.length - 1)) * 304;
      const y = 122 - ((val - minVal) / span) * 86;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    };
    return {
      coupledPts: wavePoints.map((p, idx) => toPoint(idx, p.coupledCompletionSec)).join(' '),
      frozenPts: wavePoints.map((p, idx) => toPoint(idx, p.frozenCompletionSec)).join(' '),
      minVal,
      maxVal,
    };
  }, [wavePoints]);

  const headlinePct = paired ? `${Math.abs(paired.improvementPct).toFixed(1)}% ${paired.improvementPct >= 0 ? 'faster' : 'slower'}` : 'Running';

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-16 pt-6 sm:px-8 lg:px-20">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <p className="font-mono text-[13px] font-medium uppercase tracking-wider text-[#4b4c49]">
              Evaluator Lab · Benchmarks (10 seeds · Synthetic profile)
            </p>
            <SimChip label="Simulated Data · Synthetic Warehouse Profile" className="py-1 text-[12px]" />
          </div>
          <h1 className="mt-1 font-display text-[32px] font-semibold leading-tight tracking-[-0.03em] text-[#0d0e10] sm:text-[42px]">
            <HighlightWord>{headlinePct}</HighlightWord> mean order completion
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isRunning}
            onClick={() => executeSuite(true)}
            className="inline-flex items-center gap-2 rounded-full bg-[#d4ff3a] px-5 py-2.5 text-[14px] font-semibold text-[#0d0e10] hover:brightness-95 disabled:opacity-50"
          >
            <Play className="h-4 w-4" />
            <span>{isRunning ? 'Running 10-seed suite...' : 'Run 10-seed suite'}</span>
          </button>
          <button
            type="button"
            disabled={!suite || isRunning}
            onClick={() => suite && downloadText(exportBenchmarksCsv(suite), `omashu-benchmarks-${scenario}.csv`, 'text/csv;charset=utf-8;')}
            className="inline-flex items-center gap-2 rounded-full border border-[#dcdcd3] bg-white px-4 py-2.5 text-[14px] font-medium text-[#0d0e10] hover:border-[#0d0e10] disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            disabled={!suite || isRunning}
            onClick={() => suite && downloadText(exportBenchmarksJson(suite), 'omashu-benchmarks.json', 'application/json;charset=utf-8;')}
            className="inline-flex items-center gap-2 rounded-full border border-[#dcdcd3] bg-white px-4 py-2.5 text-[14px] font-medium text-[#0d0e10] hover:border-[#0d0e10] disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            <span>Export JSON</span>
          </button>
        </div>
      </div>

      <p className="mt-2 text-[13px] text-[#4b4c49]">
        {suite
          ? `Completed ${suite.seedRuns.length} policy runs + ${suite.sensitivity.length} sensitivity sweeps in ${suite.durationMs}ms · Locked champion: ${suite.calibration.champion.storage} + ${suite.calibration.champion.routing}`
          : 'Running calibrated 10-seed simulation suite across all 3 scenarios and sensitivity sweeps...'}
      </p>

      {/* Scenario Filter */}
      <div className="mt-5 inline-flex flex-wrap rounded-full border border-[#dcdcd3] bg-white p-1">
        {SCENARIO_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setScenario(tab.id)}
            className={`rounded-full px-4 py-1.5 text-[13px] font-medium transition ${
              scenario === tab.id ? 'bg-[#0d0e10] text-white' : 'text-[#4b4c49]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 4 KPI Cards */}
      {paired && coupledRow && (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              label: 'Mean completion',
              value: `${coupledRow.meanCompletionSec.toFixed(1)}s`,
              delta: `${formatDelta(paired.improvementPct, 'vs champion', 'vs champion')} (95% CI [${paired.ci95LowerSec.toFixed(1)}, ${paired.ci95UpperSec.toFixed(1)}]s)`,
            },
            {
              label: 'Aisle waiting / order',
              value: `${coupledRow.meanWaitingSec.toFixed(1)}s`,
              delta: formatDelta(paired.waitingReductionPct, 'waiting vs champion', 'waiting vs champion'),
            },
            {
              label: 'Handling effort',
              value: `${coupledRow.meanPersonMin.toFixed(1)} p-min`,
              delta: `Late wave ${formatDelta(paired.lateWaveImprovementPct, 'vs frozen w', 'vs frozen w')}`,
            },
            {
              label: 'Crossing conflicts',
              value: `${coupledRow.meanConflictsPer100.toFixed(1)}/100`,
              delta: `${coupledRow.totalUnfinishedOrders} unfinished across 10 seeds`,
            },
          ].map((kpi) => (
            <div key={kpi.label} className="rounded-[20px] border border-[#dcdcd3] bg-white p-5 shadow-sm">
              <p className="text-[13px] font-medium text-[#4b4c49]">{kpi.label}</p>
              <p className="mt-2 font-display text-[32px] font-semibold text-[#0d0e10]">{kpi.value}</p>
              <p className="mt-1 inline-flex items-center gap-1 text-[13px] font-semibold text-[#1e6a49]">
                <TrendingDown className="h-3.5 w-3.5 shrink-0" />
                <span>{kpi.delta}</span>
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Charts Row */}
      {suite && (
        <div className="mt-6 grid gap-6 lg:grid-cols-12">
          <div className="rounded-[24px] border border-[#dcdcd3] bg-white p-6 shadow-sm lg:col-span-7">
            <h2 className="font-display text-[20px] font-semibold text-[#0d0e10]">
              Policy ablation (mean completion time)
            </h2>
            <div className="mt-5 space-y-4">
              {rows.map((r) => {
                const pct = (r.meanCompletionSec / maxComp) * 100;
                const barColor =
                  r.policy === 'coupled_omashu'
                    ? 'bg-[#1e6a49]'
                    : r.policy === 'baseline_champion' || r.policy === 'coupled_frozen_weights'
                      ? 'bg-[#94a3b8]'
                      : 'bg-[#0d9488]';
                return (
                  <div key={r.policy}>
                    <div className="flex justify-between text-[14px]">
                      <span className="font-medium text-[#0d0e10]">{POLICY_LABELS[r.policy]}</span>
                      <span className="font-mono font-semibold text-[#0d0e10]">
                        {r.meanCompletionSec.toFixed(1)}s (+/-{r.ci95CompletionSec.toFixed(1)}s)
                      </span>
                    </div>
                    <div className="mt-1.5 h-3 w-full overflow-hidden rounded-full bg-[#eeeee8]">
                      <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-[24px] border border-[#dcdcd3] bg-white p-6 shadow-sm lg:col-span-5">
            <h2 className="font-display text-[20px] font-semibold text-[#0d0e10]">
              Wave learning curve
            </h2>
            <p className="mt-1 text-[13px] text-[#4b4c49]">
              Coupled Omashu (solid) vs. Frozen Weights (dashed) across {wavePoints.length} waves
            </p>
            <svg viewBox="0 0 360 160" className="mt-4 w-full rounded-xl bg-[#eeeee8]/40 p-2">
              {waveGeometry.frozenPts && (
                <polyline
                  fill="none"
                  stroke="#94a3b8"
                  strokeWidth="2.5"
                  strokeDasharray="5 4"
                  points={waveGeometry.frozenPts}
                />
              )}
              {waveGeometry.coupledPts && (
                <polyline
                  fill="none"
                  stroke="#1e6a49"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={waveGeometry.coupledPts}
                />
              )}
              {wavePoints.map((p, idx) => {
                const span = Math.max(1, waveGeometry.maxVal - waveGeometry.minVal);
                const x = wavePoints.length === 1 ? 180 : 28 + (idx / (wavePoints.length - 1)) * 304;
                const y = 122 - ((p.coupledCompletionSec - waveGeometry.minVal) / span) * 86;
                return (
                  <g key={p.wave}>
                    <circle cx={x} cy={y} r="4.5" fill="#d4ff3a" stroke="#0d0e10" strokeWidth="1.8" />
                    <text x={x} y={y - 10} textAnchor="middle" className="fill-[#0d0e10] font-mono text-[9px] font-semibold">
                      {p.coupledCompletionSec.toFixed(0)}s
                    </text>
                  </g>
                );
              })}
              <text x="20" y="148" className="fill-[#4b4c49] text-[10px]">
                Wave 1
              </text>
              <text x="295" y="148" className="fill-[#4b4c49] text-[10px]">
                Wave {wavePoints.length || 4}
              </text>
            </svg>
          </div>
        </div>
      )}

      {/* Scenario Log Table */}
      {suite && (
        <div className="mt-6 rounded-[24px] border border-[#dcdcd3] bg-white p-6 shadow-sm">
          <h2 className="font-display text-[20px] font-semibold text-[#0d0e10]">
            Reproducible scenario log (10 held-out seeds)
          </h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-[14px]">
              <thead className="border-b border-[#dcdcd3] text-[#4b4c49]">
                <tr>
                  <th className="py-2.5">Policy</th>
                  <th className="py-2.5">Completion (+/-95% CI)</th>
                  <th className="py-2.5">Waiting / order</th>
                  <th className="py-2.5">Person-min</th>
                  <th className="py-2.5">Conflicts / 100</th>
                  <th className="py-2.5">Unfinished</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.policy} className="border-b border-[#eeeee8]">
                    <td className="py-2.5 font-medium text-[#0d0e10]">{POLICY_LABELS[r.policy]}</td>
                    <td className="py-2.5 font-mono">
                      {r.meanCompletionSec.toFixed(2)}s +/- {r.ci95CompletionSec.toFixed(2)}s
                    </td>
                    <td className="py-2.5 font-mono">{r.meanWaitingSec.toFixed(2)}s</td>
                    <td className="py-2.5 font-mono">{r.meanPersonMin.toFixed(2)}</td>
                    <td className="py-2.5 font-mono">{r.meanConflictsPer100.toFixed(2)}</td>
                    <td className="py-2.5 font-mono">{r.totalUnfinishedOrders}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sensitivity Sweeps Table */}
      {suite && suite.sensitivity.length > 0 && (
        <div className="mt-6 rounded-[24px] border border-[#dcdcd3] bg-white p-6 shadow-sm">
          <h2 className="font-display text-[20px] font-semibold text-[#0d0e10]">
            Parameter sensitivity sweeps (no retuning)
          </h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-[14px]">
              <thead className="border-b border-[#dcdcd3] text-[#4b4c49]">
                <tr>
                  <th className="py-2.5">Sweep case</th>
                  <th className="py-2.5">Baseline champion</th>
                  <th className="py-2.5">Coupled Omashu</th>
                  <th className="py-2.5">Gain</th>
                </tr>
              </thead>
              <tbody>
                {suite.sensitivity.map((item) => (
                  <tr key={item.label} className="border-b border-[#eeeee8]">
                    <td className="py-2.5 font-medium text-[#0d0e10]">{item.label}</td>
                    <td className="py-2.5 font-mono">{item.championCompletionSec.toFixed(2)}s</td>
                    <td className="py-2.5 font-mono">{item.coupledCompletionSec.toFixed(2)}s</td>
                    <td className="py-2.5 font-mono font-semibold text-[#1e6a49]">
                      {item.improvementPct >= 0 ? `+${item.improvementPct.toFixed(2)}%` : `${item.improvementPct.toFixed(2)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Inbound Conveyor Sorting Ablation Card */}
      <section className="mt-6 rounded-[24px] border border-[#dcdcd3] bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-[20px] font-semibold text-[#0d0e10]">
              Inbound Conveyor Sorting Ablation
            </h2>
            <p className="mt-1 text-[13px] text-[#4b4c49]">
              Zone-Lane Batched vs Unbatched 1-by-1 · {nightIntake.seedsRun} seeds · {nightIntake.packageCount}{' '}
              packages · Cart capacity 25u · Computed in {nightIntake.durationMs}ms
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-full border border-[#dcdcd3] bg-[#eeeee8]/55 p-0.5 text-[12px] font-semibold">
              {([250, 500] as const).map((pkgCount) => (
                <button
                  key={pkgCount}
                  type="button"
                  onClick={() => setIntakePackageCount(pkgCount)}
                  className={`rounded-full px-3 py-1 transition ${
                    intakePackageCount === pkgCount ? 'bg-[#0d0e10] text-white' : 'text-[#4b4c49]'
                  }`}
                >
                  {pkgCount} pkgs
                </button>
              ))}
            </div>
            <span className="rounded-full bg-[#1e6a49] px-3 py-1 font-mono text-[12px] font-semibold text-white">
              -{nightIntake.tripReductionPct.toFixed(1)}% trips saved
            </span>
            <span className="rounded-full bg-[#1e6a49] px-3 py-1 font-mono text-[12px] font-semibold text-white">
              -{nightIntake.distanceReductionPct.toFixed(1)}% walking distance reduced
            </span>
          </div>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-3">
          {[
            {
              title: 'Putaway trips (mean)',
              batchedValue: nightIntake.batchedTrips,
              unbatchedValue: nightIntake.unbatchedTrips,
              batchedLabel: `${nightIntake.batchedTrips.toFixed(1)} trips`,
              unbatchedLabel: `${nightIntake.unbatchedTrips.toFixed(1)} trips`,
              summary: `${(nightIntake.unbatchedTrips - nightIntake.batchedTrips).toFixed(1)} trips saved (-${nightIntake.tripReductionPct.toFixed(1)}%)`,
            },
            {
              title: 'Putaway walking distance',
              batchedValue: nightIntake.batchedPutawayMeters,
              unbatchedValue: nightIntake.unbatchedPutawayMeters,
              batchedLabel: `${nightIntake.batchedPutawayMeters.toFixed(0)} m`,
              unbatchedLabel: `${nightIntake.unbatchedPutawayMeters.toFixed(0)} m`,
              summary: `${(nightIntake.unbatchedPutawayMeters - nightIntake.batchedPutawayMeters).toFixed(0)} m saved (-${nightIntake.distanceReductionPct.toFixed(1)}%)`,
            },
            {
              title: 'Mean order completion',
              batchedValue: nightIntake.batchedCompletionSec,
              unbatchedValue: nightIntake.unbatchedCompletionSec,
              batchedLabel: `${nightIntake.batchedCompletionSec.toFixed(1)}s`,
              unbatchedLabel: `${nightIntake.unbatchedCompletionSec.toFixed(1)}s`,
              summary: `${(nightIntake.unbatchedCompletionSec - nightIntake.batchedCompletionSec).toFixed(1)}s faster order completion`,
            },
          ].map((metric) => {
            const maxVal = Math.max(1, metric.batchedValue, metric.unbatchedValue);
            const batchedPct = Math.max(4, Math.round((metric.batchedValue / maxVal) * 100));
            const unbatchedPct = Math.max(4, Math.round((metric.unbatchedValue / maxVal) * 100));
            return (
              <div key={metric.title} className="rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/30 p-4">
                <p className="text-[13px] font-semibold text-[#0d0e10]">{metric.title}</p>

                <div className="mt-3 space-y-2.5 text-[13px]">
                  <div>
                    <div className="flex justify-between">
                      <span className="font-medium text-[#1e6a49]">Zone-Lane Batched</span>
                      <span className="font-mono font-semibold text-[#0d0e10]">{metric.batchedLabel}</span>
                    </div>
                    <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-[#eeeee8]">
                      <div className="h-full rounded-full bg-[#1e6a49]" style={{ width: `${batchedPct}%` }} />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between">
                      <span className="font-medium text-[#4b4c49]">Unbatched 1-by-1</span>
                      <span className="font-mono font-semibold text-[#0d0e10]">{metric.unbatchedLabel}</span>
                    </div>
                    <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-[#eeeee8]">
                      <div className="h-full rounded-full bg-[#94a3b8]" style={{ width: `${unbatchedPct}%` }} />
                    </div>
                  </div>
                </div>

                <p className="mt-3 font-mono text-[12px] font-semibold text-[#1e6a49]">{metric.summary}</p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
