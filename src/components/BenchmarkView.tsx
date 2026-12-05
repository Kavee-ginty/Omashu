import { createEmptyComparisonRow } from '../modules/evaluation';
import type { PolicyId } from '../types';

const POLICIES: PolicyId[] = [
  'baseline_champion',
  'adaptive_storage_only',
  'adaptive_retrieval_only',
  'coupled_omashu',
  'coupled_frozen_weights',
];

export function BenchmarkView() {
  const rows = POLICIES.map((p) => createEmptyComparisonRow(p, 'normal'));

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-800">Benchmarks & 10-Seed Runner (W4 Stub)</h2>
      <p className="mt-1 text-xs text-slate-500">
        Comparison table ready for 10-seed Normal, Seasonal Surge, and Aisle Closure runs.
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 text-slate-500">
            <tr>
              <th className="py-2">Policy</th>
              <th className="py-2">Seeds</th>
              <th className="py-2">Mean Completion (s)</th>
              <th className="py-2">Waiting (s)</th>
              <th className="py-2">Person-Min</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.policy} className="border-b border-slate-100">
                <td className="py-2 font-medium">{r.policy}</td>
                <td className="py-2">{r.seedsRun}</td>
                <td className="py-2">{r.meanCompletionSec}</td>
                <td className="py-2">{r.meanWaitingSec}</td>
                <td className="py-2">{r.meanPersonMin}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
