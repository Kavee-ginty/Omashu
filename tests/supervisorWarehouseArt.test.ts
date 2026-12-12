import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createDefaultLayout } from '../src/data/defaultWarehouse';
import { WarehousePlan } from '../src/components/WarehousePlan';
import type { StockRecord } from '../src/types';

it('draws one physical rack for multiple shelves and stocks it only from confirmed positive inventory', () => {
  const layout = createDefaultLayout();
  const first = layout.bins[0];
  layout.bins[0] = { ...first, rackId: 'RACK-TEST', shelfNumber: 1 };
  layout.bins.push({ ...first, id: 'RACK-TEST-S2', rackId: 'RACK-TEST', shelfNumber: 2 });
  const stock: StockRecord[] = [
    { skuId: 'SKU-A', binId: first.id, quantity: 3, confirmed: true },
    { skuId: 'SKU-B', binId: 'RACK-TEST-S2', quantity: 4, confirmed: true },
    { skuId: 'SKU-C', binId: layout.bins[1].id, quantity: 5, confirmed: false },
    { skuId: 'SKU-D', binId: layout.bins[2].id, quantity: 0, confirmed: true },
    { skuId: 'SKU-E', binId: 'REMOVED-BIN', quantity: 9, confirmed: true },
  ];
  const html = renderToStaticMarkup(createElement(WarehousePlan, { layout, stock, appearance: 'evaluator' }));
  expect(html.match(/rack-stocked\.svg/g)).toHaveLength(1);
  expect(html.match(/rack-empty\.svg/g)).toHaveLength(17);
  expect(html).toContain('7 stored units');
  expect(html).not.toContain('5 stored units');
});

it('keeps the operational graph, closure indication and aisle inspection semantics with evaluator artwork', () => {
  const layout = createDefaultLayout();
  layout.segments[0].status = 'CLOSED';
  const html = renderToStaticMarkup(createElement(WarehousePlan, {
    layout, appearance: 'evaluator', selectedAisle: 'A1', onSelectAisle: () => {},
  }));
  expect(html).toContain('viewBox="0 0 800 480"');
  expect(html).toContain('floor-concrete.svg');
  expect(html).toContain('M140 90L140 380');
  expect(html.match(/blocked-barrier\.svg/g)).toHaveLength(1);
  expect(html).toContain('aria-label="Inspect Aisle 1" aria-pressed="true" data-closed="true"');
  expect(html).not.toContain('warehouse-shell.svg');
  const worker = renderToStaticMarkup(createElement(WarehousePlan, { layout }));
  expect(worker).not.toContain('/assets/evaluator/');
});
