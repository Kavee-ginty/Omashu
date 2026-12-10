import { fitsSizeEnvelope } from '../inventory';
import {
  captureTopologySnapshot,
  findShortestDistance,
  matchesTopologySnapshot,
  topologySignature,
  type LayoutTopologySnapshot,
} from '../routing/pathfinder';
import type { DecisionTrace, RackBin, SKU, StockRecord, WarehouseLayout } from '../../types';

export interface PlacementFeasibilityOptions {
  layout?: WarehouseLayout;
  stock?: readonly StockRecord[];
  quantity?: number;
  fromBinId?: string;
  timestampSec?: number;
  skipTraces?: boolean;
}

const EMPTY_RULES: string[] = [];

interface FeasibleBin {
  bin: RackBin;
  distance: number;
  relocation: number;
  ruleChecksPassed: string[];
}

export interface RejectedPlacement {
  binId: string;
  trace: DecisionTrace;
}

interface CachedLayoutDispatch {
  snapshot: LayoutTopologySnapshot;
  binCount: number;
  binAccessNodes: string[];
  dispatchId: string | undefined;
  distanceScale: number;
  distByBinIndex: Float64Array;
}

const layoutDispatchCache = new WeakMap<WarehouseLayout, CachedLayoutDispatch>();
const dispatchTopologyCache = new Map<string, CachedLayoutDispatch>();
const MAX_DISPATCH_TOPOLOGY_CACHE = 32;

function matchesBinAccessNodes(bins: readonly RackBin[], cached: string[]): boolean {
  if (bins.length !== cached.length) return false;
  for (let i = 0; i < bins.length; i++) {
    if (bins[i].accessNodeId !== cached[i]) return false;
  }
  return true;
}

export function getCachedLayoutDispatchDistances(layout: WarehouseLayout): {
  dispatchId: string | undefined;
  distanceScale: number;
  distByBinIndex: Float64Array;
} {
  const existing = layoutDispatchCache.get(layout);
  const bins = layout.bins;
  const dispatch = layout.nodes.find((node) => node.kind === 'dispatch');
  const dispatchId = dispatch?.id;

  if (
    existing &&
    existing.dispatchId === dispatchId &&
    matchesBinAccessNodes(bins, existing.binAccessNodes) &&
    matchesTopologySnapshot(layout, existing.snapshot)
  ) {
    return existing;
  }

  const sig = `${dispatchId ?? ''}#${topologySignature(layout)}#${bins.map((b) => `${b.id}:${b.accessNodeId}`).join(',')}`;
  let entry = dispatchTopologyCache.get(sig);
  if (!entry) {
    const binAccessNodes = new Array<string>(bins.length);
    const distByBinIndex = new Float64Array(bins.length);
    let distanceScale = 1;
    for (let i = 0; i < bins.length; i++) {
      binAccessNodes[i] = bins[i].accessNodeId;
      const d = dispatchId ? findShortestDistance(layout, bins[i].accessNodeId, dispatchId) : Infinity;
      distByBinIndex[i] = d;
      if (Number.isFinite(d) && d > distanceScale) distanceScale = d;
    }

    entry = {
      snapshot: captureTopologySnapshot(layout),
      binCount: bins.length,
      binAccessNodes,
      dispatchId,
      distanceScale,
      distByBinIndex,
    };
    if (dispatchTopologyCache.size >= MAX_DISPATCH_TOPOLOGY_CACHE) {
      const oldest = dispatchTopologyCache.keys().next().value;
      if (oldest !== undefined) dispatchTopologyCache.delete(oldest);
    }
    dispatchTopologyCache.set(sig, entry);
  }

  layoutDispatchCache.set(layout, entry);
  return entry;
}

/** Check eligibility before either the adaptive or baseline policies can choose a bin. */
export function evaluatePlacementFeasibility(
  sku: SKU,
  bins: readonly RackBin[],
  options: PlacementFeasibilityOptions = {},
) {
  const { layout, stock, fromBinId, timestampSec = 0, skipTraces = false } = options;
  const quantity = options.quantity ?? 1;
  const occupied = new Map<string, number>();
  let sourceQuantity = 0;
  if (stock) {
    for (let i = 0; i < stock.length; i++) {
      const record = stock[i];
      occupied.set(record.binId, (occupied.get(record.binId) ?? 0) + record.quantity);
      if (record.skuId === sku.id && record.binId === fromBinId) sourceQuantity += record.quantity;
    }
  }

  const hasFromBin = fromBinId !== undefined;
  const source = !hasFromBin
    ? undefined
    : (layout?.bins ?? bins).find((bin) => bin.id === fromBinId);

  let distanceScale = 1;
  let cachedDispatch: ReturnType<typeof getCachedLayoutDispatchDistances> | null = null;
  if (layout) {
    cachedDispatch = getCachedLayoutDispatchDistances(layout);
    distanceScale = cachedDispatch.distanceScale;
  } else {
    for (let i = 0; i < bins.length; i++) {
      const d = Math.abs(740 - bins[i].x);
      if (Number.isFinite(d) && d > distanceScale) distanceScale = d;
    }
  }

  const reuseCachedLayoutBins = Boolean(layout && cachedDispatch && bins === layout.bins);
  const distances = !reuseCachedLayoutBins || source ? new Map<string, number>() : null;
  const distanceBetween = (from: string, to: string): number => {
    if (!layout) return Infinity;
    if (distances) {
      const key = `${from}\0${to}`;
      const cached = distances.get(key);
      if (cached !== undefined) return cached;
      const d = findShortestDistance(layout, from, to);
      distances.set(key, d);
      return d;
    }
    return findShortestDistance(layout, from, to);
  };

  const positiveQty = Number.isFinite(quantity) && quantity > 0;
  const sourceStockOk = !stock || sourceQuantity >= quantity;

  const eligible: FeasibleBin[] = [];
  const rejected: RejectedPlacement[] = [];
  for (let i = 0; i < bins.length; i++) {
    const bin = bins[i];
    const distance = reuseCachedLayoutBins && cachedDispatch
      ? cachedDispatch.distByBinIndex[i]
      : (layout
        ? (cachedDispatch?.dispatchId ? distanceBetween(bin.accessNodeId, cachedDispatch.dispatchId) : Infinity)
        : Math.abs(740 - bin.x));
    const relocation = source
      ? (layout
        ? distanceBetween(source.accessNodeId, bin.accessNodeId)
        : Math.hypot(source.x - bin.x, source.y - bin.y))
      : 0;

    const handlingAllowed = !bin.allowedHandlingUnits || bin.allowedHandlingUnits.includes(sku.handlingUnit);
    const binOpen = bin.status === 'OPEN';
    const fits = fitsSizeEnvelope(sku, bin);
    const hasCapacity = (occupied.get(bin.id) ?? 0) + quantity <= bin.maxCapacityUnits;
    const dispatchReachable = !layout || Number.isFinite(distance);
    const diffSource = !hasFromBin || (source !== undefined && source.id !== bin.id);
    const relocReachable = !hasFromBin || Number.isFinite(relocation);

    if (
      positiveQty &&
      binOpen &&
      handlingAllowed &&
      fits &&
      hasCapacity &&
      dispatchReachable &&
      diffSource &&
      (!hasFromBin || sourceStockOk) &&
      relocReachable
    ) {
      if (skipTraces) {
        eligible.push({ bin, distance, relocation, ruleChecksPassed: EMPTY_RULES });
        continue;
      }
      const ruleChecksPassed = [
        'POSITIVE_QUANTITY',
        'BIN_OPEN',
        'SHELF_HANDLING_ALLOWED',
        `FIT_${sku.sizeEnvelope}_IN_${bin.maxEnvelope}`,
        'BIN_CAPACITY',
      ];
      if (layout) ruleChecksPassed.push('DISPATCH_REACHABLE');
      if (hasFromBin) {
        ruleChecksPassed.push('DIFFERENT_SOURCE_BIN', 'SOURCE_STOCK', 'RELOCATION_REACHABLE');
      }
      eligible.push({ bin, distance, relocation, ruleChecksPassed });
      continue;
    }

    if (skipTraces) continue;

    const ruleChecksPassed: string[] = [];
    const ruleChecksFailed: string[] = [];
    const reasons: string[] = [];

    if (positiveQty) ruleChecksPassed.push('POSITIVE_QUANTITY');
    else {
      ruleChecksFailed.push('POSITIVE_QUANTITY');
      reasons.push('Quantity must be positive.');
    }

    if (binOpen) ruleChecksPassed.push('BIN_OPEN');
    else {
      ruleChecksFailed.push('BIN_OPEN');
      reasons.push('Bin is restricted.');
    }

    if (handlingAllowed) ruleChecksPassed.push('SHELF_HANDLING_ALLOWED');
    else { ruleChecksFailed.push('SHELF_HANDLING_ALLOWED'); reasons.push('Handling unit is not permitted on this shelf.'); }

    const fitRule = `FIT_${sku.sizeEnvelope}_IN_${bin.maxEnvelope}`;
    if (fits) ruleChecksPassed.push(fitRule);
    else {
      ruleChecksFailed.push(fitRule);
      reasons.push('Item is too large for this bin.');
    }

    if (hasCapacity) ruleChecksPassed.push('BIN_CAPACITY');
    else {
      ruleChecksFailed.push('BIN_CAPACITY');
      reasons.push('Bin has insufficient capacity.');
    }

    if (layout) {
      if (dispatchReachable) ruleChecksPassed.push('DISPATCH_REACHABLE');
      else {
        ruleChecksFailed.push('DISPATCH_REACHABLE');
        reasons.push('No open route links this bin to Dispatch.');
      }
    }

    if (hasFromBin) {
      if (diffSource) ruleChecksPassed.push('DIFFERENT_SOURCE_BIN');
      else {
        ruleChecksFailed.push('DIFFERENT_SOURCE_BIN');
        reasons.push('A different, valid source bin is required.');
      }

      if (sourceStockOk) ruleChecksPassed.push('SOURCE_STOCK');
      else {
        ruleChecksFailed.push('SOURCE_STOCK');
        reasons.push('Source bin has insufficient stock.');
      }

      if (relocReachable) ruleChecksPassed.push('RELOCATION_REACHABLE');
      else {
        ruleChecksFailed.push('RELOCATION_REACHABLE');
        reasons.push('No open route links the source and destination.');
      }
    }

    rejected.push({
      binId: bin.id,
      trace: {
        ruleChecksPassed,
        ruleChecksFailed,
        reason: reasons.join(' '),
        timestampSec,
      },
    });
  }
  return { eligible, rejected, distanceScale };
}
