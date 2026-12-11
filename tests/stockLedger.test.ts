import { expect, it } from 'vitest';
import { createSyntheticSKUs } from '../src/data/defaultWarehouse';
import { groupStockLedger } from '../src/components/stockLedgerGroups';

const skus = createSyntheticSKUs(2, 42).map((sku, index) => ({...sku, id: `P-${index}`, name: 'Cotton shirt', barcode: `BAR-${index}`}));
const stock = [
  {skuId:'P-0',binId:'B1',quantity:4,confirmed:true},
  {skuId:'P-0',binId:'B2',quantity:6,confirmed:true},
  {skuId:'P-1',binId:'B1',quantity:3,confirmed:true},
];
const location = (id: string) => id === 'B1' ? 'Aisle 1 · Rack 1 · Shelf 1' : 'Aisle 2 · Rack 1 · Shelf 2';

it('groups by exact product ID and sums shelf quantities without changing stock records', () => {
  const before = structuredClone(stock);
  const groups = groupStockLedger(stock, skus, '', location);
  expect(groups.map(group => [group.skuId, group.quantity, group.rows.length])).toEqual([['P-0',10,2],['P-1',3,1]]);
  expect(stock).toEqual(before);
});

it('filters product names, IDs, barcodes and shelf locations while keeping matching totals accurate', () => {
  expect(groupStockLedger(stock, skus, 'cotton', location)).toHaveLength(2);
  expect(groupStockLedger(stock, skus, ' p-1 ', location).map(group => group.quantity)).toEqual([3]);
  expect(groupStockLedger(stock, skus, 'BAR-0', location).map(group => group.quantity)).toEqual([10]);
  expect(groupStockLedger(stock, skus, 'B2', location).map(group => [group.quantity,group.rows.length])).toEqual([[6,1]]);
  expect(groupStockLedger(stock, skus, 'shelf 2', location).map(group => group.quantity)).toEqual([6]);
  expect(groupStockLedger(stock, skus, 'missing', location)).toEqual([]);
});
