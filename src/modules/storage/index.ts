import { createRng } from '../../data/defaultWarehouse';
import type { MyceliumWeights, PlacementScore, RackBin, SKU, ZoneId } from '../../types';
import { getHolidayAdjustedDemand, type DemandHoliday } from './holidays';
import { INITIAL_ZONE_WEIGHT, unitInterval } from './learning';
import { evaluatePlacementFeasibility, type PlacementFeasibilityOptions } from './placement';

export { getHolidayAdjustedDemand, loadHolidayCalendar, type DemandHoliday } from './holidays';
export { updateMyceliumWeight, updateMyceliumWeights } from './learning';
export type { CompletedPickObservation, MyceliumUpdateParams } from './learning';

export type ZonePressure = Partial<Record<ZoneId, number>>;

export interface PlacementOptions extends PlacementFeasibilityOptions {
  zonePressure?: ZonePressure;
  holidayEvents?: readonly DemandHoliday[];
  planningDate?: string;
  holidayLookaheadDays?: number;
}

export interface RecommendationOptions extends PlacementOptions {
  epsilon?: number;
  seed?: number;
  rng?: ReturnType<typeof createRng>;
}

function scorePlacements(
  sku: SKU,
  bins: readonly RackBin[],
  weights: MyceliumWeights,
  options: PlacementOptions,
) {
  const { eligible, rejected, distanceScale } = evaluatePlacementFeasibility(sku, bins, options);
  const demand = options.planningDate
    ? getHolidayAdjustedDemand(sku, options.holidayEvents ?? [], options.planningDate, options.holidayLookaheadDays)
    : unitInterval(sku.expectedDemand);

  const ranked = eligible.map(({ bin, distance, relocation, ruleChecksPassed }): PlacementScore => {
    const w = weights[sku.id]?.[bin.zoneId] ?? INITIAL_ZONE_WEIGHT;
    const demandDistancePenalty = 0.35 * demand * unitInterval(distance / distanceScale);
    const pressurePenalty = 0.2 * unitInterval(options.zonePressure?.[bin.zoneId] ?? 0);
    const relocationPenalty = 0.15 * unitInterval(relocation / distanceScale);
    const score = w - demandDistancePenalty - pressurePenalty - relocationPenalty;
    return {
      binId: bin.id,
      zoneId: bin.zoneId,
      score,
      components: { w, demandDistancePenalty, pressurePenalty, relocationPenalty },
      exploredRandomly: false,
      trace: {
        ruleChecksPassed,
        ruleChecksFailed: [],
        reason: `Zone ${bin.zoneId} preference ${w.toFixed(2)}. Score ${score.toFixed(3)} after demand, travel, traffic and move costs.`,
        timestampSec: options.timestampSec ?? 0,
      },
    };
  }).sort((a, b) => b.score - a.score || a.binId.localeCompare(b.binId));

  return { ranked, rejected };
}

/** Rank feasible bins independently of exploration. The fourth argument remains the zone-pressure map. */
export function rankEligiblePlacements(
  sku: SKU,
  bins: readonly RackBin[],
  weights: MyceliumWeights,
  zonePressure: ZonePressure = {},
  options: PlacementOptions = {},
): PlacementScore[] {
  return scorePlacements(sku, bins, weights, {
    ...options,
    zonePressure: options.zonePressure ?? zonePressure,
  }).ranked;
}

/** Choose one recommendation while keeping the ranked list and explicit rejection reasons. */
export function recommendPlacement(
  sku: SKU,
  bins: readonly RackBin[],
  weights: MyceliumWeights,
  options: RecommendationOptions = {},
) {
  const { ranked, rejected } = scorePlacements(sku, bins, weights, options);
  let recommendation = ranked[0] ?? null;
  const epsilon = unitInterval(options.epsilon ?? 0.05);
  if (recommendation && epsilon > 0) {
    // Keep the best bin in each eligible zone and give every zone the same chance of exploration.
    const bestByZone = new Map<ZoneId, PlacementScore>();
    for (const candidate of ranked) {
      if (!bestByZone.has(candidate.zoneId)) bestByZone.set(candidate.zoneId, candidate);
    }
    const rng = options.rng ?? createRng(options.seed ?? 42);
    if (bestByZone.size > 1 && rng() < epsilon) {
      const explored = [...bestByZone.values()][Math.floor(rng() * bestByZone.size)];
      recommendation = {
        ...explored,
        exploredRandomly: true,
        trace: {
          ...explored.trace,
          reason: `Exploring eligible zone ${explored.zoneId}. ${explored.trace.reason}`,
        },
      };
    }
  }
  return { recommendation, ranked, rejected };
}
