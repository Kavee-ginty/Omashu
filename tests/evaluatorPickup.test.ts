import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { balancedCargo, cargoWorkload, defaultCalendar, pickupWorkload, seededLabWorkload, warehouseSetupChanged } from '../src/data/seasonalCargo';
import { CargoBuilder } from '../src/components/evaluator/CargoBuilder';
import { newLabRun } from '../src/data/labRunHistory';
import { runSettings } from '../src/components/evaluator/LabRunHistory';
import type { LabSession } from '../src/api/evaluatorLab';

const conditions = { blockedAisle: true, blockedAisles: ['A2', 'A8'], machineCrossing: true, christmasNextWeek: false };
const pickup = () => pickupWorkload('wide-aisles', 42, conditions, balancedCargo(), defaultCalendar(), 2);
describe('Pickup setup', () => {
  it('orders every configured carton, keeps shared conditions, and prioritises the enabled rush', () => {
    const config = pickup();
    expect(config.mode).toBe('pickup');
    expect(config.manifest).toHaveLength(36);
    expect([...config.rushManifest!].sort()).toEqual(config.manifest.map(p => p.skuId).sort());
    expect(config.rushManifest!.slice(0, 12).every(id => Number(id.slice(4)) >= 70 && Number(id.slice(4)) <= 78)).toBe(true);
    expect(config.conditions).toEqual(conditions);
    expect(config.cartCount).toBe(2);
    expect(pickup()).toEqual(config);
  });
  it('keeps the exact order for benchmark seeds instead of requesting absent stock', () => {
    const config = pickup();
    const next = seededLabWorkload(config, 101);
    expect(next).toEqual({ ...config, seed: 101 });
    expect(warehouseSetupChanged(cargoWorkload('wide-aisles', 42, conditions, balancedCargo(), defaultCalendar(), 2), config)).toBe(true);
    const changed = balancedCargo(); changed.everyday.small++;
    expect(warehouseSetupChanged(config, pickupWorkload('wide-aisles', 42, conditions, changed, defaultCalendar(), 2))).toBe(false);
  });
  it('reuses the compact quantity editor with pickup copy', () => {
    const html = renderToStaticMarkup(createElement(CargoBuilder, {cargo: balancedCargo(), calendar: defaultCalendar(), onCargo: () => {}, onCalendar: () => {}, disabled: false, pickup: true}));
    expect(html).toContain('Pickup order'); expect(html).toContain('in this order');
    expect(html).not.toContain('Lorry cargo');
    expect((html.match(/type="number"/g) ?? [])).toHaveLength(9);
  });
  it('saves pickup settings as a retrieval benchmark, with mode visible in history', () => {
    const record = newLabRun({id: 'pickup', state: { config: pickup(), stock: [], weights: {}, stats: {}, tick: 0 }} as unknown as LabSession, 'pick', 'run', '2026-12-12T00:00:00Z');
    expect(record.experiment).toBe('baseline'); expect(record.kind).toBe('pick');
    expect(runSettings(record)).toContain('Pickup'); expect(runSettings(record)).toContain('A2, A8');
  });
});
