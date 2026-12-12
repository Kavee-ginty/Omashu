import { useState } from 'react';
import { Archive, Box, ClipboardList, History, ListChecks, LayoutDashboard, LogOut, Map, Menu, PencilRuler, ScanBarcode, Users, X } from 'lucide-react';

const workerLinks = [
  { id: 'job', label: 'My task', icon: Box },
  { id: 'queue', label: 'Up next', icon: ClipboardList },
  { id: 'history', label: 'History', icon: History },
] as const;

const supervisorLinks = [
  { id: 'receiving', label: 'Receiving', icon: ScanBarcode, group: 'Operations' },
  { id: 'stock', label: 'Stock', icon: Archive, group: 'Operations' },
  { id: 'orders', label: 'Pick up', icon: ClipboardList, group: 'Operations' },
  { id: 'map', label: 'Floor map', icon: Map, group: 'Oversight' },
  { id: 'attention', label: 'Alerts & approvals', icon: ListChecks, group: 'Oversight' },
  { id: 'team', label: 'Workers', icon: Users, group: 'Oversight' },
  { id: 'layout', label: 'Floor layout', icon: PencilRuler, group: 'Setup' },
] as const;

export type WorkerPage = typeof workerLinks[number]['id'];
export type SupervisorPage = typeof supervisorLinks[number]['id'];

export function DailyNavigation({ role, page, attentionCount, onSelect, onSignOut }: {
  role: 'worker' | 'supervisor';
  page: WorkerPage | SupervisorPage;
  attentionCount: number;
  onSelect: (page: WorkerPage | SupervisorPage) => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const links = role === 'worker' ? workerLinks : supervisorLinks;
  return <aside className="ops-sidebar" onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
    <div className="ops-brand">
      <img className="ops-brand-symbol" src="/logos/omashu-symbol-white-transparent.png" alt="" />
      <img className="ops-brand-wordmark" src="/logos/omashu-wordmark-white-transparent.png" alt="Omashu" />
      <button className="ops-menu" aria-expanded={open} aria-controls="daily-navigation" onClick={() => setOpen(!open)}>
        {open ? <X size={16} /> : <Menu size={16} />} Menu
      </button>
    </div>
    <div id="daily-navigation" className={'ops-drawer ' + (open ? 'ops-drawer-open' : '')}>
      <div className="ops-navigation-main">
      <p className="ops-workspace"><LayoutDashboard size={15} />{role === 'worker' ? 'Floor worker' : 'Supervisor'}</p>
      <nav aria-label="Workspace">{links.map((link, index) => {
        const {id, label, icon: Icon} = link;
        const group = 'group' in link ? link.group : undefined;
        const previous = links[index - 1];
        const previousGroup = previous && 'group' in previous ? previous.group : undefined;
        return <div className="ops-nav-entry" key={id}>
          {group && group !== previousGroup && <p className="ops-nav-group">{group}</p>}
          <button aria-current={page === id ? 'page' : undefined} onClick={() => { onSelect(id); setOpen(false); window.scrollTo(0, 0); }}>
            <Icon size={18} /><span>{label}</span>{id === 'attention' && attentionCount > 0 && <b aria-label={`${attentionCount} pending reviews`}>{attentionCount}</b>}
          </button>
        </div>;
      })}</nav>
      </div>
      <button className="ops-signout" onClick={onSignOut}><LogOut size={16} /> Switch account</button>
    </div>
  </aside>;
}
