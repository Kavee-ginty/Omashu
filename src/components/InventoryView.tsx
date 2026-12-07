import { useCallback, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { inventoryApi, PutawayCandidate, StockCount } from '../api/inventory';
import { idempotencyKey } from '../api/client';
import { createRng } from '../data/defaultWarehouse';
import type { SKU, StockRecord } from '../types';
import { InventoryBarcodeCamera } from './InventoryBarcodeCamera';
import { InventoryDemand } from './InventoryDemand';

interface InventoryViewProps {
  skus: SKU[];
  stock: StockRecord[];
  actions: typeof inventoryApi;
  onSkuCreated: (sku: SKU) => void;
  onStockSaved: (record: Omit<StockRecord, 'confirmed'>) => void;
}

const field = 'mt-1 block w-full rounded-xl border border-[#dcdcd3] bg-white px-3 py-2';
const button = 'rounded-full bg-[#0d0e10] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
const secondary = 'rounded-full border border-[#dcdcd3] px-4 py-2 text-sm font-semibold disabled:opacity-50';
const panel = 'rounded-[24px] border border-[#dcdcd3] bg-white p-5 sm:p-6';
const maxQuantity = 1_000_000_000;

type AuditRow = StockRecord & { counted: string; applied?: boolean };
type Plan = { skuId: string; quantity: number; candidates: PutawayCandidate[] };

function sampleStock(stock: StockRecord[]) {
  const bins = [...new Set(stock.map((row) => row.binId))];
  const rng = createRng(Date.now());
  for (let i = bins.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [bins[i], bins[j]] = [bins[j], bins[i]];
  }
  const sampled = new Set(bins.slice(0, Math.ceil(bins.length / 2)));
  return stock.filter((row) => sampled.has(row.binId)).map((row) => ({ ...row, counted: '' }));
}

function isCount(value: string, min = 0) {
  return /^\d+$/.test(value) && Number(value) >= min && Number(value) <= maxQuantity;
}

export function InventoryView({ skus, stock, actions, onSkuCreated, onStockSaved }: InventoryViewProps) {
  const [barcode, setBarcode] = useState('');
  const [newBarcode, setNewBarcode] = useState<string | null>(null);
  const [selectedSkuId, setSelectedSkuId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [camera, setCamera] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [query, setQuery] = useState('');
  const [audit, setAudit] = useState<AuditRow[] | null>(null);
  const [auditReviewed, setAuditReviewed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const busy = useRef(false);
  const saveKeys = useRef(new Map<string, string>());
  const demandVersion = useRef(0);

  const run = useCallback(async (operation: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    setNotice('');
    try {
      await operation();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The inventory request failed.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);

  const lookup = useCallback((value: string) => {
    const code = value.trim();
    setCamera(false);
    return run(async () => {
      setBarcode(code);
      setNewBarcode(null);
      setPlan(null);
      setSelectedSkuId('');
      if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,31}$/.test(code)) {
        throw new Error('Enter a barcode with up to 32 letters, numbers, or hyphens.');
      }
      const sku = await actions.lookup(code);
      if (sku) {
        onSkuCreated(sku);
        setSelectedSkuId(sku.id);
      } else {
        setNewBarcode(code);
      }
    });
  }, [actions, onSkuCreated, run]);

  const scan = useCallback((value: string) => { void lookup(value); }, [lookup]);
  const selectedSku = skus.find((sku) => sku.id === selectedSkuId);

  function createSku(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newBarcode) return;
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const sku = await actions.register({
        barcode: newBarcode,
        id: String(form.get('id')).trim(),
        name: String(form.get('name')).trim(),
        handlingUnit: form.get('handlingUnit') as SKU['handlingUnit'],
        sizeEnvelope: form.get('sizeEnvelope') as SKU['sizeEnvelope'],
      });
      onSkuCreated(sku);
      setSelectedSkuId(sku.id);
      setNewBarcode(null);
      setNotice(`Registered ${sku.id}.`);
    });
  }

  function recommend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedSku || !isCount(quantity, 1)) return;
    void run(async () => {
      setPlan(null);
      const count = Number(quantity);
      const version = demandVersion.current;
      const result = await actions.recommend(selectedSku.id, count);
      if (version !== demandVersion.current) return;
      setPlan({ skuId: selectedSku.id, quantity: count, candidates: result.ranked });
    });
  }

  async function saveCount(count: StockCount) {
    const fingerprint = JSON.stringify(count);
    const key = saveKeys.current.get(fingerprint) ?? idempotencyKey();
    saveKeys.current.set(fingerprint, key);
    const saved = await actions.correct(count, key);
    saveKeys.current.delete(fingerprint);
    onStockSaved(saved);
    setPlan(null);
  }

  function putAway(binId: string) {
    if (!plan) return;
    void run(async () => {
      const current = stock.find((row) => row.skuId === plan.skuId && row.binId === binId)?.quantity ?? 0;
      await saveCount({
        skuId: plan.skuId, binId, expectedQuantity: current,
        countedQuantity: current + plan.quantity, reason: 'Receiving confirmed at this bin.',
      });
      setNotice(`Put away ${plan.quantity} of ${plan.skuId} in ${binId}.`);
    });
  }

  function applyAuditCount(row: AuditRow, index: number) {
    void run(async () => {
      await saveCount({
        skuId: row.skuId, binId: row.binId, expectedQuantity: row.quantity,
        countedQuantity: Number(row.counted), reason: 'Supervisor confirmed spot audit count.',
      });
      setAudit((current) => current?.map((item, i) => i === index ? { ...item, applied: true } : item) ?? null);
      setNotice(`Saved the count for ${row.skuId} in ${row.binId}.`);
    });
  }

  const filter = query.trim().toLowerCase();
  const filteredStock = stock.filter((row) => row.skuId.toLowerCase().includes(filter) || row.binId.toLowerCase().includes(filter));
  const matches = audit?.filter((row) => Number(row.counted) === row.quantity).length ?? 0;
  const sampleBarcode = skus.find((item) => item.barcode)?.barcode ?? 'OMASHU-SAMPLE-001';

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-16 pt-6 text-[#0d0e10] sm:px-8 lg:px-20">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-4xl font-semibold tracking-tight">Inventory &amp; receiving</h1>
        <button type="button" className={secondary} disabled={!stock.length || pending} onClick={() => {
          setAudit(sampleStock(stock));
          setAuditReviewed(false);
        }}>Run Spot Audit</button>
      </div>
      {error && <p role="alert" className="mt-4 rounded-xl border border-[#ff3e88] bg-white p-3">{error}</p>}
      {notice && <p role="status" className="mt-4 rounded-xl bg-[#1e6a49] p-3 text-white">{notice}</p>}

      <InventoryDemand load={actions.demandEvents} add={actions.addDemandEvent} onChange={() => {
        demandVersion.current++;
        setPlan(null);
      }} />

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className={panel}>
          <img src="/assets/inventory-putaway.png" alt="" className="h-36 w-full rounded-2xl object-cover" />
          <h2 className="mb-4 mt-5 font-display text-2xl font-semibold">Register incoming stock</h2>
          <form onSubmit={(event) => { event.preventDefault(); void lookup(barcode); }}>
            <fieldset disabled={pending} className="space-y-3">
              <label className="block">Barcode<input value={barcode} onChange={(event) => {
                setBarcode(event.target.value);
                setNewBarcode(null);
                setSelectedSkuId('');
                setPlan(null);
              }} required maxLength={32} className={field} /></label>
              <div className="flex flex-wrap gap-2">
                <button className={button}>Find SKU</button>
                <button type="button" className={secondary} onClick={() => setCamera(true)}>Scan with Camera</button>
                <button type="button" className={secondary} onClick={() => void lookup(sampleBarcode)}>Scan Sample Barcode</button>
              </div>
            </fieldset>
          </form>
          {camera && <InventoryBarcodeCamera onScan={scan} onClose={() => setCamera(false)} />}
          {newBarcode && (
            <form onSubmit={createSku} className="mt-4 space-y-3 border-t border-[#dcdcd3] pt-4">
              <h3 className="font-semibold">New SKU · {newBarcode}</h3>
              <fieldset disabled={pending} className="space-y-3">
                <label className="block">SKU ID<input name="id" required maxLength={80} pattern="[a-zA-Z0-9][a-zA-Z0-9_.\x2d]*" className={field} /></label>
                <label className="block">Name<input name="name" required maxLength={150} className={field} /></label>
                <div className="grid grid-cols-2 gap-3">
                  <label>Handling unit<select name="handlingUnit" className={field}>
                    {['item', 'carton', 'pallet', 'roll'].map((unit) => <option key={unit}>{unit}</option>)}
                  </select></label>
                  <label>Size envelope<select name="sizeEnvelope" defaultValue="M" className={field}>
                    {['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL'].map((size) => <option key={size}>{size}</option>)}
                  </select></label>
                </div>
                <button className={button}>Create SKU</button>
              </fieldset>
            </form>
          )}

          <form onSubmit={recommend} className="mt-4 border-t border-[#dcdcd3] pt-4">
            <fieldset disabled={pending} className="space-y-3">
              <label className="block">SKU<select value={selectedSkuId} required className={field} onChange={(event) => {
                setSelectedSkuId(event.target.value);
                setNewBarcode(null);
                setPlan(null);
              }}>
                <option value="">Select a SKU</option>
                {skus.map((sku) => <option key={sku.id} value={sku.id}>{sku.id} · {sku.name}</option>)}
              </select></label>
              {selectedSku && <p className="text-sm text-[#4b4c49]">{selectedSku.sizeEnvelope} · {selectedSku.handlingUnit}</p>}
              <label className="block">Quantity<input type="number" min={1} max={maxQuantity} step={1} value={quantity}
                required className={field} onChange={(event) => { setQuantity(event.target.value); setPlan(null); }} /></label>
              <button className={button} disabled={!selectedSku || !isCount(quantity, 1)}>Find putaway bins</button>
            </fieldset>
          </form>
        </section>

        <section className={panel} aria-busy={pending}>
          <h2 className="font-display text-2xl font-semibold">Recommended putaway</h2>
          {!plan && <p className="mt-2 text-sm text-[#4b4c49]">Select a SKU and quantity to find eligible bins.</p>}
          {plan && !plan.candidates.length && <p className="mt-2">No eligible bin fits this SKU and quantity.</p>}
          {plan && plan.candidates.slice(0, 3).map((candidate, index) => {
            const badges = [
              ...(index === 0 ? ['Best Fit'] : []),
              ...(candidate.components.demandDistancePenalty > 0 && plan.candidates.every((row) =>
                candidate.components.demandDistancePenalty <= row.components.demandDistancePenalty) ? ['Fast Access'] : []),
              ...(plan.candidates.every((row) => candidate.components.pressurePenalty <= row.components.pressurePenalty) ? ['Low Traffic'] : []),
            ];
            return (
              <div key={candidate.binId} className="mt-3 rounded-2xl border border-[#dcdcd3] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-lg font-semibold">{candidate.zoneId} · {candidate.binId}</h3>
                  {badges.map((badge) => <span key={badge} className="rounded-full bg-[#1e6a49] px-2.5 py-0.5 text-xs text-white">{badge}</span>)}
                  <button type="button" className={button} disabled={pending} onClick={() => putAway(candidate.binId)}>Mark put away</button>
                </div>
                <p className="mt-1 text-sm text-[#4b4c49]">Open, reachable bin with capacity for {plan.quantity}.</p>
              </div>
            );
          })}
          {!!plan?.candidates.length && (
            <details className="mt-4 rounded-xl bg-[#eeeee8]/50 p-3">
              <summary className="cursor-pointer font-semibold">Why these bins?</summary>
              <p className="mt-2 text-sm">Eligible bins are ranked by learned preference, dispatch distance and current traffic.</p>
              {plan.candidates.slice(0, 3).map(({ binId, trace, score, components }) => (
                <p key={binId} className="mt-2 text-sm">
                  {binId} · {trace.reason} Score {score.toFixed(3)} = {components.w.toFixed(3)} − {components.demandDistancePenalty.toFixed(3)} − {components.pressurePenalty.toFixed(3)} − {components.relocationPenalty.toFixed(3)}.
                </p>
              ))}
            </details>
          )}
        </section>
      </div>

      {audit && (
        <section className={`mt-6 ${panel}`}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-2xl font-semibold">Spot audit · {audit.length} sampled stock records</h2>
            <button type="button" disabled={pending} className={secondary} onClick={() => setAudit(null)}>Close</button>
          </div>
          <ul className="mt-3 space-y-2">
            {audit.map((row, index) => (
              <li key={`${row.skuId}:${row.binId}`} className="flex flex-wrap items-end gap-3">
                <label>{row.skuId} · {row.binId}<input type="number" min={0} max={maxQuantity} step={1}
                  disabled={auditReviewed || pending} value={row.counted} className={field}
                  onChange={(event) => setAudit(audit.map((item, i) => i === index ? { ...item, counted: event.target.value } : item))} /></label>
                {auditReviewed && <span>Expected {row.quantity} · Counted {row.counted}{row.applied ? ' · Saved' : ''}</span>}
                {auditReviewed && !row.applied && Number(row.counted) !== row.quantity && (
                  <button type="button" disabled={pending} className={secondary} onClick={() => applyAuditCount(row, index)}>Apply count</button>
                )}
              </li>
            ))}
          </ul>
          {auditReviewed
            ? <p role="status" className="mt-3">{matches} of {audit.length} counts match ({Math.round(matches / audit.length * 100)}%).</p>
            : <button type="button" className={`mt-3 ${button}`} disabled={pending || audit.some((row) => !isCount(row.counted))}
                onClick={() => setAuditReviewed(true)}>Review counts</button>}
        </section>
      )}

      <section className={`mt-6 ${panel}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-2xl font-semibold">Stock ledger ({filteredStock.length})</h2>
          <input aria-label="Search SKU or bin" placeholder="Search SKU or bin" value={query}
            onChange={(event) => setQuery(event.target.value)} className={`${field} sm:w-64`} />
        </div>
        {!filteredStock.length ? <p className="mt-3 text-sm">No stock records found.</p> : (
          <table className="mt-4 w-full text-left text-sm">
            <thead><tr><th>SKU</th><th>Bin</th><th>Quantity</th></tr></thead>
            <tbody>
              {filteredStock.map((row) => (
                <tr key={`${row.skuId}:${row.binId}`} className="border-t border-[#eeeee8]">
                  <td className="py-2 font-mono">{row.skuId}</td><td>{row.binId}</td><td>{row.quantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
