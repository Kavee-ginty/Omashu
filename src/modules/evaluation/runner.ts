import type {
  PolicyComparisonResult,
  PolicyId,
  ScenarioId,
  SeedMetrics,
  SensitivityPoint,
  WarehouseLayout,
} from '../../types';
import { runPipelineSimulation } from '../routing/pipelineSim';
import { runSimulation, type SimulationConfig } from '../routing/simulator';
import { calibrateBaselineChampion, type BaselinePolicy } from './baselines';

export const CALIBRATION_SEEDS: readonly number[] = [101, 102];
export const BENCHMARK_SEEDS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
export const BENCHMARK_SCENARIOS: readonly ScenarioId[] = [
  'normal',
  'seasonal_surge',
  'aisle_closure_crossing',
];
export const BENCHMARK_POLICIES: readonly PolicyId[] = [
  'baseline_champion',
  'adaptive_storage_only',
  'adaptive_retrieval_only',
  'coupled_omashu',
  'coupled_frozen_weights',
];

export interface PairedComparison {
  scenario: ScenarioId;
  championMeanSec: number;
  coupledMeanSec: number;
  meanDiffSec: number;
  ci95LowerSec: number;
  ci95UpperSec: number;
  improvementPct: number;
  waitingReductionPct: number;
  effortReductionPct: number;
  frozenLateWaveSec: number;
  coupledLateWaveSec: number;
  lateWaveImprovementPct: number;
}

export interface WaveLearningPoint {
  wave: number;
  coupledCompletionSec: number;
  frozenCompletionSec: number;
}

export interface BenchmarkSuiteResult {
  calibration: {
    champion: BaselinePolicy;
    calibrationSeeds: number[];
    scores: Array<{
      policy: BaselinePolicy;
      unfinishedOrders: number;
      meanOrderCompletionSec: number;
      meanHandlingPersonMin: number;
    }>;
  };
  seedRuns: SeedMetrics[];
  comparisons: PolicyComparisonResult[];
  pairedComparisons: PairedComparison[];
  waveCurves: Record<ScenarioId, WaveLearningPoint[]>;
  sensitivity: SensitivityPoint[];
  durationMs: number;
}

export interface BenchmarkRunnerOptions {
  seeds?: readonly number[];
  calibrationSeeds?: readonly number[];
  waveCount?: number;
  ordersPerWave?: number;
  includeSensitivity?: boolean;
  sensitivitySeeds?: readonly number[];
}

// Student-t 97.5th percentile values for two-sided 95% confidence intervals (df = n - 1).
const T_CRIT_95: Record<number, number> = {
  2: 12.7062,
  3: 4.3027,
  4: 3.1824,
  5: 2.7764,
  6: 2.5706,
  7: 2.4469,
  8: 2.3646,
  9: 2.306,
  10: 2.2622,
};

function meanOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function ci95HalfWidth(values: readonly number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const mean = meanOf(values);
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (n - 1);
  const tCrit = T_CRIT_95[n] ?? 1.96;
  return (tCrit * Math.sqrt(variance)) / Math.sqrt(n);
}

function pctReduction(baseline: number, candidate: number): number {
  if (baseline <= 0) return 0;
  return Number((((baseline - candidate) / baseline) * 100).toFixed(2));
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

export function runSensitivitySweep(
  layout: WarehouseLayout,
  champion: BaselinePolicy,
  options: {
    seeds?: readonly number[];
    waveCount?: number;
    ordersPerWave?: number;
  } = {},
): SensitivityPoint[] {
  const seeds = options.seeds ?? BENCHMARK_SEEDS.slice(0, 3);
  const waveCount = options.waveCount ?? 4;
  const ordersPerWave = options.ordersPerWave ?? 3;

  const cases: Array<{
    parameter: SensitivityPoint['parameter'];
    label: string;
    overrides: Partial<SimulationConfig>;
  }> = [
    { parameter: 'travel_service_time', label: 'Travel & service -25%', overrides: { travelServiceMultiplier: 0.75 } },
    { parameter: 'travel_service_time', label: 'Travel & service +25%', overrides: { travelServiceMultiplier: 1.25 } },
    { parameter: 'machine_headway', label: 'Machine headway -25%', overrides: { machineHeadwayMultiplier: 0.75 } },
    { parameter: 'machine_headway', label: 'Machine headway +25%', overrides: { machineHeadwayMultiplier: 1.25 } },
    { parameter: 'demand_concentration', label: 'Demand concentration: Low', overrides: { demandConcentration: 'low' } },
    { parameter: 'demand_concentration', label: 'Demand concentration: High', overrides: { demandConcentration: 'high' } },
    { parameter: 'exploration_epsilon', label: 'Exploration epsilon = 0', overrides: { epsilon: 0 } },
    { parameter: 'exploration_epsilon', label: 'Exploration epsilon = 0.05', overrides: { epsilon: 0.05 } },
    { parameter: 'exploration_epsilon', label: 'Exploration epsilon = 0.10', overrides: { epsilon: 0.1 } },
  ];

  return cases.map((testCase) => {
    const championRuns: number[] = [];
    const coupledRuns: number[] = [];

    for (const seed of seeds) {
      const baseCfg: SimulationConfig = {
        seed,
        scenario: 'aisle_closure_crossing',
        waveCount,
        ordersPerWave,
        baselineChampion: champion,
        ...testCase.overrides,
      };
      championRuns.push(
        runSimulation(layout, { ...baseCfg, policy: 'baseline_champion' }).metrics.meanOrderCompletionSec,
      );
      coupledRuns.push(
        runSimulation(layout, { ...baseCfg, policy: 'coupled_omashu' }).metrics.meanOrderCompletionSec,
      );
    }

    const championCompletionSec = round2(meanOf(championRuns));
    const coupledCompletionSec = round2(meanOf(coupledRuns));
    return {
      parameter: testCase.parameter,
      label: testCase.label,
      championCompletionSec,
      coupledCompletionSec,
      improvementPct: pctReduction(championCompletionSec, coupledCompletionSec),
    };
  });
}

export function runBenchmarkSuite(
  layout: WarehouseLayout,
  options: BenchmarkRunnerOptions = {},
): BenchmarkSuiteResult {
  const startedAt = performance.now();
  const seeds = options.seeds ?? BENCHMARK_SEEDS;
  const calibrationSeeds = options.calibrationSeeds ?? CALIBRATION_SEEDS;
  const waveCount = options.waveCount ?? 4;
  const ordersPerWave = options.ordersPerWave ?? 3;

  const calibration = calibrateBaselineChampion(calibrationSeeds, (policy, seed) => {
    const res = runSimulation(layout, {
      seed,
      policy: 'baseline_champion',
      scenario: 'normal',
      waveCount: 3,
      ordersPerWave,
      baselineChampion: policy,
    });
    return {
      unfinishedOrders: res.metrics.unfinishedOrders,
      meanOrderCompletionSec: res.metrics.meanOrderCompletionSec,
      totalHandlingPersonMin: res.metrics.totalHandlingPersonMin,
    };
  });

  const seedRuns: SeedMetrics[] = [];
  const comparisons: PolicyComparisonResult[] = [];
  const pairedComparisons: PairedComparison[] = [];
  const waveCurves: Record<ScenarioId, WaveLearningPoint[]> = {
    normal: [],
    seasonal_surge: [],
    aisle_closure_crossing: [],
  };

  for (const scenario of BENCHMARK_SCENARIOS) {
    const byPolicy = new Map<PolicyId, SeedMetrics[]>();
    const waveBucketsCoupled = new Map<number, number[]>();
    const waveBucketsFrozen = new Map<number, number[]>();

    for (const policy of BENCHMARK_POLICIES) {
      const runs: SeedMetrics[] = [];
      for (const seed of seeds) {
        const result = runSimulation(layout, {
          seed,
          policy,
          scenario,
          waveCount,
          ordersPerWave,
          baselineChampion: calibration.champion,
          closureTickSec: 20,
        });
        runs.push(result.metrics);
        seedRuns.push(result.metrics);

        if (policy === 'coupled_omashu' || policy === 'coupled_frozen_weights') {
          const target = policy === 'coupled_omashu' ? waveBucketsCoupled : waveBucketsFrozen;
          for (const ws of result.waveSummaries) {
            const arr = target.get(ws.wave) ?? [];
            arr.push(ws.meanCompletionSec);
            target.set(ws.wave, arr);
          }
        }
      }

      byPolicy.set(policy, runs);
      const completions = runs.map((r) => r.meanOrderCompletionSec);
      comparisons.push({
        policy,
        scenario,
        seedsRun: runs.length,
        meanCompletionSec: round2(meanOf(completions)),
        ci95CompletionSec: round2(ci95HalfWidth(completions)),
        meanWaitingSec: round2(meanOf(runs.map((r) => r.aisleWaitingPerOrderSec))),
        meanPersonMin: round2(meanOf(runs.map((r) => r.totalHandlingPersonMin))),
        totalUnfinishedOrders: runs.reduce((sum, r) => sum + r.unfinishedOrders, 0),
        meanConflictsPer100: round2(meanOf(runs.map((r) => r.crossingConflictsPer100))),
      });
    }

    const waveNumbers = [...waveBucketsCoupled.keys()].sort((a, b) => a - b);
    waveCurves[scenario] = waveNumbers.map((wave) => ({
      wave,
      coupledCompletionSec: round2(meanOf(waveBucketsCoupled.get(wave) ?? [])),
      frozenCompletionSec: round2(meanOf(waveBucketsFrozen.get(wave) ?? [])),
    }));

    const champRuns = byPolicy.get('baseline_champion') ?? [];
    const coupledRuns = byPolicy.get('coupled_omashu') ?? [];
    const frozenRuns = byPolicy.get('coupled_frozen_weights') ?? [];
    const diffs = champRuns.map((c, idx) => c.meanOrderCompletionSec - (coupledRuns[idx]?.meanOrderCompletionSec ?? 0));
    const meanDiff = meanOf(diffs);
    const diffHalf = ci95HalfWidth(diffs);

    const champMean = meanOf(champRuns.map((r) => r.meanOrderCompletionSec));
    const coupledMean = meanOf(coupledRuns.map((r) => r.meanOrderCompletionSec));
    const champWait = meanOf(champRuns.map((r) => r.aisleWaitingPerOrderSec));
    const coupledWait = meanOf(coupledRuns.map((r) => r.aisleWaitingPerOrderSec));
    const champEffort = meanOf(champRuns.map((r) => r.totalHandlingPersonMin));
    const coupledEffort = meanOf(coupledRuns.map((r) => r.totalHandlingPersonMin));
    const frozenLate = meanOf(frozenRuns.map((r) => r.lateWaveCost ?? r.meanOrderCompletionSec));
    const coupledLate = meanOf(coupledRuns.map((r) => r.lateWaveCost ?? r.meanOrderCompletionSec));

    pairedComparisons.push({
      scenario,
      championMeanSec: round2(champMean),
      coupledMeanSec: round2(coupledMean),
      meanDiffSec: round2(meanDiff),
      ci95LowerSec: round2(meanDiff - diffHalf),
      ci95UpperSec: round2(meanDiff + diffHalf),
      improvementPct: pctReduction(champMean, coupledMean),
      waitingReductionPct: pctReduction(champWait, coupledWait),
      effortReductionPct: pctReduction(champEffort, coupledEffort),
      frozenLateWaveSec: round2(frozenLate),
      coupledLateWaveSec: round2(coupledLate),
      lateWaveImprovementPct: pctReduction(frozenLate, coupledLate),
    });
  }

  const sensitivity = options.includeSensitivity
    ? runSensitivitySweep(layout, calibration.champion, {
        seeds: options.sensitivitySeeds,
        waveCount,
        ordersPerWave,
      })
    : [];

  return {
    calibration,
    seedRuns,
    comparisons,
    pairedComparisons,
    waveCurves,
    sensitivity,
    durationMs: Math.round(performance.now() - startedAt),
  };
}

export function exportBenchmarksCsv(suite: BenchmarkSuiteResult): string {
  const header =
    'scenario,policy,seeds_run,mean_completion_sec,ci95_completion_sec,mean_waiting_sec,mean_person_min,unfinished_orders,mean_conflicts_per_100';
  const rows = suite.comparisons.map((row) =>
    [
      row.scenario,
      row.policy,
      row.seedsRun,
      row.meanCompletionSec,
      row.ci95CompletionSec,
      row.meanWaitingSec,
      row.meanPersonMin,
      row.totalUnfinishedOrders,
      row.meanConflictsPer100,
    ].join(','),
  );
  if (suite.sensitivity.length === 0) return [header, ...rows].join('\n');

  const sensHeader = '\nparameter,label,champion_completion_sec,coupled_completion_sec,improvement_pct';
  const sensRows = suite.sensitivity.map((s) =>
    [s.parameter, `"${s.label}"`, s.championCompletionSec, s.coupledCompletionSec, s.improvementPct].join(','),
  );
  return [header, ...rows, sensHeader, ...sensRows].join('\n');
}

export function exportBenchmarksJson(suite: BenchmarkSuiteResult): string {
  return JSON.stringify(suite, null, 2);
}

export interface NightIntakeComparison {
  seedsRun: number;
  packageCount: number;
  batchedTrips: number;
  unbatchedTrips: number;
  batchedPutawayMeters: number;
  unbatchedPutawayMeters: number;
  batchedCompletionSec: number;
  unbatchedCompletionSec: number;
  tripReductionPct: number;
  distanceReductionPct: number;
  durationMs: number;
}

export function runNightIntakeComparison(
  options: { seeds?: readonly number[]; packageCount?: number } = {},
): NightIntakeComparison {
  const startedAt = performance.now();
  const seeds = options.seeds && options.seeds.length > 0 ? options.seeds : [1, 2, 3];
  const rawPkg = options.packageCount ?? 250;
  const packageCount = Number.isFinite(rawPkg) ? Math.max(1, Math.min(2000, Math.round(rawPkg))) : 250;

  const batchedRuns = seeds.map((seed) =>
    runPipelineSimulation({
      seed,
      packageCount,
      cartCapacity: 25,
      mode: 'zone_lane_batched',
    }),
  );
  const unbatchedRuns = seeds.map((seed) =>
    runPipelineSimulation({
      seed,
      packageCount,
      cartCapacity: 25,
      mode: 'unbatched_single',
    }),
  );

  const batchedTripsMean = meanOf(batchedRuns.map((r) => r.stats.totalPutawayTrips));
  const unbatchedTripsMean = meanOf(unbatchedRuns.map((r) => r.stats.totalPutawayTrips));
  const batchedMetersMean = meanOf(batchedRuns.map((r) => r.stats.totalPutawayMeters));
  const unbatchedMetersMean = meanOf(unbatchedRuns.map((r) => r.stats.totalPutawayMeters));
  const batchedCompletionMean = meanOf(batchedRuns.map((r) => r.stats.meanOrderCompletionSec));
  const unbatchedCompletionMean = meanOf(unbatchedRuns.map((r) => r.stats.meanOrderCompletionSec));

  return {
    seedsRun: seeds.length,
    packageCount,
    batchedTrips: round2(batchedTripsMean),
    unbatchedTrips: round2(unbatchedTripsMean),
    batchedPutawayMeters: round2(batchedMetersMean),
    unbatchedPutawayMeters: round2(unbatchedMetersMean),
    batchedCompletionSec: round2(batchedCompletionMean),
    unbatchedCompletionSec: round2(unbatchedCompletionMean),
    tripReductionPct: pctReduction(unbatchedTripsMean, batchedTripsMean),
    distanceReductionPct: pctReduction(unbatchedMetersMean, batchedMetersMean),
    durationMs: Math.round(performance.now() - startedAt),
  };
}
