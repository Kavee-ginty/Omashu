import { useState } from 'react';
import { Archive, Box, ClipboardList, History, Inbox, LayoutDashboard, LogOut, Map, Menu, PencilRuler, ScanBarcode, Users, X } from 'lucide-react';

const workerLinks = [
  { id: 'job', label: 'My task', icon: Box },
  { id: 'queue', label: 'Up next', icon: ClipboardList },
  { id: 'history', label: 'History', icon: History },
] as const;

const supervisorLinks = [
  { id: 'map', label: 'Floor map', icon: Map },
  { id: 'attention', label: 'Needs attention', icon: Inbox },
  { id: 'orders', label: 'Customer pick orders', icon: ClipboardList },
  { id: 'receiving', label: 'Receiving', icon: ScanBarcode },
  { id: 'stock', label: 'Stock', icon: Archive },
  { id: 'team', label: 'Team availability', icon: Users },
  { id: 'layout', label: 'Edit floor layout', icon: PencilRuler },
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
      <img src="/logos/omashu-symbol-transparent.png" alt="" /><strong>Omashu</strong>
      <button className="ops-menu" aria-expanded={open} aria-controls="daily-navigation" onClick={() => setOpen(!open)}>
        {open ? <X size={16} /> : <Menu size={16} />} Menu
      </button>
    </div>
    <div id="daily-navigation" className={'ops-drawer ' + (open ? 'ops-drawer-open' : '')}>
      <p className="ops-workspace"><LayoutDashboard size={15} />{role === 'worker' ? 'Floor worker' : 'Supervisor'}</p>
      <nav aria-label="Workspace">{links.map(({id, label, icon: Icon}) =>
        <button key={id} aria-current={page === id ? 'page' : undefined} onClick={() => { onSelect(id); setOpen(false); window.scrollTo(0, 0); }}>
          <Icon size={18} /><span>{label}</span>{id === 'attention' && attentionCount > 0 && <b>{attentionCount}</b>}
        </button>)}</nav>
      <button className="ops-signout" onClick={onSignOut}><LogOut size={16} /> Switch account</button>
    </div>
  </aside>;
}
