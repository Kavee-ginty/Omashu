import { ArrowRight, Barcode, Camera, Check, Clock, FlaskConical, Package, Truck } from 'lucide-react';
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
  const laneCapacity = effectiveManifest?.cartCapacity ?? 25;
  const stagedCarts = effectiveCarts.filter(c => c.status === 'FILLING' || c.status === 'READY');
  const stagedUnits = stagedCarts.reduce((sum,c) => sum+c.totalUnits,0);
  const stagedShelves = new Set(stagedCarts.flatMap(c => c.items.map(i => i.targetBinId))).size;
  const completedCarts = effectiveCarts.filter(c => c.status === 'COMPLETED');
  const stagedZones = new Set(stagedCarts.filter(c => c.totalUnits > 0).map(c => c.zoneId)).size;

  return (
    <div className={page === 'receiving' ? 'ops-page ops-receiving' : 'ops-page ops-stock'}>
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
      <section className={`ops-receiving-delivery ${panel}`}>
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
                  {readableText(effectiveManifest.id)} · Trip capacity: {effectiveManifest.cartCapacity} units
                </p>
                <p className="text-sm text-[#4b4c49]">{stagedUnits} units ready · {stagedShelves} shelves · {stagedZones} zones</p>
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
      <div className="ops-receiving-workspace">
      <aside className="ops-receiving-rail" aria-label="Package scanning and latest result">
        <section className={`ops-receiving-scanner ${panel}`}>
          <h2 className="ops-scanner-title"><span><Barcode size={26}/></span>Scan a package</h2>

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
                    className={`${field} ops-barcode-input`}
                  />
                </label>
                <label className="block text-sm font-medium text-[#4b4c49]">
                  Quantity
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
                <button type="submit" className={`${primaryMint} ops-scan-submit`}>
                  <Barcode size={18}/>Scan package
                </button>
                <button type="button" className={`${secondary} ops-camera-button`} aria-label={camera ? 'Hide camera' : 'Scan with camera'} aria-pressed={camera} title={camera ? 'Hide camera' : 'Scan with camera'} onClick={() => setCamera((prev) => !prev)}>
                  <Camera size={20}/>
                </button>
                <details className="ops-scan-demo"><summary><FlaskConical size={16}/>Demo</summary><button type="button" className={secondary} onClick={() => performConveyorScan(sampleSkus[sampleIndex.current % sampleSkus.length]?.barcode ?? 'OMASHU-SAMPLE-001', isCount(quantity, 1) ? Number(quantity) : 1, true)}>Scan sample barcode</button></details>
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

        {directive && <section className={`ops-receiving-result ${panel}`} aria-busy={pending} aria-live="polite">
          <h2 className="font-display text-xl font-semibold">Latest scan</h2>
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
                <p className="text-xs text-[#4b4c49] break-all">Product ID: {directive.item.skuId}{skuById.get(directive.item.skuId)?.barcode && <><br/>Barcode: {skuById.get(directive.item.skuId)?.barcode}</>}</p>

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
        </section>}
      </aside>

      <section className="ops-receiving-lanes" aria-label="Collection lanes">
        <h2 className="mb-3 font-display text-2xl font-semibold">Collection lanes</h2>
        <div className="ops-receiving-lane-list">
          {ZONES.map(zoneId => {
            const zoneCarts = effectiveCarts.filter(cart => cart.zoneId === zoneId);
            const fillingCart = zoneCarts.find(cart => cart.status === 'FILLING');
            const waitingCarts = zoneCarts.filter(cart => cart.status === 'READY' || cart.status === 'DISPATCHED');
            const activeUnits = fillingCart?.totalUnits ?? 0;
            const fillPercent = Math.min(100, Math.round(activeUnits / Math.max(1, laneCapacity) * 100));
            const laneState = activeUnits > 0 ? 'ready' : waitingCarts.some(cart => cart.status === 'DISPATCHED') ? 'assigned' : waitingCarts.length ? 'waiting' : 'empty';
            const LaneIcon = laneState === 'ready' ? Check : laneState === 'assigned' ? Truck : laneState === 'waiting' ? Clock : Package;
            return <section key={zoneId} data-lane-state={laneState} className={`ops-receiving-lane ${panel} ${directive?.zoneId === zoneId ? 'ring-2 ring-[#1e6a49]' : ''}`} aria-label={`Lane ${zoneId}`}>
              <header className="ops-receiving-lane-heading">
                <div><div className="ops-lane-title"><h3 className="font-display text-xl font-semibold">Lane {zoneId}</h3><span className={`ops-lane-badge is-${laneState}`}><LaneIcon size={15}/>{laneState === 'ready' ? 'Ready to send' : laneState === 'assigned' ? 'Assigned' : laneState === 'waiting' ? 'Waiting for worker' : 'Empty'}</span></div>{(activeUnits > 0 || !waitingCarts.length) && <p className="text-sm text-[#4b4c49]">{activeUnits ? `Cart #${fillingCart!.cartNumber} · ${activeUnits} ${activeUnits === 1 ? 'unit' : 'units'} ready` : 'No goods being collected'}</p>}</div>
                {fillingCart && activeUnits > 0 && <button type="button" disabled={pending} onClick={()=>handleDispatchCart(fillingCart)} className={`${primaryMint} ops-lane-send`}>Send goods from Lane {zoneId}<ArrowRight size={18}/></button>}
              </header>
              {activeUnits > 0 && <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#eeeee8]" role="progressbar" aria-label={`Lane ${zoneId} cart load`} aria-valuemin={0} aria-valuemax={laneCapacity} aria-valuenow={Math.min(activeUnits,laneCapacity)}><div className="h-full rounded-full bg-[#1e6a49] transition-all" style={{width:`${fillPercent}%`}}/></div>}
              {!!fillingCart?.items.length && <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold">View items ({fillingCart.items.length})</summary><ul className="mt-2 space-y-2">{fillingCart.items.map(item=><li key={item.id} className="ops-receiving-product"><div><strong>{item.quantity} × {item.skuName ?? skuById.get(item.skuId)?.name ?? item.skuId}</strong><p className="text-xs text-[#4b4c49] break-all">Product ID: {item.skuId}</p></div><span className="text-sm text-[#4b4c49]">{location(item.targetBinId)}</span></li>)}</ul></details>}
              {!!waitingCarts.length && <ul className="mt-3 flex flex-wrap gap-2">{waitingCarts.map(cart=><li key={cart.id} className="rounded-lg bg-[#eef2eb] px-3 py-2 text-sm">Cart #{cart.cartNumber} · {cart.status === 'READY' ? 'Waiting for worker' : 'Assigned to worker'} · {cart.totalUnits} {cart.totalUnits === 1 ? 'unit' : 'units'}</li>)}</ul>}
            </section>;
          })}
        </div>
        {completedCarts.length > 0 && <details className={`ops-receiving-history ${panel}`}><summary className="cursor-pointer font-semibold">Delivery history ({completedCarts.length} completed {completedCarts.length === 1 ? 'cart' : 'carts'})</summary><ul className="mt-3 space-y-2 text-sm text-[#4b4c49]">{completedCarts.map(cart=><li key={cart.id}>Lane {cart.zoneId} · Cart #{cart.cartNumber} · {cart.totalUnits} {cart.totalUnits === 1 ? 'unit' : 'units'} put away</li>)}</ul></details>}
      </section>
      </div>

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

      <div className="ops-stock-workspace"><section className={`ops-stock-ledger mt-6 ${panel}`}>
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
          <div className="ops-stock-records" role="region" aria-label="Stock records" tabIndex={0}><table className="mt-4 w-full text-left text-sm">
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
          </table></div>
        )}
      </section>
            <InventoryDemand
        load={actions.demandEvents}
        add={actions.addDemandEvent}
        onChange={() => {
          demandVersion.current++;
        }}
      />
      </div>
      </>}
    </div>
  );
}
