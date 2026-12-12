import { describe, expect, it } from 'vitest';
import { createDefaultLayout } from '../src/data/defaultWarehouse';
import {
  BENCHMARK_POLICIES,
  BENCHMARK_SCENARIOS,
  BENCHMARK_SEEDS,
  exportBenchmarksCsv,
  exportBenchmarksJson,
  runBenchmarkSuite,
  runNightIntakeComparison,
  runSensitivitySweep,
} from '../src/modules/evaluation/runner';

describe('T10 10-seed benchmark runner & sensitivity', () => {
  it('runs 10 seeds x 3 scenarios x 5 policies (incl. frozen weights) + sensitivity under 5 seconds deterministically', () => {
    const layout = createDefaultLayout();
    const first = runBenchmarkSuite(layout, { includeSensitivity: true });
    const second = runBenchmarkSuite(layout, { includeSensitivity: true });

    expect(BENCHMARK_SEEDS).toHaveLength(10);
    expect(BENCHMARK_SCENARIOS).toEqual(['normal', 'seasonal_surge', 'aisle_closure_crossing']);
    expect(BENCHMARK_POLICIES).toHaveLength(5);

    expect(first.seedRuns).toHaveLength(10 * 3 * 5);
    expect(first.comparisons).toHaveLength(3 * 5);
    expect(first.pairedComparisons).toHaveLength(3);
    expect(first.sensitivity.length).toBeGreaterThanOrEqual(8);
    expect(first.durationMs).toBeLessThan(5000);

    for (const row of first.comparisons) {
      expect(row.seedsRun).toBe(10);
      expect(row.meanCompletionSec).toBeGreaterThan(0);
      expect(row.ci95CompletionSec).toBeGreaterThanOrEqual(0);
    }

    // Identical seeds produce identical numerical results (ignoring wall-clock durationMs).
    expect(first.calibration.champion).toEqual(second.calibration.champion);
    expect(first.comparisons).toEqual(second.comparisons);
    expect(first.pairedComparisons).toEqual(second.pairedComparisons);
    expect(first.waveCurves).toEqual(second.waveCurves);
    expect(first.sensitivity).toEqual(second.sensitivity);
  });

  it('produces wave learning curves comparing coupled vs frozen weights and valid sensitivity sweeps', () => {
    const layout = createDefaultLayout();
    const suite = runBenchmarkSuite(layout, { includeSensitivity: false });
    const sensitivity = runSensitivitySweep(layout, suite.calibration.champion);

    expect(suite.waveCurves.normal.length).toBeGreaterThanOrEqual(4);
    for (const point of suite.waveCurves.normal) {
      expect(point.coupledCompletionSec).toBeGreaterThan(0);
      expect(point.frozenCompletionSec).toBeGreaterThan(0);
    }

    const params = new Set(sensitivity.map((s) => s.parameter));
    expect(params).toEqual(
      new Set(['travel_service_time', 'machine_headway', 'demand_concentration', 'exploration_epsilon']),
    );
    for (const point of sensitivity) {
      expect(point.championCompletionSec).toBeGreaterThan(0);
      expect(point.coupledCompletionSec).toBeGreaterThan(0);
      expect(Number.isFinite(point.improvementPct)).toBe(true);
    }
  });

  it('exports valid CSV and JSON payloads from actual simulation runs', () => {
    const layout = createDefaultLayout();
    const suite = runBenchmarkSuite(layout, { includeSensitivity: true });
    const csv = exportBenchmarksCsv(suite);
    const json = exportBenchmarksJson(suite);
    const parsed = JSON.parse(json) as {
      calibration: unknown;
      comparisons: unknown[];
      sensitivity: unknown[];
      seedRuns: unknown[];
    };

    expect(csv).toContain('scenario,policy,seeds_run,mean_completion_sec');
    expect(csv).toContain('coupled_omashu');
    expect(csv).toContain('coupled_frozen_weights');
    expect(parsed.comparisons).toHaveLength(15);
    expect(parsed.seedRuns).toHaveLength(150);
    expect(parsed.sensitivity.length).toBeGreaterThanOrEqual(8);
  });

  it('compares zone-lane batched vs unbatched 1-by-1 putaway deterministically via runNightIntakeComparison', () => {
    const first = runNightIntakeComparison({ seeds: [1, 2, 3], packageCount: 250 });
    const second = runNightIntakeComparison({ seeds: [1, 2, 3], packageCount: 250 });
    const { durationMs: _a, ...detFirst } = first;
    const { durationMs: _b, ...detSecond } = second;
    expect(detFirst).toEqual(detSecond);
    expect(first.tripReductionPct).toBeGreaterThan(75);
    expect(first.distanceReductionPct).toBeGreaterThan(30);
  });
});
