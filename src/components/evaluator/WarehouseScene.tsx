import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useMotion } from './useMotion';
import { CartWorker, ForkliftSprite, cartWorkerPose } from './CartWorker';
import { roadPaths } from './roadPaths';
import { MAX_BLOCKED_AISLES } from '../../data/evaluatorWorkloads';
import type { LabState } from '../../api/evaluatorLab';

const ASSET = '/assets/evaluator/';
function Sprite({ name, x, y, w, h, stretch }: { name: string; x: number; y: number; w: number; h: number; stretch?: boolean }) {
  return <image href={`${ASSET}${name}.svg`} x={x} y={y} width={w} height={h} preserveAspectRatio={stretch ? 'none' : undefined} pointerEvents="none" />;
}
function ThemeBadge({theme, x, y}: {theme?: string; x: number; y: number}) {
  if (theme !== 'christmas' && theme !== 'new_year') return null;
  return <g pointerEvents="none"><rect x={x-12} y={y-12} width="24" height="24" rx="5" fill={theme === 'christmas' ? '#a52c36' : '#4454a5'} stroke="#fffbea" strokeWidth="2" /><text x={x} y={y+5} textAnchor="middle" fill="white" fontSize="16" fontWeight="bold">{theme === 'christmas' ? 'C' : 'N'}</text></g>;
}
function beltPosition(distance: number): [number, number] {
  let d = Math.max(0, Math.min(957, distance));
  if (d <= 380) return [360 + d, 475];
  d -= 380;
  if (d <= 106) { const t = d / 106; return [740 + 130 * t - 65 * t * t, 475 + 65 * t * t]; }
  d -= 106;
  if (d <= 45) return [805, 540 + d];
  d -= 45;
  if (d <= 106) { const t = d / 106; return [805 + 65 * t * t, 585 + 130 * t - 65 * t * t]; }
  return [870 + d - 106, 650];
}
export const WarehouseScene = memo(function WarehouseScene({ state: source, selected, onSelect, zoom, onZoomChange, fitKey, playing, speed, showRoutes,
  onPlaybackComplete, showBlockSites = false, blockSitesDisabled = false, blockedAisles = [], onToggleBlockSite }: {
  state: LabState | null; selected: string | null; onSelect: (id: string) => void;
  zoom: number; onZoomChange: (zoom: number) => void; fitKey: number; playing: boolean; speed: number; showRoutes: boolean;
  onPlaybackComplete?: (tick: number, revision: number) => void;
  showBlockSites?: boolean; blockSitesDisabled?: boolean; blockedAisles?: string[]; onToggleBlockSite?: (id: string) => void;
}) {
  const state = useMotion(source, playing, speed);
  useEffect(() => {
    if (state?.phase === 'complete' && source?.phase === 'complete' && state.tick >= source.tick) onPlaybackComplete?.(source.tick, source.revision);
  }, [state?.phase, state?.tick, source?.phase, source?.tick, source?.revision, onPlaybackComplete]);
  const messages = useRef(new Map<string, { text: string; until: number }>());
  if (state) for (const v of state.vehicles) {
    if (v.bubble && state.tick <= v.bubbleUntil) {
      const previous = messages.current.get(v.id);
      if (!previous || previous.text !== v.bubble) messages.current.set(v.id, { text: v.bubble, until: performance.now() + 3000 });
    }
  }
  useEffect(() => { messages.current.clear(); }, [source?.layout.id, source?.lorry === 'parked']);
  const stage = useRef<HTMLDivElement>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [size, setSize] = useState({ w: 1600, h: 1200 });
  const gesture = useRef({ x: 0, y: 0, startX: 0, startY: 0, active: false, dragged: false });
  const worldW = 1600 / zoom, worldH = 1200 / zoom;
  const cameraX = (1600 - worldW) / 2 + pan.x, cameraY = (1200 - worldH) / 2 + pan.y;
  const scale = Math.min(size.w / worldW, size.h / worldH);
  const offsetX = (size.w - worldW * scale) / 2, offsetY = (size.h - worldH * scale) / 2;
  useEffect(() => { setPan({ x: 0, y: 0 }); }, [fitKey, source?.layout.id]);
  useEffect(() => {
    const node = stage.current; if (!node) return;
    const observer = new ResizeObserver(() => { const r = node.getBoundingClientRect(); setSize({ w: r.width, h: r.height }); });
    observer.observe(node); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const node = stage.current; if (!node) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const r = node.getBoundingClientRect(); const px = event.clientX - r.left, py = event.clientY - r.top;
      const wx = cameraX + (px - offsetX) / scale, wy = cameraY + (py - offsetY) / scale;
      const next = Math.max(.5, Math.min(5, zoom * Math.exp(-event.deltaY * .0015)));
      const w = 1600 / next, h = 1200 / next, ns = Math.min(size.w / w, size.h / h);
      setPan({ x: wx - (px - (size.w - w * ns) / 2) / ns - (1600 - w) / 2,
        y: wy - (py - (size.h - h * ns) / 2) / ns - (1200 - h) / 2 });
      onZoomChange(next);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [zoom, cameraX, cameraY, scale, offsetX, offsetY, size, onZoomChange]);
  const nodes = useMemo(() => new Map(state?.layout.nodes.map(n => [n.id, n]) ?? []), [state?.layout.nodes]);
  const roads = useMemo(() => state ? roadPaths(state.layout) : { pavement: '', markings: '' }, [state?.layout]);
  const closures = state?.closures ?? (state?.closure ? [state.closure] : []);
  const blockedSites = state?.layout.blockSites?.filter(site => site.segmentIds.every(id => closures.includes(id))) ?? [];
  const coveredClosures = new Set(blockedSites.flatMap(site => site.segmentIds));
  const lorryX = state?.lorry === 'parked' ? -13 : state?.lorry === 'docking' && state.dockedAt ? 35 - (state.dockedAt - state.tick) * 12 : 35;
  return <div ref={stage} className="lab-world-scroll" tabIndex={0}
    onDragStart={e => e.preventDefault()}
    onMouseDown={e => { if (e.button !== 0) return; e.preventDefault(); gesture.current = { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, active: true, dragged: false }; }}
    onMouseMove={e => { const g = gesture.current; if (!g.active || !(e.buttons & 1)) return;
      if (!g.dragged && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) < 6) return;
      g.dragged = true;
      const dx = (e.clientX - g.x) / scale, dy = (e.clientY - g.y) / scale;
      setPan(p => ({ x: p.x - dx, y: p.y - dy })); g.x = e.clientX; g.y = e.clientY;
    }}
    onMouseUp={() => { gesture.current.active = false; }}
    onMouseLeave={() => { gesture.current.active = false; }}
    onClickCapture={e => { if (gesture.current.dragged) { e.preventDefault(); e.stopPropagation(); gesture.current.dragged = false; } }} aria-label="Warehouse scene. Mouse wheel to zoom, hold left mouse button to pan.">
    <svg className="lab-world" style={{ width: '100%', height: '100%' }} viewBox={`${cameraX} ${cameraY} ${worldW} ${worldH}`} role="group" aria-label="Synthetic warehouse with receiving conveyor and dispatch carts">
      <image href={`${ASSET}warehouse-shell.svg`} width="1600" height="1200" />
      <g pointerEvents="none" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-label="Marked forklift roads">
        <path d={roads.pavement} stroke="#c9ba6e" strokeWidth="50" />
        <path d={roads.pavement} stroke="#8d9689" strokeWidth="44" />
        <path d={roads.markings} stroke="#d7d6b5" strokeWidth="1.5" strokeDasharray="10 12" />
        {state?.vehicles.filter(v => v.routeClaimed).map(v => <polyline key={v.id} points={(v.reservedPathNodeIds ?? []).map(id => nodes.get(id)).filter(n => n !== undefined).map(n => `${n.x},${n.y}`).join(' ')} stroke="#dcb75c" strokeWidth="9" opacity=".55" />)}
        {state?.layout.segments.filter(e => e.status !== 'OPEN').map(e => {
          const a = nodes.get(e.from), b = nodes.get(e.to);
          return a && b ? <path key={e.id} d={`M${a.x} ${a.y}L${b.x} ${b.y}`} stroke="#bc6550" strokeWidth="44" strokeLinecap="butt" /> : null;
        })}
      </g>
      {state && <path d="M360 475 H740 Q805 475 805 540 V585 Q805 650 870 650 H1195" fill="none" stroke="#d9dfc6" opacity=".55" strokeWidth="3" strokeDasharray="4 24" strokeDashoffset={(state.phase === 'picking' ? 1 : -1) * state.tick * 24} pointerEvents="none" />}
      {state?.machine && <polyline points={state.machine.route.map(id => nodes.get(id)).filter(n => n !== undefined).map(n => `${n.x},${n.y}`).join(' ')} fill="none" stroke="#647e88" strokeWidth="3" strokeDasharray="7 10" opacity=".6" pointerEvents="none" />}
      {state?.layout.racks.map(r => {
        const ids = new Set(state.layout.bins.filter(b => b.rackId === r.id).map(b => b.id));
        const amount = state.stock.filter(p => ids.has(p.binId)).reduce((sum, p) => sum + p.quantity, 0);
        const placement = state.latestPlacement;
        const chosen = placement && ids.has(placement.binId);
        const alternative = placement?.alternatives.some(id => ids.has(id)) && !chosen;
        return <g key={r.id} role="button" tabIndex={0} aria-label={`Rack ${r.id}, ${amount} stored units`}
          className="lab-scene-target" onClick={() => onSelect(r.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(r.id); } }}>
          <rect x={r.x - 7} y={r.y - 8} width={r.width + 14} height={r.height + 16} fill="none" stroke={selected === r.id ? '#d4ff3a' : '#d8bd5a'} strokeWidth={selected === r.id ? 5 : 3} />
          <Sprite name={amount ? 'rack-stocked' : 'rack-empty'} x={r.x} y={r.y} w={r.width} h={r.height} />
          {(chosen || alternative) && <rect x={r.x-10} y={r.y-10} width={r.width+20} height={r.height+20} rx="8" fill="none" stroke={chosen ? '#c9ff55' : '#fffbea'} strokeWidth={chosen ? 6 : 3} strokeDasharray={alternative ? '5 7' : undefined} />}
          {(['christmas','new_year'] as const).map((theme, i) => state.stock.some(p => ids.has(p.binId) && p.quantity > 0 && state.catalogue?.[p.skuId]?.theme === theme) && <ThemeBadge key={theme} theme={theme} x={r.x+18+i*29} y={r.y+14} />)}
          <rect x={r.x + 8} y={r.y + r.height - 25} width={r.width - 16} height="18" rx="4" fill="#263e31" />
          <text x={r.x + r.width / 2} y={r.y + r.height - 12} textAnchor="middle" fill="#fffbea" fontSize="11">{r.id} · {amount} units</text>
        </g>;
      })}
      <Sprite name={state?.lorry === 'empty' && state.phase !== 'picking' ? 'lorry-closed' : 'lorry-open'} x={lorryX} y={397} w={400} h={164} />
      <g transform="rotate(90 622.5 477.5)"><Sprite name="scanner" x={580} y={430} w={85} h={95} /></g>
      {state?.parcels.map((p, i) => {
        const age = state.tick - p.enteredAt;
        const lane = state.vehicles.find(v => v.zoneId === p.zoneId);
        if (lane?.cartHandling?.parcelId === p.id) return null;
        const home = lane && nodes.get(lane.home);
        const laneX = home?.x ?? 1160;
        const endpoint = 637 + laneX - 870;
        const scannedAge = p.scannedAt === undefined ? 0 : state.tick - p.scannedAt;
        let [x, y] = beltPosition(p.scannedAt === undefined ? Math.min(255, age / 5 * 255) : 255 + Math.min(1, scannedAge / 3) * (endpoint - 255));
        if (p.scannedAt !== undefined && scannedAge > 3) {
          const travel = Math.min(1, (scannedAge - 3) / 2);
          x = laneX + 42 * travel; y = 650 + travel * ((home?.y ?? 760) - 44 - 650);
        }
        return <g key={p.id} transform={`translate(${x - 18 + (i % 2) * 5} ${y - 15})`}>
          <Sprite name={state.catalogue?.[p.skuId ?? '']?.sizeEnvelope === 'L' ? 'carton-large' : state.catalogue?.[p.skuId ?? '']?.sizeEnvelope === 'S' ? 'carton-small' : 'carton-medium'} x={0} y={0} w={36} h={32} />
          <ThemeBadge theme={state.catalogue?.[p.skuId ?? '']?.theme} x={15} y={10} />
          {p.zoneId && <circle cx="28" cy="4" r="7" fill={{ Z1: '#2b704d', Z2: '#537ca2', Z3: '#ae7551' }[p.zoneId]} />}
        </g>;
      })}
      {blockedSites.map(site => {
        const edge = state!.layout.segments.find(e => e.id === site.segmentId); const a = edge && nodes.get(edge.from); const b = edge && nodes.get(edge.to);
        return a && b ? <g key={site.id} transform={`translate(${site.x} ${site.y}) rotate(${a.y === b.y ? 90 : 0})`}>
          <Sprite name="blocked-barrier" x={-site.barrierWidth / 2} y={-15} w={site.barrierWidth} h={30} stretch />
        </g> : null;
      })}
      {closures.filter(id => !coveredClosures.has(id)).map(id => {
        const edge = state!.layout.segments.find(e => e.id === id); const a = edge && nodes.get(edge.from); const b = edge && nodes.get(edge.to);
        return a && b ? <g key={id} transform={`translate(${(a.x + b.x) / 2} ${(a.y + b.y) / 2}) rotate(${a.y === b.y ? 90 : 0})`}>
          <Sprite name="blocked-barrier" x={-35} y={-15} w={70} h={30} />
        </g> : null;
      })}
      {state?.outbound?.filter(p => state.tick >= p.enteredAt).map(p => {
        const [x, y] = beltPosition(p.startDistance * (1 - Math.min(1, (state.tick - p.enteredAt) / 16)));
        return <g key={p.id}><Sprite name="carton-medium" x={x - 18} y={y - 15} w={36} h={32} /><ThemeBadge theme={state.catalogue?.[p.skuId ?? '']?.theme} x={x} y={y} /></g>;
      })}
      {state?.machine &&
        <g transform={`translate(${state.machine.x} ${state.machine.y}) rotate(${state.machine.heading})`}>
          <Sprite name="crossing-machine" x={-22} y={-30} w={44} h={60} />
        </g>}
      {state?.vehicles.map(v => {
        const isSelected = selected === v.id;
        const worker = cartWorkerPose(v, state.tick, state.layout);
        const route = v.route.slice(v.routeIndex).map(id => nodes.get(id)).filter(n => n !== undefined);
        return <g key={v.id}>
          {(isSelected || showRoutes) && route.length > 1 && <polyline points={route.map(n => `${n.x},${n.y}`).join(' ')} fill="none" stroke="#f5f2c1" strokeWidth="5" strokeDasharray="8 8" opacity=".8" pointerEvents="none" />}
          <g className={`lab-vehicle lab-scene-target ${v.status === 'ready' ? 'is-ready' : ''}`} role="button" tabIndex={0}
            aria-label={`${v.id}, ${v.zoneId}, ${v.items.length} units, ${v.status}`}
            onClick={() => { onSelect(v.id);  }}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(v.id);  } }}>
            <circle cx={v.x} cy={v.y} r="41" fill={isSelected ? '#d4ff3a33' : 'transparent'} stroke={v.status === 'ready' ? '#edf4b2' : isSelected ? '#d4ff3a' : 'transparent'} strokeWidth="3" />
            <g className="lab-moving-sprite" transform={`translate(${v.x} ${v.y}) rotate(${v.heading})`}>
              <ForkliftSprite loaded={!!(v.kind === 'pick' ? v.cargo?.length : v.items.length)} dismounted={!!worker} />
            </g>
            <rect x={v.x - 30} y={v.y + 31} width="60" height="20" rx="5" fill={v.status === 'ready' ? '#1e6a49' : '#334b39'} />
            <text x={v.x} y={v.y + 45} textAnchor="middle" fontSize="11" fill="white">{v.zoneId} · {v.items.length}/6</text>
            {(['christmas','new_year'] as const).map((theme, i) => (v.kind === 'pick' ? v.cargo ?? [] : v.items).some(p => state.catalogue?.[p.skuId]?.theme === theme) && <ThemeBadge key={theme} theme={theme} x={v.x-18+i*29} y={v.y-40} />)}
          </g>
          {worker && <CartWorker worker={worker} />}
        </g>;
      })}
    </svg>
    {showBlockSites && state?.layout.blockSites?.map(site => {
      const x = (site.x - cameraX) * scale + offsetX, y = (site.y - cameraY) * scale + offsetY;
      if (x < 0 || x > size.w || y < 0 || y > size.h) return null;
      const active = blockedAisles.includes(site.id);
      return <button key={site.id} className={`lab-block-site ${active ? 'is-blocked' : ''}`}
        style={{ left: x, top: y }} title={`${site.label}: ${site.location}`} aria-pressed={active}
        aria-label={`${active ? 'Unblock' : 'Block'} ${site.label}, ${site.location}`}
        disabled={blockSitesDisabled || (!active && blockedAisles.length >= MAX_BLOCKED_AISLES)}
        onMouseDown={e => { e.stopPropagation(); gesture.current.dragged = false; }}
        onClick={e => { e.stopPropagation(); onToggleBlockSite?.(site.id); }}>{site.id}</button>;
    })}
    {state?.vehicles.filter(v => messages.current.has(v.id) && (state.tick <= v.bubbleUntil || performance.now() < messages.current.get(v.id)!.until)).map(v => <div key={v.id} className="lab-speech" style={{ left: Math.max(12, Math.min(size.w - 230, (v.x - cameraX) * scale + offsetX - 100)), top: Math.max(12, (v.y - cameraY) * scale + offsetY - 105) }}>{messages.current.get(v.id)!.text}</div>)}
  </div>;
});
