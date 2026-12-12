import type { LabBlockSite } from '../../api/evaluatorLab';
import { MAX_BLOCKED_AISLES } from '../../data/evaluatorWorkloads';

export function BlockControls({ sites, selected, disabled, onToggle }: {
  sites: LabBlockSite[]; selected: string[]; disabled: boolean; onToggle: (id: string) => void;
}) {
  return <fieldset className="lab-block-controls" disabled={disabled}>
    <legend>Block aisles <span>{selected.length}/{MAX_BLOCKED_AISLES}</span></legend>
    <div className="lab-block-options">{sites.map(site => <label key={site.id} className={`lab-block-option ${selected.includes(site.id) ? 'is-blocked' : ''}`}>
      <input type="checkbox" checked={selected.includes(site.id)} disabled={!selected.includes(site.id) && selected.length >= MAX_BLOCKED_AISLES}
        onChange={() => onToggle(site.id)} aria-label={`Block ${site.label}`} />
      <span><strong>{site.label}</strong><small>{site.location}</small></span>
    </label>)}</div>
  </fieldset>;
}
