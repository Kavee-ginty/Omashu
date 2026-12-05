export type PolicyId =
  | 'baseline_champion'
  | 'adaptive_storage_only'
  | 'adaptive_retrieval_only'
  | 'coupled_omashu'
  | 'coupled_frozen_weights';

export type ScenarioId = 'normal' | 'seasonal_surge' | 'aisle_closure_crossing';

export interface SeedMetrics {
  seed: number;
  policy: PolicyId;
  scenario: ScenarioId;
  meanOrderCompletionSec: number;
  aisleWaitingPerOrderSec: number;
  totalHandlingPersonMin: number;
  unfinishedOrders: number;
  crossingConflictsPer100: number;
  conflictInducedWaitingSec: number;
  lateWaveCost?: number;
}

export interface PolicyComparisonResult {
  policy: PolicyId;
  scenario: ScenarioId;
  seedsRun: number;
  meanCompletionSec: number;
  ci95CompletionSec: number;
  meanWaitingSec: number;
  meanPersonMin: number;
  totalUnfinishedOrders: number;
  meanConflictsPer100: number;
}

export interface SensitivityPoint {
  parameter: 'travel_service_time' | 'machine_headway' | 'demand_concentration' | 'exploration_epsilon';
  label: string;
  championCompletionSec: number;
  coupledCompletionSec: number;
  improvementPct: number;
}

export interface AuditResult {
  initialAccuracyPct: number;
  auditedFractionPct: number;
  postAuditAccuracyPct: number;
  errorsFound: number;
  errorsCorrected: number;
}
