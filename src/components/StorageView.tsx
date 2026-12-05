import { rankEligiblePlacements } from '../modules/storage';
import type { MyceliumWeights, RackBin, SKU } from '../types';

export interface StorageViewProps {
  skus: SKU[];
  bins: RackBin[];
  weights: MyceliumWeights;
}

export function StorageView({ skus, bins, weights }: StorageViewProps) {
  const sampleSku = skus[0];
  const ranked = sampleSku ? rankEligiblePlacements(sampleSku, bins, weights).slice(0, 5) : [];

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-800">Storage Adapter (W4 Stub)</h2>
      <p className="mt-1 text-xs text-slate-500">
        Sample DMN + Mycelium ranking for <strong>{sampleSku?.id}</strong> (Envelope:{' '}
        {sampleSku?.sizeEnvelope}, Demand: {sampleSku?.expectedDemand}).
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 text-slate-500">
            <tr>
              <th className="py-2">Bin</th>
              <th className="py-2">Zone</th>
              <th className="py-2">Score S(i,l)</th>
              <th className="py-2">Reason</th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((r) => (
              <tr key={r.binId} className="border-b border-slate-100">
                <td className="py-2 font-medium">{r.binId}</td>
                <td className="py-2">{r.zoneId}</td>
                <td className="py-2">{r.score.toFixed(3)}</td>
                <td className="py-2 text-slate-600">{r.trace.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
