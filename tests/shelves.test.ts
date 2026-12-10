import { describe, it, expect } from 'vitest';
import { createDefaultLayout, createInitialWeights, createSyntheticSKUs } from '../src/data/defaultWarehouse';
import { configureShelves, reconcileShelves, locationLabel, rackShelves } from '../src/modules/layout/shelves';
import { runBenchmarkSuite } from '../src/modules/evaluation/runner';
import { moveRack } from '../src/modules/layout/editor';
import { recommendPlacement } from '../src/modules/storage';
import { runSimulation } from '../src/modules/routing/simulator';

describe('shelf locations', () => {
  it('preserves occupied IDs, quantities, rack capacity and numbering during explicit setup', () => {
    let layout = createDefaultLayout(); const first = layout.bins[0];
    const stock = [{skuId: 'SKU', binId: first.id, quantity: 65, confirmed: true}];
    const original = layout.bins.map(bin => ({...bin}));
    for (const bin of original) layout = configureShelves(layout, bin.id, 3, stock);
    expect(layout.bins.length).toBe(original.length * 3);
    for (const bin of original) {
      const shelves = rackShelves(layout, bin);
      expect(shelves.map(row => row.shelfNumber)).toEqual([1,2,3]);
      expect(shelves.reduce((sum, row) => sum + row.maxCapacityUnits, 0)).toBe(bin.maxCapacityUnits);
    }
    expect(layout.bins.find(bin => bin.id === first.id)!.maxCapacityUnits).toBeGreaterThanOrEqual(65);
    expect(new Set(layout.bins.filter(bin => bin.aisleId === 'A1').map(bin => bin.rackNumber)).size).toBe(3);
    expect(locationLabel(layout, first.id)).toBe('Aisle 1 · Rack 1 · Shelf 1');
    expect(stock[0].quantity).toBe(65);
  });
  it('moves shelves together and prevents removing existing shelf identities', () => {
    const base = createDefaultLayout(); const first = base.bins[0];
    const layout = configureShelves(base, first.id, 3);
    expect(() => configureShelves(layout, first.id, 2)).toThrow();
    expect(rackShelves(moveRack(layout, first.id, 96, 144), first).every(bin => bin.x === 96 && bin.y === 144)).toBe(true);
  });
  it('scores shelf handling after hard fit, capacity and handling-unit checks', () => {
    const base = createDefaultLayout(); const first = {...base.bins[0], maxEnvelope:'XXL' as const};
    const layout = configureShelves({...base,bins:[first]}, first.id, 3);
    const sku = {...createSyntheticSKUs(1,42)[0], handlingUnit:'item' as const, sizeEnvelope:'S' as const};
    const weights = createInitialWeights([sku]);
    const result = recommendPlacement(sku, layout.bins, weights, {layout, epsilon:0});
    expect(result.recommendation?.binId).toBe(first.id+'.S2');
    expect(result.recommendation?.components.shelfHandlingPenalty).toBeGreaterThan(0);
    const full = recommendPlacement(sku, layout.bins, weights, {layout, epsilon:0, stock:[{skuId:sku.id,binId:first.id+'.S2',quantity:40,confirmed:true}]});
    expect(full.recommendation?.binId).not.toBe(first.id+'.S2');
    const pallet = recommendPlacement({...sku,handlingUnit:'pallet'},layout.bins,weights,{layout,epsilon:0});
    expect(pallet.recommendation?.binId).toBe(first.id);
    expect(pallet.rejected.some(row => row.trace.ruleChecksFailed.includes('SHELF_HANDLING_ALLOWED'))).toBe(true);
  });
  it('runs shelf layouts deterministically with real service costs', () => {
    let layout=createDefaultLayout(); for(const bin of [...layout.bins]) layout=configureShelves(layout,bin.id,3);
    const options={seed:42, policy:'coupled_omashu' as const, workerCount:4, machineCount:1, orderCount:10};
    const a=runSimulation(layout,options);const b=runSimulation(layout,options);
    expect(a).toEqual(b);
  });
  it('runs the actual multi-shelf benchmark suite within the browser budget', () => {
    let layout=createDefaultLayout();for(const bin of [...layout.bins]) layout=configureShelves(layout,bin.id,3);
    const result=runBenchmarkSuite(layout);
    expect(result.durationMs).toBeLessThan(5000);
    expect(result.seedRuns.length).toBeGreaterThan(0);
  });

  it('reconciles full legacy racks without inventing space or moving stock', () => {
    const layout=createDefaultLayout(), bin=layout.bins[0];
    const next=reconcileShelves(layout,[{skuId:'FULL',binId:bin.id,quantity:bin.maxCapacityUnits,confirmed:true}]);
    expect(rackShelves(next,bin).length).toBe(1);
    expect(next.bins.find(row=>row.id===bin.id)?.shelfNumber).toBe(1);
    expect(next.bins.reduce((sum,row)=>sum+row.maxCapacityUnits,0)).toBe(layout.bins.reduce((sum,row)=>sum+row.maxCapacityUnits,0));
  });

});
