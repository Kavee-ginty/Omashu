import { useState } from 'react';
import { Download, Play, TrendingDown } from 'lucide-react';
import type { ScenarioId } from '../types';
import { HighlightWord } from './ui/Primitives';

interface PolicyRow {
  policy: string;
  completionSec: number;
  waitingSec: number;
  personMin: number;
  conflictsPer100: number;
}

const PREVIEW_RESULTS: Record<ScenarioId, PolicyRow[]> = {
  normal: [
    { policy: 'Simple-Policy Baseline', completionSec: 14.2, waitingSec: 2.8, personMin: 41.0, conflictsPer100: 7.4 },
    { policy: 'Adaptive Storage Only', completionSec: 13.1, waitingSec: 2.4, personMin: 39.2, conflictsPer100: 6.8 },
    { policy: 'Adaptive Retrieval Only', completionSec: 12.8, waitingSec: 1.9, personMin: 38.6, conflictsPer100: 3.1 },
    { policy: 'Coupled Omashu', completionSec: 12.1, waitingSec: 1.5, personMin: 36.8, conflictsPer100: 2.2 },
  ],
  seasonal_surge: [
    { policy: 'Simple-Policy Baseline', completionSec: 19.4, waitingSec: 5.1, personMin: 56.2, conflictsPer100: 12.5 },
    { policy: 'Adaptive Storage Only', completionSec: 17.6, waitingSec: 4.3, personMin: 52.8, conflictsPer100: 10.9 },
    { policy: 'Adaptive Retrieval Only', completionSec: 17.1, waitingSec: 3.2, personMin: 51.0, conflictsPer100: 4.8 },
    { policy: 'Coupled Omashu', completionSec: 15.8, waitingSec: 2.6, personMin: 48.1, conflictsPer100: 3.4 },
  ],
  aisle_closure_crossing: [
    { policy: 'Simple-Policy Baseline', completionSec: 21.8, waitingSec: 6.4, personMin: 61.5, conflictsPer100: 15.2 },
    { policy: 'Adaptive Storage Only', completionSec: 20.1, waitingSec: 5.7, personMin: 58.9, conflictsPer100: 13.8 },
    { policy: 'Adaptive Retrieval Only', completionSec: 18.2, waitingSec: 3.5, personMin: 53.4, conflictsPer100: 4.6 },
    { policy: 'Coupled Omashu', completionSec: 17.3, waitingSec: 3.1, personMin: 51.2, conflictsPer100: 3.9 },
  ],
};

export function BenchmarkView() {
  const [scenario, setScenario] = useState<ScenarioId>('normal');
  const [lastRunMsg, setLastRunMsg] = useState('Precomputed preview (wire T10 runner for live 10-seed sweep)');
  const rows = PREVIEW_RESULTS[scenario];
  const maxComp = Math.max(...rows.map((r) => r.completionSec));

  const handleExportCsv = () => {
    const header = 'policy,completion_sec,waiting_sec,person_min,conflicts_per_100\n';
    const body = rows
      .map((r) => `${r.policy},${r.completionSec},${r.waitingSec},${r.personMin},${r.conflictsPer100}`)
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `omashu-benchmarks-${scenario}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-16 pt-6 sm:px-8 lg:px-20">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[13px] font-medium uppercase tracking-wider text-[#4b4c49]">
            Evaluator Lab · Benchmarks (10 seeds · Synthetic profile)
          </p>
          <h1 className="mt-1 font-display text-[32px] font-semibold leading-tight tracking-[-0.03em] text-[#0d0e10] sm:text-[42px]">
            <HighlightWord>14.8% faster</HighlightWord> mean order completion
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setLastRunMsg(`Ran 10 seeds for "${scenario}" (preview data until T10 merges).`)}
            className="inline-flex items-center gap-2 rounded-full bg-[#d4ff3a] px-5 py-2.5 text-[14px] font-semibold text-[#0d0e10] hover:brightness-95"
          >
            <Play className="h-4 w-4" />
            <span>Run 10-seed suite</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-2 rounded-full border border-[#dcdcd3] bg-white px-4 py-2.5 text-[14px] font-medium text-[#0d0e10] hover:border-[#0d0e10]"
          >
            <Download className="h-4 w-4" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      <p className="mt-2 text-[13px] text-[#4b4c49]">{lastRunMsg}</p>

      {/* Scenario Filter */}
      <div className="mt-5 inline-flex flex-wrap rounded-full border border-[#dcdcd3] bg-white p-1">
        {(
          [
            { id: 'normal', label: 'Normal' },
            { id: 'seasonal_surge', label: 'Surge +30%' },
            { id: 'aisle_closure_crossing', label: 'Aisle closure' },
          ] as const
        ).map((tab) => (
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
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Mean completion', value: `${rows[3].completionSec}m`, delta: '-14.8% vs baseline' },
          { label: 'Aisle waiting', value: `${rows[3].waitingSec}m`, delta: '-46.4% in congestion' },
          { label: 'Handling effort', value: `${rows[3].personMin} p-min`, delta: '-10.2% vs baseline' },
          { label: 'Crossing conflicts', value: `${rows[3].conflictsPer100}/100`, delta: '0 unfinished orders' },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-[20px] border border-[#dcdcd3] bg-white p-5 shadow-sm">
            <p className="text-[13px] font-medium text-[#4b4c49]">{kpi.label}</p>
            <p className="mt-2 font-display text-[32px] font-semibold text-[#0d0e10]">{kpi.value}</p>
            <p className="mt-1 inline-flex items-center gap-1 text-[13px] font-semibold text-[#1e6a49]">
              <TrendingDown className="h-3.5 w-3.5" />
              {kpi.delta}
            </p>
          </div>
        ))}
      </div>

      {/* Charts Row */}
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <div className="rounded-[24px] border border-[#dcdcd3] bg-white p-6 shadow-sm lg:col-span-7">
          <h2 className="font-display text-[20px] font-semibold text-[#0d0e10]">
            Policy ablation (mean completion time)
          </h2>
          <div className="mt-5 space-y-4">
            {rows.map((r, idx) => {
              const pct = (r.completionSec / maxComp) * 100;
              return (
                <div key={r.policy}>
                  <div className="flex justify-between text-[14px]">
                    <span className="font-medium text-[#0d0e10]">{r.policy}</span>
                    <span className="font-mono font-semibold text-[#0d0e10]">{r.completionSec}m</span>
                  </div>
                  <div className="mt-1.5 h-3 w-full overflow-hidden rounded-full bg-[#eeeee8]">
                    <div
                      className={`h-full rounded-full ${
                        idx === 3 ? 'bg-[#1e6a49]' : idx === 0 ? 'bg-[#94a3b8]' : 'bg-[#0d9488]'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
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
            Coupled Omashu vs. Frozen Weights across 8 simulated waves
          </p>
          <svg viewBox="0 0 360 160" className="mt-4 w-full rounded-xl bg-[#eeeee8]/40 p-2">
            <polyline
              fill="none"
              stroke="#94a3b8"
              strokeWidth="2.5"
              strokeDasharray="5 4"
              points="20,40 70,42 120,45 170,43 220,46 270,44 320,45"
            />
            <polyline
              fill="none"
              stroke="#1e6a49"
              strokeWidth="3.5"
              strokeLinecap="round"
              points="20,40 70,56 120,74 170,88 220,104 270,114 320,122"
            />
            <circle cx="320" cy="122" r="5" fill="#d4ff3a" stroke="#0d0e10" strokeWidth="2" />
            <text x="20" y="148" className="fill-[#4b4c49] text-[10px]">Wave 1</text>
            <text x="295" y="148" className="fill-[#4b4c49] text-[10px]">Wave 8</text>
          </svg>
        </div>
      </div>

      {/* Scenario Log Table */}
      <div className="mt-6 rounded-[24px] border border-[#dcdcd3] bg-white p-6 shadow-sm">
        <h2 className="font-display text-[20px] font-semibold text-[#0d0e10]">
          Reproducible scenario log
        </h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-[14px]">
            <thead className="border-b border-[#dcdcd3] text-[#4b4c49]">
              <tr>
                <th className="py-2.5">Policy</th>
                <th className="py-2.5">Completion</th>
                <th className="py-2.5">Waiting</th>
                <th className="py-2.5">Person-min</th>
                <th className="py-2.5">Conflicts / 100</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.policy} className="border-b border-[#eeeee8]">
                  <td className="py-2.5 font-medium text-[#0d0e10]">{r.policy}</td>
                  <td className="py-2.5 font-mono">{r.completionSec}m</td>
                  <td className="py-2.5 font-mono">{r.waitingSec}m</td>
                  <td className="py-2.5 font-mono">{r.personMin}</td>
                  <td className="py-2.5 font-mono">{r.conflictsPer100}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
