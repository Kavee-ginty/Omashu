import type { WarehouseLayout } from '../types';
import { GRID_SIZE, moveLayoutNode, moveRack } from '../modules/layout';
import { physicalRackId, rackNumber } from '../modules/layout/shelves';
import { resolveNearestRackPlacement } from './mapHelpers';
import { rackCenter } from './WarehousePlan';

export interface EditorPoint { x: number; y: number }
export interface LayoutDrag {
  kind: 'rack' | 'node' | 'connection';
  id: string;
  start: EditorPoint;
  current: EditorPoint;
  screenStart: EditorPoint;
  pointerId: number;
  moved: boolean;
  finished?: boolean;
}

export function createLayoutDrag(kind: LayoutDrag['kind'], id: string, point: EditorPoint, screen: EditorPoint, pointerId: number): LayoutDrag {
  return { kind, id, start: point, current: point, screenStart: screen, pointerId, moved: false };
}

export function updateLayoutDrag(drag: LayoutDrag, point: EditorPoint, screen: EditorPoint): LayoutDrag {
  return { ...drag, current: point, moved: drag.moved || Math.hypot(screen.x - drag.screenStart.x, screen.y - drag.screenStart.y) >= 6 };
}

/** Pure preview; the caller commits once on release or discards on cancel. */
export function previewLayoutDrag(layout: WarehouseLayout, drag: LayoutDrag): WarehouseLayout {
  if (!drag.moved || drag.finished || drag.kind === 'connection') return layout;
  const dx = drag.current.x - drag.start.x, dy = drag.current.y - drag.start.y;
  if (drag.kind === 'node') {
    const node = layout.nodes.find(node => node.id === drag.id);
    if (!node) throw new Error('Junction is missing.');
    return moveLayoutNode(layout, node.id, node.x + dx, node.y + dy);
  }
  const source = layout.bins.find(bin => bin.id === drag.id);
  if (!source) throw new Error('Rack is missing.');
  const targetX = rackCenter(layout, source) + dx;
  const placement = resolveNearestRackPlacement(layout, targetX, source.y + dy);
  const access = layout.nodes.find(node => node.id === placement.accessNodeId);
  if (access && Math.abs(placement.x - access.x) < 8) {
    // Legacy rack artwork shifts off its access point. Snap to the nearest
    // clear footprint instead of crossing that offset and jumping backwards.
    placement.x = [placement.x - GRID_SIZE, placement.x + GRID_SIZE]
      .filter(x => x >= GRID_SIZE && x <= layout.width - GRID_SIZE)
      .sort((a, b) => Math.abs(a - targetX) - Math.abs(b - targetX))[0] ?? placement.x;
  }
  const occupied = new Set(layout.bins.filter(bin => bin.aisleId === placement.aisleId && physicalRackId(bin) !== physicalRackId(source)).map(bin => rackNumber(layout, bin)));
  let number = rackNumber(layout, source);
  if (placement.aisleId !== source.aisleId && occupied.has(number)) {
    number = 1;
    while (occupied.has(number)) number++;
  }
  const moved = moveRack(layout, source.id, placement.x, placement.y);
  return { ...moved, bins: moved.bins.map(bin => physicalRackId(bin) === physicalRackId(source) ? { ...bin, ...placement, rackNumber: number } : bin) };
}
