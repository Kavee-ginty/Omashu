import type { SKU, StockRecord } from '../types';

export interface InventoryViewProps {
  skus: SKU[];
  stock: StockRecord[];
}

export function InventoryView({ skus, stock }: InventoryViewProps) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-800">Inventory & Audit (W2 Stub)</h2>
      <p className="mt-1 text-xs text-slate-500">
        Loaded {skus.length} synthetic SKUs across {stock.length} stock records.
      </p>
      <div className="mt-4 max-h-80 overflow-y-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 text-slate-500">
            <tr>
              <th className="py-2">SKU</th>
              <th className="py-2">Bin</th>
              <th className="py-2">Qty</th>
              <th className="py-2">Confirmed</th>
            </tr>
          </thead>
          <tbody>
            {stock.slice(0, 15).map((rec) => (
              <tr key={`${rec.skuId}-${rec.binId}`} className="border-b border-slate-100">
                <td className="py-2 font-medium">{rec.skuId}</td>
                <td className="py-2">{rec.binId}</td>
                <td className="py-2">{rec.quantity}</td>
                <td className="py-2">{rec.confirmed ? 'Yes' : 'Pending'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
