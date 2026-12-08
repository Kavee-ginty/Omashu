import type { PolicyComparisonResult, PolicyId, ScenarioId } from '../../types';

export * from './baselines';
export * from './runner';

/**
 * [W4] Placeholder benchmark runner contract.
 * Dev 4 implements the 10-seed simulation sweep across all 4 policies + frozen weights.
 */
export function createEmptyComparisonRow(
  policy: PolicyId,
  scenario: ScenarioId,
): PolicyComparisonResult {
  return {
    policy,
    scenario,
    seedsRun: 0,
    meanCompletionSec: 0,
    ci95CompletionSec: 0,
    meanWaitingSec: 0,
    meanPersonMin: 0,
    totalUnfinishedOrders: 0,
    meanConflictsPer100: 0,
  };
}
