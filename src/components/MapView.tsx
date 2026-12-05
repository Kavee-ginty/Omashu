import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  GripVertical,
  Minus,
  MousePointer2,
  Pencil,
  Plus,
  Redo2,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type { AttentionItem, SizeEnvelope, WarehouseLayout, ZoneId } from '../types';
import { HighlightWord } from './ui/Primitives';

export interface MapViewProps {
  layout: WarehouseLayout;
  attentionItems: AttentionItem[];
  onToggleAisle: (aisleId: string) => void;
  onApproveAttention: (id: string) => void;
  onDismissAttention: (id: string) => void;
  onSaveLayout: (nextLayout: WarehouseLayout) => void;
}

type EditTool = 'select' | 'rack' | 'aisle' | 'machine' | 'stations';
const ENVELOPES: SizeEnvelope[] = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL'];

export function MapView({
  layout,
  attentionItems,
  onToggleAisle,
  onApproveAttention,
  onDismissAttention,
  onSaveLayout,
}: MapViewProps) {
  const [isEditMode, setIsEditMode] = useState(false);
  const [draftLayout, setDraftLayout] = useState<WarehouseLayout>(layout);
  const [activeTool, setActiveTool] = useState<EditTool>('select');
  const [selectedBinId, setSelectedBinId] = useState<string | null>(layout.bins[0]?.id ?? null);
  const [attentionTab, setAttentionTab] = useState<'exception' | 'suggested_move'>('exception');

  const currentLayout = isEditMode ? draftLayout : layout;
  const aisles = Array.from(new Set(currentLayout.bins.map((b) => b.aisleId)));
  const closedCount = aisles.filter((a) =>
    currentLayout.segments.some((s) => s.aisleId === a && s.status === 'CLOSED'),
  ).length;

  const selectedBin = currentLayout.bins.find((b) => b.id === selectedBinId) ?? null;
  const pendingExceptions = attentionItems.filter(
    (i) => i.kind === 'exception' && i.status === 'PENDING',
  );
  const pendingMoves = attentionItems.filter(
    (i) => i.kind === 'suggested_move' && i.status === 'PENDING',
  );
  const visibleAttention = attentionTab === 'exception' ? pendingExceptions : pendingMoves;

  const enterEditMode = () => {
    setDraftLayout(layout);
    setSelectedBinId(layout.bins[0]?.id ?? null);
    setIsEditMode(true);
  };

  const handleDropOnCanvas = (e: React.DragEvent<SVGSVGElement>) => {
    if (!isEditMode) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const rawX = ((e.clientX - rect.left) / rect.width) * currentLayout.width;
    const rawY = ((e.clientY - rect.top) / rect.height) * currentLayout.height;
    const snappedX = Math.round(rawX / 24) * 24;
    const snappedY = Math.round(rawY / 24) * 24;
    const nextNum = draftLayout.bins.length + 1;
    const newId = `R${String(nextNum).padStart(2, '0')}`;
    setDraftLayout((prev) => ({
      ...prev,
      bins: [
        ...prev.bins,
        {
          id: newId,
          zoneId: snappedX < 300 ? 'Z1' : snappedX < 540 ? 'Z2' : 'Z3',
          aisleId: 'A1',
          accessNodeId: 'MID_A1',
          x: Math.max(80, Math.min(720, snappedX)),
          y: Math.max(80, Math.min(400, snappedY)),
          maxEnvelope: 'L',
          maxCapacityUnits: 120,
          status: 'OPEN',
        },
      ],
    }));
    setSelectedBinId(newId);
  };

  const updateSelectedBin = (patch: Partial<{ zoneId: ZoneId; maxEnvelope: SizeEnvelope; maxCapacityUnits: number }>) => {
    if (!selectedBin) return;
    setDraftLayout((prev) => ({
      ...prev,
      bins: prev.bins.map((b) => (b.id === selectedBin.id ? { ...b, ...patch } : b)),
    }));
  };

  const deleteSelectedBin = () => {
    if (!selectedBin) return;
    setDraftLayout((prev) => ({
      ...prev,
      bins: prev.bins.filter((b) => b.id !== selectedBin.id),
    }));
    setSelectedBinId(null);
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-16 pt-6 sm:px-8 lg:px-20">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[13px] font-medium uppercase tracking-wider text-[#4b4c49]">
            Supervisor · {isEditMode ? 'Layout editor' : 'Live floor'}
          </p>
          <h1 className="mt-1 font-display text-[32px] font-semibold tracking-[-0.03em] text-[#0d0e10] sm:text-[42px]">
            Floor map
          </h1>
        </div>

        {/* Floor Now KPI Row */}
        {!isEditMode && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-[#dcdcd3] bg-white px-4 py-3">
              <p className="text-[12px] font-medium text-[#4b4c49]">Active tasks</p>
              <p className="mt-1 font-display text-[24px] font-semibold text-[#0d0e10]">
                <HighlightWord>12</HighlightWord>
              </p>
            </div>
            <div className="rounded-2xl border border-[#dcdcd3] bg-white px-4 py-3">
              <p className="text-[12px] font-medium text-[#4b4c49]">Blocked aisles</p>
              <p className="mt-1 font-display text-[24px] font-semibold text-[#ff3e88]">
                {closedCount}
              </p>
            </div>
            <div className="rounded-2xl border border-[#dcdcd3] bg-white px-4 py-3">
              <p className="text-[12px] font-medium text-[#4b4c49]">Machines</p>
              <p className="mt-1 font-display text-[24px] font-semibold text-[#7c3aed]">
                {currentLayout.machines.length} active
              </p>
            </div>
            <div className="rounded-2xl border border-[#dcdcd3] bg-white px-4 py-3">
              <p className="text-[12px] font-medium text-[#4b4c49]">Needs attention</p>
              <p className="mt-1 font-display text-[24px] font-semibold text-[#0d0e10]">
                {pendingExceptions.length + pendingMoves.length}
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        {/* Left/Main Map Card */}
        <div className="rounded-[24px] border border-[#dcdcd3] bg-white p-5 shadow-sm lg:col-span-8">
          {/* Map Top Bar */}
          {!isEditMode ? (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-[14px] text-[#4b4c49]">
                <span className="font-semibold text-[#0d0e10]">Zone 1</span>
                <span>·</span>
                <span>6 aisles · 3 zones · 2 cross-aisles</span>
              </div>
              <button
                type="button"
                onClick={enterEditMode}
                className="inline-flex items-center gap-2 rounded-full border border-[#dcdcd3] bg-[#eeeee8] px-4 py-2 text-[14px] font-medium text-[#0d0e10] transition hover:border-[#0d0e10]"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Edit Layout</span>
              </button>
            </div>
          ) : (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#d4ff3a] px-3.5 py-1.5 text-[13px] font-semibold text-[#0d0e10]">
                  <Pencil className="h-3.5 w-3.5" />
                  Editing Layout
                </span>
                <button
                  type="button"
                  onClick={() => setDraftLayout(layout)}
                  aria-label="Undo"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-[#dcdcd3] bg-white text-[#0d0e10] hover:border-[#0d0e10]"
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Redo"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-[#dcdcd3] bg-white text-[#4b4c49]"
                >
                  <Redo2 className="h-4 w-4" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsEditMode(false)}
                  className="rounded-full border border-[#dcdcd3] bg-white px-4 py-2 text-[14px] font-medium text-[#0d0e10] hover:border-[#0d0e10]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSaveLayout(draftLayout);
                    setIsEditMode(false);
                  }}
                  className="rounded-full bg-[#d4ff3a] px-5 py-2 text-[14px] font-semibold text-[#0d0e10] hover:brightness-95"
                >
                  Save Layout
                </button>
              </div>
            </div>
          )}

          {/* Connectivity warning in Edit Mode */}
          {isEditMode && closedCount > 0 && (
            <div className="mb-4 flex items-center gap-3 rounded-2xl border border-[#ff3e88]/40 bg-[#ff3e88]/10 px-4 py-3 text-[14px] text-[#0d0e10]">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#b91c1c]" />
              <span>
                <strong>Warning:</strong> {closedCount} aisle(s) closed. Disconnected racks get no picks until reopened.
              </span>
            </div>
          )}

          {/* 2D Interactive SVG Map */}
          <div className="relative overflow-x-auto rounded-[18px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-2">
            <svg
              viewBox={`0 0 ${currentLayout.width} ${currentLayout.height}`}
              onDragOver={(e) => isEditMode && e.preventDefault()}
              onDrop={handleDropOnCanvas}
              className="min-w-[620px] w-full rounded-xl bg-white"
            >
              {/* 24px Snap Grid in Edit Mode */}
              {isEditMode && (
                <defs>
                  <pattern id="grid24" width="24" height="24" patternUnits="userSpaceOnUse">
                    <path
                      d="M 24 0 L 0 0 0 24"
                      fill="none"
                      stroke="#dcdcd3"
                      strokeWidth="0.6"
                    />
                  </pattern>
                </defs>
              )}
              {isEditMode && (
                <rect width={currentLayout.width} height={currentLayout.height} fill="url(#grid24)" />
              )}

              {/* Zone background bands */}
              <rect x="105" y="65" width="180" height="340" rx="12" fill="#eeeee8" opacity="0.55" />
              <rect x="325" y="65" width="180" height="340" rx="12" fill="#eeeee8" opacity="0.55" />
              <rect x="545" y="65" width="180" height="340" rx="12" fill="#eeeee8" opacity="0.55" />
              <text x="175" y="54" className="fill-[#4b4c49] text-[12px] font-semibold">ZONE Z1</text>
              <text x="395" y="54" className="fill-[#4b4c49] text-[12px] font-semibold">ZONE Z2</text>
              <text x="615" y="54" className="fill-[#4b4c49] text-[12px] font-semibold">ZONE Z3</text>

              {/* Aisle & Crossing Segments */}
              {currentLayout.segments.map((seg) => {
                const from = currentLayout.nodes.find((n) => n.id === seg.from);
                const to = currentLayout.nodes.find((n) => n.id === seg.to);
                if (!from || !to) return null;
                const stroke =
                  seg.status === 'CLOSED'
                    ? '#ff3e88'
                    : seg.isSharedCrossing
                      ? '#7c3aed'
                      : '#94a3b8';
                return (
                  <g
                    key={seg.id}
                    onClick={() => seg.aisleId && !isEditMode && onToggleAisle(seg.aisleId)}
                    className={seg.aisleId && !isEditMode ? 'cursor-pointer' : ''}
                  >
                    <line
                      x1={from.x}
                      y1={from.y}
                      x2={to.x}
                      y2={to.y}
                      stroke={stroke}
                      strokeWidth={seg.status === 'CLOSED' ? 6 : 4}
                      strokeDasharray={seg.isSharedCrossing ? '7 5' : undefined}
                      strokeLinecap="round"
                    />
                  </g>
                );
              })}

              {/* Rack Bins */}
              {currentLayout.bins.map((bin) => {
                const isSelected = isEditMode && selectedBinId === bin.id;
                return (
                  <g
                    key={bin.id}
                    onClick={() => isEditMode && setSelectedBinId(bin.id)}
                    className={isEditMode ? 'cursor-pointer' : ''}
                  >
                    <rect
                      x={bin.x - 18}
                      y={bin.y - 12}
                      width={36}
                      height={24}
                      rx={5}
                      fill={isSelected ? '#d4ff3a' : '#1e6a49'}
                      stroke={isSelected ? '#0d0e10' : '#ffffff'}
                      strokeWidth={isSelected ? 2.5 : 1.5}
                    />
                    <text
                      x={bin.x}
                      y={bin.y + 4}
                      textAnchor="middle"
                      className={`text-[9px] font-semibold ${
                        isSelected ? 'fill-[#0d0e10]' : 'fill-white'
                      }`}
                    >
                      {bin.id}
                    </text>
                  </g>
                );
              })}

              {/* Receiving & Dispatch Stations */}
              {currentLayout.nodes
                .filter((n) => n.kind === 'receiving' || n.kind === 'dispatch')
                .map((node) => (
                  <g key={node.id}>
                    <rect
                      x={node.x - 28}
                      y={node.y - 18}
                      width={56}
                      height={36}
                      rx={8}
                      fill="#0d0e10"
                    />
                    <text
                      x={node.x}
                      y={node.y + 4}
                      textAnchor="middle"
                      className="fill-white text-[10px] font-semibold"
                    >
                      {node.label}
                    </text>
                  </g>
                ))}
            </svg>

            {/* Draggable Tool Dock in Edit Mode */}
            {isEditMode && (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-[#dcdcd3] bg-white p-2 shadow-sm">
                {(
                  [
                    { id: 'select', label: 'Select', icon: MousePointer2 },
                    { id: 'rack', label: '+ Rack', icon: Plus },
                    { id: 'aisle', label: '+ Aisle', icon: Plus },
                    { id: 'machine', label: '+ Machine Track', icon: Plus },
                    { id: 'stations', label: 'Stations', icon: GripVertical },
                  ] as const
                ).map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      draggable={tool.id === 'rack'}
                      onClick={() => setActiveTool(tool.id)}
                      className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-[13px] font-medium transition ${
                        activeTool === tool.id
                          ? 'border-[#0d0e10] bg-[#d4ff3a] text-[#0d0e10]'
                          : 'border-[#dcdcd3] bg-[#eeeee8]/60 text-[#0d0e10] hover:border-[#0d0e10]'
                      }`}
                    >
                      <GripVertical className="h-3.5 w-3.5 text-[#4b4c49]" />
                      <Icon className="h-3.5 w-3.5" />
                      <span>{tool.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Quick Aisle Chips */}
          {!isEditMode && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {aisles.map((aisleId) => {
                const isClosed = currentLayout.segments.some(
                  (s) => s.aisleId === aisleId && s.status === 'CLOSED',
                );
                return (
                  <button
                    key={aisleId}
                    type="button"
                    onClick={() => onToggleAisle(aisleId)}
                    className={`rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition ${
                      isClosed
                        ? 'border-[#ff3e88] bg-[#ff3e88]/10 text-[#b91c1c]'
                        : 'border-[#dcdcd3] bg-[#eeeee8]/60 text-[#0d0e10] hover:border-[#0d0e10]'
                    }`}
                  >
                    {aisleId} {isClosed ? 'closed · Reopen' : 'open'}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Sidebar: Needs Attention OR Properties Inspector */}
        <div className="rounded-[24px] border border-[#dcdcd3] bg-white p-5 shadow-sm lg:col-span-4">
          {!isEditMode ? (
            <>
              <div className="flex items-center justify-between">
                <h2 className="font-display text-[22px] font-semibold text-[#0d0e10]">
                  Needs attention
                </h2>
              </div>

              <div className="mt-3 flex rounded-full border border-[#dcdcd3] bg-[#eeeee8]/60 p-1">
                <button
                  type="button"
                  onClick={() => setAttentionTab('exception')}
                  className={`flex-1 rounded-full py-1.5 text-[13px] font-medium transition ${
                    attentionTab === 'exception'
                      ? 'bg-[#0d0e10] text-white'
                      : 'text-[#4b4c49]'
                  }`}
                >
                  Exceptions ({pendingExceptions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAttentionTab('suggested_move')}
                  className={`flex-1 rounded-full py-1.5 text-[13px] font-medium transition ${
                    attentionTab === 'suggested_move'
                      ? 'bg-[#0d0e10] text-white'
                      : 'text-[#4b4c49]'
                  }`}
                >
                  Suggested moves ({pendingMoves.length})
                </button>
              </div>

              <div className="mt-4 space-y-3">
                {visibleAttention.length === 0 ? (
                  <div className="rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/40 p-5 text-center text-[14px] text-[#4b4c49]">
                    All clear right now.
                  </div>
                ) : (
                  visibleAttention.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/35 p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-display text-[17px] font-semibold text-[#0d0e10]">
                          {item.title}
                        </p>
                        {item.kind === 'exception' && (
                          <span className="rounded-full bg-[#ff3e88] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                            Blocked
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 text-[14px] leading-relaxed text-[#4b4c49]">
                        <strong>Why:</strong> {item.why}
                      </p>
                      <div className="mt-3 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onApproveAttention(item.id)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#d4ff3a] px-3 py-2 text-[13px] font-semibold text-[#0d0e10] hover:brightness-95"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>
                            {item.kind === 'exception' ? 'Approve reroute' : 'Approve stock move'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDismissAttention(item.id)}
                          aria-label="Dismiss"
                          className="flex h-9 w-9 items-center justify-center rounded-full border border-[#dcdcd3] bg-white text-[#4b4c49] hover:border-[#0d0e10]"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <p className="mt-4 text-[13px] text-[#4b4c49]">
                Nothing changes on the floor until you approve.
              </p>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <h2 className="font-display text-[22px] font-semibold text-[#0d0e10]">
                  Properties
                </h2>
                {selectedBin && (
                  <span className="rounded-full bg-[#eeeee8] px-3 py-1 font-mono text-[12px] font-medium text-[#0d0e10]">
                    Rack · {selectedBin.id}
                  </span>
                )}
              </div>

              {selectedBin ? (
                <div className="mt-5 space-y-4">
                  <div>
                    <label className="text-[13px] font-medium text-[#4b4c49]">Label</label>
                    <input
                      type="text"
                      readOnly
                      value={selectedBin.id}
                      className="mt-1 w-full rounded-xl border border-[#dcdcd3] bg-[#eeeee8]/45 px-3.5 py-2 text-[15px] font-medium text-[#0d0e10]"
                    />
                  </div>
                  <div>
                    <label className="text-[13px] font-medium text-[#4b4c49]">Zone</label>
                    <select
                      value={selectedBin.zoneId}
                      onChange={(e) => updateSelectedBin({ zoneId: e.target.value as ZoneId })}
                      className="mt-1 w-full rounded-xl border border-[#dcdcd3] bg-white px-3.5 py-2 text-[15px] text-[#0d0e10]"
                    >
                      <option value="Z1">Z1</option>
                      <option value="Z2">Z2</option>
                      <option value="Z3">Z3</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[13px] font-medium text-[#4b4c49]">Max size</label>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {ENVELOPES.map((env) => (
                        <button
                          key={env}
                          type="button"
                          onClick={() => updateSelectedBin({ maxEnvelope: env })}
                          className={`rounded-lg border px-2.5 py-1 text-[12px] font-semibold ${
                            selectedBin.maxEnvelope === env
                              ? 'border-[#0d0e10] bg-[#d4ff3a] text-[#0d0e10]'
                              : 'border-[#dcdcd3] bg-white text-[#4b4c49]'
                          }`}
                        >
                          {env}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="text-[13px] font-medium text-[#4b4c49]">Capacity (units)</label>
                    <div className="mt-1 flex items-center justify-between rounded-xl border border-[#dcdcd3] px-3 py-2">
                      <button
                        type="button"
                        onClick={() =>
                          updateSelectedBin({
                            maxCapacityUnits: Math.max(20, selectedBin.maxCapacityUnits - 20),
                          })
                        }
                        className="rounded-full p-1 hover:bg-[#eeeee8]"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="font-mono text-[15px] font-semibold">
                        {selectedBin.maxCapacityUnits}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          updateSelectedBin({ maxCapacityUnits: selectedBin.maxCapacityUnits + 20 })
                        }
                        className="rounded-full p-1 hover:bg-[#eeeee8]"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={deleteSelectedBin}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-[#ff3e88] px-4 py-2.5 text-[14px] font-semibold text-[#b91c1c] hover:bg-[#ff3e88]/10"
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>Delete rack</span>
                  </button>
                </div>
              ) : (
                <div className="mt-5 rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/45 p-4 text-[14px] text-[#4b4c49]">
                  6 Aisles · 3 Zones · {currentLayout.bins.length} Bins ·{' '}
                  {currentLayout.machines.length} Machine Track. Drag <strong>+ Rack</strong> onto the grid or click any rack.
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
