import type { WarehouseLayout } from '../types';
import { roadPaths } from './evaluator/roadPaths';

const assets = '/assets/evaluator/';

export function WarehouseFloorArtwork({ layout, uid }: { layout: WarehouseLayout; uid: string }) {
  const roads = roadPaths(layout);
  return <g pointerEvents="none" aria-hidden="true">
    <defs>
      <pattern id={uid + 'concrete'} width="180" height="160" patternUnits="userSpaceOnUse">
        <image href={assets + 'floor-concrete.svg'} width="180" height="160" />
      </pattern>
      <pattern id={uid + 'wall'} width="120" height="20" patternUnits="userSpaceOnUse">
        <image href={assets + 'wall.svg'} width="120" height="20" />
      </pattern>
    </defs>
    <rect width={layout.width} height={layout.height} fill={'url(#' + uid + 'concrete)'} />
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={roads.pavement} stroke="#c9ba6e" strokeWidth="32" />
      <path d={roads.pavement} stroke="#8d9689" strokeWidth="26" />
      <path d={roads.markings} stroke="#d7d6b5" strokeWidth="1.5" strokeDasharray="6 8" />
    </g>
    {[0, layout.height - 20].map(y => <rect key={y} y={y} width={layout.width} height="20" fill={'url(#' + uid + 'wall)'} />)}
    {[0, layout.width - 20].map(x => <g key={x} transform={`translate(${x + 20} 0) rotate(90)`}>
      <rect width={layout.height} height="20" fill={'url(#' + uid + 'wall)'} />
    </g>)}
  </g>;
}

export function WarehouseRackArtwork({ active, units, label }: { active: boolean; units: number; label: string }) {
  return <g pointerEvents="none" aria-hidden="true">
    {active && <rect x="13" y="-27" width="35" height="60" rx="3" fill="none" stroke="#d4ff3a" strokeWidth="3" />}
    <image href={assets + (units > 0 ? 'rack-stocked.svg' : 'rack-empty.svg')} x="18" y="-24" width="25" height="44" />
    <rect x="11" y="20" width="39" height="11" rx="2" fill="#263e31" />
    <text x="30.5" y="28" textAnchor="middle" fill="#fffbea" fontSize="8" fontWeight="600">{label}</text>
    <rect x="11" y="-24" width="39" height="55" fill="transparent" pointerEvents="all" />
  </g>;
}

export function WarehouseBarrierArtwork({ x, y, angle }: { x: number; y: number; angle: number }) {
  return <image href={assets + 'blocked-barrier.svg'} x="-20" y="-8" width="40" height="16"
    transform={`translate(${x} ${y}) rotate(${angle})`} pointerEvents="none" aria-hidden="true" />;
}

export function WarehouseDockArtwork() {
  return <image href={assets + 'dock-opening.svg'} x="-30" y="-12" width="60" height="20" pointerEvents="none" aria-hidden="true" />;
}
