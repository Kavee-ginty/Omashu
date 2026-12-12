import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { balancedCargo, cargoTotal, cargoWorkload, defaultCalendar, deliverySetupChanged, emptyCargo, rushCargo, warehouseSetupChanged, THEMES, SIZES } from '../src/data/seasonalCargo';
import { CargoBuilder } from '../src/components/evaluator/CargoBuilder';

const conditions = { blockedAisle: false, machineCrossing: false, christmasNextWeek: false };
describe('Cargo and seasonal rush inputs', () => {
  it('keeps cargo and calendar edits out of map reconfiguration until a delivery action', () => {
    const current = cargoWorkload('compact', 42, conditions, balancedCargo(), defaultCalendar());
    const cargo = balancedCargo(); cargo.christmas.small = 17;
    const next = cargoWorkload('compact', 42, conditions, cargo, defaultCalendar());
    expect(warehouseSetupChanged(current, next)).toBe(false);
    expect(deliverySetupChanged(current, next)).toBe(true);
    const calendar = defaultCalendar(); calendar.christmas.days = 1;
    const event = cargoWorkload('compact', 42, conditions, cargo, calendar);
    expect(warehouseSetupChanged(current, event)).toBe(false);
    expect(deliverySetupChanged(current, event)).toBe(true);
    expect(warehouseSetupChanged(current, { ...event, layout: 'wide-aisles' })).toBe(true);
    expect(deliverySetupChanged(current, structuredClone(current))).toBe(false);
  });
  it('builds the 72-carton rush preset for enabled themes without changing the calendar', () => {
    const calendar = defaultCalendar(); const saved = JSON.stringify(calendar);
    const cargo = rushCargo(calendar);
    expect(cargoTotal(cargo)).toBe(72); expect(cargo.christmas).toEqual({small:18,standard:6,bulky:0}); expect(cargo.new_year.small).toBe(0);
    expect(JSON.stringify(calendar)).toBe(saved);
    calendar.new_year.enabled = true;
    const both = rushCargo(calendar); expect(both.christmas.small).toBe(9); expect(both.new_year.standard).toBe(3); expect(cargoTotal(both)).toBe(72);
    calendar.christmas.enabled = false;
    expect(rushCargo(calendar).new_year.small).toBe(18);
  });
  it('preserves exact quantities across all nine size/theme combinations', () => {
    const cargo = balancedCargo(); const w = cargoWorkload('compact', 42, conditions, cargo, defaultCalendar());
    expect(w.manifest).toHaveLength(cargoTotal(cargo));
    THEMES.forEach((t, ti) => SIZES.forEach((s, si) => expect(w.manifest.filter(p => Math.floor((Number(p.skuId.slice(4)) - 61) / 3) === ti * 3 + si)).toHaveLength(cargo[t][s])));
    expect(w).toEqual(cargoWorkload('compact', 42, conditions, cargo, defaultCalendar()));
    expect(w.manifest).not.toEqual(cargoWorkload('compact', 43, conditions, cargo, defaultCalendar()).manifest);
  });
  it('calendar changes keep cargo identical and sample only available units', () => {
    const calendar = defaultCalendar(); const a = cargoWorkload('compact', 42, conditions, balancedCargo(), calendar);
    calendar.christmas.enabled = false; calendar.new_year.enabled = true; calendar.new_year.days = 1;
    const b = cargoWorkload('compact', 42, conditions, balancedCargo(), calendar);
    expect(a.manifest).toEqual(b.manifest); expect(a.rushManifest).not.toEqual(b.rushManifest);
    const stock = new Map<string, number>();
    b.manifest.forEach(p => stock.set(p.skuId, (stock.get(p.skuId) ?? 0) + 1));
    b.rushManifest!.forEach(s => { expect(stock.get(s)).toBeGreaterThan(0); stock.set(s, stock.get(s)! - 1); });
    expect(b.rushManifest).toHaveLength(12);
  });
  it('supports empty and maximum-size builder states without inventing orders', () => {
    const cargo = emptyCargo(); expect(cargoWorkload('compact', 1, conditions, cargo, defaultCalendar()).rushManifest).toEqual([]);
    cargo.christmas.bulky = 120;
    const w = cargoWorkload('compact', 1, conditions, cargo, defaultCalendar()); expect(w.manifest).toHaveLength(120); expect(w.rushManifest).toHaveLength(12);
  });
  it('renders nine accessible quantities, independent event timing and explicit missing-cargo action', () => {
    const html = renderToStaticMarkup(createElement(CargoBuilder, { cargo: emptyCargo(), calendar: defaultCalendar(), onCargo: () => {}, onCalendar: () => {}, disabled: true }));
    expect((html.match(/type="number"/g) ?? []).length).toBe(9);
    expect(html).toContain('Christmas items, bulky packages'); expect(html).toContain('New Year rush timing');
    expect(html).toContain('Package sizes'); expect(html).toContain('Everyday'); expect(html).toContain(' items');
    expect(html).toContain('Lorry cargo actions'); expect(html).toContain('Autofill'); expect(html).toContain('>Clear<');
    expect(html).not.toContain('>Theme<'); expect(html).not.toContain('Balanced delivery'); expect(html).not.toContain('Clear quantities');
    expect(html).toContain('Add sample mix'); expect(html).toContain('disabled'); expect(html).toContain('0/120');
  });
});


it('includes cart count and exact blocked sites in warehouse geometry changes', () => {
  const conditions={blockedAisle:true,blockedAisles:['A1','A3'],machineCrossing:false,christmasNextWeek:false};
  const current=cargoWorkload('compact',42,conditions,balancedCargo(),defaultCalendar(),2);
  expect(current.cartCount).toBe(2);expect(current.conditions?.blockedAisles).toEqual(['A1','A3']);
  expect(warehouseSetupChanged(current,{...current,cartCount:1})).toBe(true);
  expect(warehouseSetupChanged(current,{...current,conditions:{...conditions,blockedAisles:['A2']}})).toBe(true);
});
