import type { SegmentStatus, WarehouseLayout } from '../../types';
export * from './editor';

/** [W1] Toggle an aisle's segments between OPEN and CLOSED. */
export function toggleAisleStatus(
  layout: WarehouseLayout,
  aisleId: string,
  nextStatus?: SegmentStatus,
): WarehouseLayout {
  return {
    ...layout,
    segments: layout.segments.map((seg) => {
      if (seg.aisleId !== aisleId) return seg;
      const status = nextStatus ?? (seg.status === 'OPEN' ? 'CLOSED' : 'OPEN');
      return { ...seg, status };
    }),
  };
}
