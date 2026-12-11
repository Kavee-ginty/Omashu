import { createRng } from './defaultWarehouse';

export const LAB_LAYOUTS = [
  ['compact', 'Compact storage'], ['reference', 'Reference warehouse'], ['wide-aisles', 'Wide aisles'],
  ['cross-aisle', 'Cross-aisle hub'], ['shared-crossing', 'Shared crossing'],
] as const;
export const LAB_LOADS = [
  ['mixed', 'Mixed cartons', 36], ['small', 'Small cartons', 48],
  ['bulky', 'Bulky cartons', 24], ['seasonal', 'Seasonal stock', 42],
] as const;
export const LAB_SCENARIOS = [
  ['normal', 'Normal'], ['seasonal_surge', 'Seasonal surge'],
  ['aisle_closure_crossing', 'Blocked aisle + crossing'],
] as const;
export type LabLayout = typeof LAB_LAYOUTS[number][0];
export type LabLoad = typeof LAB_LOADS[number][0];
export type LabScenario = typeof LAB_SCENARIOS[number][0];
export interface LabConditions { blockedAisle: boolean; machineCrossing: boolean; christmasNextWeek: boolean }
export interface LabConfig {
  conditions?: LabConditions;
  layout: LabLayout; load: LabLoad; scenario: LabScenario; seed: number;
  manifest: { skuId: string; quantity: 1; draw: number }[];
}
export function labWorkload(layout: LabLayout, load: LabLoad, scenario: LabScenario, seed = 42, conditions?: LabConditions): LabConfig {
  const rng = createRng(seed);
  const count = LAB_LOADS.find(row => row[0] === load)![2];
  const ids = Array.from({ length: 60 }, (_, i) => i + 1).filter(i =>
    load === 'small' ? i % 3 === 0 : load === 'bulky' ? i % 3 === 2 : load === 'seasonal' ? i % 3 === 0 : true);
  const amount = !conditions && scenario === 'seasonal_surge' ? Math.ceil(count * 1.3) : count;
  return { layout, load, scenario, seed, ...(conditions ? { conditions } : {}), manifest: Array.from({ length: amount }, () => ({
    skuId: `LAB-${String(ids[Math.floor(rng() * ids.length)]).padStart(2, '0')}`, quantity: 1, draw: rng(),
  })) };
}
