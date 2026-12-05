import type { WarehouseLayout } from '../types';

export interface MapViewProps {
  layout: WarehouseLayout;
  onToggleAisle: (aisleId: string) => void;
}

export function MapView({ layout, onToggleAisle }: MapViewProps) {
  const aisles = Array.from(new Set(layout.bins.map((b) => b.aisleId)));

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-800">{layout.name}</h2>
          <span className="text-xs text-slate-500">
            {layout.nodes.length} nodes · {layout.segments.length} segments · {layout.bins.length} bins
          </span>
        </div>
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="w-full rounded-lg border border-slate-200 bg-slate-50"
        >
          {layout.segments.map((seg) => {
            const from = layout.nodes.find((n) => n.id === seg.from);
            const to = layout.nodes.find((n) => n.id === seg.to);
            if (!from || !to) return null;
            const stroke =
              seg.status === 'CLOSED' ? '#B91C1C' : seg.isSharedCrossing ? '#7C3AED' : '#94A3B8';
            return (
              <line
                key={seg.id}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                stroke={stroke}
                strokeWidth={seg.status === 'CLOSED' ? 4 : 3}
                strokeDasharray={seg.isSharedCrossing ? '6 4' : undefined}
              />
            );
          })}
          {layout.bins.map((bin) => (
            <rect
              key={bin.id}
              x={bin.x - 14}
              y={bin.y - 10}
              width={28}
              height={20}
              rx={3}
              className="fill-emerald-100 stroke-emerald-700"
              strokeWidth={1.5}
            />
          ))}
          {layout.nodes.map((node) => (
            <circle
              key={node.id}
              cx={node.x}
              cy={node.y}
              r={node.kind === 'receiving' || node.kind === 'dispatch' ? 7 : 4}
              fill={
                node.kind === 'receiving'
                  ? '#0D9488'
                  : node.kind === 'dispatch'
                    ? '#0F5132'
                    : '#334155'
              }
            />
          ))}
        </svg>
      </div>

      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-800">Aisle Controls (W1 Stub)</h3>
        <p className="text-xs text-slate-500">
          Toggle any aisle to test Dijkstra rerouting when an aisle is blocked.
        </p>
        <div className="grid grid-cols-2 gap-2">
          {aisles.map((aisleId) => {
            const isClosed = layout.segments.some(
              (s) => s.aisleId === aisleId && s.status === 'CLOSED',
            );
            return (
              <button
                key={aisleId}
                type="button"
                onClick={() => onToggleAisle(aisleId)}
                className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${
                  isClosed
                    ? 'border-red-300 bg-red-50 text-red-700'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {aisleId}: {isClosed ? 'CLOSED' : 'OPEN'}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
