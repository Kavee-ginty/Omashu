import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createDefaultLayout, createInitialWeights } from '../data/defaultWarehouse';
import type {
  AttentionItem,
  CustomerOrder,
  CustomerOrderLineInput,
  IntakeManifest,
  MyceliumWeights,
  SKU,
  ScanDirective,
  SortCart,
  StockRecord,
  TaskStop,
  WarehouseLayout,
  WarehouseStreamEvent,
} from '../types';
import type { WorkerFeedTask, WorkerShelfItem, WorkerTaskKind, WorkerTaskStep, QueuedWork } from '../components/FloorWorkerView';
import {
  buildPickOrderPayload,
  formatPseudonymousWorkers,
  type PickOrderReleaseInput,
  type SupervisorTaskSummary,
  type SupervisorWorkerOption,
  validatePickOrderRelease,
} from '../components/mapHelpers';
import {
  ApiError,
  api,
  authToken,
  checkHealth,
  idempotencyKey,
  listAll,
  login,
  logout,
  parseSseChunk,
  storeAuthToken,
  streamEvents,
  type SessionUser,
} from './client';
import { inventoryApi } from './inventory';

export { parseSseChunk };

export interface WarehouseSnapshot {
  layout: WarehouseLayout;
  revision: number;
}

export interface ApiTask {
  id: string;
  kind: 'pick' | 'putaway' | 'move';
  skuId?: string | null;
  quantity?: number | null;
  assignedTo?: string;
  orderRef?: string | null;
  fromBinId?: string | null;
  toBinId?: string | null;
  status: string;
  isBatch?: boolean;
  orderId?: string | null;
  cartId?: string | null;
  currentNodeId?: string | null;
  stops?: TaskStop[];
  route: {
    progressVersion?: number;
    progress?: { kind: string; checkpointId: string; stopId?: string; sequence: number };
    pathNodeIds: string[];
    totalMeters: number;
    orderedBinIds?: string[];
    legs?: { binIds: string[]; pathNodeIds: string[] }[];
    returnPathNodeIds?: string[];
    cartIds?: string[];
    loadCapacity?: number | null;
    blockedAisleId?: string | null;
    trace?: { reason?: string };
  };
}

export interface LiveWorkerFeedTask extends WorkerFeedTask {
  isBatch: boolean;
  orderId?: string | null;
  orderRef?: string | null;
  cartId?: string | null;
  currentNodeId?: string | null;
  stops: WorkerShelfItem[];
  activeStop: WorkerShelfItem | null;
  pathNodeIds: string[];
}

export interface ApiWorker {
  id: string;
  username: string;
  available?: boolean;
}

export interface RegisterWorkerInput {
  username: string;
  password: string;
  available: boolean;
}

export interface ApiCustomerOrder extends CustomerOrder {
  taskId?: string;
  assignedTo?: string;
}

export interface ReleaseCustomerOrderInput {
  orderRef?: string;
  lines: CustomerOrderLineInput[];
  assignedTo?: string;
}

export interface LiveAlert {
  id: string;
  type: string;
  message: string;
  timestamp: string;
  taskId?: string;
  aisleId?: string;
}

export type FloorApproval = AttentionItem & { reportedAisleId?: string };

interface ApiApproval {
  id: string;
  kind: 'reroute' | 'stock_move';
  status: 'pending' | 'approved' | 'dismissed';
  taskId: string | null;
  details: {
    reason?: string;
    blockedAisleId?: string;
    skuId?: string;
    fromBinId?: string;
    toBinId?: string;
  };
}

interface TaskMeta {
  status: string;
  isBatch: boolean;
  activeStopId?: string;
  atRack?: boolean; routeVersion?: number; progressSequence?: number;
  activeBinId?: string;
}

const ZONE_LABELS: Record<string, string> = { Z1: 'Zone A', Z2: 'Zone B', Z3: 'Zone C' };
const KIND_LABELS: Record<ApiTask['kind'], WorkerTaskKind> = {
  pick: 'Pick',
  putaway: 'Putaway',
  move: 'Move',
};

function aisleLabel(aisleId: string): string {
  const match = /^A(\d+)$/.exec(aisleId);
  return match ? `Aisle ${match[1]}` : aisleId;
}

function stepFor(status: string): WorkerTaskStep | null {
  if (status === 'assigned') return 'Assigned';
  if (status === 'started') return 'Started';
  if (status === 'waiting') return 'Waiting';
  if (status === 'arrived') return 'Arrived';
  if (status === 'blocked') return 'Blocked';
  if (status === 'completed') return 'Completed';
  return null;
}

/** Map a backend task payload (single-stop or multi-stop batch) into a FloorWorkerView feed task. */
export function toWorkerFeedTask(
  task: ApiTask,
  skus: SKU[],
  layout: WarehouseLayout,
): LiveWorkerFeedTask | null {
  const step = stepFor(task.status);
  if (!step) return null;

  const skuById = new Map(skus.map((item) => [item.id, item]));
  const binById = new Map(layout.bins.map((item) => [item.id, item]));
  const pathNodeIds = task.route.pathNodeIds ?? [];
  const meters = Math.round(task.route.totalMeters ?? 0);
  const etaSeconds = Math.max(1, Math.round(meters / 1.2));
  const routeSummary = task.route.trace?.reason ?? 'Follow the marked route.';
  const isBatch = Boolean(task.isBatch || (task.stops && task.stops.length > 0));

  if (isBatch) {
    const sortedStops: WorkerShelfItem[] = [...(task.stops ?? [])]
      .sort((a, b) => a.stopIndex - b.stopIndex)
      .map((stop) => ({
        ...stop,
        barcode: skuById.get(stop.skuId)?.barcode,
        skuName: skuById.get(stop.skuId)?.name ?? stop.skuName ?? stop.skuId,
      }));
    const activeStop = sortedStops.find((stop) => stop.status === 'PENDING') ?? null;
    const focusStop = activeStop ?? sortedStops[sortedStops.length - 1] ?? null;
    const binId = focusStop?.binId ?? task.toBinId ?? task.fromBinId ?? '';
    const bin = binById.get(binId);
    const focusSku = focusStop ? skuById.get(focusStop.skuId) : undefined;
    const totalUnits = sortedStops.reduce((sum, stop) => sum + stop.quantity, 0);

    return {
      id: task.id,
      kind: KIND_LABELS[task.kind],
      skuName: activeStop
        ? activeStop.skuName ?? focusSku?.name ?? activeStop.skuId
        : `${sortedStops.length} stop${sortedStops.length === 1 ? '' : 's'}`,
      quantityLabel: activeStop
        ? `${activeStop.quantity} ${focusSku?.handlingUnit ?? 'units'}`
        : `${totalUnits} units`,
      zoneLabel: bin ? ZONE_LABELS[bin.zoneId] ?? bin.zoneId : 'Floor',
      aisleLabel: bin ? aisleLabel(bin.aisleId) : 'Aisle',
      binId,
      routeSummary,
    avoidedAisleId: task.route.blockedAisleId ?? null,
      distanceMeters: meters,
      etaSeconds,
      step,
      arrivalConfirmed: task.route.progress?.stopId === activeStop?.id,
      isBatch: true,
      orderId: task.orderId ?? null,
      orderRef: task.orderRef ?? null,
      cartId: task.cartId ?? null,
      currentNodeId: task.currentNodeId ?? null,
      stops: sortedStops,
      activeStop,
      pathNodeIds,
      routeLegs: task.route.legs,
      returnPathNodeIds: task.route.returnPathNodeIds,
      loadCapacity: task.route.loadCapacity,
      cartCount: task.route.cartIds?.length,
    };
  }

  const binId = task.toBinId ?? task.fromBinId ?? '';
  const bin = binById.get(binId);
  const sku = task.skuId ? skuById.get(task.skuId) : undefined;
  return {
    id: task.id,
    kind: KIND_LABELS[task.kind],
    skuName: sku?.name ?? task.skuId ?? 'Unknown product',
    skuId: task.skuId ?? undefined,
    barcode: sku?.barcode,
    quantityLabel: `${task.quantity ?? 0} ${sku?.handlingUnit ?? 'units'}`,
    zoneLabel: bin ? ZONE_LABELS[bin.zoneId] ?? bin.zoneId : 'Floor',
    aisleLabel: bin ? aisleLabel(bin.aisleId) : 'Aisle',
    binId,
    routeSummary,
    avoidedAisleId: task.route.blockedAisleId ?? null,
    distanceMeters: meters,
    etaSeconds,
    step,
    isBatch: false,
    orderId: task.orderId ?? null,
    orderRef: task.orderRef ?? null,
    cartId: task.cartId ?? null,
    currentNodeId: task.currentNodeId ?? null,
    stops: [],
    activeStop: null,
    pathNodeIds,
  };
}

/** Convert an incoming SSE warehouse event into a plain-English live alert, or null if silent. */
export function toLiveAlert(
  ev: WarehouseStreamEvent,
  session?: Pick<SessionUser, 'id' | 'role'> | null,
): LiveAlert | null {
  const payload =
    ev.payload && typeof ev.payload === 'object'
      ? (ev.payload as Record<string, unknown>)
      : {};
  const taskId = typeof payload.taskId === 'string' ? payload.taskId : undefined;
  const aisleId = typeof payload.aisleId === 'string'
    ? payload.aisleId
    : typeof payload.blockedAisleId === 'string'
      ? payload.blockedAisleId
      : undefined;

  const isTargetForCurrentUser = (): boolean => {
    if (session?.role === 'worker' && typeof payload.assignedTo === 'string') {
      return payload.assignedTo === session.id;
    }
    return true;
  };

  if (ev.type === 'task_assigned') {
    if (!isTargetForCurrentUser()) return null;
    if (payload.kind === 'putaway') {
      const zone = typeof payload.zoneId === 'string' && payload.zoneId ? `Zone ${payload.zoneId}` : null;
      const stopCount = typeof payload.stopCount === 'number'
        ? `${payload.stopCount} stop${payload.stopCount === 1 ? '' : 's'}`
        : null;
      const detail = [zone, stopCount].filter(Boolean).join(', ');
      return {
        id: `${ev.type}:${ev.timestamp || 'now'}:${taskId ?? 'putaway'}`,
        type: ev.type,
        message: detail ? `New storing batch assigned · ${detail}` : 'New storing batch assigned',
        timestamp: ev.timestamp,
        taskId,
      };
    }
    if (payload.kind === 'pick') {
      const orderRef = typeof payload.orderRef === 'string' && payload.orderRef ? payload.orderRef : null;
      return {
        id: `${ev.type}:${ev.timestamp || 'now'}:${taskId ?? 'pick'}`,
        type: ev.type,
        message: orderRef ? `New Pick Order assigned · ${orderRef}` : 'New Pick Order assigned',
        timestamp: ev.timestamp,
        taskId,
      };
    }
    return {
      id: `${ev.type}:${ev.timestamp || 'now'}:${taskId ?? 'task'}`,
      type: ev.type,
      message: 'New task assigned',
      timestamp: ev.timestamp,
      taskId,
    };
  }

  if (ev.type === 'task_rerouted') {
    if (!isTargetForCurrentUser()) return null;
    return {
      id: `${ev.type}:${ev.timestamp || 'now'}:${taskId ?? 'reroute'}`,
      type: ev.type,
      message: aisleId ? `Route updated after blocked aisle · ${aisleId}` : 'Route updated after blocked aisle',
      timestamp: ev.timestamp,
      taskId,
      aisleId,
    };
  }

  if (ev.type === 'aisle_toggled') {
    const closed = payload.status === 'CLOSED';
    return {
      id: `${ev.type}:${ev.timestamp || 'now'}:${aisleId ?? 'aisle'}:${closed ? 'closed' : 'open'}`,
      type: ev.type,
      message: closed
        ? aisleId ? `Aisle closed · ${aisleLabel(aisleId)}` : 'Aisle closed'
        : aisleId ? `Aisle reopened · ${aisleLabel(aisleId)}` : 'Aisle reopened',
      timestamp: ev.timestamp,
      aisleId,
    };
  }

  return null;
}

function toAttention(row: ApiApproval): FloorApproval {
  const status = row.status === 'pending' ? 'PENDING' : row.status === 'approved' ? 'APPROVED' : 'DISMISSED';
  if (row.kind === 'stock_move') {
    return {
      id: row.id,
      kind: 'suggested_move',
      title: `Move ${row.details.skuId ?? 'stock'} from ${row.details.fromBinId ?? 'source'} to ${row.details.toBinId ?? 'destination'}`,
      why: row.details.reason ?? 'Supervisor review is required before stock moves.',
      skuId: row.details.skuId,
      fromBinId: row.details.fromBinId,
      toBinId: row.details.toBinId,
      status,
    };
  }
  return {
    id: row.id,
    kind: 'exception',
    reportedAisleId: row.details.blockedAisleId,
    title: row.taskId ? `Reroute ${row.taskId}` : 'Reroute request',
    why: row.details.reason ?? 'The reported aisle is closed to travel.',
    taskId: row.taskId ?? undefined,
    status,
  };
}

export async function performSignOut(logoutFn: () => Promise<void>, resetState: () => void): Promise<void> {
  try {
    await logoutFn();
  } catch {
    // Local token is already cleared in logout(); complete local sign-out even if the server rejects.
  } finally {
    resetState();
  }
}

export interface FullWarehouseSnapshot {
  warehouse: WarehouseSnapshot;
  skus: SKU[];
  stock: StockRecord[];
  tasks: ApiTask[];
  approvals: ApiApproval[];
  workers: ApiWorker[];
  manifestState: { manifest: IntakeManifest | null; carts: SortCart[] };
  orders: ApiCustomerOrder[];
  queuedWork: QueuedWork[];
}

/** Fetch live warehouse data for the active role without calling supervisor-only routes from worker tabs. */
export async function fetchWarehouseSnapshot(user: SessionUser): Promise<FullWarehouseSnapshot> {
  const isSupervisor = user.role === 'supervisor';
  const [
    warehouse,
    skus,
    stock,
    tasks,
    approvals,
    workers,
    manifestState,
    orders,
    queuedWork,
  ] = await Promise.all([
    api<WarehouseSnapshot>('/api/layout'),
    listAll<SKU>('/api/skus'),
    listAll<StockRecord>('/api/inventory'),
    listAll<ApiTask>('/api/tasks'),
    isSupervisor ? listAll<ApiApproval>('/api/approvals') : Promise.resolve([]),
    isSupervisor ? listAll<ApiWorker>('/api/workers') : api<ApiWorker>(`/api/workers/${encodeURIComponent(user.id)}/availability`).then(worker => [worker]),
    isSupervisor
      ? inventoryApi.activeManifest()
      : Promise.resolve({ manifest: null, carts: [] }),
    isSupervisor ? listAll<ApiCustomerOrder>('/api/orders') : Promise.resolve([]),
    isSupervisor ? Promise.resolve([]) : api<QueuedWork[]>('/api/work-queue'),
  ]);
  return { warehouse, skus, stock, tasks, approvals, workers, manifestState, orders, queuedWork };
}

export function useLiveWarehouse() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  const [layout, setLayout] = useState<WarehouseLayout>(() => createDefaultLayout());
  const [revision, setRevision] = useState(1);
  const [skus, setSkus] = useState<SKU[]>([]);
  const [stock, setStock] = useState<StockRecord[]>([]);
  const [tasks, setTasks] = useState<LiveWorkerFeedTask[]>([]);
  const [supervisorTasks, setSupervisorTasks] = useState<SupervisorTaskSummary[]>([]);
  const [workers, setWorkers] = useState<SupervisorWorkerOption[]>([]);
  const [unavailableWorkerIds, setUnavailableWorkerIds] = useState<string[]>([]);
  const [attention, setAttention] = useState<FloorApproval[]>([]);
  const [activeManifest, setActiveManifest] = useState<IntakeManifest | null>(null);
  const [sortCarts, setSortCarts] = useState<SortCart[]>([]);
  const [queuedWork, setQueuedWork] = useState<QueuedWork[]>([]);
  const [orders, setOrders] = useState<ApiCustomerOrder[]>([]);
  const [liveAlerts, setLiveAlerts] = useState<LiveAlert[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const taskMeta = useRef(new Map<string, TaskMeta>());
  const refreshSeq = useRef(0);
  const alertSeq = useRef(0);
  const busy = useRef(false);

  const weights = useMemo<MyceliumWeights>(() => createInitialWeights(skus), [skus]);

  const applySnapshot = useCallback((
    warehouse: WarehouseSnapshot,
    nextSkus: SKU[],
    nextStock: StockRecord[],
    nextTasks: ApiTask[],
    nextApprovals: ApiApproval[],
    nextWorkers: ApiWorker[],
    nextManifestState: { manifest: IntakeManifest | null; carts: SortCart[] },
    nextOrders: ApiCustomerOrder[],
  ) => {
    setLayout(warehouse.layout);
    setRevision(warehouse.revision);
    setSkus(nextSkus);
    setStock(nextStock);

    const mappedTasks: LiveWorkerFeedTask[] = [];
    const nextMeta = new Map<string, TaskMeta>();
    for (const task of nextTasks) {
      const feed = toWorkerFeedTask(task, nextSkus, warehouse.layout);
      if (feed) mappedTasks.push(feed);
      const pendingStop = feed?.activeStop ?? null;
      nextMeta.set(task.id, {
        status: task.status,
        isBatch: Boolean(task.isBatch || (task.stops && task.stops.length > 0)),
        activeStopId: pendingStop?.id,
        atRack: task.route.progress?.stopId === pendingStop?.id,
        routeVersion: task.route.progressVersion ?? 0,
        progressSequence: task.route.progress?.sequence ?? 0,
        activeBinId: pendingStop?.binId ?? task.toBinId ?? task.fromBinId ?? undefined,
      });
    }
    taskMeta.current = nextMeta;
    setTasks(mappedTasks);

    setSupervisorTasks(nextTasks.map((task) => {
      const orderedStops = [...(task.stops ?? [])].sort((a, b) => a.stopIndex - b.stopIndex);
      const activeStop = orderedStops.find((s) => s.status === 'PENDING') ?? orderedStops[0];
      const totalStopQty = orderedStops.reduce((sum, s) => sum + s.quantity, 0);
      return {
        id: task.id,
        skuId: task.skuId ?? activeStop?.skuId ?? '',
        fromBinId: task.fromBinId ?? (task.kind === 'pick' ? activeStop?.binId : null),
        toBinId: task.toBinId ?? (task.kind === 'putaway' ? activeStop?.binId : null),
        quantity: task.quantity ?? totalStopQty,
        assignedTo: task.assignedTo,
        status: task.status,
        pathNodeIds: task.route.pathNodeIds,
      };
    }));
    setWorkers(formatPseudonymousWorkers(nextWorkers));
    setUnavailableWorkerIds(
      nextWorkers.filter((worker) => worker.available === false).map((worker) => worker.id),
    );
    setAttention(nextApprovals.map(toAttention));
    setActiveManifest(nextManifestState.manifest);
    setSortCarts(nextManifestState.carts);
    setOrders(nextOrders);
  }, []);

  const refresh = useCallback(async (user: SessionUser) => {
    const seq = ++refreshSeq.current;
    const snapshot = await fetchWarehouseSnapshot(user);
    if (seq !== refreshSeq.current) return;
    setQueuedWork(snapshot.queuedWork);
    applySnapshot(
      snapshot.warehouse,
      snapshot.skus,
      snapshot.stock,
      snapshot.tasks,
      snapshot.approvals,
      snapshot.workers,
      snapshot.manifestState,
      snapshot.orders,
    );
  }, [applySnapshot]);

  const run = useCallback(async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setNotice(null);
    try {
      await work();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The warehouse request failed.');
    } finally {
      busy.current = false;
    }
  }, []);

  const signIn = useCallback(async (expectedRole: SessionUser['role'], username: string, password: string) => {
    setNotice(null);
    await checkHealth();
    const user = await login(username, password);
    if (user.role !== expectedRole) {
      await logout();
      throw new Error(
        user.role === 'supervisor'
          ? 'This account is set up for a supervisor. Choose Supervisor or sign in with a floor worker account.'
          : 'This account is set up for a floor worker. Choose Floor Worker or sign in with a supervisor account.',
      );
    }
    setReady(false);
    try {
      await refresh(user);
      setSession(user);
      setReady(true);
    } catch (error) {
      await logout();
      setSession(null);
      throw error;
    }
  }, [refresh]);

  const signOut = useCallback(async () => {
    refreshSeq.current += 1;
    await performSignOut(logout, () => {
      refreshSeq.current += 1;
      taskMeta.current.clear();
      setSession(null);
      setReady(false);
      setSkus([]);
      setStock([]);
      setTasks([]);
      setSupervisorTasks([]);
      setWorkers([]);
      setUnavailableWorkerIds([]);
      setAttention([]);
      setActiveManifest(null);
      setSortCarts([]);
      setOrders([]);
      setQueuedWork([]);
      setLiveAlerts([]);
      setLayout(createDefaultLayout());
      setRevision(1);
      setNotice(null);
    });
  }, []);

  useEffect(() => {
    if (!authToken()) return;
    let cancelled = false;
    void (async () => {
      try {
        const user = await api<SessionUser>('/api/auth/me');
        if (cancelled) return;
        setSession(user);
        await refresh(user);
        if (!cancelled) setReady(true);
      } catch {
        storeAuthToken(null);
        if (!cancelled) setSession(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    let cancelled = false;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleRefresh = () => {
      if (refreshTimer !== null) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        if (!cancelled && !controller.signal.aborted) {
          void refresh(session).catch((error: unknown) => {
            if (!cancelled) setNotice(error instanceof Error ? error.message : 'Task updates are unavailable. Reload the page to reconnect.');
          });
        }
      }, 150);
    };

    const handleEvent = (ev: WarehouseStreamEvent) => {
      const alert = toLiveAlert(ev, session);
      if (alert) {
        alertSeq.current += 1;
        const uniqueAlert: LiveAlert = { ...alert, id: `${alert.id}:${alertSeq.current}` };
        setLiveAlerts((prev) => [uniqueAlert, ...prev].slice(0, 20));
      }
      scheduleRefresh();
    };

    const runStreamLoop = async () => {
      let backoffMs = 1000;
      while (!cancelled && !controller.signal.aborted) {
        scheduleRefresh();
        const connectedAt = Date.now();
        try {
          await streamEvents('/api/stream', handleEvent, controller.signal);
        } catch (err) {
          if (cancelled || controller.signal.aborted) return;
          if (err instanceof ApiError && err.status === 401) return;
        }
        if (cancelled || controller.signal.aborted) return;
        if (Date.now() - connectedAt > 10_000) {
          backoffMs = 1000;
        }
        await new Promise<void>((resolve) => {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            resolve();
          }, backoffMs);
        });
        backoffMs = Math.min(backoffMs * 2, 30_000);
      }
    };

    void runStreamLoop();
    const pollTimer = setInterval(scheduleRefresh, 15_000);
    window.addEventListener('focus', scheduleRefresh);

    return () => {
      cancelled = true;
      controller.abort();
      clearInterval(pollTimer);
      window.removeEventListener('focus', scheduleRefresh);
      if (refreshTimer !== null) clearTimeout(refreshTimer);
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
    };
  }, [refresh, session]);

  const dismissAlert = useCallback((id: string) => {
    setLiveAlerts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const refreshTasks = useCallback(() => {
    void run(async () => { if (session) await refresh(session); });
  }, [refresh, run, session]);

  const toggleAisle = useCallback((aisleId: string) => {
    void run(async () => {
      if (!session) return;
      const open = layout.segments.some((segment) => segment.aisleId === aisleId && segment.status === 'OPEN');
      const next = await api<WarehouseSnapshot>(`/api/layout/aisles/${encodeURIComponent(aisleId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ revision, status: open ? 'CLOSED' : 'OPEN' }),
      });
      setLayout(next.layout);
      setRevision(next.revision);
    });
  }, [layout.segments, revision, run, session]);

  const saveLayout = useCallback(async (nextLayout: WarehouseLayout) => {
    if (!session) throw new Error('Sign in to save the floor layout.');
    const next = await api<WarehouseSnapshot>('/api/layout', {
      method: 'PUT',
      body: JSON.stringify({ revision, layout: nextLayout }),
    });
    setLayout(next.layout);
    setRevision(next.revision);
    return next;
  }, [revision, session]);

  const applyDaraz500Preset = useCallback(async () => {
    if (!session) throw new Error('Sign in as supervisor to load the preset layout.');
    setNotice(null);
    const next = await api<WarehouseSnapshot>('/api/layout/preset/daraz-500', { method: 'POST' });
    setLayout(next.layout);
    setRevision(next.revision);
    await refresh(session);
    return next;
  }, [refresh, session]);

  const addCatalogSku = useCallback((sku: SKU) => {
    setSkus((current) => [...current.filter((item) => item.id !== sku.id), sku]);
  }, []);

  const updateStock = useCallback((record: Omit<StockRecord, 'confirmed'>) => {
    setStock((current) => {
      const others = current.filter((row) => row.skuId !== record.skuId || row.binId !== record.binId);
      return record.quantity > 0 ? [...others, { ...record, confirmed: true }] : others;
    });
  }, []);

  const startManifest = useCallback(async (label: string, cartCapacity = 25) => {
    if (!session) throw new Error('Sign in as supervisor to start a truck manifest.');
    setNotice(null);
    const result = await inventoryApi.startManifest(label, cartCapacity);
    setActiveManifest(result.manifest);
    setSortCarts(result.carts);
    await refresh(session);
    return result;
  }, [refresh, session]);

  const scanConveyorPackage = useCallback(async (
    manifestId: string,
    barcode: string,
    quantity = 1,
    sample = false,
  ): Promise<ScanDirective> => {
    if (!session) throw new Error('Sign in as supervisor to scan packages.');
    setNotice(null);
    const result = await inventoryApi.scanConveyorPackage(manifestId, barcode, quantity, sample);
    await refresh(session);
    return result;
  }, [refresh, session]);

  const dispatchCart = useCallback(async (cartId: string) => {
    if (!session) throw new Error('Sign in as supervisor to dispatch staging carts.');
    setNotice(null);
    const result = await inventoryApi.dispatchCart(cartId);
    await refresh(session);
    return result;
  }, [refresh, session]);

  const closeManifest = useCallback(async (manifestId: string) => {
    if (!session) throw new Error('Sign in as supervisor to close the manifest.');
    setNotice(null);
    const result = await inventoryApi.closeManifest(manifestId);
    setActiveManifest(null);
    await refresh(session);
    return result;
  }, [refresh, session]);

  const releaseCustomerOrder = useCallback(async (input: ReleaseCustomerOrderInput) => {
    if (!session) throw new Error('Sign in as supervisor to release customer orders.');
    setNotice(null);
    const orderRef = input.orderRef?.trim();
    const payload = {
      ...(orderRef ? { orderRef } : {}),
      lines: input.lines.map((line) => ({ skuId: line.skuId.trim(), quantity: line.quantity })),
      ...(input.assignedTo?.trim() ? { assignedTo: input.assignedTo.trim() } : {}),
    };
    const created = await api<ApiCustomerOrder>('/api/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey() },
      body: JSON.stringify(payload),
    });
    await refresh(session);
    return created;
  }, [refresh, session]);

  const confirmTaskStop = useCallback((taskId: string, stopId: string, stopIds?: string[]) => {
    return run(async () => {
      if (!session) return;
      const meta = taskMeta.current.get(taskId);
      if (meta && !meta.atRack) {
        await api(`/api/tasks/${encodeURIComponent(taskId)}/progress`, { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey() }, body: JSON.stringify({ kind: 'arrive_rack', stopId, routeVersion: meta.routeVersion ?? 0, sequence: (meta.progressSequence ?? 0) + 1 }) });
        await refresh(session); return;
      }
      await api<ApiTask>(
        `/api/tasks/${encodeURIComponent(taskId)}/stops/${encodeURIComponent(stopId)}/${stopIds ? 'confirm-shelf' : 'confirm'}`,
        {
          method: 'POST',
          ...(stopIds ? {body: JSON.stringify(stopIds)} : {}),
          headers: { 'Idempotency-Key': idempotencyKey() },
        },
      );
      await refresh(session);
    });
  }, [refresh, run, session]);

  const advanceTask = useCallback((taskId: string) => {
    void run(async () => {
      if (!session) return;
      const meta = taskMeta.current.get(taskId);
      if (!meta) return;
      if (meta.isBatch) {
        if (meta.status === 'assigned' || meta.status === 'waiting') {
          await api(`/api/tasks/${encodeURIComponent(taskId)}/actions`, {
            method: 'POST',
            headers: { 'Idempotency-Key': idempotencyKey() },
            body: JSON.stringify({ action: meta.status === 'assigned' ? 'start' : 'resume' }),
          });
        } else if (meta.status === 'started' && meta.activeStopId) {
          await api(
            `/api/tasks/${encodeURIComponent(taskId)}/stops/${encodeURIComponent(meta.activeStopId)}/confirm`,
            {
              method: 'POST',
              headers: { 'Idempotency-Key': idempotencyKey() },
            },
          );
        } else if (meta.status === 'started' || meta.status === 'arrived') {
          await api(`/api/tasks/${encodeURIComponent(taskId)}/complete`, { method: 'POST' });
        }
        await refresh(session);
        return;
      }

      const status = meta.status;
      if (status === 'arrived') {
        await api(`/api/tasks/${encodeURIComponent(taskId)}/complete`, { method: 'POST' });
      } else if (status === 'assigned' || status === 'started' || status === 'waiting') {
        const action = status === 'assigned' ? 'start' : status === 'waiting' ? 'resume' : 'arrive';
        await api(`/api/tasks/${encodeURIComponent(taskId)}/actions`, {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey() },
          body: JSON.stringify({ action }),
        });
      }
      if (status === 'started') await api(`/api/tasks/${encodeURIComponent(taskId)}/complete`, { method: 'POST' });
      await refresh(session);
    });
  }, [refresh, run, session]);

  const waitTask = useCallback((taskId: string) => {
    void run(async () => {
      if (!session) return;
      await api(`/api/tasks/${encodeURIComponent(taskId)}/actions`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey() },
        body: JSON.stringify({ action: 'wait' }),
      });
      await refresh(session);
    });
  }, [refresh, run, session]);

  const reportBlocked = useCallback((taskId: string, blockedAisleId?: string) => {
    void run(async () => {
      if (!session) return;
      const meta = taskMeta.current.get(taskId);
      const resolvedAisleId = blockedAisleId ?? (
        meta?.activeBinId
          ? layout.bins.find((bin) => bin.id === meta.activeBinId)?.aisleId
          : undefined
      );
      await api(`/api/tasks/${encodeURIComponent(taskId)}/actions`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey() },
        body: JSON.stringify({
          action: 'report_blocked',
          reason: 'Aisle blocked on the floor.',
          ...(resolvedAisleId ? { blockedAisleId: resolvedAisleId } : {}),
        }),
      });
      await refresh(session);
    });
  }, [layout.bins, refresh, run, session]);

  const reviewAttention = useCallback((id: string, decision: 'approve' | 'dismiss') => {
    void run(async () => {
      if (!session) return;
      await api(`/api/approvals/${encodeURIComponent(id)}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      await refresh(session);
    });
  }, [refresh, run, session]);

  const registerWorker = useCallback(async (input: RegisterWorkerInput, key: string) => {
    if (!session || session.role !== 'supervisor') throw new Error('Sign in as supervisor to register a worker.');
    const created = await api<ApiWorker>('/api/workers', {
      method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(input),
    });
    await refresh(session);
    return created;
  }, [refresh, session]);

  const toggleWorkerAvailability = useCallback(async (workerId: string) => {
    if (!session) throw new Error('Sign in to update worker availability.');
    const currentlyUnavailable = unavailableWorkerIds.includes(workerId);
    await api(`/api/workers/${encodeURIComponent(workerId)}/availability`, {
      method: 'PATCH', body: JSON.stringify({ available: currentlyUnavailable }),
    });
    await refresh(session);
  }, [refresh, session, unavailableWorkerIds]);

  const releasePickOrder = useCallback(async (input: PickOrderReleaseInput) => {
    if (!session) throw new Error('Sign in as supervisor to release pick orders.');
    const check = validatePickOrderRelease(input, layout, stock, supervisorTasks, unavailableWorkerIds);
    if (!check.ok) throw new Error(check.error);
    if (busy.current) throw new Error('Another warehouse action is already in progress.');
    busy.current = true;
    setNotice(null);
    try {
      await api('/api/tasks', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey() },
        body: JSON.stringify(buildPickOrderPayload(input)),
      });
      await refresh(session);
    } finally {
      busy.current = false;
    }
  }, [layout, refresh, session, stock, supervisorTasks, unavailableWorkerIds]);

  return {
    session,
    ready,
    layout,
    revision,
    skus,
    stock,
    weights,
    tasks,
    supervisorTasks,
    workers,
    unavailableWorkerIds,
    attention,
    activeManifest,
    sortCarts,
    orders,
    queuedWork,
    liveAlerts,
    notice,
    signIn,
    signOut,
    toggleAisle,
    saveLayout,
    applyDaraz500Preset,
    addCatalogSku,
    updateStock,
    startManifest,
    scanConveyorPackage,
    dispatchCart,
    closeManifest,
    releaseCustomerOrder,
    confirmTaskStop,
    advanceTask,
    waitTask,
    reportBlocked,
    reviewAttention,
    toggleWorkerAvailability,
    registerWorker,
    releasePickOrder,
    dismissAlert,
    refreshTasks,
  };
}
