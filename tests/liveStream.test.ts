import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultLayout, createSyntheticSKUs } from '../src/data/defaultWarehouse';
import { ApiError, streamEvents } from '../src/api/client';
import {
  fetchWarehouseSnapshot,
  parseSseChunk,
  toLiveAlert,
  toWorkerFeedTask,
  type ApiTask,
} from '../src/api/liveWarehouse';
import type { WarehouseStreamEvent } from '../src/types';

describe('Task 6 live SSE parser, stream client, and worker batch feed mapper', () => {
  it('parseSseChunk splits multi-line data frames across partial TCP chunks and ignores keepalives', () => {
    const chunk1 = ': keepalive\n\ndata: {"type":"task_assigned",\n';
    const r1 = parseSseChunk('', chunk1);
    expect(r1.events).toEqual([]);
    expect(r1.rest).toBe('data: {"type":"task_assigned",\n');

    const chunk2 = 'data: "payload":{"taskId":"TSK-1","kind":"putaway"},\r\n';
    const r2 = parseSseChunk(r1.rest, chunk2);
    expect(r2.events).toEqual([]);

    const chunk3 = 'data: "timestamp":"2026-12-08T10:00:00Z"}\r\n\r';
    const r3 = parseSseChunk(r2.rest, chunk3);
    expect(r3.events).toEqual([]);

    // Boundary completed across chunk3 (\r) and chunk4 (\n) plus another frame with trailing incomplete chunk
    const chunk4 = '\n: keepalive\r\n\r\ndata: {"type":"aisle_toggled","payload":{"aisleId":"A3","status":"CLOSED"},"timestamp":"2026-12-08T10:01:00Z"}\n\ndata: {"partial":';
    const r4 = parseSseChunk(r3.rest, chunk4);

    expect(r4.events).toEqual([
      {
        type: 'task_assigned',
        payload: { taskId: 'TSK-1', kind: 'putaway' },
        timestamp: '2026-12-08T10:00:00Z',
      },
      {
        type: 'aisle_toggled',
        payload: { aisleId: 'A3', status: 'CLOSED' },
        timestamp: '2026-12-08T10:01:00Z',
      },
    ]);
    expect(r4.rest).toBe('data: {"partial":');
  });

  it('toWorkerFeedTask converts a 3-stop putaway/pick batch response with ordered stops and activeStop progression', () => {
    const layout = createDefaultLayout();
    const skus = createSyntheticSKUs(4, 42);

    const apiBatch: ApiTask = {
      id: 'TSK-BATCH-1',
      kind: 'putaway',
      skuId: null,
      quantity: null,
      assignedTo: 'worker-1',
      status: 'started',
      isBatch: true,
      cartId: 'CRT-Z1-01',
      orderId: null,
      currentNodeId: 'RECEIVING',
      route: {
        pathNodeIds: ['RECEIVING', 'LOW_A1', 'MID_A1', 'MID_A2'],
        totalMeters: 48,
        trace: { reason: 'Batch tour across Zone Z1.' },
      },
      stops: [
        { id: 'STP-3', stopIndex: 2, skuId: skus[2].id, binId: 'A2-B01', quantity: 5, status: 'PENDING' },
        { id: 'STP-1', stopIndex: 0, skuId: skus[0].id, binId: 'A1-B01', quantity: 3, status: 'CONFIRMED', confirmedAt: '2026-12-08T10:00:05Z' },
        { id: 'STP-2', stopIndex: 1, skuId: skus[1].id, binId: 'A1-B02', quantity: 4, status: 'PENDING' },
      ],
    };

    const feed = toWorkerFeedTask(apiBatch, skus, layout);
    expect(feed).not.toBeNull();
    expect(feed?.isBatch).toBe(true);
    expect(feed?.cartId).toBe('CRT-Z1-01');
    expect(feed?.currentNodeId).toBe('RECEIVING');
    expect(feed?.stops.map((s) => s.id)).toEqual(['STP-1', 'STP-2', 'STP-3']);
    expect(feed?.stops.map((s) => s.stopIndex)).toEqual([0, 1, 2]);
    expect(feed?.activeStop?.id).toBe('STP-2');
    expect(feed?.activeStop?.barcode).toBe(skus[1].barcode);
    expect(feed?.activeStop?.skuId).toBe(skus[1].id);
    expect(feed?.binId).toBe('A1-B02');
    expect(feed?.skuName).toBe(skus[1].name);
    expect(feed?.quantityLabel).toBe(`4 ${skus[1].handlingUnit}`);
    expect(feed?.zoneLabel).toBe('Zone A');
    expect(feed?.aisleLabel).toBe('Aisle 1');
    expect(feed?.step).toBe('Started');

    // When all stops are resolved on a pick batch, activeStop becomes null while stops and orderId remain
    const resolvedPickBatch: ApiTask = {
      id: 'TSK-BATCH-2',
      kind: 'pick',
      skuId: null,
      quantity: null,
      assignedTo: 'worker-1',
      status: 'started',
      isBatch: true,
      orderId: 'ORD-99',
      orderRef: 'ORD-99',
      currentNodeId: 'MID_A2',
      route: { pathNodeIds: ['DISPATCH', 'MID_A1', 'MID_A2'], totalMeters: 36 },
      stops: [
        { id: 'STP-A', stopIndex: 0, skuId: skus[0].id, binId: 'A1-B01', quantity: 2, status: 'CONFIRMED' },
        { id: 'STP-B', stopIndex: 1, skuId: skus[1].id, binId: 'A2-B01', quantity: 1, status: 'BLOCKED' },
      ],
    };
    const resolvedFeed = toWorkerFeedTask(resolvedPickBatch, skus, layout);
    expect(resolvedFeed?.isBatch).toBe(true);
    expect(resolvedFeed?.orderId).toBe('ORD-99');
    expect(resolvedFeed?.activeStop).toBeNull();
    expect(resolvedFeed?.stops).toHaveLength(2);
  });

  it('toWorkerFeedTask preserves single-stop backward compatibility', () => {
    const layout = createDefaultLayout();
    const skus = createSyntheticSKUs(2, 42);
    const legacyTask: ApiTask = {
      id: 'TSK-LEGACY',
      kind: 'pick',
      skuId: skus[0].id,
      quantity: 6,
      fromBinId: 'A1-B02',
      status: 'assigned',
      route: { pathNodeIds: ['DISPATCH', 'MID_A1'], totalMeters: 24 },
    };

    const feed = toWorkerFeedTask(legacyTask, skus, layout);
    expect(feed).toMatchObject({
      id: 'TSK-LEGACY',
      kind: 'Pick',
      skuName: skus[0].name,
      quantityLabel: `6 ${skus[0].handlingUnit}`,
      zoneLabel: 'Zone A',
      aisleLabel: 'Aisle 1',
      binId: 'A1-B02',
      distanceMeters: 24,
      step: 'Assigned',
      isBatch: false,
      stops: [],
      activeStop: null,
    });
  });

  it('toLiveAlert formats plain-English alerts without em-dashes or en-dashes and filters worker targets', () => {
    const worker = { id: 'worker-1', role: 'worker' as const };
    const putawayEv: WarehouseStreamEvent = {
      type: 'task_assigned',
      payload: { taskId: 'TSK-1', kind: 'putaway', assignedTo: 'worker-1', zoneId: 'Z2', stopCount: 5 },
      timestamp: '2026-12-08T10:00:00Z',
    };
    const pickEv: WarehouseStreamEvent = {
      type: 'task_assigned',
      payload: { taskId: 'TSK-2', kind: 'pick', assignedTo: 'worker-1', orderRef: 'ORD-104' },
      timestamp: '2026-12-08T10:01:00Z',
    };
    const otherWorkerEv: WarehouseStreamEvent = {
      type: 'task_assigned',
      payload: { taskId: 'TSK-3', kind: 'pick', assignedTo: 'worker-2' },
      timestamp: '2026-12-08T10:02:00Z',
    };
    const rerouteEv: WarehouseStreamEvent = {
      type: 'task_rerouted',
      payload: { taskId: 'TSK-2', assignedTo: 'worker-1', blockedAisleId: 'A3' },
      timestamp: '2026-12-08T10:03:00Z',
    };
    const aisleEv: WarehouseStreamEvent = {
      type: 'aisle_toggled',
      payload: { aisleId: 'A3', status: 'CLOSED' },
      timestamp: '2026-12-08T10:04:00Z',
    };

    const alerts = [putawayEv, pickEv, rerouteEv, aisleEv].map((e) => toLiveAlert(e, worker));
    expect(alerts[0]?.message).toContain('New Putaway Batch assigned');
    expect(alerts[1]?.message).toContain('New Pick Order assigned');
    expect(alerts[2]?.message).toContain('Route updated after blocked aisle');
    expect(alerts[3]?.message).toContain('Aisle closed');
    expect(toLiveAlert(otherWorkerEv, worker)).toBeNull();
    for (const alert of alerts) {
      expect(alert?.message).not.toMatch(/[—–]/);
    }
  });

  describe('streamEvents fetch ReadableStream client', () => {
    const store = new Map<string, string>();

    beforeEach(() => {
      store.clear();
      store.set('omashu.token', 'a'.repeat(43));
      vi.stubGlobal('sessionStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('sends Bearer header (never query param), decodes chunked stream, and cleans up on abort', async () => {
      const encoder = new TextEncoder();
      const chunks = [
        encoder.encode(': keepalive\n\ndata: {"type":"task_assigned","payload":{"taskId":"TSK-7","kind":"pick"},'),
        encoder.encode('"timestamp":"2026-12-08T10:10:00Z"}\n\n'),
      ];
      let idx = 0;
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (idx < chunks.length) {
            controller.enqueue(chunks[idx++]);
          } else {
            controller.close();
          }
        },
      });

      const fetchSpy = vi.fn().mockResolvedValue(
        new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
      );
      vi.stubGlobal('fetch', fetchSpy);

      const received: WarehouseStreamEvent[] = [];
      const abort = new AbortController();
      await streamEvents('/api/stream', (ev) => received.push(ev), abort.signal);

      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      const expectedBase = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '') ?? '';
      expect(url).toBe(`${expectedBase}/api/stream`);
      expect(url).not.toContain('token=');
      const headers = new Headers(init.headers);
      expect(headers.get('Authorization')).toBe(`Bearer ${'a'.repeat(43)}`);
      expect(headers.get('Accept')).toBe('text/event-stream');
      expect(received).toEqual([
        {
          type: 'task_assigned',
          payload: { taskId: 'TSK-7', kind: 'pick' },
          timestamp: '2026-12-08T10:10:00Z',
        },
      ]);
    });

    it('cancels reader and resolves cleanly on AbortController abort without throwing', async () => {
      let cancelCalled = false;
      const pendingStream = new ReadableStream<Uint8Array>({
        pull() {
          return new Promise(() => {
            // Stays open until cancelled by AbortController
          });
        },
        cancel() {
          cancelCalled = true;
        },
      });
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(pendingStream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
        ),
      );

      const abort = new AbortController();
      const promise = streamEvents('/api/stream', () => {}, abort.signal);
      await new Promise((r) => setTimeout(r, 20));
      abort.abort();
      await expect(promise).resolves.toBeUndefined();
      expect(cancelCalled).toBe(true);
    });

    it('throws ApiError with 401 AUTH_REQUIRED when stream auth fails', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({ error: { code: 'AUTH_REQUIRED', message: 'Sign in to continue.' } }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          ),
        ),
      );

      const abort = new AbortController();
      await expect(streamEvents('/api/stream', () => {}, abort.signal)).rejects.toMatchObject({
        name: 'ApiError',
        status: 401,
        code: 'AUTH_REQUIRED',
      } satisfies Partial<ApiError>);
    });

    it('fetchWarehouseSnapshot skips supervisor-only routes for Floor Worker sessions', async () => {
      const requestedPaths: string[] = [];
      const fetchSpy = vi.fn().mockImplementation((input: string) => {
        requestedPaths.push(input);
        const body = input.includes('/api/workers/w1/availability')
          ? { id: 'w1', username: 'worker-1', available: false }
          : input.includes('/api/layout')
          ? { layout: createDefaultLayout(), revision: 1 }
          : input.includes('/api/intake/manifests/active')
            ? { manifest: null, carts: [] }
            : [];
        return Promise.resolve(
          new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }),
        );
      });
      vi.stubGlobal('fetch', fetchSpy);

      const snapshot = await fetchWarehouseSnapshot({ id: 'w1', username: 'worker-1', role: 'worker' });
      expect(snapshot.workers).toEqual([{ id: 'w1', username: 'worker-1', available: false }]);
      expect(requestedPaths.some((p) => p.includes('/api/intake/manifests/active'))).toBe(false);
      expect(requestedPaths.some((p) => p.includes('/api/orders'))).toBe(false);
      expect(requestedPaths).toContain('/api/workers/w1/availability');
      expect(requestedPaths.some((p) => p.includes('/api/workers?'))).toBe(false);
      expect(requestedPaths.some((p) => p.includes('/api/approvals'))).toBe(false);

      requestedPaths.length = 0;
      await fetchWarehouseSnapshot({ id: 's1', username: 'sup-1', role: 'supervisor' });
      expect(requestedPaths.some((p) => p.includes('/api/intake/manifests/active'))).toBe(true);
      expect(requestedPaths.some((p) => p.includes('/api/orders'))).toBe(true);
      expect(requestedPaths.some((p) => p.includes('/api/workers'))).toBe(true);
      expect(requestedPaths.some((p) => p.includes('/api/approvals'))).toBe(true);
    });
  });
});
