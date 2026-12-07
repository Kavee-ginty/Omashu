import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createDefaultLayout, createInitialWeights } from '../data/defaultWarehouse';
import type { AttentionItem, MyceliumWeights, SKU, StockRecord, WarehouseLayout } from '../types';
import type { WorkerFeedTask, WorkerTaskKind, WorkerTaskStep } from '../components/FloorWorkerView';
import {
  api, authToken, checkHealth, idempotencyKey, listAll, login, logout, type SessionUser,
} from './client';

interface WarehouseSnapshot {
  layout: WarehouseLayout;
  revision: number;
}

interface ApiTask {
  id: string;
  kind: 'pick' | 'putaway' | 'move';
  skuId: string;
  quantity: number;
  fromBinId?: string | null;
  toBinId?: string | null;
  status: string;
  route: { pathNodeIds: string[]; totalMeters: number; trace?: { reason?: string } };
}

interface ApiApproval {
  id: string;
  kind: 'reroute' | 'stock_move';
  status: 'pending' | 'approved' | 'dismissed';
  taskId: string | null;
  details: {
    reason?: string;
    skuId?: string;
    fromBinId?: string;
    toBinId?: string;
  };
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
  if (status === 'started' || status === 'waiting') return 'Started';
  if (status === 'arrived') return 'Arrived';
  if (status === 'blocked') return 'Blocked';
  if (status === 'completed') return 'Picked';
  return null;
}

function toFeedTask(task: ApiTask, skus: SKU[], layout: WarehouseLayout): WorkerFeedTask | null {
  const step = stepFor(task.status);
  if (!step) return null;
  const binId = task.toBinId ?? task.fromBinId ?? '';
  const bin = layout.bins.find((item) => item.id === binId);
  const sku = skus.find((item) => item.id === task.skuId);
  const meters = Math.round(task.route.totalMeters);
  return {
    id: task.id,
    kind: KIND_LABELS[task.kind],
    skuName: sku?.name ?? task.skuId,
    quantityLabel: `${task.quantity} ${sku?.handlingUnit ?? 'units'}`,
    zoneLabel: bin ? ZONE_LABELS[bin.zoneId] ?? bin.zoneId : 'Floor',
    aisleLabel: bin ? aisleLabel(bin.aisleId) : 'Aisle',
    binId,
    routeSummary: task.route.trace?.reason ?? task.route.pathNodeIds.join(' -> '),
    distanceMeters: meters,
    etaSeconds: Math.max(1, Math.round(meters / 1.2)),
    step,
  };
}

function toAttention(row: ApiApproval): AttentionItem {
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
    title: row.taskId ? `Reroute ${row.taskId}` : 'Reroute request',
    why: row.details.reason ?? 'The assigned route is blocked.',
    taskId: row.taskId ?? undefined,
    status,
  };
}

export function useLiveWarehouse() {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  const [layout, setLayout] = useState<WarehouseLayout>(() => createDefaultLayout());
  const [revision, setRevision] = useState(1);
  const [skus, setSkus] = useState<SKU[]>([]);
  const [stock, setStock] = useState<StockRecord[]>([]);
  const [tasks, setTasks] = useState<WorkerFeedTask[]>([]);
  const [attention, setAttention] = useState<AttentionItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const statuses = useRef(new Map<string, string>());
  const busy = useRef(false);

  const weights = useMemo<MyceliumWeights>(() => createInitialWeights(skus), [skus]);

  const applySnapshot = useCallback((
    warehouse: WarehouseSnapshot,
    nextSkus: SKU[],
    nextStock: StockRecord[],
    nextTasks: ApiTask[],
    nextApprovals: ApiApproval[],
  ) => {
    setLayout(warehouse.layout);
    setRevision(warehouse.revision);
    setSkus(nextSkus);
    setStock(nextStock);
    statuses.current = new Map(nextTasks.map((task) => [task.id, task.status]));
    setTasks(nextTasks.flatMap((task) => {
      const feed = toFeedTask(task, nextSkus, warehouse.layout);
      return feed ? [feed] : [];
    }));
    setAttention(nextApprovals.map(toAttention));
  }, []);

  const refresh = useCallback(async (user: SessionUser) => {
    const [warehouse, nextSkus, nextStock, nextTasks, nextApprovals] = await Promise.all([
      api<WarehouseSnapshot>('/api/layout'),
      listAll<SKU>('/api/skus'),
      listAll<StockRecord>('/api/inventory'),
      listAll<ApiTask>('/api/tasks'),
      user.role === 'supervisor' ? listAll<ApiApproval>('/api/approvals') : Promise.resolve([]),
    ]);
    applySnapshot(warehouse, nextSkus, nextStock, nextTasks, nextApprovals);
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
          ? 'This account is a supervisor. Open Supervisor.'
          : 'This account is a floor worker. Open Floor Worker.',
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
    await logout();
    setSession(null);
    setReady(false);
    setSkus([]);
    setStock([]);
    setTasks([]);
    setAttention([]);
    setLayout(createDefaultLayout());
    setRevision(1);
    setNotice(null);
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
        storeCleared();
        if (!cancelled) setSession(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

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

  const saveLayout = useCallback((nextLayout: WarehouseLayout) => {
    void run(async () => {
      if (!session) return;
      const next = await api<WarehouseSnapshot>('/api/layout', {
        method: 'PUT',
        body: JSON.stringify({ revision, layout: nextLayout }),
      });
      setLayout(next.layout);
      setRevision(next.revision);
    });
  }, [revision, run, session]);

  const confirmPutaway = useCallback((skuId: string, binId: string, quantity: number) => {
    void run(async () => {
      if (!session) return;
      const current = stock.find((row) => row.skuId === skuId && row.binId === binId)?.quantity ?? 0;
      await api('/api/inventory/corrections', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey() },
        body: JSON.stringify({
          skuId,
          binId,
          expectedQuantity: current,
          countedQuantity: current + quantity,
          reason: 'Receiving confirmed at this bin.',
        }),
      });
      await refresh(session);
    });
  }, [refresh, run, session, stock]);

  const advanceTask = useCallback((taskId: string) => {
    void run(async () => {
      if (!session) return;
      const status = statuses.current.get(taskId);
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
      await refresh(session);
    });
  }, [refresh, run, session]);

  const reportBlocked = useCallback((taskId: string) => {
    void run(async () => {
      if (!session) return;
      await api(`/api/tasks/${encodeURIComponent(taskId)}/actions`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey() },
        body: JSON.stringify({ action: 'report_blocked', reason: 'Aisle blocked on the floor.' }),
      });
      await refresh(session);
    });
  }, [refresh, run, session]);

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

  return {
    session,
    ready,
    layout,
    skus,
    stock,
    weights,
    tasks,
    attention,
    notice,
    signIn,
    signOut,
    toggleAisle,
    saveLayout,
    confirmPutaway,
    advanceTask,
    reportBlocked,
    reviewAttention,
  };
}

function storeCleared() {
  sessionStorage.removeItem('omashu.token');
}
