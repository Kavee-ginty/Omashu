import { useId, useState } from 'react';
import { ChevronDown, ClipboardCheck, Package, Search, X } from 'lucide-react';
import type { SKU, StockRecord } from '../types';
import { groupStockLedger } from './stockLedgerGroups';

export function StockLedger({ stock, skus, location, pending, onCount }: {
  stock: StockRecord[]; skus: SKU[]; location: (id: string) => string; pending: boolean; onCount: () => void;
}) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const id = useId();
  const groups = groupStockLedger(stock, skus, query, location);
  return <section className="ops-stock-ledger ops-card">
    <header className="ops-ledger-heading"><h2>Stock ledger <span>({groups.length} products)</span></h2><button type="button" className="ops-secondary" disabled={!stock.length || pending} onClick={onCount}><ClipboardCheck size={18}/>Count stock</button></header>
    <label className="ops-stock-search"><Search size={20}/><input aria-label="Find by item, barcode or bin" placeholder="Find by item, barcode or bin" value={query} onChange={event => setQuery(event.target.value)}/>{query && <button type="button" aria-label="Clear stock search" onClick={() => setQuery('')}><X size={18}/></button>}</label>
    <div className="ops-stock-records" role="region" aria-label="Stock records" tabIndex={0}>
      <div className="ops-stock-columns"><span>Product</span><span>{query.trim() ? 'Matching quantity' : 'Total quantity'}</span></div>
      {groups.map((group, index) => {
        const open = expanded.has(group.skuId);
        const target = `${id}-${index}`;
        return <article className="ops-stock-product" key={group.skuId}>
          <button type="button" className="ops-stock-product-toggle" aria-label={`Shelf quantities for ${group.name}, ${group.skuId}`} aria-expanded={open} aria-controls={target} onClick={() => {
            setExpanded(current => {const next = new Set(current);if(next.has(group.skuId))next.delete(group.skuId);else next.add(group.skuId);return next;});
          }}>
            <Package size={20}/><span><strong>{group.name}</strong><small>{group.skuId} · {group.rows.length} {group.rows.length === 1 ? 'location' : 'locations'}</small></span><b>{group.quantity}</b><ChevronDown size={18}/>
          </button>
          <ul id={target} hidden={!open}>{group.rows.map(row => <li key={`${row.skuId}:${row.binId}`}><span>{location(row.binId)}</span><b>{row.quantity}</b></li>)}</ul>
        </article>;
      })}
      {!groups.length && <p className="ops-stock-no-results">No stock records found.</p>}
    </div>
  </section>;
}

