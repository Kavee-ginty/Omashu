import { readableText } from './displayText';
import { configureShelves, reconcileShelves, physicalRackId, rackShelves, locationLabel } from '../modules/layout/shelves';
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
  Users,
  X,
} from 'lucide-react';
import type {
  CustomerOrderLineInput,
  IntakeManifest,
  SizeEnvelope,
  SKU,
  SortCart,
  StockRecord,
  WarehouseLayout,
  ZoneId,
} from '../types';
import type { ApiCustomerOrder, FloorApproval, ReleaseCustomerOrderInput, WarehouseSnapshot } from '../api/liveWarehouse';
import type { WorkerFeedTask } from './FloorWorkerView';
import {
  addAisle,
  addMachineTrack,
  addRack,
  createDaraz500LayoutPreset,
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
  finishRackDrag,
  resolveNearestRackPlacement,
  selectLeastBusyWorker,
  type SupervisorTaskSummary,
  type SupervisorWorkerOption,
  updateRackProperties,
} from './mapHelpers';
import { getOpenStockBySku, getReservedPickBySku, validateOrderDraft } from './pipelineHelpers';
import { aisleName, warehouseAisles, WarehousePlan, rackCenter } from './WarehousePlan';
import type { SupervisorPage } from './DailyNavigation';

export interface MapViewProps {
  page?: SupervisorPage;
  onNavigate?: (page: SupervisorPage) => void;
  layout: WarehouseLayout;
  attentionItems: FloorApproval[];
  onToggleAisle: (aisleId: string) => void;
  onApproveAttention: (id: string) => void;
  onDismissAttention: (id: string) => void;
  onSaveLayout: (nextLayout: WarehouseLayout) => Promise<unknown> | void;
  skus?: SKU[];
  stock?: StockRecord[];
  workers?: SupervisorWorkerOption[];
  unavailableWorkerIds?: string[];
  activeTasks?: SupervisorTaskSummary[];
  tasks?: WorkerFeedTask[];
  sortCarts?: SortCart[];
  activeManifest?: IntakeManifest | null;
  orders?: ApiCustomerOrder[];
  onToggleWorkerAvailability?: (workerId: string) => void;
  onReleaseCustomerOrder?: (input: ReleaseCustomerOrderInput) => Promise<ApiCustomerOrder | void> | void;
  onApplyDaraz500Preset?: () => Promise<WarehouseSnapshot | void>;
}

type EditTool = 'select' | 'rack' | 'aisle' | 'machine' | 'stations';
const ENVELOPES: SizeEnvelope[] = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL'];
const DEFAULT_STANDALONE_WORKERS: SupervisorWorkerOption[] = [
  { id: 'worker-1', label: 'Worker 1' },
  { id: 'worker-2', label: 'Worker 2' },
];

export function MapView({
  layout,
  page,
  onNavigate,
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
  tasks,
  orders = [],
  onToggleWorkerAvailability,
  onReleaseCustomerOrder,
}: MapViewProps) {
  const [localPage, setLocalPage] = useState<SupervisorPage>('map');
  const screen = page ?? localPage;
  const isEditMode = screen === 'layout';
  const [inspected, setInspected] = useState<string | null>(null);
  const [draftLayout, setDraftLayout] = useState<WarehouseLayout>(layout);
  const [history, setHistory] = useState(() => createLayoutHistory(layout));
  const [firstNode, setFirstNode] = useState<string | null>(null);
  const [trackSegments, setTrackSegments] = useState<string[]>([]);
  const [selectedStation, setSelectedStation] = useState<'receiving' | 'dispatch'>('receiving');
  const [editError, setEditError] = useState<string | null>(null);
  const [presetPending, setPresetPending] = useState(false);
  const [activeTool, setActiveTool] = useState<EditTool>('select');
  const [selectedBinId, setSelectedBinId] = useState<string | null>(null);
  const [selectedAisleId, setSelectedAisleId] = useState<string | null>(null);
  const [selectedMachineId, setSelectedMachineId] = useState<string | null>(null);
  const [dragStart, setDragStart] = useState<{ binId: string; x: number; y: number } | null>(null);

  const [localUnavailableIds, setLocalUnavailableIds] = useState<string[]>([]);
  const [localTasks, setLocalTasks] = useState<SupervisorTaskSummary[]>([]);
  const [localFeedTasks, setLocalFeedTasks] = useState<WorkerFeedTask[]>([]);
  const [showOrderForm, setShowOrderForm] = useState(false);
  const [orderLines, setOrderLines] = useState<{ skuId: string; quantity: string }[]>([
    { skuId: '', quantity: '1' },
  ]);
  const [orderWorkerId, setOrderWorkerId] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const [orderPending, setOrderPending] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [orderNotice, setOrderNotice] = useState<string | null>(null);

  const currentLayout = isEditMode ? draftLayout : layout;
  const aisles = warehouseAisles(currentLayout);
  const closedCount = aisles.filter((a) =>
    currentLayout.segments.some((s) => s.aisleId === a && s.status === 'CLOSED'),
  ).length;

  const resolvedWorkers = workers ?? DEFAULT_STANDALONE_WORKERS;
  const effectiveUnavailableIds = unavailableWorkerIds ?? localUnavailableIds;
  const effectiveTasks = activeTasks ?? localTasks;
  const effectiveFeedTasks = tasks ?? localFeedTasks;
  const runningTasks = useMemo(
    () => effectiveTasks.filter((task) => task.status !== 'completed' && task.status !== 'cancelled'),
    [effectiveTasks],
  );
  const availableWorkers = useMemo(
    () => resolvedWorkers.filter((worker) => !effectiveUnavailableIds.includes(worker.id)),
    [effectiveUnavailableIds, resolvedWorkers],
  );

  const reservedBySku = useMemo(
    () => getReservedPickBySku(effectiveFeedTasks, effectiveTasks, currentLayout),
    [currentLayout, effectiveFeedTasks, effectiveTasks],
  );
  const openStockBySku = useMemo(
    () => getOpenStockBySku(stock, currentLayout, { pendingOrders: orders, reservedBySku }),
    [currentLayout, orders, reservedBySku, stock],
  );
  const orderableSkus = useMemo(
    () => skus.filter((sku) => (openStockBySku.get(sku.id) ?? 0) > 0),
    [openStockBySku, skus],
  );
  const defaultSkuId = orderableSkus[0]?.id ?? skus[0]?.id ?? '';

  useEffect(() => {
    setOrderLines((prev) => {
      if (prev.length === 0) {
        return [{ skuId: defaultSkuId, quantity: '1' }];
      }
      const needsSync = prev.some((line) => !line.skuId && defaultSkuId);
      if (!needsSync) return prev;
      return prev.map((line) => (line.skuId ? line : { ...line, skuId: defaultSkuId }));
    });
  }, [defaultSkuId]);

  useEffect(() => {
    if (orderWorkerId && !availableWorkers.some((worker) => worker.id === orderWorkerId)) {
      setOrderWorkerId('');
    }
  }, [availableWorkers, orderWorkerId]);

  const handleToggleWorker = (workerId: string) => {
    if (onToggleWorkerAvailability) {
      onToggleWorkerAvailability(workerId);
      return;
    }
    setLocalUnavailableIds((prev) =>
      prev.includes(workerId) ? prev.filter((id) => id !== workerId) : [...prev, workerId],
    );
  };

  const handleAddOrderLine = () => {
    const used = new Set(orderLines.map((line) => line.skuId));
    const nextSku = orderableSkus.find((sku) => !used.has(sku.id))?.id ?? defaultSkuId;
    setOrderLines((prev) => [...prev, { skuId: nextSku, quantity: '1' }]);
    setOrderError(null);
  };

  const handleUpdateOrderLine = (index: number, patch: Partial<{ skuId: string; quantity: string }>) => {
    setOrderLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
    setOrderError(null);
  };

  const handleRemoveOrderLine = (index: number) => {
    setOrderLines((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));
    setOrderError(null);
  };

  function orderContents(lines: CustomerOrderLineInput[]) {
    return lines.map(line => {
      const sku = skus.find(item => item.id === line.skuId);
      const unit = sku?.handlingUnit ?? 'unit';
      return line.quantity + ' ' + unit + (line.quantity === 1 ? '' : 's') + ' of ' + (sku?.name ?? line.skuId);
    }).join(', ');
  }

  const handleReleaseOrderSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (orderPending) return;
    setOrderError(null);
    setOrderNotice(null);

    const parsedLines: CustomerOrderLineInput[] = orderLines.map((line) => ({
      skuId: line.skuId.trim(),
      quantity: /^\d+$/.test(line.quantity.trim()) ? Number(line.quantity.trim()) : NaN,
    }));

    const trimmedRef = orderRef.trim();
    const validation = validateOrderDraft(parsedLines, stock, skus, currentLayout, {
      ...(trimmedRef ? { orderRef: trimmedRef } : {}),
      pendingOrders: orders,
      reservedBySku,
    });
    if (!validation.ok) {
      setOrderError(validation.error);
      return;
    }

    if (orderWorkerId && effectiveUnavailableIds.includes(orderWorkerId)) {
      setOrderError('Selected worker is marked unavailable.');
      return;
    }

    setOrderPending(true);
    try {
      if (onReleaseCustomerOrder) {
        const created = await onReleaseCustomerOrder({
          ...(trimmedRef ? { orderRef: trimmedRef } : {}),
          lines: parsedLines,
          ...(orderWorkerId ? { assignedTo: orderWorkerId } : {}),
        });
        if (created && 'status' in created) {
          if (created.status === 'PENDING') {
            setOrderNotice(`Queued ${orderContents(parsedLines)}. Waiting for an available worker.`);
          } else {
            const workerLabel =
              resolvedWorkers.find((w) => w.id === created.assignedTo)?.label ?? 'available worker';
            setOrderNotice(
              `Sent ${orderContents(parsedLines)} to ${workerLabel} for picking.`,
            );
          }
        } else {
          setOrderNotice(`Sent ${orderContents(parsedLines)} for picking.`);
        }
      } else {
        const chosenWorker =
          (orderWorkerId ? availableWorkers.find((w) => w.id === orderWorkerId) : null) ??
          selectLeastBusyWorker(resolvedWorkers, runningTasks, effectiveUnavailableIds);
        const taskId = `TSK-${Date.now()}`;
        const totalQty = parsedLines.reduce((sum, line) => sum + line.quantity, 0);
        setLocalTasks((prev) => [
          {
            id: taskId,
            skuId: parsedLines[0].skuId,
            quantity: totalQty,
            assignedTo: chosenWorker?.id,
            status: 'assigned',
          },
          ...prev,
        ]);
        setLocalFeedTasks((prev) => [
          {
            id: taskId,
            kind: 'Pick',
            skuName: parsedLines.map((l) => l.skuId).join(', '),
            quantityLabel: `${totalQty} units`,
            zoneLabel: 'Floor',
            aisleLabel: 'Aisle',
            binId: '',
            routeSummary: 'Standalone local order',
            distanceMeters: 0,
            etaSeconds: 1,
            step: 'Assigned',
            isBatch: true,
            stops: parsedLines.map((line, idx) => ({
              id: `STP-${taskId}-${idx}`,
              stopIndex: idx,
              skuId: line.skuId,
              binId: '',
              quantity: line.quantity,
              status: 'PENDING',
            })),
            activeStop: null,
            pathNodeIds: [],
          },
          ...prev,
        ]);
        setOrderNotice(
          chosenWorker
            ? `Sent ${orderContents(parsedLines)} to ${chosenWorker.label} for picking.`
            : `Queued ${orderContents(parsedLines)} for picking.`,
        );
      }

      setOrderLines([{ skuId: defaultSkuId, quantity: '1' }]);
      setOrderRef('');
      setOrderWorkerId('');
      setShowOrderForm(false);
    } catch (error) {
      setOrderError(error instanceof Error ? error.message : 'Could not create the pick-up order.');
    } finally {
      setOrderPending(false);
    }
  };

  const selectedBin = currentLayout.bins.find((b) => b.id === selectedBinId) ?? null;
  const exitEditMode = () => {
    setEditError(null);
    setFirstNode(null);
    setTrackSegments([]);
    setDragStart(null);
    setSelectedAisleId(null);
    setSelectedMachineId(null);
    go('map');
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

  function svgPoint(svg: SVGSVGElement, x: number, y: number) {
    const matrix = svg.getScreenCTM();
    if (!matrix) return {x:0,y:0};
    return new DOMPoint(x,y).matrixTransform(matrix.inverse());
  }
  const canvasPoint = (e: React.MouseEvent<SVGSVGElement>) => svgPoint(e.currentTarget,e.clientX,e.clientY);
  const selectRack = (id: string) => {setSelectedBinId(id);setSelectedAisleId(null);setSelectedMachineId(null);};

  const chooseNode = (id: string) => {
    if (activeTool !== 'aisle') return;
    if (!firstNode) { setFirstNode(id); return; }
    if (firstNode === id) return;
    const from = draftLayout.nodes.find((node) => node.id === firstNode)!;
    const to = draftLayout.nodes.find((node) => node.id === id)!;
    const existing = warehouseAisles(draftLayout);
    const numbered = existing.filter(id => /^A\d+$/i.test(id));
    const nextNumber = Math.max(0, ...numbered.map(id => Number(id.slice(1)))) + existing.length - numbered.length + 1;
    const segmentId = `A${nextNumber}`;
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

  const placeTool = (tool: EditTool, rawX: number, rawY: number) => {
    if (tool === 'stations') {
      if (applyEdit((current) => moveStation(current, selectedStation, rawX, rawY))) setActiveTool('select');
      return;
    }
    if (tool !== 'rack') return;
    const nextNum = Math.max(0, ...draftLayout.bins.map((bin) => Number(bin.id.match(/^R(\d+)$/)?.[1] ?? 0))) + 1;
    const newId = `R${String(nextNum).padStart(2, '0')}`;
    const ok = applyEdit((prev) => {
      const placement = resolveNearestRackPlacement(prev, rawX, rawY);
      return configureShelves(addRack(prev, {
        id: newId,
        zoneId: placement.zoneId,
        aisleId: placement.aisleId,
        accessNodeId: placement.accessNodeId,
        x: placement.x,
        y: placement.y,
        maxEnvelope: 'L',
        maxCapacityUnits: 120,
        status: 'OPEN',
      }), newId, 3);
    });
    if (ok) {
      setActiveTool('select');
      setSelectedBinId(newId);
      setSelectedAisleId(null);
      setSelectedMachineId(null);
    }
  };

  const updateSelectedBin = (patch: Partial<Pick<import('../types').RackBin, 'zoneId' | 'maxEnvelope' | 'maxCapacityUnits' | 'handlingSeconds' | 'status' | 'allowedHandlingUnits'>>) => {
    if (!selectedBin) return;
    applyEdit((current) => {
      const next = updateRackProperties(current, selectedBin.id, patch);
      return {...next, bins: next.bins.map(bin => physicalRackId(bin) === physicalRackId(selectedBin) && patch.zoneId ? {...bin, zoneId: patch.zoneId} : bin.id === selectedBin.id ? {...bin, ...patch} : bin)};
    });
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
      applyEdit(current => {
        const placement = resolveNearestRackPlacement(current, point.x, point.y);
        const moved = moveRack(current, binId, placement.x, placement.y);
        return {...moved, bins: moved.bins.map(bin => physicalRackId(bin) === physicalRackId(current.bins.find(row => row.id === binId)!) ? {...bin, ...placement} : bin)};
      });
      setSelectedBinId(binId);
      setSelectedAisleId(null);
      setSelectedMachineId(null);
    }
  };

  function go(next: SupervisorPage) {
    setLocalPage(next);
    onNavigate?.(next);
  }
  const selectedClosed = layout.segments.some(s => s.aisleId === inspected && s.status === 'CLOSED');
  const pending = attentionItems.filter(item => item.status === 'PENDING');
  if (screen === 'map') return <section className="ops-page ops-map-page">
    <div className="ops-heading"><h1>Floor map</h1>{pending.length > 0 && <button className="ops-primary" onClick={() => go('attention')}><AlertTriangle/>{'Review '+pending.length+' '+(pending.length === 1 ? 'issue' : 'issues')}</button>}</div>
    <div className="ops-card ops-floor">
      <div className="ops-floor-title"><h2>Warehouse floor</h2><span>{aisles.length} aisles · {closedCount ? closedCount+' closed' : 'All aisles open'}</span></div>
      <WarehousePlan layout={layout} selectedAisle={inspected} onSelectAisle={setInspected}/>
      <div className="ops-map-key"><span><i className="shelf-key"/>Storage rack</span><span><i className="track-key"/>Machine track</span>{closedCount > 0 && <span><i className="closed-key"/>Closed aisle</span>}</div>
      <div className="ops-aisles" aria-label="Inspect aisle">{aisles.map(id => <button key={id} aria-pressed={inspected === id} onClick={() => setInspected(id)}>{aisleName(id, layout)}</button>)}</div>
      {inspected && <div className="ops-selection"><div><strong>{aisleName(inspected, layout)}</strong><p>{selectedClosed ? 'Closed to tasks' : 'Open to tasks'}</p></div>
        <button className="ops-secondary" onClick={()=>onToggleAisle(inspected)}>{selectedClosed ? 'Reopen aisle' : 'Close aisle'}</button></div>}
    </div></section>;
  if (screen === 'attention') return <section className="ops-page"><h1>Alerts &amp; approvals</h1>
    {!pending.length && <div className="ops-card ops-empty"><Check size={30}/><h2>All clear</h2><p>No decisions waiting.</p></div>}
    {pending.map(item => {
      const task = effectiveFeedTasks.find(t=>t.id === item.taskId);
      const destination = layout.bins.find(bin => bin.id === task?.binId);
      const blockedDestination = Boolean(item.reportedAisleId && destination?.aisleId === item.reportedAisleId);
      const needsNewTask = blockedDestination && !task?.isBatch;
      return <article className="ops-card ops-decision"  key={item.id}>
        <span className="ops-type">{item.kind === 'exception' ? 'Blocked route' : 'Stock move'}</span>
        <h2>{needsNewTask ? 'Destination needs reassignment' : item.kind === 'exception' ? 'Review reroute' : readableText(item.title)}</h2>
        {task && <p><strong>{task.skuName}</strong> · Destination: {task.aisleLabel}, Bin {task.binId}</p>}
        {item.reportedAisleId && <p><strong>{aisleName(item.reportedAisleId, layout)} reported blocked</strong></p>}
        <p>{readableText(item.why)}</p>
        {item.kind === 'exception' && <p>{needsNewTask ? 'The destination is inside the reported aisle. Keep this task on hold and arrange a new destination before the worker continues.' : blockedDestination ? 'Approval searches for an eligible bin outside the blocked aisle. Stops without an eligible bin stay blocked.' : 'Approval checks for an open route around the reported aisle.'}</p>}
        <div className="ops-secondary-row"><button className="ops-primary" disabled={needsNewTask} onClick={()=>onApproveAttention(item.id)}><Check/>{item.kind === 'exception' ? 'Approve reroute' : 'Approve stock move'}</button>
        <button className="ops-secondary" onClick={()=>onDismissAttention(item.id)}>Dismiss request</button></div>
        {item.taskId && <details className="ops-details"><summary>Task reference</summary>{item.taskId}</details>}
      </article>;
    })}</section>;
  if (screen === 'team') return <section className="ops-page"><h1>Team availability</h1><div className="ops-card ops-list">
    {resolvedWorkers.length === 0 && <p>No workers registered.</p>}
    {resolvedWorkers.map(worker=>{
      const paused = effectiveUnavailableIds.includes(worker.id);
      const count = runningTasks.filter(t=>t.assignedTo === worker.id).length;
      return <article key={worker.id}><Users/><div><strong>{worker.label}</strong><p>{paused ? 'New assignments paused' : 'Accepting new assignments'} · {count} {count === 1 ? 'task' : 'tasks'} in progress</p></div>
        <button className="ops-secondary" onClick={()=>handleToggleWorker(worker.id)}>{paused ? 'Resume assignments' : 'Pause new assignments'}</button></article>;
    })}</div></section>;

  if (screen === 'orders') return <section className="ops-page"><div className="ops-heading"><h1>Pick-up orders</h1>{!showOrderForm && <button className="ops-primary" onClick={()=>setShowOrderForm(true)}><Plus/>Create pick-up order</button>}</div>
          {!isEditMode && orderNotice && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl bg-[#1e6a49] px-4 py-3 text-[14px] font-medium text-white">
              <span>{orderNotice}</span>
              <button type="button" onClick={() => setOrderNotice(null)} className="underline">
                Dismiss
              </button>
            </div>
          )}

          {!isEditMode && showOrderForm && (
            <form
              onSubmit={(event) => void handleReleaseOrderSubmit(event)}
              className="mb-4 rounded-2xl border border-[#dcdcd3] bg-[#eeeee8]/45 p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-[17px] font-semibold text-[#0d0e10]">
                  Create pick-up order
                </h2>
                <button
                  type="button"
                  onClick={() => setShowOrderForm(false)}
                  aria-label="Close pick-up order form"
                  className="rounded-full p-1 text-[#4b4c49] hover:text-[#0d0e10]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {orderableSkus.length === 0 ? (
                <p className="mt-2 text-[14px] text-[#4b4c49]">
                  No unreserved open-aisle stock is available to fulfill a pick-up order right now.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  <div className="space-y-2">
                    {orderLines.map((line, index) => (
                      <div key={`order-line-${index}`} className="grid gap-2 sm:grid-cols-12 sm:items-end">
                        <label className="text-[13px] font-medium text-[#4b4c49] sm:col-span-7">
                          SKU line {index + 1}
                          <select
                            aria-label={`Order SKU ${index + 1}`}
                            value={line.skuId}
                            onChange={(e) => handleUpdateOrderLine(index, { skuId: e.target.value })}
                            className="mt-1 block w-full rounded-xl border border-[#dcdcd3] bg-white px-3 py-2 text-[14px] text-[#0d0e10]"
                          >
                            <option value="">Select SKU</option>
                            {skus.map((sku) => {
                              const openUnits = openStockBySku.get(sku.id) ?? 0;
                              return (
                                <option key={sku.id} value={sku.id}>
                                  {sku.name} ({openUnits} available)
                                </option>
                              );
                            })}
                          </select>
                        </label>

                        <div className="text-[13px] font-medium text-[#4b4c49] sm:col-span-3">
                          Qty
                          <div className="mt-1 flex items-center rounded-xl border border-[#dcdcd3] bg-white">
                          <button type="button" aria-label={`Decrease quantity line ${index + 1}`} disabled={orderPending || Number(line.quantity) <= 1} onClick={() => handleUpdateOrderLine(index, { quantity: String(Math.max(1, (Number(line.quantity) || 1) - 1)) })} className="shrink-0 p-2 disabled:opacity-40"><Minus className="h-4 w-4" /></button>
                          <input
                            aria-label={`Quantity line ${index + 1}`}
                            type="number"
                            min={1}
                            max={openStockBySku.get(line.skuId) ?? 0}
                            step={1}
                            value={line.quantity}
                            onChange={(e) => handleUpdateOrderLine(index, { quantity: e.target.value })}
                            required
                            className="min-w-0 w-full bg-transparent py-2 text-center text-[14px] text-[#0d0e10]"
                          />
                          <button type="button" aria-label={`Increase quantity line ${index + 1}`} disabled={orderPending || Number(line.quantity) >= (openStockBySku.get(line.skuId) ?? 0)} onClick={() => handleUpdateOrderLine(index, { quantity: String(Math.min(openStockBySku.get(line.skuId) ?? 0, (Number(line.quantity) || 0) + 1)) })} className="shrink-0 p-2 disabled:opacity-40"><Plus className="h-4 w-4" /></button>
                          </div>
                        </div>

                        <div className="sm:col-span-2">
                          <button
                            type="button"
                            disabled={orderLines.length <= 1}
                            onClick={() => handleRemoveOrderLine(index)}
                            className="w-full rounded-xl border border-[#dcdcd3] bg-white px-3 py-2 text-[13px] font-medium text-[#4b4c49] hover:border-[#0d0e10] hover:text-[#0d0e10] disabled:opacity-40"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={handleAddOrderLine}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#dcdcd3] bg-white px-3.5 py-1.5 text-[13px] font-medium text-[#0d0e10] hover:border-[#0d0e10]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add item</span>
                    </button>
                  </div>

                  <div className="grid gap-3 pt-1 sm:grid-cols-3">
                    <label className="text-[13px] font-medium text-[#4b4c49]">
                      Order reference (optional)
                      <input
                        aria-label="Order reference"
                        type="text"
                        placeholder="ORD-101"
                        value={orderRef}
                        onChange={(e) => setOrderRef(e.target.value)}
                        className="mt-1 block w-full rounded-xl border border-[#dcdcd3] bg-white px-3 py-2 text-[14px] text-[#0d0e10]"
                      />
                    </label>

                    <label className="text-[13px] font-medium text-[#4b4c49]">
                      Assign worker
                      <select
                        aria-label="Assign worker"
                        value={orderWorkerId}
                        onChange={(e) => setOrderWorkerId(e.target.value)}
                        className="mt-1 block w-full rounded-xl border border-[#dcdcd3] bg-white px-3 py-2 text-[14px] text-[#0d0e10]"
                      >
                        <option value="">Assign automatically</option>
                        {availableWorkers.map((worker) => (
                          <option key={worker.id} value={worker.id}>
                            {worker.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <div className="flex items-end">
                      <button
                        type="submit"
                        disabled={orderPending}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#1e6a49] px-5 py-2.5 text-[14px] font-semibold text-white transition hover:brightness-95 disabled:opacity-40"
                      >
                        {orderPending ? 'Creating...' : 'Create pick-up order'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {orderError && (
                <p role="alert" className="mt-3 text-[13px] font-medium text-[#b91c1c]">
                  {orderError}
                </p>
              )}
            </form>
          )}

<div className="ops-card ops-list ops-order-list">{orders.length === 0 ? <p>No orders yet.</p> : orders.map(order=><article key={order.id}><div><strong>{order.orderRef || "Pick order"}</strong><p>{orderContents(order.lines)} · {order.status === 'DISPATCHED' ? 'Sent for picking' : order.status.toLowerCase()}</p></div></article>)}</div></section>;
  return <section className="ops-page ops-layout-page"><h1>Floor layout</h1><div className="ops-editor-grid"><div className="ops-card ops-editor">            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {draftLayout.bins.some(bin => !bin.shelfNumber) && <button className="ops-secondary" onClick={() => applyEdit(current => {
                  return reconcileShelves(current, stock);
                })}>Set up shelves (up to 3)</button>}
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
                <button
                  type="button"
                  disabled={presetPending}
                  onClick={() => { if (applyEdit(createDaraz500LayoutPreset)) { setSelectedBinId(null); setSelectedAisleId(null); setSelectedMachineId(null); } }}
                  className="rounded-full border border-[#0d0e10] bg-white px-3.5 py-1.5 text-[13px] font-semibold text-[#0d0e10] transition hover:bg-[#eeeee8] disabled:opacity-50"
                >
                  Preview 500-package layout
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={presetPending}
                  onClick={exitEditMode}
                  className="rounded-full border border-[#dcdcd3] bg-white px-4 py-2 text-[14px] font-medium text-[#0d0e10] hover:border-[#0d0e10] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={presetPending}
                  onClick={async () => {
                    if (!validateConnectivity(draftLayout).connected) {
                      setEditError('Receiving must connect to Dispatch before saving.');
                      return;
                    }
                    setPresetPending(true);
                    try { await onSaveLayout(draftLayout); exitEditMode(); }
                    catch (error) { setEditError(error instanceof Error ? error.message : 'Could not save this layout.'); }
                    finally { setPresetPending(false); }
                  }}
                  className="rounded-full bg-[#d4ff3a] px-5 py-2 text-[14px] font-semibold text-[#0d0e10] hover:brightness-95 disabled:opacity-50"
                >
                  {presetPending ? 'Saving...' : 'Save layout'}
                </button>
              </div>
            </div>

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

          {/* 2D Interactive SVG Map */}
          <div className="relative overflow-x-auto rounded-[18px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-2">
            <WarehousePlan layout={draftLayout} binId={selectedBinId ?? undefined}
              svgEvents={{
                'aria-label': 'Editable warehouse floor',
                onDragOver: e => e.preventDefault(),
                onDrop: e => {e.preventDefault(); const p=canvasPoint(e); placeTool(e.dataTransfer.getData('text/plain') as EditTool, p.x, p.y);},
                onClick: e => { const p=canvasPoint(e); placeTool(activeTool,p.x,p.y); },
                onPointerUp: handleSvgPointerUp,
                onPointerLeave: () => setDragStart(null),
                onPointerCancel: () => setDragStart(null),
              }}>
              {draftLayout.segments.map(seg => {
                const from = draftLayout.nodes.find(n => n.id === seg.from);
                const to = draftLayout.nodes.find(n => n.id === seg.to);
                if (!from || !to || (activeTool !== 'machine' && activeTool !== 'select')) return null;
                const selected = trackSegments.includes(seg.id) || selectedAisleId === seg.id;
                return <line key={seg.id} x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke={selected ? '#1e6a49' : 'transparent'} strokeWidth={selected ? 8 : 18}
                  onClick={e => {e.stopPropagation();chooseSegment(seg.id);}} className="cursor-pointer"/>;
              })}
              {activeTool === 'aisle' && draftLayout.nodes.map(node=><circle key={node.id} cx={node.x} cy={node.y} r="8" fill={node.id === firstNode ? '#1e6a49' : '#d4ff3a'} stroke="#253c2c" className="cursor-pointer" onClick={e=>{e.stopPropagation();chooseNode(node.id);}}/>)}
              {activeTool === 'select' && draftLayout.bins.filter((bin,index,all) => all.findIndex(row => physicalRackId(row) === physicalRackId(bin)) === index).map(bin => {
                const x = rackCenter(draftLayout,bin);
                return <rect key={bin.id} x={x-17} y={bin.y-18} width="34" height="36" rx="4" fill="transparent" stroke={selectedBinId === bin.id ? '#1e6a49' : 'transparent'} strokeWidth="3"
                  role="button" tabIndex={0} aria-label={'Select rack '+bin.id} className="cursor-grab"
                  onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectRack(bin.id);}}}
                  onPointerDown={e=>{const svg=e.currentTarget.ownerSVGElement;if(!svg)return;const p=svgPoint(svg,e.clientX,e.clientY);setDragStart({binId:bin.id,x:p.x,y:p.y});}}
                  onClick={e=>{e.stopPropagation();selectRack(bin.id);}}/>;
              })}
            </WarehousePlan>

            {/* Draggable Tool Dock in Edit Mode */}
            {isEditMode && (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-[#dcdcd3] bg-white p-2 shadow-sm">
                {(
                  [
                    { id: 'select', label: 'Select', icon: MousePointer2 },
                    { id: 'rack', label: 'Add rack', icon: Plus },
                    { id: 'aisle', label: 'Add aisle', icon: Plus },
                    { id: 'machine', label: 'Draw machine track', icon: Plus },
                    { id: 'stations', label: 'Move a dock', icon: GripVertical },
                  ] as const
                ).map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      aria-pressed={activeTool === tool.id}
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
            {activeTool === 'rack' && <p className="mt-2 text-center text-sm">Choose a location on the floor for the new rack.</p>}
            {isEditMode && activeTool === 'aisle' && (
              <p className="mt-2 text-center text-sm">{firstNode ? 'Choose the other end of the aisle.' : 'Choose the start of the aisle.'}</p>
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
                  <option value="receiving">Goods in (Receiving)</option><option value="dispatch">Goods out (Dispatch)</option>
                </select>
                <span>Choose the new dock location on the floor.</span>
              </div>
            )}
          </div>

</div><div className="ops-card ops-editor">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-[22px] font-semibold text-[#0d0e10]">
                  {selectedBin ? 'Rack settings' : 'Layout settings'}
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
                    <p className="text-sm">Shelf 1 is the bottom shelf. Setting up shelves assigns existing stock to Shelf 1 and preserves total rack capacity. Full racks keep one shelf until capacity is available. Review before Save Layout.</p>
                    <label className="text-[13px] font-medium text-[#4b4c49]">Storage location</label>
                    <input
                      type="text"
                      readOnly
                      value={locationLabel(draftLayout, selectedBin.id)}
                      className="mt-1 w-full rounded-xl border border-[#dcdcd3] bg-[#eeeee8]/45 px-3.5 py-2 text-[15px] font-medium text-[#0d0e10]"
                    />
                  </div>
                  <label className="block text-sm">Shelf<select aria-label="Selected shelf" value={selectedBin.id} onChange={e => setSelectedBinId(e.target.value)} className="block w-full rounded-lg border p-2">{rackShelves(draftLayout, selectedBin).map(bin => <option key={bin.id} value={bin.id}>{bin.shelfNumber ? `Shelf ${bin.shelfNumber}` : 'Shelf unassigned'}</option>)}</select></label>
                  <label className="block text-sm">Number of shelves<input aria-label="Number of shelves" type="number" min={rackShelves(draftLayout, selectedBin).length} max={12} defaultValue={rackShelves(draftLayout, selectedBin).length} key={physicalRackId(selectedBin)} onBlur={e => applyEdit(current => configureShelves(current, selectedBin.id, Number(e.target.value), stock))} className="block w-full rounded-lg border p-2"/></label>
                  <label className="block text-sm">Shelf service effort (seconds)<input type="number" min={0} max={300} value={selectedBin.handlingSeconds ?? 0} onChange={e => updateSelectedBin({handlingSeconds: Number(e.target.value)})} className="block w-full rounded-lg border p-2"/></label>
                  <label className="block text-sm">Shelf status<select aria-label="Shelf status" value={selectedBin.status} onChange={e => updateSelectedBin({status: e.target.value as 'OPEN' | 'RESTRICTED'})} className="block w-full rounded-lg border p-2"><option>OPEN</option><option>RESTRICTED</option></select></label>
                  <fieldset><legend className="text-sm">Allowed handling units</legend>{(['item','carton','pallet','roll'] as const).map(unit => <label key={unit} className="mr-3 text-sm"><input type="checkbox" checked={!selectedBin.allowedHandlingUnits || selectedBin.allowedHandlingUnits.includes(unit)} onChange={e => {const units = new Set<import('../types').HandlingUnit>(selectedBin.allowedHandlingUnits ?? ['item','carton','pallet','roll']); if(e.target.checked) units.add(unit); else units.delete(unit); if(units.size) updateSelectedBin({allowedHandlingUnits: [...units]});}}/>{unit}</label>)}</fieldset>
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
                    <label className="text-[13px] font-medium text-[#4b4c49]">Largest item that fits</label>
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
                    <label className="text-[13px] font-medium text-[#4b4c49]">Shelf capacity (units)</label>
                    <div className="mt-1 flex items-center justify-between rounded-xl border border-[#dcdcd3] px-3 py-2">
                      <button
                        type="button"
                        aria-label="Decrease storage capacity"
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
                        aria-label="Increase storage capacity"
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
                  {aisles.length} Aisles · {currentLayout.zones.length} Zones · {currentLayout.bins.length} Bins ·{' '}
                  {currentLayout.machines.length} Machine Track. Choose a tool or select a rack.
                </div>
              )}
</div></div></section>;
}
