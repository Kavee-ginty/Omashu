import { Trash2 } from 'lucide-react';
import type { RackBin, SizeEnvelope, StockRecord, WarehouseLayout } from '../types';
import { configureShelves, physicalRackId, rackShelves } from '../modules/layout/shelves';
import { commonShelfValue, updateWholeRack } from './rackSettingsModel';

const sizes: SizeEnvelope[] = ['XXS','XS','S','M','L','XL','XXL'];

export function RackSettings({ layout, selected, stock, onEdit, onDelete }: {
  layout: WarehouseLayout; selected: RackBin; stock: StockRecord[];
  onEdit: (edit: (layout: WarehouseLayout) => WarehouseLayout) => boolean; onDelete: () => void;
}) {
  const shelves = rackShelves(layout, selected);
  const rack = physicalRackId(selected);
  const effort = commonShelfValue(shelves.map(bin => bin.handlingSeconds ?? 0));
  const status = commonShelfValue(shelves.map(bin => bin.status));
  const size = commonShelfValue(shelves.map(bin => bin.maxEnvelope));
  const capacity = shelves.reduce((sum, bin) => sum + bin.maxCapacityUnits, 0);
  return <div className="ops-rack-settings">
    <label>Number of shelves<input aria-label="Number of shelves" type="number" min={shelves.length} max={12} defaultValue={shelves.length} key={`${rack}-shelves-${shelves.length}`} onBlur={event => {const count = Number(event.currentTarget.value);if (!onEdit(current => {const next = configureShelves(current, selected.id, count, stock);return effort === undefined ? next : updateWholeRack(next, selected.id, {handlingSeconds:effort}, stock);})) event.currentTarget.value = String(shelves.length);}}/></label>
    <label>Shelf service effort (seconds)<input aria-label="Shelf service effort (seconds)" type="number" min={0} max={300} defaultValue={effort ?? ''} placeholder={effort === undefined ? 'Varies across shelves' : undefined} key={`${rack}-effort-${effort}`} onBlur={event => {
      const value = event.currentTarget.value === '' ? NaN : Number(event.currentTarget.value);
      if (!onEdit(current => updateWholeRack(current, selected.id, {handlingSeconds:value}, stock))) event.currentTarget.value = effort === undefined ? '' : String(effort);
    }}/></label>
    <label>Shelf status<select aria-label="Shelf status" value={status ?? ''} onChange={event => {const next = event.target.value as RackBin['status'];onEdit(current => updateWholeRack(current, selected.id, {status:next}, stock));}}>{!status && <option value="" disabled>Varies across shelves</option>}<option value="OPEN">Open</option><option value="RESTRICTED">Restricted</option></select></label>
    <fieldset><legend>Largest item that fits</legend><div className="ops-rack-sizes">{sizes.map(value => <button key={value} type="button" aria-pressed={size === value} onClick={() => onEdit(current => updateWholeRack(current, selected.id, {maxEnvelope:value}, stock))}>{value}</button>)}</div>{!size && <small>Varies across shelves</small>}</fieldset>
    <label>Rack capacity (total quantity)<input aria-label="Rack capacity (total quantity)" type="number" min={shelves.length} defaultValue={capacity} key={`${rack}-capacity-${capacity}`} onBlur={event => {const value = Number(event.currentTarget.value);if (!onEdit(current => updateWholeRack(current, selected.id, {}, stock, value))) event.currentTarget.value = String(capacity);}}/><small>Uses received quantity, not weight or volume.</small></label>
    <button type="button" className="ops-secondary ops-delete-rack" onClick={onDelete}><Trash2 size={18}/>Delete rack</button>
  </div>;
}
