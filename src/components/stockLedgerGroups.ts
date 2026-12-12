import type { SKU, StockRecord } from '../types';

export function groupStockLedger(stock: StockRecord[], skus: SKU[], query: string, location: (id: string) => string) {
  const catalog = new Map(skus.map(sku => [sku.id, sku]));
  const needle = query.trim().toLowerCase();
  const groups = new Map<string, { skuId: string; name: string; barcode?: string; quantity: number; rows: StockRecord[] }>();
  for (const row of stock) {
    const sku = catalog.get(row.skuId);
    if (![row.skuId, sku?.name, sku?.barcode, row.binId, location(row.binId)].some(value => value?.toLowerCase().includes(needle))) continue;
    const group = groups.get(row.skuId) ?? {skuId: row.skuId, name: sku?.name ?? row.skuId, barcode: sku?.barcode, quantity: 0, rows: []};
    group.quantity += row.quantity;
    group.rows.push(row);
    groups.set(row.skuId, group);
  }
  return [...groups.values()];
}
