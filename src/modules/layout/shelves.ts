import type { RackBin, StockRecord, WarehouseLayout } from '../../types';

export const physicalRackId = (bin: RackBin) => bin.rackId ?? bin.id;
export const handlingSeconds = (bin: RackBin) => bin.handlingSeconds ?? 0;
export const rackShelves = (layout: WarehouseLayout, bin: RackBin) => layout.bins
  .filter(row => physicalRackId(row) === physicalRackId(bin)).sort((a, b) => (a.shelfNumber ?? 0) - (b.shelfNumber ?? 0));
export function rackNumber(layout: WarehouseLayout, bin: RackBin): number {
  return bin.rackNumber ?? [...new Set(layout.bins.filter(row => row.aisleId === bin.aisleId).map(physicalRackId))].indexOf(physicalRackId(bin)) + 1;
}
export function locationLabel(layout: WarehouseLayout, id: string): string {
  const bin = layout.bins.find(row => row.id === id);
  if (!bin) return `Location ${id}`;
  const aisle = /^A\d+$/.test(bin.aisleId) ? `Aisle ${Number(bin.aisleId.slice(1))}` : bin.aisleId;
  return `${aisle} · Rack ${rackNumber(layout, bin)} · ${bin.shelfNumber ? `Shelf ${bin.shelfNumber}` : 'Shelf unassigned'}`;
}
/** Explicit supervisor reconciliation. IDs/stock stay put and total rack capacity is conserved. */
export function configureShelves(layout: WarehouseLayout, id: string, count: number, stock: readonly StockRecord[] = []): WarehouseLayout {
  const selected = layout.bins.find(bin => bin.id === id);
  if (!selected) throw new Error('Rack was not found.');
  const shelves = rackShelves(layout, selected);
  if (!Number.isSafeInteger(count) || count < shelves.length || count > 12) throw new Error('Use 1 to 12 shelves; existing shelves cannot be removed.');
  const total = shelves.reduce((sum, bin) => sum + bin.maxCapacityUnits, 0);
  const capacities = Array.from({length: count}, (_, i) => Math.max(1, stock.filter(row => row.binId === shelves[i]?.id).reduce((sum, row) => sum + row.quantity, 0)));
  let remaining = total - capacities.reduce((sum, value) => sum + value, 0);
  if (remaining < 0) throw new Error('Rack capacity cannot hold its stock and the requested shelves.');
  const extra = Math.floor(remaining / count); remaining %= count;
  const rackId = physicalRackId(selected), number = rackNumber(layout, selected);
  const next = capacities.map((capacity, i): RackBin => {
    const old = shelves[i], shelfId = old?.id ?? `${rackId}.S${i + 1}`;
    if (shelfId.length > 80 || (!old && layout.bins.some(bin => bin.id === shelfId))) throw new Error('Shelf ID conflicts with an existing location.');
    return {...selected, ...old, id: shelfId, rackId, rackNumber: number, shelfNumber: i + 1,
      maxCapacityUnits: capacity + extra + (i < remaining ? 1 : 0),
      handlingSeconds: old?.handlingSeconds ?? [2, 1, 4][i] ?? (i + 1) * 2,
      allowedHandlingUnits: old?.allowedHandlingUnits ?? (i === 0 ? ['item','carton','pallet','roll'] : ['item','carton','roll'])};
  });
  let inserted = false;
  return {...layout, bins: layout.bins.flatMap(bin => {
    if (physicalRackId(bin) !== rackId) return [bin];
    if (inserted) return [];
    inserted = true; return next;
  })};
}

export function shelfLayout(layout: WarehouseLayout): WarehouseLayout {
  return layout.bins.filter(bin => !bin.shelfNumber).reduce((next, bin) => configureShelves(next, bin.id, 3), layout);
}

export function reconcileShelves(layout: WarehouseLayout, stock: readonly StockRecord[]): WarehouseLayout {
  return layout.bins.filter(bin => !bin.shelfNumber).reduce((next, bin) => {
    const used = stock.filter(row => row.binId === bin.id).reduce((sum,row) => sum + row.quantity,0);
    return configureShelves(next, bin.id, Math.max(1, Math.min(3, bin.maxCapacityUnits - used + 1)), stock);
  }, layout);
}
