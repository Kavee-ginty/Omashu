import { useId, useRef, useState } from 'react';
import { Check, ChevronDown, Package, Search } from 'lucide-react';
import type { SKU } from '../types';

export function OrderProductPicker({ skus, available, value, line, disabled, onChange }: {
  skus: SKU[];
  available: Map<string, number>;
  value: string;
  line: number;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = skus.find(sku => sku.id === value);
  const matches = skus.filter(sku => `${sku.name} ${sku.id} ${sku.barcode ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="ops-order-product" onKeyDown={event => { if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
    <button ref={trigger} type="button" className="ops-product-selection" disabled={disabled} aria-label={`Choose product for line ${line}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <Package size={20}/><span><strong>{selected?.name ?? 'Select product'}</strong>{selected && <><small>{selected.id}</small><small>{available.get(selected.id) ?? 0} available</small></>}</span><ChevronDown size={18}/>
    </button>
    {open && <div id={id} className="ops-product-options">
      <label className="ops-product-search"><Search size={18}/><input autoFocus aria-label={`Search products for line ${line}`} placeholder="Name, product ID or barcode" value={query} onChange={event => setQuery(event.target.value)}/></label>
      <ul aria-label={`Products for line ${line}`}>{matches.map(sku => <li key={sku.id}><button type="button" disabled={disabled || !(available.get(sku.id) ?? 0)} aria-label={`Select ${sku.name}, ${sku.id}`} aria-pressed={value === sku.id} onClick={() => { onChange(sku.id); setOpen(false); setQuery(''); trigger.current?.focus(); }}>
        <span><strong>{sku.name}</strong><small>{sku.id}</small></span><span>{available.get(sku.id) ?? 0} available</span>{value === sku.id && <Check size={16}/>}</button></li>)}</ul>
      {!matches.length && <p className="p-3 text-sm">No matching products.</p>}
    </div>}
  </div>;
}
