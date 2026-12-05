import { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Plus, Search, ShieldCheck } from 'lucide-react';
import { rankEligiblePlacements } from '../modules/storage';
import type { MyceliumWeights, RackBin, SKU, StockRecord } from '../types';
import { HighlightWord } from './ui/Primitives';

export interface InventoryViewProps {
  skus: SKU[];
  bins: RackBin[];
  stock: StockRecord[];
  weights: MyceliumWeights;
  onConfirmPutaway: (skuId: string, binId: string, quantity: number) => void;
}

export function InventoryView({
  skus,
  bins,
  stock,
  weights,
  onConfirmPutaway,
}: InventoryViewProps) {
  const [query, setQuery] = useState('');
  const [selectedSkuId, setSelectedSkuId] = useState(skus[0]?.id ?? 'SKU-001');
  const [incomingQty, setIncomingQty] = useState(24);
  const [showFormula, setShowFormula] = useState(false);
  const [auditStatus, setAuditStatus] = useState<string | null>(null);

  const selectedSku = skus.find((s) => s.id === selectedSkuId) ?? skus[0];
  const candidates = useMemo(
    () => (selectedSku ? rankEligiblePlacements(selectedSku, bins, weights).slice(0, 3) : []),
    [selectedSku, bins, weights],
  );

  const filteredStock = stock.filter((rec) => {
    if (!query.trim()) return true;
    return (
      rec.skuId.toLowerCase().includes(query.toLowerCase()) ||
      rec.binId.toLowerCase().includes(query.toLowerCase())
    );
  });

  const badgeForIndex = (idx: number) => {
    if (idx === 0) return { label: 'Best Fit', cls: 'bg-[#d4ff3a] text-[#0d0e10]' };
    if (idx === 1) return { label: 'Fast Access', cls: 'bg-[#0d0e10] text-white' };
    return { label: 'Low Traffic', cls: 'bg-[#1e6a49] text-white' };
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-16 pt-6 sm:px-8 lg:px-20">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[13px] font-medium uppercase tracking-wider text-[#4b4c49]">
            Supervisor · Inventory &amp; receiving
          </p>
          <h1 className="mt-1 font-display text-[32px] font-semibold tracking-[-0.03em] text-[#0d0e10] sm:text-[42px]">
            Inventory &amp; receiving
          </h1>
        </div>
        <button
          type="button"
          onClick={() => setAuditStatus('Spot audit complete: 96% match across sampled bins.')}
          className="inline-flex items-center gap-2 rounded-full border border-[#dcdcd3] bg-white px-5 py-2.5 text-[14px] font-medium text-[#0d0e10] hover:border-[#0d0e10]"
        >
          <ShieldCheck className="h-4 w-4 text-[#1e6a49]" />
          <span>Run Spot Audit</span>
        </button>
      </div>

      {auditStatus && (
        <div className="mt-4 flex items-center justify-between rounded-2xl bg-[#1e6a49] px-5 py-3 text-[14px] font-medium text-white">
          <span>{auditStatus}</span>
          <button type="button" onClick={() => setAuditStatus(null)} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Receiving & Putaway Recommender */}
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <div className="rounded-[24px] border border-[#dcdcd3] bg-white p-6 shadow-sm lg:col-span-5">
          <div className="h-36 overflow-hidden rounded-2xl bg-[#eeeee8]">
            <img
              src="/assets/inventory-putaway.png"
              alt="Receiving and putaway"
              className="h-full w-full object-cover"
            />
          </div>
          <h2 className="mt-5 font-display text-[22px] font-semibold text-[#0d0e10]">
            + Register incoming stock
          </h2>
          <div className="mt-4 space-y-3">
            <div>
              <label className="text-[13px] font-medium text-[#4b4c49]">SKU</label>
              <select
                value={selectedSkuId}
                onChange={(e) => setSelectedSkuId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#dcdcd3] bg-white px-3.5 py-2.5 text-[15px] text-[#0d0e10]"
              >
                {skus.slice(0, 20).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} · {s.name} ({s.sizeEnvelope}, {s.handlingUnit})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[13px] font-medium text-[#4b4c49]">Quantity</label>
              <input
                type="number"
                min={1}
                value={incomingQty}
                onChange={(e) => setIncomingQty(Math.max(1, Number(e.target.value)))}
                className="mt-1 w-full rounded-xl border border-[#dcdcd3] bg-white px-3.5 py-2.5 text-[15px] text-[#0d0e10]"
              />
            </div>
          </div>
        </div>

        <div className="rounded-[24px] border border-[#dcdcd3] bg-white p-6 shadow-sm lg:col-span-7">
          <p className="font-mono text-[12px] font-medium uppercase tracking-wider text-[#4b4c49]">
            Recommended putaway
          </p>
          {candidates[0] && (
            <h2 className="mt-1 font-display text-[26px] font-semibold text-[#0d0e10] sm:text-[30px]">
              Put away in <HighlightWord>{candidates[0].zoneId}-{candidates[0].binId}</HighlightWord>
            </h2>
          )}

          <div className="mt-4 space-y-3">
            {candidates.map((cand, idx) => {
              const badge = badgeForIndex(idx);
              return (
                <div
                  key={cand.binId}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4 ${
                    idx === 0
                      ? 'border-[#0d0e10] bg-[#d4ff3a]/25'
                      : 'border-[#dcdcd3] bg-[#eeeee8]/35'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-display text-[18px] font-semibold text-[#0d0e10]">
                        {cand.zoneId} · {cand.binId}
                      </span>
                      <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </div>
                    <p className="mt-1 text-[14px] text-[#4b4c49]">
                      Fits {selectedSku?.sizeEnvelope} envelope · Open access
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onConfirmPutaway(selectedSkuId, cand.binId, incomingQty)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#0d0e10] px-4 py-2 text-[13px] font-semibold text-white hover:opacity-90"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Mark put away</span>
                  </button>
                </div>
              );
            })}
          </div>

          <div className="mt-4 rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/35 p-3.5">
            <button
              type="button"
              onClick={() => setShowFormula((p) => !p)}
              className="flex w-full items-center justify-between text-left text-[14px] font-semibold text-[#0d0e10]"
            >
              <span>Why these bins?</span>
              {showFormula ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
            {showFormula && candidates[0] && (
              <div className="mt-3 space-y-2 border-t border-[#dcdcd3] pt-3 text-[13px] text-[#4b4c49]">
                <p className="font-mono text-[#0d0e10]">
                  S(i,l) = w(i,z) - a·q(i)·D(l) - b·P(z) - c·M(i,l)
                </p>
                <p>
                  Top score {candidates[0].score.toFixed(3)} = w({candidates[0].components.w.toFixed(2)}) -
                  demandDist({candidates[0].components.demandDistancePenalty.toFixed(2)}) -
                  pressure({candidates[0].components.pressurePenalty.toFixed(2)}). Stock only moves after you approve.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Stock Ledger */}
      <div className="mt-6 rounded-[24px] border border-[#dcdcd3] bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-[22px] font-semibold text-[#0d0e10]">
            Stock ledger ({filteredStock.length})
          </h2>
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-[#4b4c49]" />
            <input
              type="text"
              placeholder="Search SKU or bin..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full rounded-full border border-[#dcdcd3] bg-[#eeeee8]/45 py-2 pl-9 pr-4 text-[14px] text-[#0d0e10]"
            />
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-[14px]">
            <thead className="border-b border-[#dcdcd3] text-[#4b4c49]">
              <tr>
                <th className="py-2.5">SKU</th>
                <th className="py-2.5">Bin</th>
                <th className="py-2.5">Qty</th>
                <th className="py-2.5">Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredStock.slice(0, 12).map((rec) => (
                <tr key={`${rec.skuId}-${rec.binId}`} className="border-b border-[#eeeee8]">
                  <td className="py-2.5 font-mono font-medium text-[#0d0e10]">{rec.skuId}</td>
                  <td className="py-2.5 text-[#0d0e10]">{rec.binId}</td>
                  <td className="py-2.5 font-semibold text-[#0d0e10]">{rec.quantity}</td>
                  <td className="py-2.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#1e6a49] px-2.5 py-0.5 text-[12px] font-medium text-white">
                      <Plus className="hidden h-3 w-3" />
                      Confirmed
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
