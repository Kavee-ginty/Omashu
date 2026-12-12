import { physicalRackId, locationLabel } from '../modules/layout/shelves';
import { useId } from 'react';
import type { ReactNode, SVGProps } from 'react';
import type { GraphNode, RackBin, StockRecord, WarehouseLayout } from '../types';
import type { WorkerFeedTask } from './FloorWorkerView';
import { WarehouseBarrierArtwork, WarehouseDockArtwork, WarehouseFloorArtwork, WarehouseRackArtwork } from './WarehouseArtwork';

export function aisleName(id: string, layout?: WarehouseLayout) {
  if (/^A\d+$/i.test(id)) return 'Aisle ' + Number(id.slice(1));
  if (!layout) return 'Aisle';
  const ids = warehouseAisles(layout);
  const numbered = ids.filter(value => /^A\d+$/i.test(value));
  const highest = Math.max(0, ...numbered.map(value => Number(value.slice(1))));
  const index = ids.filter(value => !/^A\d+$/i.test(value)).indexOf(id);
  return index < 0 ? 'Aisle' : 'Aisle ' + (highest + index + 1);
}

export function warehouseAisles(layout: WarehouseLayout) {
  const ids = [...layout.segments.map(segment => segment.aisleId), ...layout.bins.map(bin => bin.aisleId)];
  return [...new Set(ids.filter((id): id is string => Boolean(id)))];
}

export function taskRoute(layout: WarehouseLayout, task: WorkerFeedTask): GraphNode[] {
  if (task.step === 'Blocked') return [];
  let ids = task.pathNodeIds ?? [];
  const returning = task.isBatch && task.stops?.length && !task.stops.some(stop => stop.status === 'PENDING');
  const bin = layout.bins.find(bin => bin.id === (task.activeStop?.binId ?? task.binId));
  if (!returning && (!bin || bin.status !== 'OPEN' || bin.aisleId === task.avoidedAisleId)) return [];
  const leg = returning ? task.returnPathNodeIds : task.routeLegs?.find(leg => leg.binIds.includes(task.activeStop?.binId ?? task.binId))?.pathNodeIds;
  if (leg?.length) ids = leg;
  const origin = task.currentNodeId ? ids.indexOf(task.currentNodeId) : 0;
  const end = returning ? ids.length - 1 : ids.indexOf(bin!.accessNodeId, origin);
  if (origin < 0 || end < origin) return [];
  const nodes: GraphNode[] = [];
  for (const id of ids.slice(origin, end + 1)) {
    const node = layout.nodes.find(node => node.id === id);
    if (!node) return [];
    const previous = nodes.at(-1);
    if (previous && !layout.segments.some(s => s.status === 'OPEN' && (!task.avoidedAisleId || s.aisleId !== task.avoidedAisleId) &&
      ((s.from === previous.id && s.to === id) || (s.to === previous.id && s.from === id)))) return [];
    nodes.push(node);
  }
  return nodes;
}

export function rackCenter(layout: WarehouseLayout, bin: RackBin) {
  const access = layout.nodes.find(n => n.id === bin.accessNodeId);
  return access && Math.abs(bin.x-access.x) < 8 ? Math.min(layout.width-17,bin.x+30) : bin.x;
}

export function WarehousePlan({ layout, route = [], binId, selectedAisle, onSelectAisle, reportedAisle, children, svgEvents, appearance = 'schematic', stock = [] }: {
  appearance?: 'schematic' | 'evaluator';
  stock?: StockRecord[];
  children?: ReactNode;
  svgEvents?: SVGProps<SVGSVGElement>;
  layout: WarehouseLayout;
  route?: GraphNode[];
  binId?: string;
  selectedAisle?: string | null;
  reportedAisle?: string | null;
  onSelectAisle?: (aisleId: string) => void;
}) {
  const uid = useId();
  const nodes = new Map(layout.nodes.map(n => [n.id, n]));
  const tracks = new Set(layout.machines.flatMap(m => m.segmentIds));
  const selectedBin = layout.bins.find(bin => bin.id === binId);
  const aisles = warehouseAisles(layout);
  const pts = route.map(n => n.x + ',' + n.y).join(' ');
  const dest = route.at(-1);
  const start = route[0];
  const illustrated = appearance === 'evaluator';
  const storedByRack = new Map<string, number>();
  for (const record of stock) {
    const bin = layout.bins.find(b => b.id === record.binId);
    if (!bin || !record.confirmed || record.quantity <= 0) continue;
    const id = physicalRackId(bin);
    storedByRack.set(id, (storedByRack.get(id) ?? 0) + record.quantity);
  }
  return <svg className="ops-plan" data-appearance={appearance} role={onSelectAisle ? 'group' : 'img'} aria-label={binId ? 'Warehouse route to ' + locationLabel(layout, binId) : 'Top-down warehouse floor plan'} width={layout.width} height={layout.height} viewBox={'0 0 '+layout.width+' '+layout.height} {...svgEvents}>
    <defs>
      <pattern id={uid+'tiles'} width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="#d6dfd7" strokeWidth="1"/></pattern>
      <marker id={uid+'direction'} viewBox="0 0 10 10" refX="5" refY="5" markerWidth="2" markerHeight="2" orient="auto"><path d="M1 1L8 5L1 9" fill="none" stroke="white" strokeWidth="2"/></marker>
    </defs>
    {illustrated ? <WarehouseFloorArtwork layout={layout} uid={uid} /> : <>
      <rect x="2" y="2" width={layout.width-4} height={layout.height-4} rx="15" fill="#e7ede5" stroke="#bccabd" strokeWidth="3"/>
      <rect width={layout.width} height={layout.height} fill={'url(#'+uid+'tiles)'}/>
    </>}
    {layout.segments.map(s => {
      const a = nodes.get(s.from), b = nodes.get(s.to);
      if (!a || !b) return null;
      const closed = s.status === 'CLOSED' || Boolean(reportedAisle && s.aisleId === reportedAisle);
      return <g key={s.id} className={onSelectAisle && s.aisleId ? 'ops-aisle-target' : undefined} data-selected={onSelectAisle && s.aisleId === selectedAisle ? true : undefined} onClick={() => s.aisleId && onSelectAisle?.(s.aisleId)} style={{cursor: onSelectAisle && s.aisleId ? 'pointer' : undefined}}>
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={closed ? '#f9d7cb' : s.aisleId && s.aisleId === selectedAisle ? '#ceebd4' : illustrated ? 'transparent' : '#fffef7'} strokeWidth={32} strokeLinecap="round"/>
        {(tracks.has(s.id) || closed) && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={closed ? '#ab392f' : illustrated ? '#647e88' : '#79668b'} strokeDasharray={closed ? '5 7' : '10 5'} strokeWidth={closed ? 5 : 3}/>}
        {illustrated && closed && <WarehouseBarrierArtwork x={(a.x + b.x) / 2} y={(a.y + b.y) / 2} angle={Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI - 90} />}
      </g>;
    })}
    {layout.bins.filter((bin, index, all) => all.findIndex(row => physicalRackId(row) === physicalRackId(bin)) === index).map(bin => {
      const active = selectedBin && physicalRackId(bin) === physicalRackId(selectedBin);
      const units = storedByRack.get(physicalRackId(bin)) ?? 0;
      const label = bin.rackNumber ? `R${bin.rackNumber}` : bin.id.split('-').at(-1)!.slice(0, 6);
      return <g key={bin.id} transform={'translate('+(rackCenter(layout,bin)-30)+' '+bin.y+')'} onClick={() => onSelectAisle?.(bin.aisleId)} style={{cursor:onSelectAisle ? 'pointer' : undefined}}>
        <title>{`${locationLabel(layout, bin.id)}${illustrated ? ` · ${units} stored units` : ''}`}</title>
        {illustrated ? <WarehouseRackArtwork active={Boolean(active)} units={units} label={label} /> : <>
        <rect x="15" y="-17" width="31" height="34" rx="2" fill={active ? '#d4ff3a' : '#a6bcab'} stroke={active ? '#174a32' : '#5f786a'} strokeWidth={active ? 3.5 : 1.5}/>
        <path d="M17 -13H44M17 0H44M17 13H44M29 -14V13" stroke={active ? '#4a6429' : '#708c79'} strokeWidth="2"/>
        </>}
      </g>;
    })}
    {aisles.map(id => {
      const s = layout.segments.filter(s => s.aisleId === id);
      const ns = s.flatMap(s => [nodes.get(s.from), nodes.get(s.to)]).filter((n): n is GraphNode => !!n);
      if (!ns.length) return null;
      const first = ns.reduce((a,b) => a.y <= b.y ? a : b);
      const closed = s.some(s => s.status === 'CLOSED') || id === reportedAisle;
      return <g key={id} role={onSelectAisle ? 'button' : undefined} tabIndex={onSelectAisle ? 0 : undefined} aria-label={onSelectAisle ? 'Inspect '+aisleName(id, layout) : undefined} aria-pressed={onSelectAisle ? selectedAisle === id : undefined} data-closed={closed || undefined} className={onSelectAisle ? 'ops-aisle-label' : undefined} onKeyDown={event => {if(onSelectAisle && (event.key === 'Enter' || event.key === ' ')){event.preventDefault();onSelectAisle(id);}}} transform={'translate('+first.x+' '+Math.max(22,first.y-27)+')'} onClick={() => onSelectAisle?.(id)} style={{cursor:onSelectAisle ? 'pointer' : undefined}}>
        <rect x="-33" y="-13" width="66" height="23" rx="5" fill={closed ? '#943a30' : '#f8faf6'}/>
        <text textAnchor="middle" y="3" fill={closed ? 'white' : '#344e3f'} fontSize="13" fontWeight="700">{aisleName(id, layout)}</text>
      </g>;
    })}
    {layout.nodes.filter(n => n.kind === 'receiving' || n.kind === 'dispatch').map(n =>
      <g key={n.id} transform={'translate('+n.x+' '+n.y+')'}>
        {illustrated && <WarehouseDockArtwork />}
        <rect x="-32" y="8" width="64" height="22" rx="5" fill="#31483b"/>
        <text textAnchor="middle" y="23" fill="white" fontSize="12" fontWeight="700">{n.kind === 'receiving' ? 'Goods in' : 'Goods out'}</text>
      </g>)}
    {start && dest && <g key={pts} pointerEvents="none">
      <polyline points={pts} stroke="white" strokeWidth="10" fill="none" strokeLinejoin="round"/>
      <polyline className="ops-route-line" points={pts} stroke="#176541" strokeWidth="6" fill="none" strokeLinejoin="round" pathLength="1" markerMid={'url(#'+uid+'direction)'}/>
      <circle cx={start.x} cy={start.y} r="7" fill="#172922" stroke="white" strokeWidth="3"/>
      <circle cx={dest.x} cy={dest.y} r="9" fill="#d4ff3a" stroke="#174b33" strokeWidth="3"/>
      <circle cx={dest.x} cy={dest.y} r="3" fill="#174b33"/>
    </g>}
    {children}
  </svg>;
}
