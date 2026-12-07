import { fitsSizeEnvelope } from '../inventory';
import { findShortestPath } from '../routing';
import type { DecisionTrace, RackBin, SKU, StockRecord, WarehouseLayout } from '../../types';

export interface PlacementFeasibilityOptions {
  layout?: WarehouseLayout;
  stock?: readonly StockRecord[];
  quantity?: number;
  fromBinId?: string;
  timestampSec?: number;
}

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

/** Check eligibility before either the adaptive or baseline policies can choose a bin. */
export function evaluatePlacementFeasibility(
  sku: SKU,
  bins: readonly RackBin[],
  options: PlacementFeasibilityOptions = {},
) {
  const { layout, stock, fromBinId, timestampSec = 0 } = options;
  const quantity = options.quantity ?? 1;
  const occupied = new Map<string, number>();
  let sourceQuantity = 0;
  for (const record of stock ?? []) {
    occupied.set(record.binId, (occupied.get(record.binId) ?? 0) + record.quantity);
    if (record.skuId === sku.id && record.binId === fromBinId) sourceQuantity += record.quantity;
  }

  const source = fromBinId === undefined
    ? undefined
    : (layout?.bins ?? bins).find((bin) => bin.id === fromBinId);
  const dispatch = layout?.nodes.find((node) => node.kind === 'dispatch');
  const distances = new Map<string, number>();
  const distanceBetween = (from: string, to: string): number => {
    const key = `${from}\0${to}`;
    const cached = distances.get(key);
    if (cached !== undefined) return cached;
    const result = layout ? findShortestPath(layout, from, to) : undefined;
    const distance = result?.reachable ? result.totalMeters : Infinity;
    distances.set(key, distance);
    return distance;
  };

  // The existing view supplies only bins. Use the demo Dispatch x-coordinate until it supplies a graph.
  const distanceToDispatch = (bin: RackBin) => layout
    ? (dispatch ? distanceBetween(bin.accessNodeId, dispatch.id) : Infinity)
    : Math.abs(740 - bin.x);
  let distanceScale = 1;
  for (const bin of layout?.bins ?? bins) {
    const distance = distanceToDispatch(bin);
    if (Number.isFinite(distance)) distanceScale = Math.max(distanceScale, distance);
  }

  const eligible: FeasibleBin[] = [];
  const rejected: RejectedPlacement[] = [];
  for (const bin of bins) {
    const distance = distanceToDispatch(bin);
    const relocation = source
      ? (layout
        ? distanceBetween(source.accessNodeId, bin.accessNodeId)
        : Math.hypot(source.x - bin.x, source.y - bin.y))
      : 0;
    const checks: [string, boolean, string][] = [
      ['POSITIVE_QUANTITY', Number.isFinite(quantity) && quantity > 0, 'Quantity must be positive.'],
      ['BIN_OPEN', bin.status === 'OPEN', 'Bin is restricted.'],
      [`FIT_${sku.sizeEnvelope}_IN_${bin.maxEnvelope}`, fitsSizeEnvelope(sku, bin), 'Item is too large for this bin.'],
      ['BIN_CAPACITY', (occupied.get(bin.id) ?? 0) + quantity <= bin.maxCapacityUnits, 'Bin has insufficient capacity.'],
    ];
    if (layout) {
      checks.push(['DISPATCH_REACHABLE', Number.isFinite(distance), 'No open route links this bin to Dispatch.']);
    }
    if (fromBinId !== undefined) {
      checks.push(
        ['DIFFERENT_SOURCE_BIN', source !== undefined && source.id !== bin.id, 'A different, valid source bin is required.'],
        ['SOURCE_STOCK', !stock || sourceQuantity >= quantity, 'Source bin has insufficient stock.'],
        ['RELOCATION_REACHABLE', Number.isFinite(relocation), 'No open route links the source and destination.'],
      );
    }
    const ruleChecksPassed = checks.filter(([, passed]) => passed).map(([rule]) => rule);
    const failed = checks.filter(([, passed]) => !passed);
    if (failed.length > 0) {
      rejected.push({
        binId: bin.id,
        trace: {
          ruleChecksPassed,
          ruleChecksFailed: failed.map(([rule]) => rule),
          reason: failed.map(([, , reason]) => reason).join(' '),
          timestampSec,
        },
      });
    } else {
      eligible.push({ bin, distance, relocation, ruleChecksPassed });
    }
  }
  return { eligible, rejected, distanceScale };
}
