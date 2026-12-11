import { OrderProductPicker } from './OrderProductPicker';
import { groupSupervisorOrders } from './supervisorOrders';
import { readableText } from './displayText';
import { configureShelves, reconcileShelves, physicalRackId, rackShelves, locationLabel } from '../modules/layout/shelves';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  AlertTriangle,
  Box,
  Grid2X2,
  GitBranch,
  MoreHorizontal,
  Move,
  Pause,
  Play,
  Route,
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
  onToggleWorkerAvailability?: (workerId: string) => Promise<unknown> | void;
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
  const [workerBusyId, setWorkerBusyId] = useState<string | null>(null);
  const [workerAction, setWorkerAction] = useState<{id: string; paused: boolean} | null>(null);
  const [workerConfirmation, setWorkerConfirmation] = useState<string | null>(null);
  const [workerError, setWorkerError] = useState<{id: string; message: string} | null>(null);
  const [layoutSaved, setLayoutSaved] = useState(false);
  const [localTasks, setLocalTasks] = useState<SupervisorTaskSummary[]>([]);
  const [localFeedTasks, setLocalFeedTasks] = useState<WorkerFeedTask[]>([]);
  const [showOrderForm, setShowOrderForm] = useState(false);
  const orderDialog = useRef<HTMLDialogElement>(null);
  const [orderTab, setOrderTab] = useState<'active' | 'completed' | 'cancelled'>('active');
  const groupedOrders = groupSupervisorOrders(orders);
  useEffect(() => {
    if (showOrderForm && screen === 'orders' && !orderDialog.current?.open) orderDialog.current?.showModal();
  }, [showOrderForm, screen]);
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
  useEffect(() => {
    if (workerAction && effectiveUnavailableIds.includes(workerAction.id) === workerAction.paused) {
      setWorkerConfirmation(workerAction.id);
      setWorkerAction(null);
    }
  }, [workerAction, effectiveUnavailableIds]);
  useEffect(() => {
    if (!workerConfirmation) return;
    const timeout = window.setTimeout(() => setWorkerConfirmation(null), 3000);
    return () => window.clearTimeout(timeout);
  }, [workerConfirmation]);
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

  const handleToggleWorker = async (workerId: string) => {
    if (workerBusyId) return;
    setWorkerBusyId(workerId);
    setWorkerError(null);
    setWorkerConfirmation(null);
    setWorkerAction({id: workerId, paused: !effectiveUnavailableIds.includes(workerId)});
    try {
      if (onToggleWorkerAvailability) await onToggleWorkerAvailability(workerId);
      else setLocalUnavailableIds(prev => prev.includes(workerId) ? prev.filter(id => id !== workerId) : [...prev, workerId]);
    } catch (error) {
      setWorkerError({id: workerId, message: error instanceof Error ? error.message : 'Could not update assignments.'});
      setWorkerAction(null);
    } finally { setWorkerBusyId(null); }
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
      setOrderTab('active');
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
    if (presetPending) return false;
    try {
      setLayoutSaved(false);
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
    <div className="ops-supervisor-floor">
      <div className="ops-card ops-floor">
        <div className="ops-floor-title"><h2>Warehouse floor</h2><span>{aisles.length} aisles · {closedCount ? closedCount+' closed' : 'All aisles open'}</span></div>
        <WarehousePlan layout={layout} selectedAisle={inspected} onSelectAisle={setInspected}/>
        <div className="ops-map-key"><span><i className="shelf-key"/>Storage rack</span><span><i className="track-key"/>Machine track</span>{closedCount > 0 && <span><i className="closed-key"/>Closed aisle</span>}</div>
      </div>
      <aside className="ops-card ops-aisle-inspector" aria-label="Aisle controls">
        <label htmlFor="supervisor-aisle">Aisle</label>
        <select id="supervisor-aisle" value={inspected ?? ''} onChange={event => setInspected(event.target.value || null)}><option value="">Select aisle</option>{aisles.map(id => <option key={id} value={id}>{aisleName(id, layout)}</option>)}</select>
        {inspected ? <div className="ops-aisle-selected"><h2>{aisleName(inspected, layout)}</h2><span className={'ops-lane-badge ' + (selectedClosed ? 'is-closed' : 'is-open')}>{selectedClosed ? <AlertTriangle size={16}/> : <Check size={16}/>} {selectedClosed ? 'Closed to tasks' : 'Open to tasks'}</span>
          <button className="ops-secondary" onClick={()=>onToggleAisle(inspected)}>{selectedClosed ? 'Reopen aisle' : 'Close aisle'}</button></div> : <div className="ops-aisle-placeholder"><MousePointer2 size={28}/></div>}
      </aside>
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
  if (screen === 'team') return <section className="ops-page ops-team-page"><h1>Team availability</h1><div className="ops-card ops-team-list">
    {resolvedWorkers.length === 0 && <p>No workers registered.</p>}
    {resolvedWorkers.map(worker=>{
      const paused = effectiveUnavailableIds.includes(worker.id);
      const count = runningTasks.filter(task=>task.assignedTo === worker.id).length;
      return <article key={worker.id} className="ops-team-row" data-confirmed={workerConfirmation === worker.id || undefined}>
        <span className="ops-team-avatar"><Users size={22}/></span><div className="ops-team-person"><strong>{worker.label}</strong><small>{count} {count === 1 ? 'task' : 'tasks'} in progress</small></div>
        <div className="ops-team-availability"><span className={'ops-availability-badge ' + (paused ? 'is-paused' : 'is-available')}>{paused ? <Pause size={16}/> : <Check size={16}/>} {paused ? 'Assignments paused' : 'Accepting assignments'}</span>
          {workerConfirmation === worker.id && <span className="ops-confirmation" role="status"><Check size={14}/>Saved</span>}
          {workerError?.id === worker.id && <p role="alert">{workerError.message}</p>}
        </div>
        <button className="ops-secondary" disabled={Boolean(workerBusyId)} aria-busy={workerBusyId === worker.id} onClick={()=>void handleToggleWorker(worker.id)}>{paused ? <Play size={17}/> : <Pause size={17}/>} {workerBusyId === worker.id ? 'Updating...' : paused ? 'Resume assignments' : 'Pause new assignments'}</button>
      </article>;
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

          {!isEditMode && showOrderForm && <dialog ref={orderDialog} className="ops-order-dialog" aria-labelledby="supervisor-order-title" onClose={() => setShowOrderForm(false)} onCancel={event => {if (orderPending) event.preventDefault();}}>
            <form onSubmit={event => void handleReleaseOrderSubmit(event)}>
              <header><h2 id="supervisor-order-title">Create pick-up order</h2><button type="button" className="ops-secondary" disabled={orderPending} onClick={() => setShowOrderForm(false)} aria-label="Close pick-up order form"><X size={20}/></button></header>
              <div className="ops-order-body">
                {!orderableSkus.length ? <p>No unreserved open-aisle stock is available to fulfill a pick-up order right now.</p> : <>
                  {orderLines.map((line, index) => <section className="ops-order-line" key={index} aria-label={`Order line ${index + 1}`}>
                    <OrderProductPicker skus={skus} available={openStockBySku} value={line.skuId} line={index + 1} disabled={orderPending} onChange={skuId => handleUpdateOrderLine(index, {skuId})}/>
                    <div className="ops-order-line-controls"><div><label htmlFor={`supervisor-order-quantity-${index}`}>Quantity</label><div className="ops-quantity-control">
                      <button type="button" aria-label={`Decrease quantity line ${index + 1}`} disabled={orderPending || Number(line.quantity) <= 1} onClick={() => handleUpdateOrderLine(index, { quantity: String(Math.max(1, (Number(line.quantity) || 1) - 1)) })}><Minus size={18}/></button>
                      <input id={`supervisor-order-quantity-${index}`} aria-label={`Quantity line ${index + 1}`} type="number" min={1} max={openStockBySku.get(line.skuId) ?? 0} step={1} value={line.quantity} disabled={orderPending} onChange={event => handleUpdateOrderLine(index, {quantity:event.target.value})} required/>
                      <button type="button" aria-label={`Increase quantity line ${index + 1}`} disabled={orderPending || Number(line.quantity) >= (openStockBySku.get(line.skuId) ?? 0)} onClick={() => handleUpdateOrderLine(index, { quantity: String(Math.min(openStockBySku.get(line.skuId) ?? 0, (Number(line.quantity) || 0) + 1)) })}><Plus size={18}/></button>
                    </div></div><button type="button" className="ops-secondary" aria-label={`Remove line ${index + 1}`} disabled={orderPending || orderLines.length <= 1} onClick={() => handleRemoveOrderLine(index)}><Trash2 size={18}/></button></div>
                  </section>)}
                  <button type="button" className="ops-secondary" disabled={orderPending} onClick={handleAddOrderLine}><Plus size={18}/>Add item</button>
                </>}
                <label className="ops-order-field">Order reference (optional)<input aria-label="Order reference" placeholder="ORD-101" value={orderRef} disabled={orderPending} onChange={event => setOrderRef(event.target.value)}/></label>
                <label className="ops-order-field">Assign worker<select aria-label="Assign worker" value={orderWorkerId} disabled={orderPending} onChange={event => setOrderWorkerId(event.target.value)}><option value="">Assign automatically</option>{availableWorkers.map(worker => <option key={worker.id} value={worker.id}>{worker.label}</option>)}</select></label>
                {orderError && <p role="alert" className="ops-alert">{orderError}</p>}
              </div>
              <footer><button type="button" className="ops-secondary" disabled={orderPending} onClick={() => setShowOrderForm(false)}>Cancel</button><button type="submit" className="ops-primary" disabled={orderPending || !orderableSkus.length}><Check size={18}/>{orderPending ? 'Creating...' : 'Create pick-up order'}</button></footer>
            </form>
          </dialog>}
          <div className="ops-tabs" aria-label="Order status">{(['active','completed',...(groupedOrders.cancelled.length ? ['cancelled'] as const : [])] as const).map(tab => <button key={tab} aria-pressed={orderTab === tab} onClick={() => setOrderTab(tab)}>{tab === 'active' ? 'Active' : tab === 'completed' ? 'Completed' : 'Cancelled'} ({groupedOrders[tab].length})</button>)}</div>
          <div className="ops-card ops-list ops-order-list">{groupedOrders[orderTab].length === 0 ? <div className="ops-empty"><Check size={28}/><h2>{orderTab === 'active' ? 'No active pick-up orders' : orderTab === 'completed' ? 'No completed orders' : 'No cancelled orders'}</h2></div> : groupedOrders[orderTab].map(order=><article key={order.id}><div><strong>{order.orderRef || 'Pick-up order'}</strong><p>{orderContents(order.lines)}</p><span className={'ops-order-status status-' + order.status.toLowerCase()}>{order.status === 'DISPATCHED' ? 'Picking' : order.status === 'PENDING' ? 'Waiting for assignment' : order.status === 'PARTIAL' ? 'Partially picked' : order.status === 'COMPLETED' ? 'Completed' : 'Cancelled'}</span></div></article>)}</div></section>;
  return <section className="ops-page ops-layout-page"><h1>Floor layout</h1><div className="ops-editor-grid"><div className="ops-card ops-editor">            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {draftLayout.bins.some(bin => !bin.shelfNumber) && <button className="ops-secondary" onClick={() => applyEdit(current => {
                  return reconcileShelves(current, stock);
                })}>Set up shelves (up to 3)</button>}
                <span className="ops-editing-badge">
                  <Pencil className="h-3.5 w-3.5" />
                  Editing Layout
                </span>
                <button
                  type="button"
                  onClick={() => { const next = undoLayout(history); setHistory(next); setDraftLayout(next.present); setLayoutSaved(false); }}
                  disabled={presetPending || !history.past.length} aria-label="Undo"
                  className="ops-secondary ops-icon-button"
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={presetPending || !history.future.length} aria-label="Redo"
                  onClick={() => { const next = redoLayout(history); setHistory(next); setDraftLayout(next.present); setLayoutSaved(false); }}
                  className="ops-secondary ops-icon-button"
                >
                  <Redo2 className="h-4 w-4" />
                </button>
                <details className="ops-layout-options"><summary><MoreHorizontal size={18}/>Options</summary><div><button type="button" className="ops-secondary" disabled={presetPending} onClick={event => {
                  if (applyEdit(createDaraz500LayoutPreset)) {setSelectedBinId(null);setSelectedAisleId(null);setSelectedMachineId(null);}
                  event.currentTarget.closest('details')?.removeAttribute('open');
                }}>Preview 500-package layout</button></div></details>
              </div>
              <div className="flex items-center gap-2">
                {layoutSaved && <span className="ops-confirmation" role="status"><Check size={16}/>Layout saved</span>}
                <button
                  type="button"
                  disabled={presetPending}
                  onClick={exitEditMode}
                  className="ops-secondary"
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
                    setLayoutSaved(false);
                    try { await onSaveLayout(draftLayout); setLayoutSaved(true); setEditError(null); }
                    catch (error) { setEditError(error instanceof Error ? error.message : 'Could not save this layout.'); }
                    finally { setPresetPending(false); }
                  }}
                  className="ops-primary"
                >
                  <Check size={18}/>{presetPending ? 'Saving...' : 'Save layout'}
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
          <div data-tool={activeTool} className="ops-layout-canvas relative overflow-x-auto rounded-[18px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-2">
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
                return <rect key={bin.id} x={x-17} y={bin.y-18} width="34" height="36" rx="4" fill="transparent" stroke={selectedBin && physicalRackId(selectedBin) === physicalRackId(bin) ? '#1e6a49' : 'transparent'} strokeWidth="4"
                  role="button" tabIndex={0} aria-pressed={Boolean(selectedBin && physicalRackId(selectedBin) === physicalRackId(bin))} aria-label={'Select rack '+bin.id} className="ops-rack-target cursor-grab"
                  onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectRack(bin.id);}}}
                  onPointerDown={e=>{const svg=e.currentTarget.ownerSVGElement;if(!svg)return;const p=svgPoint(svg,e.clientX,e.clientY);setDragStart({binId:bin.id,x:p.x,y:p.y});}}
                  onClick={e=>{e.stopPropagation();selectRack(bin.id);}}/>;
              })}
            </WarehousePlan>

            {/* Draggable Tool Dock in Edit Mode */}
            {isEditMode && (
              <div className="ops-layout-tools" role="toolbar" aria-label="Layout tools">
                {(
                  [
                    { id: 'select', label: 'Select', icon: MousePointer2 },
                    { id: 'rack', label: 'Add rack', icon: Grid2X2 },
                    { id: 'aisle', label: 'Add aisle', icon: Route },
                    { id: 'machine', label: 'Draw machine track', icon: GitBranch },
                    { id: 'stations', label: 'Move a dock', icon: Move },
                  ] as const
                ).map((tool) => {
                  const Icon = tool.icon;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      disabled={presetPending} aria-pressed={activeTool === tool.id}
                      draggable={tool.id === 'rack' || tool.id === 'stations'}
                      onDragStart={(event) => event.dataTransfer.setData('text/plain', tool.id)}
                      onClick={() => { setActiveTool(tool.id); setFirstNode(null); }}
                      className="ops-layout-tool"
                    >
                      {(tool.id === 'rack' || tool.id === 'stations') && <GripVertical size={14}/>}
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

</div><div className="ops-card ops-editor ops-editor-properties" data-selection={Boolean(selectedBin || selectedAisleId || selectedMachineId)} role="region" aria-label="Selection properties">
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

              {selectedBin && <div className="ops-selected-location"><Box size={18}/><strong>{locationLabel(currentLayout, selectedBin.id)}</strong></div>}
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
