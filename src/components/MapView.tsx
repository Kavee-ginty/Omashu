import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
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
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import type { AttentionItem, SizeEnvelope, SKU, StockRecord, WarehouseLayout, ZoneId } from '../types';
import {
  addAisle,
  addMachineTrack,
  addRack,
  createLayoutHistory,
  deleteAisle,
  deleteMachineTrack,
  deleteRack,
  editLayout,
  moveRack,
  moveStation,
  redoLayout,
  undoLayout,
  validateConnectivity,
} from '../modules/layout';
import {
  buildMachineMarkers,
  buildWorkerMarkers,
  finishRackDrag,
  getPickBinOptions,
  type PickOrderReleaseInput,
  resolveNearestRackPlacement,
  type SupervisorTaskSummary,
  type SupervisorWorkerOption,
  updateRackProperties,
  validatePickOrderRelease,
} from './mapHelpers';
import { HighlightWord } from './ui/Primitives';

export interface MapViewProps {
  layout: WarehouseLayout;
  attentionItems: AttentionItem[];
  onToggleAisle: (aisleId: string) => void;
  onApproveAttention: (id: string) => void;
  onDismissAttention: (id: string) => void;
  onSaveLayout: (nextLayout: WarehouseLayout) => void;
  skus?: SKU[];
  stock?: StockRecord[];
  workers?: SupervisorWorkerOption[];
  unavailableWorkerIds?: string[];
  activeTasks?: SupervisorTaskSummary[];
  onToggleWorkerAvailability?: (workerId: string) => void;
  onReleasePickOrder?: (input: PickOrderReleaseInput) => Promise<void> | void;
}

type EditTool = 'select' | 'rack' | 'aisle' | 'machine' | 'stations';
const ENVELOPES: SizeEnvelope[] = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL'];
const DEFAULT_STANDALONE_WORKERS: SupervisorWorkerOption[] = [
  { id: 'worker-1', label: 'Worker 1' },
  { id: 'worker-2', label: 'Worker 2' },
];

export function MapView({
  layout,
  attentionItems,
  onToggleAisle,
  onApproveAttention,
  onDismissAttention,
  onSaveLayout,
  skus = [],
  stock = [],
  workers,
  unavailableWorkerIds,
  activeTasks,
  onToggleWorkerAvailability,
  onReleasePickOrder,
}: MapViewProps) {
  const [isEditMode, setIsEditMode] = useState(false);
  const [draftLayout, setDraftLayout] = useState<WarehouseLayout>(layout);
  const [history, setHistory] = useState(() => createLayoutHistory(layout));
  const [firstNode, setFirstNode] = useState<string | null>(null);
  const [trackSegments, setTrackSegments] = useState<string[]>([]);
  const [selectedStation, setSelectedStation] = useState<'receiving' | 'dispatch'>('receiving');
  const [editError, setEditError] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<EditTool>('select');
  const [selectedBinId, setSelectedBinId] = useState<string | null>(layout.bins[0]?.id ?? null);
  const [selectedAisleId, setSelectedAisleId] = useState<string | null>(null);
  const [selectedMachineId, setSelectedMachineId] = useState<string | null>(null);
  const [dragStart, setDragStart] = useState<{ binId: string; x: number; y: number } | null>(null);
  const [attentionTab, setAttentionTab] = useState<'exception' | 'suggested_move'>('exception');

  const [localUnavailableIds, setLocalUnavailableIds] = useState<string[]>([]);
  const [localTasks, setLocalTasks] = useState<SupervisorTaskSummary[]>([]);
  const [showPickForm, setShowPickForm] = useState(false);
  const [pickSkuId, setPickSkuId] = useState('');
  const [pickBinId, setPickBinId] = useState('');
  const [pickQuantity, setPickQuantity] = useState('1');
  const [pickWorkerId, setPickWorkerId] = useState('');
  const [pickOrderRef, setPickOrderRef] = useState('');
  const [pickPending, setPickPending] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [pickNotice, setPickNotice] = useState<string | null>(null);

  const currentLayout = isEditMode ? draftLayout : layout;
  const aisles = Array.from(new Set(currentLayout.bins.map((b) => b.aisleId)));
  const closedCount = aisles.filter((a) =>
    currentLayout.segments.some((s) => s.aisleId === a && s.status === 'CLOSED'),
  ).length;

  const resolvedWorkers = workers ?? DEFAULT_STANDALONE_WORKERS;
  const effectiveUnavailableIds = unavailableWorkerIds ?? localUnavailableIds;
  const effectiveTasks = activeTasks ?? localTasks;
  const runningTasks = useMemo(
    () => effectiveTasks.filter((task) => task.status !== 'completed' && task.status !== 'cancelled'),
    [effectiveTasks],
  );
  const availableWorkers = useMemo(
    () => resolvedWorkers.filter((worker) => !effectiveUnavailableIds.includes(worker.id)),
    [effectiveUnavailableIds, resolvedWorkers],
  );

  const pickableSkus = useMemo(
    () => skus.filter((sku) => getPickBinOptions(skus, stock, currentLayout, runningTasks, sku.id).length > 0),
    [currentLayout, runningTasks, skus, stock],
  );
  const pickBinOptions = useMemo(
    () => (pickSkuId ? getPickBinOptions(skus, stock, currentLayout, runningTasks, pickSkuId) : []),
    [currentLayout, pickSkuId, runningTasks, skus, stock],
  );
  const selectedPickBin = pickBinOptions.find((option) => option.binId === pickBinId) ?? null;

  useEffect(() => {
    if (!pickSkuId && pickableSkus.length > 0) {
      setPickSkuId(pickableSkus[0].id);
    } else if (pickSkuId && !pickableSkus.some((sku) => sku.id === pickSkuId)) {
      setPickSkuId(pickableSkus[0]?.id ?? '');
    }
  }, [pickSkuId, pickableSkus]);

  useEffect(() => {
    if (pickBinOptions.length === 0) {
      if (pickBinId) setPickBinId('');
      return;
    }
    if (!pickBinOptions.some((opt) => opt.binId === pickBinId)) {
      setPickBinId(pickBinOptions[0].binId);
    }
  }, [pickBinId, pickBinOptions]);

  useEffect(() => {
    if (availableWorkers.length === 0) {
      if (pickWorkerId) setPickWorkerId('');
      return;
    }
    if (!availableWorkers.some((worker) => worker.id === pickWorkerId)) {
      setPickWorkerId(availableWorkers[0].id);
    }
  }, [availableWorkers, pickWorkerId]);

  const machineMarkers = useMemo(() => buildMachineMarkers(currentLayout), [currentLayout]);
  const workerMarkers = useMemo(
    () => buildWorkerMarkers(currentLayout, resolvedWorkers, runningTasks, effectiveUnavailableIds),
    [currentLayout, effectiveUnavailableIds, resolvedWorkers, runningTasks],
  );
  const unavailableWithActiveTasks = useMemo(
    () =>
      resolvedWorkers.filter(
        (worker) =>
          effectiveUnavailableIds.includes(worker.id) &&
          runningTasks.some((task) => task.assignedTo === worker.id),
      ),
    [effectiveUnavailableIds, resolvedWorkers, runningTasks],
  );

  const handleToggleWorker = (workerId: string) => {
    if (onToggleWorkerAvailability) {
      onToggleWorkerAvailability(workerId);
      return;
    }
    setLocalUnavailableIds((prev) =>
      prev.includes(workerId) ? prev.filter((id) => id !== workerId) : [...prev, workerId],
    );
  };

  const handleReleasePickSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pickPending) return;
    setPickError(null);
    setPickNotice(null);

    const parsedQty = /^\d+$/.test(pickQuantity.trim()) ? Number(pickQuantity.trim()) : NaN;
    const input: PickOrderReleaseInput = {
      skuId: pickSkuId,
      fromBinId: pickBinId,
      quantity: parsedQty,
      assignedTo: pickWorkerId,
      ...(pickOrderRef.trim() ? { orderRef: pickOrderRef.trim() } : {}),
    };

    const validation = validatePickOrderRelease(
      input,
      currentLayout,
      stock,
      runningTasks,
      effectiveUnavailableIds,
    );
    if (!validation.ok) {
      setPickError(validation.error);
      return;
    }

    setPickPending(true);
    try {
      if (onReleasePickOrder) {
        await onReleasePickOrder(input);
      } else {
        setLocalTasks((prev) => [
          {
            id: `TSK-${Date.now()}`,
            skuId: input.skuId,
            fromBinId: input.fromBinId,
            quantity: input.quantity,
            assignedTo: input.assignedTo,
            status: 'assigned',
          },
          ...prev,
        ]);
      }
      const workerLabel = resolvedWorkers.find((w) => w.id === input.assignedTo)?.label ?? 'worker';
      setPickNotice(`Released pick for ${input.quantity} of ${input.skuId} from Bin ${input.fromBinId} to ${workerLabel}.`);
      setPickQuantity('1');
      setPickOrderRef('');
      setShowPickForm(false);
    } catch (error) {
      setPickError(error instanceof Error ? error.message : 'Failed to release pick order.');
    } finally {
      setPickPending(false);
    }
  };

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
    setHistory(createLayoutHistory(layout));
    setEditError(null);
    setFirstNode(null);
    setTrackSegments([]);
    setDragStart(null);
    setSelectedBinId(layout.bins[0]?.id ?? null);
    setSelectedAisleId(null);
    setSelectedMachineId(null);
    setIsEditMode(true);
  };

  const exitEditMode = () => {
    setEditError(null);
    setFirstNode(null);
    setTrackSegments([]);
    setDragStart(null);
    setSelectedAisleId(null);
    setSelectedMachineId(null);
    setIsEditMode(false);
  };

  const applyEdit = (edit: (current: WarehouseLayout) => WarehouseLayout): boolean => {
    try {
      const next = editLayout(history, edit);
      setHistory(next);
      setDraftLayout(next.present);
      setEditError(null);
      return true;
    } catch (error) {
      setEditError(error instanceof Error ? error.message : 'Layout edit failed.');
      return false;
    }
  };

  const canvasPoint = (e: React.MouseEvent<SVGSVGElement> | React.DragEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / rect.width * draftLayout.width,
      y: (e.clientY - rect.top) / rect.height * draftLayout.height };
  };

  const chooseNode = (id: string) => {
    if (activeTool !== 'aisle') return;
    if (!firstNode) { setFirstNode(id); return; }
    if (firstNode === id) return;
    const from = draftLayout.nodes.find((node) => node.id === firstNode)!;
    const to = draftLayout.nodes.find((node) => node.id === id)!;
    const segmentId = `AISLE_${Date.now()}`;
    applyEdit((current) => addAisle(current, { id: segmentId, from: firstNode, to: id,
      lengthMeters: Math.max(1, Math.round(Math.hypot(to.x - from.x, to.y - from.y) / 12)),
      aisleId: segmentId, status: 'OPEN', isSharedCrossing: false }));
    setFirstNode(null);
  };

  const chooseSegment = (id: string) => {
    if (activeTool === 'machine') {
      setTrackSegments((selected) => selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id]);
    } else if (activeTool === 'select' || activeTool === 'aisle') {
      setSelectedAisleId(id);
      setSelectedMachineId(null);
      setSelectedBinId(null);
    }
  };

  const addTrack = () => {
    if (!trackSegments.length) { setEditError('Select at least one map segment.'); return; }
    applyEdit((current) => addMachineTrack(current, { id: `M${Date.now()}`, name: 'Machine Track',
      segmentIds: trackSegments, cycleSeconds: 42, clearanceBufferSeconds: 4 }));
    setTrackSegments([]);
  };

  const handleDropOnCanvas = (e: React.DragEvent<SVGSVGElement>) => {
    if (!isEditMode) return;
    e.preventDefault();
    const tool = e.dataTransfer.getData('text/plain') as EditTool;
    const { x: rawX, y: rawY } = canvasPoint(e);
    if (tool === 'stations') {
      applyEdit((current) => moveStation(current, selectedStation, rawX, rawY));
      return;
    }
    if (tool !== 'rack') return;
    const nextNum = Math.max(0, ...draftLayout.bins.map((bin) => Number(bin.id.match(/^R(\d+)$/)?.[1] ?? 0))) + 1;
    const newId = `R${String(nextNum).padStart(2, '0')}`;
    const ok = applyEdit((prev) => {
      const placement = resolveNearestRackPlacement(prev, rawX, rawY);
      return addRack(prev, {
        id: newId,
        zoneId: placement.zoneId,
        aisleId: placement.aisleId,
        accessNodeId: placement.accessNodeId,
        x: placement.x,
        y: placement.y,
        maxEnvelope: 'L',
        maxCapacityUnits: 120,
        status: 'OPEN',
      });
    });
    if (ok) {
      setSelectedBinId(newId);
      setSelectedAisleId(null);
      setSelectedMachineId(null);
    }
  };

  const updateSelectedBin = (patch: Partial<{ zoneId: ZoneId; maxEnvelope: SizeEnvelope; maxCapacityUnits: number }>) => {
    if (!selectedBin) return;
    applyEdit((current) => updateRackProperties(current, selectedBin.id, patch));
  };

  const deleteSelectedBin = () => {
    if (!selectedBin) return;
    const binId = selectedBin.id;
    applyEdit((current) => deleteRack(current, binId));
    setSelectedBinId(null);
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isEditMode || !dragStart) return;
    const point = canvasPoint(e);
    const binId = finishRackDrag(dragStart, point);
    setDragStart(null);
    if (binId) {
      applyEdit((current) => moveRack(current, binId, point.x, point.y));
      setSelectedBinId(binId);
      setSelectedAisleId(null);
      setSelectedMachineId(null);
    }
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
                <HighlightWord>{runningTasks.length}</HighlightWord>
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
                <span>{aisles.length} aisles · {currentLayout.zones.length} zones · {currentLayout.bins.length} bins</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowPickForm((prev) => !prev);
                    setPickError(null);
                    setPickNotice(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#d4ff3a] px-4 py-2 text-[14px] font-semibold text-[#0d0e10] transition hover:brightness-95"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Release Pick Order</span>
                </button>
                <button
                  type="button"
                  onClick={enterEditMode}
                  className="inline-flex items-center gap-2 rounded-full border border-[#dcdcd3] bg-[#eeeee8] px-4 py-2 text-[14px] font-medium text-[#0d0e10] transition hover:border-[#0d0e10]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit Layout</span>
                </button>
              </div>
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
                  onClick={() => { const next = undoLayout(history); setHistory(next); setDraftLayout(next.present); }}
                  aria-label="Undo"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-[#dcdcd3] bg-white text-[#0d0e10] hover:border-[#0d0e10]"
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Redo"
                  onClick={() => { const next = redoLayout(history); setHistory(next); setDraftLayout(next.present); }}
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-[#dcdcd3] bg-white text-[#4b4c49]"
                >
                  <Redo2 className="h-4 w-4" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={exitEditMode}
                  className="rounded-full border border-[#dcdcd3] bg-white px-4 py-2 text-[14px] font-medium text-[#0d0e10] hover:border-[#0d0e10]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!validateConnectivity(draftLayout).connected) {
                      setEditError('Receiving must connect to Dispatch before saving.');
                      return;
                    }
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
          {isEditMode && (closedCount > 0 || !validateConnectivity(draftLayout).connected || editError) && (
            <div className="mb-4 flex items-center gap-3 rounded-2xl border border-[#ff3e88]/40 bg-[#ff3e88]/10 px-4 py-3 text-[14px] text-[#0d0e10]">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#b91c1c]" />
              <span>
                <strong>Warning:</strong> {editError ?? (validateConnectivity(draftLayout).connected
                  ? `${closedCount} aisle(s) closed.`
                  : 'Receiving cannot reach Dispatch.')}
              </span>
            </div>
          )}

          {/* Release Pick Order Form */}
          {!isEditMode && pickNotice && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl bg-[#1e6a49] px-4 py-3 text-[14px] font-medium text-white">
              <span>{pickNotice}</span>
              <button type="button" onClick={() => setPickNotice(null)} className="underline">
                Dismiss
              </button>
            </div>
          )}

          {!isEditMode && showPickForm && (
            <form
              onSubmit={(event) => void handleReleasePickSubmit(event)}
              className="mb-4 rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/45 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-[17px] font-semibold text-[#0d0e10]">
                  Release pick order
                </h2>
                <button
                  type="button"
                  onClick={() => setShowPickForm(false)}
                  aria-label="Close release pick order form"
                  className="rounded-full p-1 text-[#4b4c49] hover:text-[#0d0e10]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {pickableSkus.length === 0 ? (
                <p className="mt-2 text-[14px] text-[#4b4c49]">
                  No unreserved open stock is available to pick right now.
                </p>
              ) : (
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="text-[13px] font-medium text-[#4b4c49]">
                    SKU
                    <select
                      aria-label="SKU"
                      value={pickSkuId}
                      onChange={(e) => setPickSkuId(e.target.value)}
                      className="mt-1 block w-full rounded-xl border border-[#dcdcd3] bg-white px-3 py-2 text-[14px] text-[#0d0e10]"
                    >
                      {pickableSkus.map((sku) => (
                        <option key={sku.id} value={sku.id}>
                          {sku.id} · {sku.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="text-[13px] font-medium text-[#4b4c49]">
                    Source bin
                    <select
                      aria-label="Source bin"
                      value={pickBinId}
                      onChange={(e) => setPickBinId(e.target.value)}
                      className="mt-1 block w-full rounded-xl border border-[#dcdcd3] bg-white px-3 py-2 text-[14px] text-[#0d0e10]"
                    >
                      {pickBinOptions.map((option) => (
                        <option key={option.binId} value={option.binId}>
                          {option.binId} · {option.availableQuantity} avail{option.aisleClosed ? ' (Closed)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="text-[13px] font-medium text-[#4b4c49]">
                    Quantity
                    <input
                      aria-label="Quantity"
                      type="number"
                      min={1}
                      max={selectedPickBin?.availableQuantity ?? 1}
                      value={pickQuantity}
                      onChange={(e) => setPickQuantity(e.target.value)}
                      required
                      className="mt-1 block w-full rounded-xl border border-[#dcdcd3] bg-white px-3 py-2 text-[14px] text-[#0d0e10]"
                    />
                  </label>

                  <label className="text-[13px] font-medium text-[#4b4c49]">
                    Assign worker
                    <select
                      aria-label="Assign worker"
                      value={pickWorkerId}
                      onChange={(e) => setPickWorkerId(e.target.value)}
                      disabled={availableWorkers.length === 0}
                      className="mt-1 block w-full rounded-xl border border-[#dcdcd3] bg-white px-3 py-2 text-[14px] text-[#0d0e10] disabled:opacity-50"
                    >
                      {availableWorkers.length === 0 ? (
                        <option value="">No available workers</option>
                      ) : (
                        availableWorkers.map((worker) => (
                          <option key={worker.id} value={worker.id}>
                            {worker.label}
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <label className="text-[13px] font-medium text-[#4b4c49] sm:col-span-2">
                    Order reference (optional)
                    <input
                      aria-label="Order reference"
                      type="text"
                      placeholder="ORD-101"
                      value={pickOrderRef}
                      onChange={(e) => setPickOrderRef(e.target.value)}
                      className="mt-1 block w-full rounded-xl border border-[#dcdcd3] bg-white px-3 py-2 text-[14px] text-[#0d0e10]"
                    />
                  </label>

                  <div className="flex items-end sm:col-span-2">
                    <button
                      type="submit"
                      disabled={pickPending || availableWorkers.length === 0 || !pickBinId}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#0d0e10] px-5 py-2.5 text-[14px] font-semibold text-white transition hover:opacity-90 disabled:opacity-40"
                    >
                      {pickPending ? 'Releasing...' : 'Release pick order'}
                    </button>
                  </div>
                </div>
              )}

              {pickError && (
                <p role="alert" className="mt-3 text-[13px] font-medium text-[#b91c1c]">
                  {pickError}
                </p>
              )}
            </form>
          )}

          {/* 2D Interactive SVG Map */}
          <div className="relative overflow-x-auto rounded-[18px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-2">
            <svg
              viewBox={`0 0 ${currentLayout.width} ${currentLayout.height}`}
              onDragOver={(e) => isEditMode && e.preventDefault()}
              onDrop={handleDropOnCanvas}
              onPointerUp={handleSvgPointerUp}
              onPointerLeave={() => setDragStart(null)}
              onPointerCancel={() => setDragStart(null)}
              className={`min-w-[620px] w-full rounded-xl bg-white ${isEditMode ? 'select-none' : ''}`}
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
                    onClick={() => isEditMode ? chooseSegment(seg.id) : seg.aisleId && onToggleAisle(seg.aisleId)}
                    className={isEditMode && activeTool === 'machine' ? 'cursor-pointer' : ''}
                  >
                    <line
                      x1={from.x}
                      y1={from.y}
                      x2={to.x}
                      y2={to.y}
                      stroke={stroke}
                      strokeWidth={trackSegments.includes(seg.id) || selectedAisleId === seg.id ? 10 : seg.status === 'CLOSED' ? 6 : 4}
                      strokeDasharray={seg.isSharedCrossing ? '7 5' : undefined}
                      strokeLinecap="round"
                    />
                    {isEditMode && <line x1={from.x} y1={from.y} x2={to.x} y2={to.y}
                      stroke="transparent" strokeWidth={18} className="cursor-pointer" />}
                  </g>
                );
              })}

              {isEditMode && activeTool === 'aisle' && currentLayout.nodes.map((node) => (
                <circle key={node.id} cx={node.x} cy={node.y} r={firstNode === node.id ? 10 : 7}
                  fill={firstNode === node.id ? '#ff3e88' : '#d4ff3a'} stroke="#0d0e10"
                  className="cursor-pointer" onClick={() => chooseNode(node.id)}>
                  <title>{node.id}</title>
                </circle>
              ))}

              {/* Rack Bins */}
              {currentLayout.bins.map((bin) => {
                const isSelected = isEditMode && selectedBinId === bin.id;
                return (
                  <g
                    key={bin.id}
                    onPointerDown={(e) => {
                      if (!isEditMode || activeTool !== 'select') return;
                      const svg = e.currentTarget.ownerSVGElement;
                      if (!svg) return;
                      const rect = svg.getBoundingClientRect();
                      setDragStart({
                        binId: bin.id,
                        x: ((e.clientX - rect.left) / rect.width) * draftLayout.width,
                        y: ((e.clientY - rect.top) / rect.height) * draftLayout.height,
                      });
                    }}
                    onClick={() => { if (isEditMode) { setSelectedBinId(bin.id); setSelectedAisleId(null); setSelectedMachineId(null); } }}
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

              {/* Machine Track Markers */}
              {machineMarkers.map((marker) => (
                <g key={marker.id} transform={`translate(${marker.x}, ${marker.y})`}>
                  <circle r="15" fill="#7c3aed" opacity="0.18" />
                  <circle r="8" fill="#7c3aed" stroke="#ffffff" strokeWidth="1.5" />
                  <title>{marker.label}</title>
                </g>
              ))}

              {/* Worker Markers (Live Mode) */}
              {!isEditMode &&
                workerMarkers.map((marker) => (
                  <g key={marker.id} transform={`translate(${marker.x}, ${marker.y})`}>
                    <circle
                      r="9"
                      fill={marker.status === 'unavailable' ? '#ff3e88' : '#0d9488'}
                      stroke="#ffffff"
                      strokeWidth="1.5"
                    />
                    <text y="3" textAnchor="middle" className="fill-white text-[8px] font-bold">
                      {marker.label.replace('Worker ', 'W')}
                    </text>
                    <title>
                      {marker.label} · {marker.status === 'unavailable' ? 'Unavailable' : 'Available'}
                      {marker.activeTaskId ? ` · ${marker.activeTaskId}` : ''}
                    </title>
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
                      draggable={tool.id === 'rack' || tool.id === 'stations'}
                      onDragStart={(event) => event.dataTransfer.setData('text/plain', tool.id)}
                      onClick={() => { setActiveTool(tool.id); setFirstNode(null); }}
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
            {isEditMode && activeTool === 'aisle' && (
              <p className="mt-2 text-center text-sm">Click two green nodes on the map to add an aisle.</p>
            )}
            {isEditMode && activeTool === 'machine' && (
              <div className="mt-2 flex flex-wrap items-center justify-center gap-3 text-sm">
                <span>Click route segments, then</span>
                <button type="button" onClick={addTrack} className="rounded-full bg-[#d4ff3a] px-3 py-1 font-semibold">Add machine track</button>
                <span>Select an existing track below to remove it.</span>
              </div>
            )}
            {isEditMode && activeTool === 'stations' && (
              <div className="mt-2 flex items-center justify-center gap-3 text-sm">
                <select aria-label="Station to move" value={selectedStation}
                  onChange={(event) => setSelectedStation(event.target.value as 'receiving' | 'dispatch')}>
                  <option value="receiving">Receiving</option><option value="dispatch">Dispatch</option>
                </select>
                <span>Drag Stations onto the map to move the selected station.</span>
              </div>
            )}
          </div>

          {/* Quick Aisle Chips & Worker Availability Toggles */}
          {!isEditMode && (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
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

              <div className="flex flex-wrap items-center gap-2 border-t border-[#eeeee8] pt-3">
                <span className="text-[12px] font-semibold uppercase tracking-wider text-[#4b4c49]">
                  Workers
                </span>
                {resolvedWorkers.length === 0 ? (
                  <span className="text-[13px] text-[#4b4c49]">No workers registered.</span>
                ) : (
                  resolvedWorkers.map((worker) => {
                    const isUnavailable = effectiveUnavailableIds.includes(worker.id);
                    const activeCount = runningTasks.filter((t) => t.assignedTo === worker.id).length;
                    return (
                      <button
                        key={worker.id}
                        type="button"
                        aria-pressed={isUnavailable}
                        onClick={() => handleToggleWorker(worker.id)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition ${
                          isUnavailable
                            ? 'border-[#ff3e88] bg-[#ff3e88]/10 text-[#b91c1c]'
                            : 'border-[#dcdcd3] bg-white text-[#0d0e10] hover:border-[#0d0e10]'
                        }`}
                      >
                        {isUnavailable ? (
                          <UserX className="h-3.5 w-3.5" />
                        ) : (
                          <UserCheck className="h-3.5 w-3.5 text-[#1e6a49]" />
                        )}
                        <span>
                          {worker.label} · {isUnavailable ? 'Unavailable' : 'Available'}
                          {isUnavailable && activeCount > 0 ? ` (${activeCount} active)` : ''}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {unavailableWithActiveTasks.length > 0 && (
                <div className="flex items-center gap-2.5 rounded-2xl border border-[#ff3e88]/40 bg-[#ff3e88]/10 px-4 py-2.5 text-[13px] text-[#0d0e10]">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[#b91c1c]" />
                  <span>
                    {unavailableWithActiveTasks.map((w) => w.label).join(', ')} marked unavailable while holding active tasks. New pick orders will skip them.
                  </span>
                </div>
              )}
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
                {selectedBin && !selectedAisleId && !selectedMachineId && (
                  <span className="rounded-full bg-[#eeeee8] px-3 py-1 font-mono text-[12px] font-medium text-[#0d0e10]">
                    Rack · {selectedBin.id}
                  </span>
                )}
              </div>

              <div className="mt-4">
                <p className="mb-2 text-sm font-medium">Machine tracks</p>
                <div className="flex flex-wrap gap-2">
                  {currentLayout.machines.map((machine) => (
                    <button key={machine.id} type="button"
                      onClick={() => { setSelectedMachineId(machine.id); setSelectedAisleId(null); setSelectedBinId(null); }}
                      className={`rounded-full border px-3 py-1 text-sm ${selectedMachineId === machine.id ? 'border-[#0d0e10] bg-[#d4ff3a]' : 'border-[#dcdcd3]'}`}>
                      {machine.name}
                    </button>
                  ))}
                </div>
              </div>
              {selectedMachineId ? (
                <div className="mt-5 space-y-3">
                  <p className="font-mono text-sm">{selectedMachineId}</p>
                  <button type="button" onClick={() => {
                    applyEdit((current) => deleteMachineTrack(current, selectedMachineId));
                    setSelectedMachineId(null);
                  }} className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-[#ff3e88] px-4 py-2.5 text-[14px] font-semibold text-[#b91c1c]">
                    <Trash2 className="h-4 w-4" /> Remove machine track
                  </button>
                </div>
              ) : selectedAisleId ? (
                <div className="mt-5 space-y-4">
                  <p className="font-mono text-sm">{selectedAisleId}</p>
                  <button type="button" onClick={() => {
                    applyEdit((current) => deleteAisle(current, selectedAisleId));
                    if (!draftLayout.machines.some((machine) => machine.segmentIds.includes(selectedAisleId))) {
                      setSelectedAisleId(null);
                    }
                  }} className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-[#ff3e88] px-4 py-2.5 text-[14px] font-semibold text-[#b91c1c]">
                    <Trash2 className="h-4 w-4" /> Remove aisle
                  </button>
                </div>
              ) : selectedBin ? (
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
