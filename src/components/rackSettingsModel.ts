import type { RackBin, StockRecord, WarehouseLayout } from '../types';
import { physicalRackId, rackShelves } from '../modules/layout/shelves';

export type RackSettingsPatch = Partial<Pick<RackBin, 'handlingSeconds' | 'status' | 'maxEnvelope'>>;

export function commonShelfValue<T>(values: T[]): T | undefined {
  return values.every(value => value === values[0]) ? values[0] : undefined;
}

export function updateWholeRack(layout: WarehouseLayout, id: string, patch: RackSettingsPatch, stock: readonly StockRecord[], capacity?: number): WarehouseLayout {
  const selected = layout.bins.find(bin => bin.id === id);
  if (!selected) throw new Error('Rack was not found.');
  if (patch.handlingSeconds !== undefined && (!Number.isSafeInteger(patch.handlingSeconds) || patch.handlingSeconds < 0 || patch.handlingSeconds > 300)) throw new Error('Use a service effort between 0 and 300 seconds.');
  const shelves = rackShelves(layout, selected);
  const capacities = shelves.map(bin => Math.max(1, stock.filter(row => row.binId === bin.id).reduce((sum, row) => sum + row.quantity, 0)));
  if (capacity !== undefined) {
    if (!Number.isSafeInteger(capacity) || capacity < capacities.reduce((sum, value) => sum + value, 0)) throw new Error('Rack capacity must hold the current stock and leave space for every shelf.');
    const remaining = capacity - capacities.reduce((sum, value) => sum + value, 0);
    capacities.forEach((value, index) => {capacities[index] = value + Math.floor(remaining / shelves.length) + (index < remaining % shelves.length ? 1 : 0);});
  }
  const byId = new Map(shelves.map((bin, index) => [bin.id, capacities[index]]));
  return {...layout, bins: layout.bins.map(bin => physicalRackId(bin) === physicalRackId(selected) ? {...bin, ...patch, ...(capacity === undefined ? {} : {maxCapacityUnits: byId.get(bin.id)!})} : bin)};
}
