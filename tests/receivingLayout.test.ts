import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { InventoryView } from '../src/components/InventoryView';
import { inventoryApi } from '../src/api/inventory';
import type { SortCart } from '../src/types';

it('separates scan controls, active lanes and collapsed completed-cart history', () => {
  const cart=(id:string, status:SortCart['status'], cartNumber:number):SortCart=>({
    id,status,cartNumber,manifestId:'MAN-TEST',zoneId:'Z1',totalUnits:2,
    items:[{id:'I-'+id,skuId:'COTTON-01',skuName:'Cotton T-shirt',quantity:2,targetBinId:'A1-B01',scannedAt:'2026-12-11T00:00:00Z'}],
  });
  const html=renderToStaticMarkup(createElement(InventoryView,{
    page:'receiving',skus:[],stock:[],actions:inventoryApi,onSkuCreated:()=>{},onStockSaved:()=>{},
    activeManifest:{id:'MAN-TEST',label:'Morning delivery',status:'OPEN',cartCapacity:10,createdAt:'2026-12-11T00:00:00Z'},
    sortCarts:[cart('loading','FILLING',4),cart('queued','READY',3),cart('assigned','DISPATCHED',2),cart('done','COMPLETED',1)],
  }));
  expect(html).toContain('ops-receiving-rail');
  expect(html).toContain('aria-label="Collection lanes"');
  expect(html).toContain('Send goods from Lane Z1');
  expect(html).toContain('Waiting for worker');
  expect(html).toContain('Assigned to worker');
  expect(html.match(/Trip capacity:/g)).toHaveLength(1);
  expect(html).not.toContain('inventory-putaway.png');
  expect(html).not.toContain('Where it goes');
  expect(html).not.toContain('Latest scan');
  const history=html.slice(html.indexOf('<details class="ops-receiving-history'));
  expect(history).toContain('1 completed cart');
  expect(history).toContain('Cart #1');
  expect(history).not.toContain('Waiting for worker');
  expect(history).not.toContain('Assigned to worker');
  expect(history).not.toMatch(/<details[^>]*\bopen(?:[ >])/);
});
