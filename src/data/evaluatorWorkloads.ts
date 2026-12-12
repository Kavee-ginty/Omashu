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
export interface LabConditions { blockedAisle: boolean; blockedAisles?: string[]; machineCrossing: boolean; christmasNextWeek: boolean }
export const MAX_BLOCKED_AISLES = 4;
export function normaliseLabConditions(conditions: LabConditions | null | undefined, scenario: LabScenario): LabConditions {
  const legacyBlocked = conditions?.blockedAisle ?? scenario === 'aisle_closure_crossing';
  const blockedAisles = conditions?.blockedAisles?.length ? [...conditions.blockedAisles] : legacyBlocked ? ['A1'] : [];
  return { blockedAisle: blockedAisles.length > 0,
    machineCrossing: conditions?.machineCrossing ?? scenario === 'aisle_closure_crossing',
    christmasNextWeek: conditions?.christmasNextWeek ?? scenario === 'seasonal_surge', blockedAisles };
}
export function toggleBlockedAisle(conditions: LabConditions, id: string): LabConditions {
  const selected = conditions.blockedAisles ?? (conditions.blockedAisle ? ['A1'] : []);
  if (!selected.includes(id) && selected.length >= MAX_BLOCKED_AISLES) return conditions;
  const blockedAisles = selected.includes(id) ? selected.filter(site => site !== id) : [...selected, id];
  return { ...conditions, blockedAisle: blockedAisles.length > 0, blockedAisles };
}
export interface LabConfig {
  mode?: 'storing' | 'pickup';
  cartCount?: number;
  cargo?: import('./seasonalCargo').Cargo;
  calendar?: import('./seasonalCargo').RushCalendar;
  rushManifest?: string[];
  conditions?: LabConditions;
  layout: LabLayout; load: LabLoad; scenario: LabScenario; seed: number;
  manifest: { skuId: string; quantity: 1; draw: number }[];
}
export function labWorkload(layout: LabLayout, load: LabLoad, scenario: LabScenario, seed = 42, conditions?: LabConditions, cartCount = 3): LabConfig {
  const rng = createRng(seed);
  const count = LAB_LOADS.find(row => row[0] === load)![2];
  const ids = Array.from({ length: 60 }, (_, i) => i + 1).filter(i =>
    load === 'small' ? i % 3 === 0 : load === 'bulky' ? i % 3 === 2 : load === 'seasonal' ? i % 3 === 0 : true);
  const amount = !conditions && scenario === 'seasonal_surge' ? Math.ceil(count * 1.3) : count;
  return { layout, load, scenario, seed, cartCount, ...(conditions ? { conditions } : {}), manifest: Array.from({ length: amount }, () => ({
    skuId: `LAB-${String(ids[Math.floor(rng() * ids.length)]).padStart(2, '0')}`, quantity: 1, draw: rng(),
  })) };
}
