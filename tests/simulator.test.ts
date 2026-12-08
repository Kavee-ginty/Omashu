import { describe, expect, it } from 'vitest';
import { createDefaultLayout } from '../src/data/defaultWarehouse';
import {
  createSimulation,
  runSimulation,
  stepSimulation,
  toggleSimulationAisle,
} from '../src/modules/routing/simulator';
import type { PolicyId } from '../src/types';

describe('T09 discrete-event simulator', () => {
  it('initializes 4-6 workers, 1-2 machines, and 50-100 SKUs deterministically', () => {
    const layout = createDefaultLayout();
    const first = createSimulation(layout, {
      seed: 17,
      workerCount: 6,
      machineCount: 2,
      skuCount: 80,
      scenario: 'normal',
      policy: 'coupled_omashu',
    });
    const second = createSimulation(layout, {
      seed: 17,
      workerCount: 6,
      machineCount: 2,
      skuCount: 80,
      scenario: 'normal',
      policy: 'coupled_omashu',
    });

    expect(first.state.workers).toHaveLength(6);
    expect(first.state.machines).toHaveLength(2);
    expect(first.skus).toHaveLength(80);
    expect(first.layout.machines).toHaveLength(2);
    expect(first.layout.machines[1].segmentIds).toEqual([
      'SEG_TOP_A1_A2',
      'SEG_TOP_A2_A3',
      'SEG_TOP_A3_A4',
      'SEG_TOP_A4_A5',
      'SEG_TOP_A5_A6',
    ]);
    expect(first.state).toEqual(second.state);
  });

  it('clamps worker, machine, and SKU counts to specification bounds', () => {
    const layout = createDefaultLayout();
    const low = createSimulation(layout, { workerCount: 1, machineCount: 0, skuCount: 10 });
    const high = createSimulation(layout, { workerCount: 12, machineCount: 5, skuCount: 200 });

    expect(low.state.workers).toHaveLength(4);
    expect(low.state.machines).toHaveLength(1);
    expect(low.skus).toHaveLength(50);

    expect(high.state.workers).toHaveLength(6);
    expect(high.state.machines).toHaveLength(2);
    expect(high.skus).toHaveLength(100);
  });

  it('updates mycelium weights across waves unless freezeWeights is true', () => {
    const layout = createDefaultLayout();
    const learned = runSimulation(layout, {
      seed: 42,
      policy: 'coupled_omashu',
      scenario: 'normal',
      waveCount: 4,
      freezeWeights: false,
    });
    const frozen = runSimulation(layout, {
      seed: 42,
      policy: 'coupled_omashu',
      scenario: 'normal',
      waveCount: 4,
      freezeWeights: true,
    });

    const learnedValues = Object.values(learned.engine.state.weights).flatMap((z) => [z.Z1, z.Z2, z.Z3]);
    const frozenValues = Object.values(frozen.engine.state.weights).flatMap((z) => [z.Z1, z.Z2, z.Z3]);

    expect(learnedValues.some((w) => w !== 0.5)).toBe(true);
    expect(frozenValues.every((w) => w === 0.5)).toBe(true);
    expect(learned.engine.state.wave).toBeGreaterThanOrEqual(4);
  });

  it('runs all policies cleanly to completion under the same seed', () => {
    const layout = createDefaultLayout();
    const policies: PolicyId[] = [
      'baseline_champion',
      'adaptive_storage_only',
      'adaptive_retrieval_only',
      'coupled_omashu',
      'coupled_frozen_weights',
    ];

    for (const policy of policies) {
      const result = runSimulation(layout, {
        seed: 7,
        policy,
        scenario: 'normal',
        waveCount: 3,
        ordersPerWave: 4,
      });

      expect(result.metrics.policy).toBe(policy);
      expect(result.metrics.unfinishedOrders).toBe(0);
      expect(result.metrics.meanOrderCompletionSec).toBeGreaterThan(0);
      expect(result.metrics.totalHandlingPersonMin).toBeGreaterThan(0);
      expect(result.waveSummaries).toHaveLength(3);
    }
  });

  it('increases order workload in seasonal_surge and reroutes around closed A3 in aisle_closure_crossing', () => {
    const layout = createDefaultLayout();
    const normal = createSimulation(layout, { seed: 9, scenario: 'normal', waveCount: 2, ordersPerWave: 4 });
    const surge = createSimulation(layout, { seed: 9, scenario: 'seasonal_surge', waveCount: 2, ordersPerWave: 4 });

    expect(surge.state.demandSurgeMultiplier).toBe(1.3);
    expect(surge.state.tasks.length).toBeGreaterThan(normal.state.tasks.length);

    const exceptionRun = runSimulation(layout, {
      seed: 9,
      scenario: 'aisle_closure_crossing',
      policy: 'coupled_omashu',
      waveCount: 3,
      ordersPerWave: 4,
      closureTickSec: 20,
    });

    const a3Closed = exceptionRun.engine.layout.segments
      .filter((seg) => seg.aisleId === 'A3')
      .every((seg) => seg.status === 'CLOSED');
    expect(a3Closed).toBe(true);
    expect(exceptionRun.engine.state.events.length).toBeGreaterThan(0);
  });

  it('supports manual aisle closure mid-simulation and advances deterministically tick by tick', () => {
    const layout = createDefaultLayout();
    let engine = createSimulation(layout, { seed: 21, policy: 'coupled_omashu', scenario: 'normal' });
    for (let i = 0; i < 10; i++) engine = stepSimulation(engine);
    expect(engine.state.tickSec).toBe(10);

    const closed = toggleSimulationAisle(engine, 'A2');
    expect(
      closed.layout.segments.filter((seg) => seg.aisleId === 'A2').every((seg) => seg.status === 'CLOSED'),
    ).toBe(true);

    const afterStep = stepSimulation(closed);
    expect(afterStep.state.tickSec).toBe(11);
    expect(afterStep.state.workers.some((w) => w.lastTrace !== undefined)).toBe(true);
  });

  it('tracks shared crossing entries and honors configured epsilon values', () => {
    const layout = createDefaultLayout();
    const zeroEps = runSimulation(layout, {
      seed: 13,
      policy: 'coupled_omashu',
      scenario: 'aisle_closure_crossing',
      workerCount: 6,
      machineCount: 2,
      epsilon: 0,
      waveCount: 3,
    });
    const highEps = runSimulation(layout, {
      seed: 13,
      policy: 'coupled_omashu',
      scenario: 'aisle_closure_crossing',
      workerCount: 6,
      machineCount: 2,
      epsilon: 0.5,
      waveCount: 3,
    });

    expect(zeroEps.engine.stats.crossingEntries).toBeGreaterThan(0);
    expect(zeroEps.engine.config.epsilon).toBe(0);
    expect(highEps.engine.config.epsilon).toBe(0.5);
    expect(zeroEps.engine.stock).not.toEqual(highEps.engine.stock);
  });
});
