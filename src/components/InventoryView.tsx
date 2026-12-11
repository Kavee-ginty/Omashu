import { readableText } from './displayText';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { inventoryApi, StockCount } from '../api/inventory';
import { ApiError, idempotencyKey } from '../api/client';
import { locationLabel } from '../modules/layout/shelves';
import type { WarehouseLayout } from '../types';
import { sampleAudit } from '../modules/inventory';
import type { IntakeManifest, SKU, ScanDirective, SortCart, StockRecord, ZoneId } from '../types';
import { InventoryBarcodeCamera } from './InventoryBarcodeCamera';
import { InventoryDemand } from './InventoryDemand';
import { getDirectiveBadges } from './pipelineHelpers';
import { HighlightWord } from './ui/Primitives';

export interface InventoryViewProps {
  layout?: WarehouseLayout;
  page?: 'receiving' | 'stock';
  skus: SKU[];
  stock: StockRecord[];
  actions: typeof inventoryApi;
  onSkuCreated: (sku: SKU) => void;
  onStockSaved: (record: Omit<StockRecord, 'confirmed'>) => void;
  activeManifest?: IntakeManifest | null;
  sortCarts?: SortCart[];
  onStartManifest?: (label: string, cartCapacity?: number) => Promise<{ manifest: IntakeManifest; carts: SortCart[] } | unknown>;
  onScanPackage?: (manifestId: string, barcode: string, quantity?: number, sample?: boolean) => Promise<ScanDirective>;
  onDispatchCart?: (cartId: string) => ReturnType<typeof inventoryApi.dispatchCart>;
  onCloseManifest?: (manifestId: string) => Promise<unknown>;
  availableWorkers?: number;
}

const field = 'mt-1 block w-full rounded-xl border border-[#dcdcd3] bg-white px-3 py-2 text-[#0d0e10]';
const button = 'rounded-full bg-[#0d0e10] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
const primaryMint = 'rounded-full bg-[#1e6a49] px-4 py-2 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50';
const secondary = 'rounded-full border border-[#dcdcd3] bg-white px-4 py-2 text-sm font-semibold text-[#0d0e10] disabled:opacity-50';
const panel = 'rounded-[24px] border border-[#dcdcd3] bg-white p-5 sm:p-6';
const maxQuantity = 1_000_000_000;
const ZONES: readonly ZoneId[] = ['Z1', 'Z2', 'Z3'];

type AuditRow = StockRecord & { counted: string; applied?: boolean };
type UnknownScanDraft = { barcode: string; quantity: number };

function isCount(value: string, min = 0, max = maxQuantity) {
  return /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
}

export function InventoryView({
  page = 'receiving',
  layout,
  skus,
  stock,
  actions,
  onSkuCreated,
  onStockSaved,
  activeManifest,
  sortCarts,
  onStartManifest,
  onScanPackage,
  onDispatchCart,
  onCloseManifest,
  availableWorkers,
}: InventoryViewProps) {
  const location = (id: string) => layout ? locationLabel(layout, id) : `Location ${id}`;
  const [localManifest, setLocalManifest] = useState<IntakeManifest | null>(null);
  const [localCarts, setLocalCarts] = useState<SortCart[]>([]);
  const [manifestLabel, setManifestLabel] = useState('Night Truck Conveyor');
  const [cartCapacityInput, setCartCapacityInput] = useState('25');

  const [barcode, setBarcode] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [camera, setCamera] = useState(false);
  const [unknownScan, setUnknownScan] = useState<UnknownScanDraft | null>(null);
  const [directive, setDirective] = useState<ScanDirective | null>(null);

  const [query, setQuery] = useState('');
  const [audit, setAudit] = useState<AuditRow[] | null>(null);
  const [auditReviewed, setAuditReviewed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [releaseNotice, setReleaseNotice] = useState('');

  const busy = useRef(false);
  const saveKeys = useRef(new Map<string, string>());
  const demandVersion = useRef(0);
  const auditSeed = useRef(42);
  const sampleIndex = useRef(0);
  const barcodeInputRef = useRef<HTMLInputElement>(null);
  const quantityRef = useRef(quantity);

  useEffect(() => {
    quantityRef.current = quantity;
  }, [quantity]);

  const effectiveManifest = activeManifest !== undefined ? activeManifest : localManifest;
  const effectiveCarts = sortCarts !== undefined ? sortCarts : localCarts;

  const focusBarcodeInput = useCallback(() => {
    window.setTimeout(() => {
      barcodeInputRef.current?.focus();
    }, 0);
  }, []);

  useEffect(() => {
    if (effectiveManifest?.status === 'OPEN' && !unknownScan && !camera) {
      focusBarcodeInput();
    }
  }, [camera, effectiveManifest?.id, effectiveManifest?.status, focusBarcodeInput, unknownScan]);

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

  const handleStartManifest = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isCount(cartCapacityInput, 1, 500)) {
      setError('Cart capacity must be between 1 and 500 units.');
      return;
    }
    const label = manifestLabel.trim() || 'Night Truck Conveyor';
    const capacity = Number(cartCapacityInput);

    void run(async () => {
      if (onStartManifest) {
        await onStartManifest(label, capacity);
      } else {
        const result = await actions.startManifest(label, capacity);
        setLocalManifest(result.manifest);
        setLocalCarts(result.carts);
      }
      setDirective(null);
      setUnknownScan(null);
      setNotice(`Started delivery ${label} (${capacity} units per cart).`);
      focusBarcodeInput();
    });
  };

  const handleCloseManifest = () => {
    if (!effectiveManifest) return;
    void run(async () => {
      if (onCloseManifest) {
        await onCloseManifest(effectiveManifest.id);
      } else {
        const result = await actions.closeManifest(effectiveManifest.id);
        setLocalManifest(null);
        setLocalCarts(result.carts);
      }
      setUnknownScan(null);
      setCamera(false);
      setNotice(`Finished delivery ${effectiveManifest.label}. ${availableWorkers === 0 ? 'Carts are queued because all workers are unavailable. Open Team availability or choose Ready for tasks in the worker workspace.' : 'Putaway carts are assigned to available workers; remaining carts wait in the queue.'}`);
    });
  };

  const applyScanDirective = useCallback((result: ScanDirective, scannedQty: number, registeredSkuId?: string) => {
    if (!result || !result.cart || !result.item || !result.zoneId || !result.targetBinId || !Array.isArray(result.rankedTop3)) {
      throw new Error('The package scan did not return a storage instruction. Try scanning again.');
    }
    if (!onScanPackage) {
      setLocalCarts((prev) => {
        const next = prev.filter(
          (c) => c.id !== result.cart.id && c.id !== result.rolledOverCart?.id,
        );
        if (result.rolledOverCart) next.push(result.rolledOverCart);
        next.push(result.cart);
        return next;
      });
    }
    setDirective(result);
    setReleaseNotice('');
    setUnknownScan(null);
    setBarcode('');
    setQuantity('1');
    const prefix = registeredSkuId ? `Registered ${registeredSkuId} and sorted` : 'Sorted';
    const rolloverSuffix = result.rolledOverCart
      ? ` Cart #${result.rolledOverCart.cartNumber} rolled over to worker putaway.`
      : '';
    setNotice(`${prefix} ${scannedQty} unit(s) to ${location(result.targetBinId)}.${rolloverSuffix}`);
    focusBarcodeInput();
  }, [focusBarcodeInput, onScanPackage]);

  const performConveyorScan = useCallback((rawBarcode: string, rawQuantity: number, sample = false) => {
    if (!effectiveManifest || effectiveManifest.status !== 'OPEN') {
      setError('Start a truck manifest before scanning packages.');
      return;
    }
    const code = rawBarcode.trim();
    setCamera(false);
    void run(async () => {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,31}$/.test(code)) {
        throw new Error('Enter a barcode with up to 32 letters, numbers, or hyphens.');
      }
      if (!Number.isSafeInteger(rawQuantity) || rawQuantity <= 0 || rawQuantity > maxQuantity) {
        throw new Error('Scan quantity must be a positive whole number.');
      }

      try {
        const result = onScanPackage
          ? await onScanPackage(effectiveManifest.id, code, rawQuantity, sample)
          : await actions.scanConveyorPackage(effectiveManifest.id, code, rawQuantity, sample);

        applyScanDirective(result, rawQuantity);
        if (sample) sampleIndex.current += 1;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'SKU_NOT_FOUND') {
          const details = err.details as { barcode?: string } | undefined;
          const missingBarcode = details?.barcode ?? code;
          setUnknownScan({ barcode: missingBarcode, quantity: rawQuantity });
          setBarcode(missingBarcode);
          setError('');
          return;
        }
        throw err;
      }
    });
  }, [actions, applyScanDirective, effectiveManifest, onScanPackage, run]);

  const handleScanSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsedQty = isCount(quantity, 1) ? Number(quantity) : NaN;
    performConveyorScan(barcode, parsedQty);
  };

  const handleCameraScan = useCallback((code: string) => {
    const parsedQty = isCount(quantityRef.current, 1) ? Number(quantityRef.current) : 1;
    performConveyorScan(code, parsedQty);
  }, [performConveyorScan]);

  const createSkuAndRetryScan = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!unknownScan || !effectiveManifest) return;
    const form = new FormData(event.currentTarget);
    const id = String(form.get('id')).trim();
    const name = String(form.get('name')).trim();
    const handlingUnit = form.get('handlingUnit') as SKU['handlingUnit'];
    const sizeEnvelope = form.get('sizeEnvelope') as SKU['sizeEnvelope'];
    const pendingBarcode = unknownScan.barcode;
    const pendingQty = unknownScan.quantity;

    void run(async () => {
      const created = await actions.register({
        barcode: pendingBarcode,
        id,
        name,
        handlingUnit,
        sizeEnvelope,
      });
      onSkuCreated(created);
      setUnknownScan(null);

      const result = onScanPackage
        ? await onScanPackage(effectiveManifest.id, pendingBarcode, pendingQty)
        : await actions.scanConveyorPackage(effectiveManifest.id, pendingBarcode, pendingQty);

      applyScanDirective(result, pendingQty, created.id);
    });
  };

  const handleDispatchCart = (cart: SortCart) => {
    if (!window.confirm(`Release Cart #${cart.cartNumber} in Lane ${cart.zoneId} and compatible goods ready to move from other lanes for putaway? Each trip holds at most ${laneCapacity} handling units.`)) return;
    void run(async () => {
      let releasedCart: SortCart;
      if (onDispatchCart) {
        releasedCart = (await onDispatchCart(cart.id)).cart;
      } else {
        const result = await actions.dispatchCart(cart.id);
        releasedCart = result.cart;
        setLocalCarts((prev) => {
          const next = prev.filter((c) => c.id !== result.cart.id && c.id !== result.nextCart?.id);
          next.push(result.cart);
          if (result.nextCart) next.push(result.nextCart);
          return next;
        });
      }
      const message = releasedCart.taskId
        ? `Cart #${cart.cartNumber} in Lane ${cart.zoneId} released. Putaway task ${releasedCart.taskId} assigned.`
        : `Cart #${cart.cartNumber} in Lane ${cart.zoneId} queued. Waiting for an available worker.`;
      setNotice(message);
      setReleaseNotice(message);
    });
  };

  async function saveCount(count: StockCount) {
    const fingerprint = JSON.stringify(count);
    const key = saveKeys.current.get(fingerprint) ?? idempotencyKey();
    saveKeys.current.set(fingerprint, key);
    const saved = await actions.correct(count, key);
    saveKeys.current.delete(fingerprint);
    onStockSaved(saved);
  }

  function applyAuditCount(row: AuditRow, index: number) {
    void run(async () => {
      await saveCount({
        skuId: row.skuId,
        binId: row.binId,
        expectedQuantity: row.quantity,
        countedQuantity: Number(row.counted),
        reason: 'Supervisor confirmed spot audit count.',
      });
      setAudit((current) => current?.map((item, i) => (i === index ? { ...item, applied: true } : item)) ?? null);
      setNotice(`Saved the count for ${row.skuId} in ${row.binId}.`);
    });
  }

  const filter = query.trim().toLowerCase();
  const skuById = new Map(skus.map(sku => [sku.id, sku]));
  const filteredStock = stock.filter(
    (row) => row.skuId.toLowerCase().includes(filter) || row.binId.toLowerCase().includes(filter) || [skuById.get(row.skuId)?.name, skuById.get(row.skuId)?.barcode].some(value => value?.toLowerCase().includes(filter)),
  );
  const matches = audit?.filter((row) => Number(row.counted) === row.quantity).length ?? 0;
  const sampleSkus = skus.filter(item => item.barcode).sort((a, b) => a.id.localeCompare(b.id));
  const topCandidate = directive?.rankedTop3[0] ?? null;
  const topBadges = topCandidate && directive ? getDirectiveBadges(topCandidate, directive.rankedTop3) : [];
  const scannedCart = directive ? effectiveCarts.find(cart => cart.id === directive.cart.id) : null;
  const laneCapacity = effectiveManifest?.cartCapacity ?? 25;
  const stagedCarts = effectiveCarts.filter(c => c.status === 'FILLING' || c.status === 'READY');
  const stagedUnits = stagedCarts.reduce((sum,c) => sum+c.totalUnits,0);
  const stagedStops = new Set(stagedCarts.flatMap(c => c.items.map(i => i.skuId+'/'+i.targetBinId))).size;
  const stagedZones = new Set(stagedCarts.filter(c => c.totalUnits > 0).map(c => c.zoneId)).size;

  return (
    <div className="ops-page">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-4xl font-semibold tracking-tight">
          <HighlightWord>{page === 'stock' ? 'Stock' : 'Receiving'}</HighlightWord>
        </h1>
        {page === 'stock' && <button
          type="button"
          className={secondary}
          disabled={!stock.length || pending}
          onClick={() => {
            setAudit(sampleAudit(stock, 0.5, auditSeed.current++).map((row) => ({ ...row, counted: '' })));
            setAuditReviewed(false);
          }}
        >
          Count stock
        </button>}
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-[#ff3e88] bg-white p-3 text-sm font-medium text-[#b91c1c]">
          {readableText(error)}
        </p>
      )}
      {notice && (
        <p role="status" className="mt-4 rounded-xl bg-[#1e6a49] p-3 text-sm font-medium text-white">
          {readableText(notice)}
        </p>
      )}

      {page === 'receiving' && <>
      <section className={`mt-6 ${panel}`}>
        {!effectiveManifest || effectiveManifest.status !== 'OPEN' ? (
          <form onSubmit={handleStartManifest} className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-xs font-medium uppercase tracking-wider text-[#4b4c49]">
                Inbound stock
              </p>
              <h2 className="mt-1 font-display text-2xl font-semibold">Receive a delivery</h2>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm font-medium text-[#4b4c49]">
                Delivery name
                <input
                  type="text"
                  required
                  maxLength={150}
                  value={manifestLabel}
                  onChange={(e) => setManifestLabel(e.target.value)}
                  className={`${field} sm:w-56`}
                />
              </label>
              <label className="text-sm font-medium text-[#4b4c49]">
                Cart capacity
                <input
                  type="number"
                  min={1}
                  max={500}
                  step={1}
                  required
                  value={cartCapacityInput}
                  onChange={(e) => setCartCapacityInput(e.target.value)}
                  className={`${field} w-28`}
                />
              </label>
              <button type="submit" disabled={pending} className={primaryMint}>
                Start delivery
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="rounded-full bg-[#1e6a49] px-3 py-1 text-xs font-semibold text-white">
                OPEN
              </span>
              <div>
                <p className="font-display text-xl font-semibold">{effectiveManifest.label}</p>
                <p className="text-sm text-[#4b4c49]">
                  {readableText(effectiveManifest.id)} · Trip capacity: {effectiveManifest.cartCapacity} handling units
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={pending}
              onClick={handleCloseManifest}
              className={secondary}
            >
              Finish delivery
            </button>
          </div>
        )}
      </section>

      {effectiveManifest?.status === 'OPEN' && <>
      <p role="status" className="mt-4 rounded-xl border border-[#1e6a49] bg-white p-4 font-semibold">Goods ready to move: {stagedUnits} units · {stagedStops} stops · {stagedZones} zones. Trip capacity: {laneCapacity}. Incompatible or larger loads leave as separate trips.</p>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className={panel}>
          <img src="/assets/inventory-putaway.png" alt="" className="h-32 w-full rounded-2xl object-cover" />
          <h2 className="mb-4 mt-5 font-display text-2xl font-semibold">Scan a package</h2>

          <form onSubmit={handleScanSubmit}>
            <fieldset disabled={pending || !effectiveManifest || effectiveManifest.status !== 'OPEN'} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-sm font-medium text-[#4b4c49] sm:col-span-2">
                  Barcode
                  <input
                    ref={barcodeInputRef}
                    value={barcode}
                    onChange={(event) => {
                      setBarcode(event.target.value);
                      if (unknownScan) setUnknownScan(null);
                    }}
                    placeholder="Scan or enter barcode"
                    required
                    maxLength={32}
                    className={field}
                  />
                </label>
                <label className="block text-sm font-medium text-[#4b4c49]">
                  Quick Qty
                  <input
                    type="number"
                    min={1}
                    max={effectiveManifest?.cartCapacity ?? maxQuantity}
                    step={1}
                    value={quantity}
                    required
                    onChange={(event) => setQuantity(event.target.value)}
                    className={field}
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <button type="submit" className={primaryMint}>
                  Scan Package
                </button>
                <button type="button" className={secondary} onClick={() => setCamera((prev) => !prev)}>
                  {camera ? 'Hide Camera' : 'Scan with Camera'}
                </button>
                <button
                  type="button"
                  className={secondary}
                  onClick={() => performConveyorScan(sampleSkus[sampleIndex.current % sampleSkus.length]?.barcode ?? 'OMASHU-SAMPLE-001', isCount(quantity, 1) ? Number(quantity) : 1, true)}
                >
                  Scan Sample Barcode
                </button>
              </div>
            </fieldset>
          </form>

          {!effectiveManifest && (
            <p className="mt-3 text-sm text-[#4b4c49]">
              Start a delivery above to scan goods into collection carts.
            </p>
          )}

          {camera && <div className="mt-4"><InventoryBarcodeCamera onScan={handleCameraScan} onClose={() => setCamera(false)} /></div>}

          {unknownScan && (
            <form onSubmit={createSkuAndRetryScan} className="mt-4 space-y-3 rounded-2xl border border-[#ff3e88]/40 bg-[#eeeee8]/45 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold">New SKU · {unknownScan.barcode}</h3>
                <button
                  type="button"
                  onClick={() => setUnknownScan(null)}
                  className="text-xs font-medium text-[#4b4c49] underline"
                >
                  Cancel
                </button>
              </div>
              <p className="text-xs text-[#4b4c49]">
                Barcode not in catalog. Save product details to assign a collection lane for {unknownScan.quantity} unit(s).
              </p>
              <fieldset disabled={pending} className="space-y-3">
                <label className="block text-sm font-medium text-[#4b4c49]">
                  SKU ID
                  <input
                    name="id"
                    required
                    maxLength={80}
                    pattern="[a-zA-Z0-9][a-zA-Z0-9_.\x2d]*"
                    placeholder="SKU-NEW-01"
                    className={field}
                  />
                </label>
                <label className="block text-sm font-medium text-[#4b4c49]">
                  Name
                  <input name="name" required maxLength={150} placeholder="Product description" className={field} />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-sm font-medium text-[#4b4c49]">
                    Handling unit
                    <select name="handlingUnit" className={field}>
                      {['item', 'carton', 'pallet', 'roll'].map((unit) => (
                        <option key={unit}>{unit}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm font-medium text-[#4b4c49]">
                    Size envelope
                    <select name="sizeEnvelope" defaultValue="M" className={field}>
                      {['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL'].map((size) => (
                        <option key={size}>{size}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <button type="submit" className={primaryMint}>
                  Save SKU &amp; Scan
                </button>
              </fieldset>
            </form>
          )}
        </section>

        {/* Sort Directive Card */}
        <section className={panel} aria-busy={pending}>
          <h2 className="font-display text-2xl font-semibold">Where it goes</h2>
          {!directive ? (
            <p className="mt-3 text-sm text-[#4b4c49]">
              Scan a package barcode on the conveyor to find its collection lane and storage shelf.
            </p>
          ) : (
            <div className="mt-4 space-y-4">
              <div className="rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/45 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="font-display text-3xl font-semibold tracking-tight">
                    <HighlightWord>LANE {directive.zoneId}</HighlightWord>
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {topBadges.map((badge) => (
                      <span
                        key={badge}
                        className="rounded-full bg-[#1e6a49] px-3 py-1 text-xs font-semibold text-white"
                      >
                        {badge}
                      </span>
                    ))}
                  </div>
                </div>

                <p className="mt-3 font-display text-xl font-semibold text-[#0d0e10]">
                  Target: {location(directive.targetBinId)}
                </p>
                <p className="mt-1 text-sm text-[#4b4c49]">
                  {directive.item.skuName ?? directive.item.skuId} · Qty {directive.item.quantity} · Cart #{(directive.rolledOverCart ?? directive.cart).cartNumber}
                </p>
                {scannedCart?.status === 'FILLING' && scannedCart.totalUnits > 0 && <button type="button" disabled={pending} onClick={() => handleDispatchCart(scannedCart)} className={`mt-4 ${primaryMint}`}>Send goods from Lane {scannedCart.zoneId}</button>}
                {releaseNotice && <p role="status" className="mt-4 font-semibold text-[#1e6a49]">{readableText(releaseNotice)}</p>}

                {directive.rolledOverCart && (
                  <p className="mt-3 rounded-xl bg-[#1e6a49] px-3 py-2 text-xs font-semibold text-white">
                    Cart #{directive.rolledOverCart.cartNumber} reached {directive.rolledOverCart.totalUnits} units and is ready to move to storage.
                  </p>
                )}
              </div>

              {directive.rankedTop3.length > 0 && (
                <details className="rounded-xl bg-[#eeeee8]/50 p-3">
                  <summary className="cursor-pointer font-semibold">Why these bins?</summary>
                  <p className="mt-2 text-sm text-[#4b4c49]">
                    Eligible bins are ranked by learned preference, dispatch distance, and current zone traffic.
                  </p>
                  {directive.rankedTop3.slice(0, 3).map(({ binId, zoneId, trace, score, components }) => (
                    <p key={binId} className="mt-2 text-sm text-[#0d0e10]">
                      {zoneId} · {location(binId)} · {trace.reason} S(i,l) = {score.toFixed(3)} = w({components.w.toFixed(3)}) - demand({components.demandDistancePenalty.toFixed(3)}) - traffic({components.pressurePenalty.toFixed(3)}) - move({components.relocationPenalty.toFixed(3)}) - shelf({(components.shelfHandlingPenalty ?? 0).toFixed(3)}).
                    </p>
                  ))}
                </details>
              )}
            </div>
          )}
        </section>
      </div>

      {/* 3 Zone Staging Lane Cards */}
      <section className="mt-6">
        {releaseNotice && <p role="status" className="mb-4 rounded-xl bg-[#1e6a49] p-4 text-white">{readableText(releaseNotice)}</p>}
        <p className="mb-3 text-sm text-[#4b4c49]">Collect goods in the lanes before sending a trip. Compatible goods share one load across zones, within the trip capacity.</p>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-2xl font-semibold">Collection lanes</h2>
          <span className="text-sm text-[#4b4c49]">Trip capacity: {laneCapacity} handling units</span>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {ZONES.map((zoneId) => {
            const zoneCarts = effectiveCarts.filter((cart) => cart.zoneId === zoneId);
            const fillingCart = zoneCarts.find((cart) => cart.status === 'FILLING') ?? null;
            const otherCarts = zoneCarts.filter((cart) => cart.status !== 'FILLING');
            const activeUnits = fillingCart?.totalUnits ?? 0;
            const fillPercent = Math.min(100, Math.round((activeUnits / Math.max(1, laneCapacity)) * 100));

            return (
              <div key={zoneId} className={`${panel} ${directive?.zoneId === zoneId ? 'ring-2 ring-[#1e6a49]' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-xl font-semibold">Lane {zoneId}</h3>
                  <span className="rounded-full border border-[#dcdcd3] bg-[#eeeee8]/60 px-3 py-1 font-mono text-xs font-semibold">
                    {activeUnits} / {laneCapacity}
                  </span>
                </div>

                <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[#eeeee8]">
                  <div
                    className="h-full rounded-full bg-[#1e6a49] transition-all"
                    style={{ width: `${fillPercent}%` }}
                  />
                </div>

                {fillingCart ? (
                  <div className="mt-3 space-y-2">
                    <p className="text-sm font-medium text-[#0d0e10]">
                      Active Cart #{fillingCart.cartNumber} · {fillingCart.items.length} scan(s)
                    </p>
                    {fillingCart.items.length > 0 && (
                      <ul className="space-y-1 text-xs text-[#4b4c49]">
                        {fillingCart.items.slice(-3).map((item) => (
                          <li key={item.id}>
                            {location(item.targetBinId)} · {item.quantity}x {item.skuName ?? item.skuId}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-[#4b4c49]">No cart being loaded.</p>
                )}

                <button
                  type="button"
                  disabled={!fillingCart || fillingCart.totalUnits === 0 || pending}
                  onClick={() => fillingCart && handleDispatchCart(fillingCart)}
                  className={`mt-4 w-full ${button}`}
                >
                  {fillingCart && fillingCart.totalUnits > 0 ? `Send goods from Lane ${zoneId}` : 'No goods to release'}
                </button>

                {otherCarts.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[#eeeee8] pt-3">
                    {otherCarts.map((cart) => (
                      <span
                        key={cart.id}
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          cart.status === 'COMPLETED'
                            ? 'bg-[#1e6a49] text-white'
                            : cart.status === 'DISPATCHED'
                              ? 'bg-[#0d0e10] text-white'
                              : 'border border-[#dcdcd3] bg-[#eeeee8] text-[#0d0e10]'
                        }`}
                      >
                        Cart #{cart.cartNumber} · {cart.status === 'READY' ? 'Queued' : cart.status === 'DISPATCHED' ? 'Dispatched' : 'Completed'} ({cart.totalUnits}u)
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      </>}</>}
      {page === 'stock' && <>
      {audit && (
        <section className={`mt-6 ${panel}`}>
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-2xl font-semibold">Spot audit · {audit.length} sampled stock records</h2>
            <button type="button" disabled={pending} className={secondary} onClick={() => setAudit(null)}>
              Close
            </button>
          </div>
          <ul className="mt-3 space-y-2">
            {audit.map((row, index) => (
              <li key={`${row.skuId}:${row.binId}`} className="flex flex-wrap items-end gap-3">
                <label>
                  {skuById.get(row.skuId)?.name ?? row.skuId} · {location(row.binId)}
                  <input
                    type="number"
                    min={0}
                    max={maxQuantity}
                    step={1}
                    disabled={auditReviewed || pending}
                    value={row.counted}
                    className={field}
                    onChange={(event) =>
                      setAudit(
                        audit.map((item, i) => (i === index ? { ...item, counted: event.target.value } : item)),
                      )
                    }
                  />
                </label>
                {auditReviewed && (
                  <span>
                    Expected {row.quantity} · Counted {row.counted}
                    {row.applied ? ' · Saved' : ''}
                  </span>
                )}
                {auditReviewed && !row.applied && Number(row.counted) !== row.quantity && (
                  <button
                    type="button"
                    disabled={pending}
                    className={secondary}
                    onClick={() => applyAuditCount(row, index)}
                  >
                    Apply count
                  </button>
                )}
              </li>
            ))}
          </ul>
          {auditReviewed ? (
            <p role="status" className="mt-3">
              {matches} of {audit.length} counts match ({Math.round((matches / audit.length) * 100)}%).
            </p>
          ) : (
            <button
              type="button"
              className={`mt-3 ${button}`}
              disabled={pending || audit.some((row) => !isCount(row.counted))}
              onClick={() => setAuditReviewed(true)}
            >
              Review counts
            </button>
          )}
        </section>
      )}

      <section className={`mt-6 ${panel}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-2xl font-semibold">Stock ledger ({filteredStock.length})</h2>
          <input
            aria-label="Find by item, barcode or bin"
            placeholder="Find by item, barcode or bin"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className={`${field} sm:w-64`}
          />
        </div>
        {!filteredStock.length ? (
          <p className="mt-3 text-sm">No stock records found.</p>
        ) : (
          <table className="mt-4 w-full text-left text-sm">
            <thead>
              <tr>
                <th>Item</th>
                <th>Rack and shelf</th>
                <th>Quantity</th>
              </tr>
            </thead>
            <tbody>
              {filteredStock.map((row) => (
                <tr key={`${row.skuId}:${row.binId}`} className="border-t border-[#eeeee8]">
                  <td className="py-2">{skuById.get(row.skuId)?.name ?? row.skuId}</td>
                  <td>{location(row.binId)}</td>
                  <td>{row.quantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
            <InventoryDemand
        load={actions.demandEvents}
        add={actions.addDemandEvent}
        onChange={() => {
          demandVersion.current++;
        }}
      />

      </>}
    </div>
  );
}
