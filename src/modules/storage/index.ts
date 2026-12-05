import { fitsSizeEnvelope } from '../inventory';
import type { MyceliumWeights, PlacementScore, RackBin, SKU, ZoneId } from '../../types';

export interface MyceliumUpdateParams {
  lambda?: number;
  eta?: number;
}

/**
 * [W4] Mycelium reinforcement/decay update:
 * w_next = clip((1 - lambda) * w + eta * U / (1 + C), 0, 1)
 */
export function updateMyceliumWeight(
  currentW: number,
  fulfilledShareU: number,
  normalizedCostC: number,
  params: MyceliumUpdateParams = {},
): number {
  const lambda = params.lambda ?? 0.1;
  const eta = params.eta ?? 0.25;
  const next = (1 - lambda) * currentW + (eta * fulfilledShareU) / (1 + Math.max(0, normalizedCostC));
  return Math.max(0, Math.min(1, Number(next.toFixed(4))));
}

/**
 * [W4] Score eligible bins using DMN feasibility filter + S(i,l) equation.
 * Dev 4 extends this with epsilon=0.05 exploration and live zone pressure P(z).
 */
export function rankEligiblePlacements(
  sku: SKU,
  bins: RackBin[],
  weights: MyceliumWeights,
  zonePressure: Record<ZoneId, number> = { Z1: 0, Z2: 0, Z3: 0 },
): PlacementScore[] {
  const a = 0.35;
  const b = 0.2;
  const c = 0.15;

  const scores: PlacementScore[] = [];
  for (const bin of bins) {
    if (bin.status !== 'OPEN' || !fitsSizeEnvelope(sku, bin)) continue;
    const w = weights[sku.id]?.[bin.zoneId] ?? 0.5;
    const normDist = Math.min(1, bin.x / 800);
    const demandDistancePenalty = a * sku.expectedDemand * normDist;
    const pressurePenalty = b * (zonePressure[bin.zoneId] ?? 0);
    const relocationPenalty = c * 0;
    const score = Number((w - demandDistancePenalty - pressurePenalty - relocationPenalty).toFixed(4));

    scores.push({
      binId: bin.id,
      zoneId: bin.zoneId,
      score,
      components: { w, demandDistancePenalty, pressurePenalty, relocationPenalty },
      exploredRandomly: false,
      trace: {
        ruleChecksPassed: ['BIN_OPEN', `FIT_${sku.sizeEnvelope}_IN_${bin.maxEnvelope}`],
        ruleChecksFailed: [],
        reason: `Zone ${bin.zoneId} weight=${w.toFixed(2)}, score=${score.toFixed(3)}`,
        timestampSec: 0,
      },
    });
  }

  return scores.sort((x, y) => y.score - x.score);
}
