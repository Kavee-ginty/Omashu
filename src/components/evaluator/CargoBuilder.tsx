import { THEMES, SIZES, themeLabel, balancedCargo, emptyCargo, cargoTotal, type Cargo, type RushCalendar } from '../../data/seasonalCargo';

export function CargoBuilder({ cargo, calendar, onCargo, onCalendar, disabled, pickup = false }: {
  cargo: Cargo; calendar: RushCalendar; onCargo: (c: Cargo) => void; onCalendar: (c: RushCalendar) => void; disabled: boolean; pickup?: boolean;
}) {
  const total = cargoTotal(cargo);
  return <>
    <fieldset className="lab-cargo-builder" aria-labelledby="lab-cargo-title" disabled={disabled}>
      <div className="lab-cargo-header"><h3 id="lab-cargo-title">{pickup ? 'Pickup order' : 'Lorry cargo'}</h3>
        <span className="lab-cargo-count" aria-label={`${total}/120 cartons`}><strong>{total}</strong><span>/120 cartons</span></span>
      </div>
      <table><thead><tr className="lab-cargo-size-heading"><th rowSpan={2} scope="col" aria-label="Item categories" /><th colSpan={3} scope="colgroup">Package sizes</th></tr>
        <tr>{SIZES.map(s => <th key={s} scope="col">{s === 'standard' ? 'Standard' : s === 'small' ? 'Small' : 'Bulky'}</th>)}</tr></thead>
        <tbody>{THEMES.map(t => <tr key={t} className={`lab-cargo-row lab-cargo-row-${t}`}><th scope="row"><span>{themeLabel[t]}<span className="lab-cargo-item-word"> items</span></span></th>{SIZES.map(s => <td key={s}>
          <input aria-label={`${themeLabel[t]} items, ${s} packages`} type="number" min="0" max={120 - total + cargo[t][s]} step="1" value={cargo[t][s]}
            onChange={e => { const n = Math.max(0, Math.min(120 - total + cargo[t][s], Math.floor(Number(e.target.value) || 0))); onCargo({ ...cargo, [t]: { ...cargo[t], [s]: n } }); }} />
        </td>)}</tr>)}</tbody>
        <tfoot><tr><th scope="row">Totals</th>{SIZES.map(s => <td key={s}>{THEMES.reduce((n, t) => n + cargo[t][s], 0)}</td>)}</tr></tfoot>
      </table>
      <div className="lab-cargo-actions" role="group" aria-label={pickup ? 'Pickup order actions' : 'Lorry cargo actions'}><button onClick={() => onCargo(balancedCargo())}>Autofill</button><button onClick={() => onCargo(emptyCargo())}>Clear</button></div>
      {total === 0 && <p role="status">Add at least one carton to start.</p>}
    </fieldset>
    <fieldset disabled={disabled} className="lab-rush-calendar"><legend>Upcoming rushes</legend>
      {(['christmas', 'new_year'] as const).map(t => {
        const count = SIZES.reduce((n, s) => n + cargo[t][s], 0);
        return <div className="lab-rush-event" key={t}><label className="lab-check"><input type="checkbox" checked={calendar[t].enabled} onChange={e => onCalendar({ ...calendar, [t]: { ...calendar[t], enabled: e.target.checked } })} />{themeLabel[t]}</label>
          <select aria-label={`${themeLabel[t]} rush timing`} value={calendar[t].days} disabled={!calendar[t].enabled} onChange={e => onCalendar({ ...calendar, [t]: { ...calendar[t], days: Number(e.target.value) as 1 | 7 | 14 } })}>
            <option value="1">Tomorrow</option><option value="7">In 7 days</option><option value="14">In 14 days</option></select>
          {calendar[t].enabled && <p>{count ? `${count} matching ${count === 1 ? 'carton' : 'cartons'} in this ${pickup ? 'order' : 'delivery'}` : `No matching ${pickup ? 'items in this order.' : 'cargo in this delivery.'}`}
            {!count && <button disabled={total > 114} onClick={() => onCargo({ ...cargo, [t]: { small: 3, standard: 2, bulky: 1 } })}>Add sample mix</button>}</p>}
        </div>;
      })}
    </fieldset>
  </>;
}
