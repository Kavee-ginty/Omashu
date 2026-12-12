import { createRng } from './defaultWarehouse';
import type { LabConfig, LabConditions, LabLayout } from './evaluatorWorkloads';

export const THEMES = ['everyday', 'christmas', 'new_year'] as const;
export const SIZES = ['small', 'standard', 'bulky'] as const;
export type Theme = typeof THEMES[number];
export type Cargo = Record<Theme, Record<typeof SIZES[number], number>>;
export type RushCalendar = Record<'christmas' | 'new_year', { enabled: boolean; days: 1 | 7 | 14 }>;
export const themeLabel = { everyday: 'Everyday', christmas: 'Christmas', new_year: 'New Year' };
export const balancedCargo = (): Cargo => Object.fromEntries(THEMES.map(t => [t, { small: 6, standard: 4, bulky: 2 }])) as Cargo;
export const emptyCargo = (): Cargo => Object.fromEntries(THEMES.map(t => [t, { small: 0, standard: 0, bulky: 0 }])) as Cargo;
export const defaultCalendar = (): RushCalendar => ({ christmas: { enabled: true, days: 7 }, new_year: { enabled: false, days: 14 } });
export function rushCargo(calendar: RushCalendar): Cargo {
  const cargo = emptyCargo();
  cargo.everyday = { small: 30, standard: 12, bulky: 6 };
  const enabled = (['christmas', 'new_year'] as const).filter(t => calendar[t].enabled);
  const themes = enabled.length ? enabled : ['christmas'] as const;
  themes.forEach(t => { cargo[t] = { small: 18 / themes.length, standard: 6 / themes.length, bulky: 0 }; });
  return cargo;
}
export const cargoTotal = (cargo: Cargo) => THEMES.reduce((n, t) => n + SIZES.reduce((m, s) => m + cargo[t][s], 0), 0);
export function warehouseSetupChanged(current: LabConfig, next: LabConfig): boolean {
  return (current.mode ?? 'storing') !== (next.mode ?? 'storing') || current.layout !== next.layout || (current.cartCount ?? 3) !== (next.cartCount ?? 3) || Boolean(current.cargo) !== Boolean(next.cargo) || current.seed !== next.seed || JSON.stringify(current.conditions) !== JSON.stringify(next.conditions);
}
export function deliverySetupChanged(current: LabConfig, next: LabConfig): boolean {
  return warehouseSetupChanged(current, next) || JSON.stringify(current.cargo) !== JSON.stringify(next.cargo) || JSON.stringify(current.calendar) !== JSON.stringify(next.calendar);
}
export function cargoWorkload(layout: LabLayout, seed: number, conditions: LabConditions, cargo: Cargo, calendar: RushCalendar, cartCount = 3): LabConfig {
  const rng = createRng(seed);
  const manifest: LabConfig['manifest'] = [];
  THEMES.forEach((t, ti) => SIZES.forEach((s, si) => {
    for (let n = 0; n < cargo[t][s]; n++) manifest.push({ skuId: `LAB-${61 + ti * 9 + si * 3 + Math.floor(rng() * 3)}`, quantity: 1, draw: rng() });
  }));
  for (let i = manifest.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [manifest[i], manifest[j]] = [manifest[j], manifest[i]]; }
  // Weighted sampling without replacement. Both policies receive these exact orders.
  const pool = [...manifest]; const rushManifest: string[] = [];
  while (pool.length && rushManifest.length < 12) {
    const weights = pool.map(p => {
      const theme = THEMES[Math.floor((Number(p.skuId.slice(4)) - 61) / 9)];
      const event = theme === 'everyday' ? null : calendar[theme];
      return event?.enabled ? ({ 1: 6, 7: 4, 14: 2 }[event.days]) : 1;
    });
    let draw = rng() * weights.reduce((a, b) => a + b, 0); let index = 0;
    while (index < weights.length - 1 && (draw -= weights[index]) >= 0) index++;
    rushManifest.push(pool.splice(index, 1)[0].skuId);
  }
  return { layout, load: 'mixed', scenario: conditions.blockedAisle ? 'aisle_closure_crossing' : 'normal', seed,
    cartCount, conditions: { ...conditions, christmasNextWeek: false }, manifest, cargo, calendar, rushManifest };
}


export function seededLabWorkload(config: LabConfig, seed: number): LabConfig {
  // Pickup trials keep the exact SKU order and captured opening stock. Only the
  // policy's seeded decisions vary; regenerating SKUs could request absent goods.
  if (config.mode === 'pickup') return { ...config, seed };
  if (config.cargo && config.calendar) return cargoWorkload(config.layout, seed, config.conditions ?? { blockedAisle: false, machineCrossing: false, christmasNextWeek: false }, config.cargo, config.calendar, config.cartCount);
  return { ...config, seed };
}

export function pickupWorkload(layout: LabLayout, seed: number, conditions: LabConditions, order: Cargo, calendar: RushCalendar, cartCount = 3): LabConfig {
  const config = cargoWorkload(layout, seed, conditions, order, calendar, cartCount);
  const priority = (id: string) => {
    const theme = THEMES[Math.floor((Number(id.slice(4)) - 61) / 9)];
    const event = theme === 'everyday' ? undefined : calendar[theme];
    return event?.enabled ? ({ 1: 6, 7: 4, 14: 2 }[event.days]) : 1;
  };
  return { ...config, mode: 'pickup', rushManifest: config.manifest.map(p => p.skuId).sort((a, b) => priority(b) - priority(a)) };
}
