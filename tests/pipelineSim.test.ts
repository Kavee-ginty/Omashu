import { describe, expect, it } from 'vitest';
import {
  createPipelineSimulation,
  getPipelineWorkerWorldPosition,
  runPipelineSimulation,
  runPipelineSpotAudit,
  stepPipelineSimulation,
  togglePipelineAisle,
} from '../src/modules/routing';

function assertNoBinOverflow(state: ReturnType<typeof createPipelineSimulation>): void {
  const occupiedByBin = new Map<string, number>();
  for (const row of state.stock) {
    occupiedByBin.set(row.binId, (occupiedByBin.get(row.binId) ?? 0) + row.quantity);
  }
  for (const zone of ['Z1', 'Z2', 'Z3'] as const) {
    for (const item of state.zoneCarts[zone].items) {
      occupiedByBin.set(item.targetBinId, (occupiedByBin.get(item.targetBinId) ?? 0) + item.quantity);
    }
  }
  for (const cart of state.queuedCarts) {
    if (cart.status !== 'READY') continue;
    for (const item of cart.items) {
      occupiedByBin.set(item.targetBinId, (occupiedByBin.get(item.targetBinId) ?? 0) + item.quantity);
    }
  }
  for (const worker of state.workers) {
    if (!worker.activeBatch || worker.activeBatch.kind !== 'putaway') continue;
    for (const stop of worker.activeBatch.stops) {
      if (stop.status === 'PENDING') {
        occupiedByBin.set(stop.binId, (occupiedByBin.get(stop.binId) ?? 0) + stop.quantity);
      }
    }
  }

  for (const bin of state.layout.bins) {
    const committed = occupiedByBin.get(bin.id) ?? 0;
    expect(committed).toBeLessThanOrEqual(bin.maxCapacityUnits);
  }
}

describe('Sprint B Task 1: 500-package conveyor-sort-putaway-pick pipeline simulator', () => {
  it('test_500_package_pipeline_determinism_and_no_bin_overflow', () => {
    const startMs = performance.now();
    const first = runPipelineSimulation({ seed: 42, packageCount: 500, mode: 'zone_lane_batched' });
    const second = runPipelineSimulation({ seed: 42, packageCount: 500, mode: 'zone_lane_batched' });
    const elapsedMs = performance.now() - startMs;

    expect(elapsedMs).toBeLessThan(1000);
    expect(first.done).toBe(true);
    expect(first.tickSec).toBeLessThan(first.maxTicksSec);
    expect(first.scannedCount).toBe(500);
    expect(first.stats).toEqual(second.stats);
    expect(first.stock).toEqual(second.stock);
    expect(first.weights).toEqual(second.weights);

    assertNoBinOverflow(first);
    expect(first.stats.totalPutawayTrips).toBeGreaterThan(0);
    expect(first.stats.totalPutawayMeters).toBeGreaterThan(0);
    expect(first.stats.completedOrders).toBeGreaterThan(0);
    expect(first.stats.meanOrderCompletionSec).toBeGreaterThan(0);
    expect(Number.isFinite(first.stats.aisleWaitingPerOrderSec)).toBe(true);

    // Picked SKUs have updated Mycelium w_next weights away from 0.5; unpicked SKUs remain at 0.5
    const pickedSkuIds = new Set(
      first.customerOrders
        .filter((o) => o.status === 'COMPLETED' || o.status === 'PARTIAL')
        .flatMap((o) => o.lines.map((l) => l.skuId)),
    );
    expect(pickedSkuIds.size).toBeGreaterThan(0);
    for (const sku of first.skus) {
      const w = first.weights[sku.id];
      if (pickedSkuIds.has(sku.id)) {
        expect([w.Z1, w.Z2, w.Z3].some((v) => v !== 0.5)).toBe(true);
      } else {
        expect(w).toEqual({ Z1: 0.5, Z2: 0.5, Z3: 0.5 });
      }
    }

    // No em-dashes or en-dashes in any generated trace strings
    for (const entry of first.traces) {
      expect(entry.summary).not.toMatch(/[\u2014\u2013]/);
      expect(entry.trace.reason).not.toMatch(/[\u2014\u2013]/);
    }
  });

  it('test_zone_lane_batching_cuts_putaway_trips_and_travel_vs_unbatched', () => {
    const batched = runPipelineSimulation({
      seed: 7,
      packageCount: 200,
      cartCapacity: 25,
      mode: 'zone_lane_batched',
    });
    const unbatched = runPipelineSimulation({
      seed: 7,
      packageCount: 200,
      cartCapacity: 25,
      mode: 'unbatched_single',
    });

    expect(batched.done).toBe(true);
    expect(unbatched.done).toBe(true);
    expect(batched.scannedCount).toBe(200);
    expect(unbatched.scannedCount).toBe(200);
    assertNoBinOverflow(batched);
    assertNoBinOverflow(unbatched);

    expect(batched.stats.totalPutawayTrips).toBeLessThan(unbatched.stats.totalPutawayTrips);
    expect(unbatched.stats.totalPutawayTrips / batched.stats.totalPutawayTrips).toBeGreaterThanOrEqual(10);
    expect(batched.stats.totalPutawayMeters).toBeLessThan(unbatched.stats.totalPutawayMeters);
    expect(batched.stats.meanOrderCompletionSec).toBeLessThan(unbatched.stats.meanOrderCompletionSec);

    const tripReductionPct =
      ((unbatched.stats.totalPutawayTrips - batched.stats.totalPutawayTrips) /
        unbatched.stats.totalPutawayTrips) *
      100;
    const distanceReductionPct =
      ((unbatched.stats.totalPutawayMeters - batched.stats.totalPutawayMeters) /
        unbatched.stats.totalPutawayMeters) *
      100;
    expect(tripReductionPct).toBeGreaterThan(75);
    expect(distanceReductionPct).toBeGreaterThan(30);
  });

  it('test_pipeline_handles_mid_run_aisle_closure', () => {
    let sim = createPipelineSimulation({
      seed: 42,
      packageCount: 200,
      cartCapacity: 25,
      mode: 'zone_lane_batched',
    });

    for (let i = 0; i < 120; i++) {
      sim = stepPipelineSimulation(sim);
      assertNoBinOverflow(sim);
    }

    sim = togglePipelineAisle(sim, 'A3');
    const a3Closed = sim.layout.segments
      .filter((seg) => seg.aisleId === 'A3')
      .every((seg) => seg.status === 'CLOSED');
    expect(a3Closed).toBe(true);

    while (!sim.done && sim.tickSec < sim.maxTicksSec) {
      sim = stepPipelineSimulation(sim);
      assertNoBinOverflow(sim);
    }

    expect(sim.done).toBe(true);
    expect(sim.tickSec).toBeLessThan(sim.maxTicksSec);
    expect(sim.scannedCount).toBe(200);
    expect(Number.isFinite(sim.stats.totalPutawayTrips)).toBe(true);
    expect(Number.isFinite(sim.stats.totalPutawayMeters)).toBe(true);
    expect(Number.isFinite(sim.stats.meanOrderCompletionSec)).toBe(true);
    expect(Number.isFinite(sim.stats.aisleWaitingPerOrderSec)).toBe(true);
    expect(sim.traces.some((entry) => entry.category === 'aisle_closure')).toBe(true);
    for (const entry of sim.traces) {
      expect(entry.summary).not.toMatch(/[\u2014\u2013]/);
      expect(entry.trace.reason).not.toMatch(/[\u2014\u2013]/);
    }

    // Explicitly close an active worker's target aisle mid-route to exercise worker stop reassignment & rerouting
    let targeted = createPipelineSimulation({
      seed: 19,
      packageCount: 120,
      cartCapacity: 15,
      mode: 'zone_lane_batched',
    });
    let targetAisle: string | undefined;
    for (let i = 0; i < 250 && !targetAisle; i++) {
      targeted = stepPipelineSimulation(targeted);
      for (const worker of targeted.workers) {
        const nextPending = worker.activeBatch?.stops.find((s) => s.status === 'PENDING');
        if (nextPending) {
          targetAisle = targeted.layout.bins.find((b) => b.id === nextPending.binId)?.aisleId;
          if (targetAisle) break;
        }
      }
    }
    expect(targetAisle).toBeDefined();
    targeted = togglePipelineAisle(targeted, targetAisle!);
    expect(targeted.stats.rerouteCount).toBeGreaterThan(0);
    while (!targeted.done && targeted.tickSec < targeted.maxTicksSec) {
      targeted = stepPipelineSimulation(targeted);
      assertNoBinOverflow(targeted);
    }
    expect(targeted.done).toBe(true);
    expect(targeted.tickSec).toBeLessThan(targeted.maxTicksSec);
  });

  it('supports deterministic step-by-step replay, worker world positions, and 50% spot audit', () => {
    const batch = runPipelineSimulation({
      seed: 11,
      packageCount: 60,
      cartCapacity: 15,
      mode: 'zone_lane_batched',
      maxTicksSec: 80,
    });

    let stepped = createPipelineSimulation({
      seed: 11,
      packageCount: 60,
      cartCapacity: 15,
      mode: 'zone_lane_batched',
      maxTicksSec: 80,
    });
    for (let i = 0; i < 80; i++) {
      stepped = stepPipelineSimulation(stepped);
    }

    expect(stepped.stats).toEqual(batch.stats);
    expect(stepped.stock).toEqual(batch.stock);
    expect(stepped.weights).toEqual(batch.weights);

    for (const worker of stepped.workers) {
      const pos = getPipelineWorkerWorldPosition(stepped, worker);
      expect(Number.isFinite(pos.x)).toBe(true);
      expect(Number.isFinite(pos.y)).toBe(true);
    }

    const auditedA = runPipelineSpotAudit(stepped);
    const auditedB = runPipelineSpotAudit(stepped);
    expect(auditedA.lastAuditResult).toEqual(auditedB.lastAuditResult);
    expect(auditedA.lastAuditResult).not.toBeNull();
    expect(auditedA.lastAuditResult!.auditedBins).toBeGreaterThan(0);
    expect(auditedA.traces.some((entry) => entry.category === 'audit')).toBe(true);
    for (const entry of auditedA.traces) {
      expect(entry.summary).not.toMatch(/[\u2014\u2013]/);
      expect(entry.trace.reason).not.toMatch(/[\u2014\u2013]/);
    }
  });

  it('keeps and completes pending stops during mid-service reroute and same-node reassignment', () => {
    // Case A: worker is mid-service at MID_A5 when A3 closes and future stop moves off A3.
    const simA = createPipelineSimulation({
      seed: 42,
      packageCount: 10,
      workerCount: 1,
      machineCount: 1,
      serviceSecondsPerStop: 3,
      mode: 'zone_lane_batched',
    });
    simA.scannedCount = simA.targetPackages;
    simA.zoneCarts.Z1.items = [];
    simA.zoneCarts.Z2.items = [];
    simA.zoneCarts.Z3.items = [];
    simA.targetOrders = 0;

    const wA = simA.workers[0];
    wA.currentNodeId = 'MID_A5';
    wA.activeTaskId = 'PUT-0001';
    wA.plannedPathNodeIds = [
      'MID_A5', 'BOT_A5', 'BOT_A4', 'BOT_A3', 'MID_A3', 'BOT_A3', 'BOT_A2', 'BOT_A1', 'RECEIVING',
    ];
    wA.activeBatch = {
      taskId: 'PUT-0001',
      kind: 'putaway',
      cartId: 'CRT-Z3-001',
      originNodeId: 'RECEIVING',
      originLegRemainingSegments: 0,
      stops: [
        {
          id: 'STP-1',
          stopIndex: 0,
          skuId: simA.skus[0].id,
          binId: 'A5-B08',
          zoneId: 'Z3',
          accessNodeId: 'MID_A5',
          quantity: 3,
          status: 'PENDING',
        },
        {
          id: 'STP-2',
          stopIndex: 1,
          skuId: simA.skus[1].id,
          binId: 'A3-B08',
          zoneId: 'Z2',
          accessNodeId: 'MID_A3',
          quantity: 2,
          status: 'PENDING',
        },
      ],
      plannedPathNodeIds: [...wA.plannedPathNodeIds],
      plannedSegmentIds: [
        'SEG_MID_A5_BOT_A5',
        'SEG_BOT_A4_A5',
        'SEG_BOT_A3_A4',
        'SEG_MID_A3_BOT_A3',
        'SEG_MID_A3_BOT_A3',
        'SEG_BOT_A2_A3',
        'SEG_BOT_A1_A2',
        'SEG_REC_BOT_A1',
      ],
      segmentIndex: 0,
      segmentProgressMeters: 0,
      serviceRemainingSec: 2,
      currentSegmentReserved: false,
      startedAtSec: 10,
      tripMeters: 0,
      waitSeconds: 0,
    };
    simA.queuedCarts.push({
      id: 'CRT-Z3-001',
      manifestId: simA.manifestId,
      zoneId: 'Z3',
      cartNumber: 1,
      status: 'DISPATCHED',
      taskId: 'PUT-0001',
      totalUnits: 5,
      items: [],
      readySeq: 1,
    });

    let reroutedA = togglePipelineAisle(simA, 'A3');
    expect(reroutedA.workers[0].activeBatch?.serviceRemainingSec).toBe(2);
    while (!reroutedA.done && reroutedA.tickSec < 600) {
      reroutedA = stepPipelineSimulation(reroutedA);
    }
    expect(reroutedA.done).toBe(true);
    expect(reroutedA.stats.completedPutawayUnits).toBe(5);
    expect(reroutedA.stock.reduce((sum, r) => sum + r.quantity, 0)).toBe(5);

    // Case B: closed-aisle stop is reassigned onto worker.currentNodeId (0 travel legs to reach it).
    const simB = createPipelineSimulation({
      seed: 42,
      packageCount: 10,
      workerCount: 1,
      machineCount: 1,
      serviceSecondsPerStop: 2,
      mode: 'zone_lane_batched',
    });
    simB.scannedCount = simB.targetPackages;
    simB.targetOrders = 0;
    // Restrict every open bin except A4-B08 (and A3-B08 which will close) so reassignment targets MID_A4.
    simB.layout.bins = simB.layout.bins.map((b) =>
      b.id === 'A4-B08' || b.id === 'A3-B08' ? b : { ...b, status: 'RESTRICTED' },
    );

    const wB = simB.workers[0];
    wB.currentNodeId = 'MID_A4';
    wB.activeTaskId = 'PUT-0001';
    wB.plannedPathNodeIds = ['MID_A4', 'BOT_A4', 'BOT_A3', 'MID_A3', 'BOT_A3', 'BOT_A2', 'BOT_A1', 'RECEIVING'];
    wB.activeBatch = {
      taskId: 'PUT-0001',
      kind: 'putaway',
      cartId: 'CRT-Z2-001',
      originNodeId: 'RECEIVING',
      originLegRemainingSegments: 0,
      stops: [
        {
          id: 'STP-10',
          stopIndex: 0,
          skuId: simB.skus[0].id,
          binId: 'A3-B08',
          zoneId: 'Z2',
          accessNodeId: 'MID_A3',
          quantity: 4,
          status: 'PENDING',
        },
      ],
      plannedPathNodeIds: [...wB.plannedPathNodeIds],
      plannedSegmentIds: [
        'SEG_MID_A4_BOT_A4',
        'SEG_BOT_A3_A4',
        'SEG_MID_A3_BOT_A3',
        'SEG_MID_A3_BOT_A3',
        'SEG_BOT_A2_A3',
        'SEG_BOT_A1_A2',
        'SEG_REC_BOT_A1',
      ],
      segmentIndex: 0,
      segmentProgressMeters: 0,
      serviceRemainingSec: 0,
      currentSegmentReserved: false,
      startedAtSec: 10,
      tripMeters: 0,
      waitSeconds: 0,
    };
    simB.queuedCarts.push({
      id: 'CRT-Z2-001',
      manifestId: simB.manifestId,
      zoneId: 'Z2',
      cartNumber: 1,
      status: 'DISPATCHED',
      taskId: 'PUT-0001',
      totalUnits: 4,
      items: [],
      readySeq: 1,
    });

    let reroutedB = togglePipelineAisle(simB, 'A3');
    expect(reroutedB.workers[0].activeBatch?.stops[0].binId).toBe('A4-B08');
    expect(reroutedB.workers[0].activeBatch?.stops[0].accessNodeId).toBe('MID_A4');
    while (!reroutedB.done && reroutedB.tickSec < 600) {
      reroutedB = stepPipelineSimulation(reroutedB);
    }
    expect(reroutedB.done).toBe(true);
    expect(reroutedB.stats.completedPutawayUnits).toBe(4);
    expect(reroutedB.stock).toEqual([
      { skuId: simB.skus[0].id, binId: 'A4-B08', quantity: 4, confirmed: true },
    ]);
  });

  it('does not double-allocate an open bin across two same-SKU pick stops during reroute', () => {
    const setupPickBatch = (includeThirdBin: boolean) => {
      const sim = createPipelineSimulation({
        seed: 5,
        packageCount: 10,
        workerCount: 1,
        machineCount: 0,
        serviceSecondsPerStop: 1,
      });
      sim.scannedCount = sim.targetPackages;
      sim.targetOrders = 1;
      const skuId = sim.skus[0].id;
      sim.stock = [
        { skuId, binId: 'A3-B01', quantity: 2, confirmed: true },
        { skuId, binId: 'A4-B01', quantity: 2, confirmed: true },
        ...(includeThirdBin ? [{ skuId, binId: 'A4-B02', quantity: 2, confirmed: true }] : []),
      ];
      sim.customerOrders = [
        {
          id: 'ORD-0001',
          orderRef: 'ORD-0001',
          status: 'DISPATCHED',
          lines: [{ skuId, quantity: 4 }],
          createdAt: '2026-12-08T22:00:00.000Z',
          createdAtSec: 0,
          readySeq: 1,
          dispatchedAtSec: 1,
          assignedWorkerId: 'W1',
          taskId: 'PCK-0001',
        },
      ];
      const w = sim.workers[0];
      w.currentNodeId = 'BOT_A3';
      w.activeTaskId = 'PCK-0001';
      w.plannedPathNodeIds = ['BOT_A3', 'MID_A3', 'BOT_A3', 'BOT_A4', 'MID_A4', 'BOT_A4', 'BOT_A5', 'BOT_A6', 'DISPATCH'];
      w.activeBatch = {
        taskId: 'PCK-0001',
        kind: 'pick',
        orderId: 'ORD-0001',
        originNodeId: 'DISPATCH',
        originLegRemainingSegments: 0,
        stops: [
          {
            id: 'STP-1',
            stopIndex: 0,
            skuId,
            binId: 'A3-B01',
            zoneId: 'Z2',
            accessNodeId: 'MID_A3',
            quantity: 2,
            status: 'PENDING',
          },
          {
            id: 'STP-2',
            stopIndex: 1,
            skuId,
            binId: 'A4-B01',
            zoneId: 'Z2',
            accessNodeId: 'MID_A4',
            quantity: 2,
            status: 'PENDING',
          },
        ],
        plannedPathNodeIds: [...w.plannedPathNodeIds],
        plannedSegmentIds: [
          'SEG_MID_A3_BOT_A3',
          'SEG_MID_A3_BOT_A3',
          'SEG_BOT_A3_A4',
          'SEG_MID_A4_BOT_A4',
          'SEG_MID_A4_BOT_A4',
          'SEG_BOT_A4_A5',
          'SEG_BOT_A5_A6',
          'SEG_BOT_A6_DISP',
        ],
        segmentIndex: 0,
        segmentProgressMeters: 0,
        serviceRemainingSec: 0,
        currentSegmentReserved: false,
        startedAtSec: 1,
        tripMeters: 0,
        waitSeconds: 0,
      };
      return { sim, skuId };
    };

    // Only A4-B01 is open -> stop2 keeps A4-B01, stop1 cannot steal A4-B01 and is marked BLOCKED.
    const noBackup = setupPickBatch(false);
    let partial = togglePipelineAisle(noBackup.sim, 'A3');
    const partialStops = partial.workers[0].activeBatch?.stops ?? [];
    expect(partialStops.find((s) => s.id === 'STP-2')).toMatchObject({ binId: 'A4-B01', status: 'PENDING' });
    expect(partialStops.find((s) => s.id === 'STP-1')).toMatchObject({ status: 'BLOCKED' });
    while (!partial.done && partial.tickSec < 400) {
      partial = stepPipelineSimulation(partial);
    }
    expect(partial.done).toBe(true);
    expect(partial.stats.completedPickUnits).toBe(2);
    expect(partial.customerOrders[0].status).toBe('PARTIAL');

    // A4-B02 is also open -> stop2 keeps A4-B01, stop1 reassigns to A4-B02 without double-allocation.
    const withBackup = setupPickBatch(true);
    let full = togglePipelineAisle(withBackup.sim, 'A3');
    const fullStops = full.workers[0].activeBatch?.stops ?? [];
    expect(fullStops.find((s) => s.id === 'STP-2')).toMatchObject({ binId: 'A4-B01', status: 'PENDING' });
    expect(fullStops.find((s) => s.id === 'STP-1')).toMatchObject({ binId: 'A4-B02', status: 'PENDING' });
    while (!full.done && full.tickSec < 400) {
      full = stepPipelineSimulation(full);
    }
    expect(full.done).toBe(true);
    expect(full.stats.completedPickUnits).toBe(4);
    expect(full.customerOrders[0].status).toBe('COMPLETED');
  });

  it('counts exact wait seconds without +1s overcount on WAIT delays', () => {
    let sim = createPipelineSimulation({
      seed: 1,
      packageCount: 10,
      workerCount: 1,
      machineCount: 0,
      mode: 'unbatched_single',
      scansPerTick: 1,
    });
    // Reserve SEG_REC_BOT_A1 for [1, 3] so at tickSec=1 W1 receives a 2s WAIT (resume at 3s).
    sim.reservations.push({
      segmentId: 'SEG_REC_BOT_A1',
      agentId: 'BLOCKER',
      startSec: 1,
      endSec: 3,
      direction: 'REVERSE',
    });

    // Tick 1: scan 1 pkg -> dispatch W1 -> evaluateSegmentEntry waits 2s (1s counted now, 1s remaining)
    sim = stepPipelineSimulation(sim);
    expect(sim.tickSec).toBe(1);
    expect(sim.stats.totalWaitSec).toBe(1);
    expect(sim.workers[0].waitingSecRemaining).toBe(1);
    expect(sim.workers[0].activeBatch?.waitSeconds).toBe(1);
    expect(sim.workers[0].activeBatch?.segmentProgressMeters).toBe(0);

    // Tick 2: consumes remaining 1s wait without advancing onto segment
    sim = stepPipelineSimulation(sim);
    expect(sim.tickSec).toBe(2);
    expect(sim.stats.totalWaitSec).toBe(2);
    expect(sim.workers[0].waitingSecRemaining).toBe(0);
    expect(sim.workers[0].activeBatch?.waitSeconds).toBe(2);
    expect(sim.workers[0].activeBatch?.segmentProgressMeters).toBe(0);

    // Tick 3: unblocked; moves forward with totalWaitSec still exactly 2s (not 3s)
    sim = stepPipelineSimulation(sim);
    expect(sim.tickSec).toBe(3);
    expect(sim.stats.totalWaitSec).toBe(2);
    expect(sim.workers[0].activeBatch?.waitSeconds).toBe(2);
    expect(sim.workers[0].activeBatch?.segmentProgressMeters).toBeGreaterThan(0);
  });

  it('orders putaway worker.activeBatch.stops and stopIndex by Nearest-Neighbour visit order', () => {
    let sim = createPipelineSimulation({
      seed: 3,
      packageCount: 10,
      workerCount: 1,
      machineCount: 0,
      cartCapacity: 25,
      mode: 'zone_lane_batched',
    });
    sim.scannedCount = sim.targetPackages;
    sim.targetOrders = 0;
    // Queue a Z2 cart with A4 (farther from RECEIVING) listed before A3 (closer to RECEIVING).
    sim.queuedCarts.push({
      id: 'CRT-Z2-001',
      manifestId: sim.manifestId,
      zoneId: 'Z2',
      cartNumber: 1,
      status: 'READY',
      totalUnits: 4,
      readySeq: 1,
      items: [
        {
          id: 'SCI-FAR',
          skuId: sim.skus[0].id,
          skuName: sim.skus[0].name,
          targetBinId: 'A4-B08',
          quantity: 2,
          scannedAt: '2026-12-08T22:00:00.000Z',
        },
        {
          id: 'SCI-NEAR',
          skuId: sim.skus[1].id,
          skuName: sim.skus[1].name,
          targetBinId: 'A3-B08',
          quantity: 2,
          scannedAt: '2026-12-08T22:00:00.000Z',
        },
      ],
    });

    sim = stepPipelineSimulation(sim);
    const stops = sim.workers[0].activeBatch?.stops ?? [];
    expect(stops.map((s) => s.binId)).toEqual(['A3-B08', 'A4-B08']);
    expect(stops.map((s) => s.stopIndex)).toEqual([0, 1]);
  });

  it('uses two-pass putaway reservation so closed-aisle Stop 0 cannot steal near-full A4 capacity from Stop 1', () => {
    // Case A: rerouteSingleBatchWorker mid-run when A3 closes while A4-B08 is at 140/150 + Stop 1 (10).
    const simReroute = createPipelineSimulation({
      seed: 42,
      packageCount: 10,
      workerCount: 1,
      machineCount: 0,
      serviceSecondsPerStop: 1,
      mode: 'zone_lane_batched',
    });
    simReroute.scannedCount = simReroute.targetPackages;
    simReroute.targetOrders = 0;
    simReroute.layout.bins = simReroute.layout.bins.map((b) =>
      b.id === 'A3-B08' || b.id === 'A4-B08' ? b : { ...b, status: 'RESTRICTED' },
    );
    simReroute.stock = [
      { skuId: simReroute.skus[2].id, binId: 'A4-B08', quantity: 140, confirmed: true },
    ];
    const w = simReroute.workers[0];
    w.currentNodeId = 'BOT_A3';
    w.activeTaskId = 'PUT-0001';
    w.plannedPathNodeIds = ['BOT_A3', 'MID_A3', 'BOT_A3', 'BOT_A4', 'MID_A4', 'BOT_A4', 'BOT_A3', 'BOT_A2', 'BOT_A1', 'RECEIVING'];
    w.activeBatch = {
      taskId: 'PUT-0001',
      kind: 'putaway',
      cartId: 'CRT-Z2-001',
      originNodeId: 'RECEIVING',
      originLegRemainingSegments: 0,
      stops: [
        {
          id: 'STP-1',
          stopIndex: 0,
          skuId: simReroute.skus[0].id,
          binId: 'A3-B08',
          zoneId: 'Z2',
          accessNodeId: 'MID_A3',
          quantity: 10,
          status: 'PENDING',
        },
        {
          id: 'STP-2',
          stopIndex: 1,
          skuId: simReroute.skus[1].id,
          binId: 'A4-B08',
          zoneId: 'Z2',
          accessNodeId: 'MID_A4',
          quantity: 10,
          status: 'PENDING',
        },
      ],
      plannedPathNodeIds: [...w.plannedPathNodeIds],
      plannedSegmentIds: [
        'SEG_MID_A3_BOT_A3',
        'SEG_MID_A3_BOT_A3',
        'SEG_BOT_A3_A4',
        'SEG_MID_A4_BOT_A4',
        'SEG_MID_A4_BOT_A4',
        'SEG_BOT_A3_A4',
        'SEG_BOT_A2_A3',
        'SEG_BOT_A1_A2',
        'SEG_REC_BOT_A1',
      ],
      segmentIndex: 0,
      segmentProgressMeters: 0,
      serviceRemainingSec: 0,
      currentSegmentReserved: false,
      startedAtSec: 1,
      tripMeters: 0,
      waitSeconds: 0,
    };
    simReroute.queuedCarts.push({
      id: 'CRT-Z2-001',
      manifestId: simReroute.manifestId,
      zoneId: 'Z2',
      cartNumber: 1,
      status: 'DISPATCHED',
      taskId: 'PUT-0001',
      totalUnits: 20,
      items: [],
      readySeq: 1,
    });

    let rerouted = togglePipelineAisle(simReroute, 'A3');
    assertNoBinOverflow(rerouted);
    const reroutedStops = rerouted.workers[0].activeBatch?.stops ?? [];
    expect(reroutedStops.find((s) => s.id === 'STP-2')).toMatchObject({ binId: 'A4-B08', status: 'PENDING' });
    expect(reroutedStops.find((s) => s.id === 'STP-1')).toMatchObject({ status: 'BLOCKED' });
    while (!rerouted.done && rerouted.tickSec < 400) {
      rerouted = stepPipelineSimulation(rerouted);
      assertNoBinOverflow(rerouted);
    }
    expect(rerouted.done).toBe(true);
    const a4TotalReroute = rerouted.stock
      .filter((r) => r.binId === 'A4-B08')
      .reduce((sum, r) => sum + r.quantity, 0);
    expect(a4TotalReroute).toBe(150);

    // Case B: buildPutawayStopsForCart when dispatching a queued cart whose Stop 0 targets closed A3.
    let simCart = createPipelineSimulation({
      seed: 42,
      packageCount: 10,
      workerCount: 1,
      machineCount: 0,
      serviceSecondsPerStop: 1,
      mode: 'zone_lane_batched',
    });
    simCart.scannedCount = simCart.targetPackages;
    simCart.targetOrders = 0;
    simCart.layout.bins = simCart.layout.bins.map((b) =>
      b.id === 'A3-B08' || b.id === 'A4-B08' ? b : { ...b, status: 'RESTRICTED' },
    );
    simCart.stock = [
      { skuId: simCart.skus[2].id, binId: 'A4-B08', quantity: 140, confirmed: true },
    ];
    simCart = togglePipelineAisle(simCart, 'A3');
    simCart.queuedCarts.push({
      id: 'CRT-Z2-002',
      manifestId: simCart.manifestId,
      zoneId: 'Z2',
      cartNumber: 2,
      status: 'READY',
      totalUnits: 20,
      readySeq: 1,
      items: [
        {
          id: 'SCI-0',
          skuId: simCart.skus[0].id,
          skuName: simCart.skus[0].name,
          targetBinId: 'A3-B08',
          quantity: 10,
          scannedAt: '2026-12-08T22:00:00.000Z',
        },
        {
          id: 'SCI-1',
          skuId: simCart.skus[1].id,
          skuName: simCart.skus[1].name,
          targetBinId: 'A4-B08',
          quantity: 10,
          scannedAt: '2026-12-08T22:00:00.000Z',
        },
      ],
    });

    simCart = stepPipelineSimulation(simCart);
    assertNoBinOverflow(simCart);
    const cartStops = simCart.workers[0].activeBatch?.stops ?? [];
    expect(cartStops.find((s) => s.skuId === simCart.skus[1].id)).toMatchObject({ binId: 'A4-B08', status: 'PENDING' });
    expect(cartStops.find((s) => s.skuId === simCart.skus[0].id)).toMatchObject({ status: 'BLOCKED' });
    while (!simCart.done && simCart.tickSec < 400) {
      simCart = stepPipelineSimulation(simCart);
      assertNoBinOverflow(simCart);
    }
    expect(simCart.done).toBe(true);
    const a4TotalCart = simCart.stock
      .filter((r) => r.binId === 'A4-B08')
      .reduce((sum, r) => sum + r.quantity, 0);
    expect(a4TotalCart).toBe(150);
  });

  it('emits fresh second-aisle closure traces, reopens cleanly, deduplicates deferred placement traces, and preserves input immutability', () => {
    let sim = createPipelineSimulation({
      seed: 9,
      packageCount: 20,
      workerCount: 1,
      machineCount: 0,
      mode: 'zone_lane_batched',
    });
    // Worker retains a prior AISLE_CLOSURE_REROUTE lastTrace from an earlier reroute.
    sim.workers[0].lastTrace = {
      ruleChecksPassed: ['AISLE_CLOSURE_REROUTE', 'CAPACITY_INVARIANT_PRESERVED'],
      ruleChecksFailed: [],
      reason: 'Rerouted W1 around closed aisle A3.',
      timestampSec: 1,
    };

    const closedA4 = togglePipelineAisle(sim, 'A4');
    expect(
      closedA4.traces.some((t) => t.category === 'aisle_closure' && t.summary.includes('A4')),
    ).toBe(true);

    const reopenedA4 = togglePipelineAisle(closedA4, 'A4');
    expect(
      reopenedA4.layout.segments.filter((seg) => seg.aisleId === 'A4').every((seg) => seg.status === 'OPEN'),
    ).toBe(true);
    expect(
      reopenedA4.traces.some(
        (t) => t.category === 'aisle_closure' && t.trace.ruleChecksPassed.includes('AISLE_REOPENED'),
      ),
    ).toBe(true);

    // stepPipelineSimulation does not mutate the input snapshot state.
    const snapshotBefore = JSON.stringify(reopenedA4);
    const next = stepPipelineSimulation(reopenedA4);
    expect(next.tickSec).toBe(reopenedA4.tickSec + 1);
    expect(JSON.stringify(reopenedA4)).toBe(snapshotBefore);

    // Consecutive identical deferred-placement traces are deduplicated.
    let blockedSim = createPipelineSimulation({
      seed: 12,
      packageCount: 5,
      workerCount: 1,
      machineCount: 0,
      scansPerTick: 1,
    });
    blockedSim.layout.bins = blockedSim.layout.bins.map((b) => ({ ...b, status: 'RESTRICTED' }));
    for (let i = 0; i < 5; i++) {
      blockedSim = stepPipelineSimulation(blockedSim);
    }
    const deferredTraces = blockedSim.traces.filter(
      (t) => t.category === 'placement' && t.summary.includes('deferred'),
    );
    expect(deferredTraces).toHaveLength(1);
  });
});
