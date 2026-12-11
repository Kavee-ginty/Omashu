import { expect, it } from 'vitest';
import { createDefaultLayout } from '../src/data/defaultWarehouse';
import { configureShelves, physicalRackId, rackShelves } from '../src/modules/layout/shelves';
import { commonShelfValue, updateWholeRack } from '../src/components/rackSettingsModel';

function fixture() {
  const base = createDefaultLayout();
  const id = base.bins[0].id;
  const layout = configureShelves(base, id, 3);
  const selected = layout.bins.find(bin => bin.id === id)!;
  return {layout,id,selected,shelves:rackShelves(layout, selected)};
}

it('applies editable rack settings to all shelves while preserving hidden rules and other racks', () => {
  const {layout,id,selected,shelves} = fixture();
  expect(commonShelfValue(shelves.map(bin => bin.handlingSeconds))).toBeUndefined();
  const next = updateWholeRack(layout,id,{handlingSeconds:7,status:'RESTRICTED',maxEnvelope:'S'},[]);
  expect(rackShelves(next,selected).every(bin => bin.handlingSeconds === 7 && bin.status === 'RESTRICTED' && bin.maxEnvelope === 'S')).toBe(true);
  for (const old of layout.bins) {
    const changed = next.bins.find(bin => bin.id === old.id)!;
    if (physicalRackId(old) !== physicalRackId(selected)) expect(changed).toEqual(old);
    else {
      expect(changed.allowedHandlingUnits).toEqual(old.allowedHandlingUnits);
      expect(changed.zoneId).toBe(old.zoneId);
      expect(changed.maxCapacityUnits).toBe(old.maxCapacityUnits);
    }
  }
  expect(layout.bins.find(bin => bin.id === id)?.status).toBe('OPEN');
});

it('distributes the exact rack total without losing shelf IDs or reducing below existing stock', () => {
  const {layout,id,selected,shelves} = fixture();
  const stock = [{skuId:'PRODUCT',binId:shelves[0].id,quantity:40,confirmed:true}];
  const next = updateWholeRack(layout,id,{},stock,47);
  const changed = rackShelves(next,selected);
  expect(changed.map(bin => bin.id)).toEqual(shelves.map(bin => bin.id));
  expect(changed.reduce((sum,bin) => sum + bin.maxCapacityUnits,0)).toBe(47);
  expect(changed[0].maxCapacityUnits).toBeGreaterThanOrEqual(40);
  expect(changed.every(bin => bin.maxCapacityUnits >= 1)).toBe(true);
  expect(() => updateWholeRack(layout,id,{},stock,41)).toThrow('current stock');
  expect(() => updateWholeRack(layout,id,{handlingSeconds:NaN},stock)).toThrow('service effort');
});
