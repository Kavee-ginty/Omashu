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
});
