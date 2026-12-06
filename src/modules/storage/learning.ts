import type { MyceliumWeights, ZoneId } from '../../types';

const ZONES: readonly ZoneId[] = ['Z1', 'Z2', 'Z3'];
export const INITIAL_ZONE_WEIGHT = 0.5;

export interface MyceliumUpdateParams {
  lambda?: number;
  eta?: number;
  freezeWeights?: boolean;
}

export interface CompletedPickObservation {
  taskId: string;
  skuId: string;
  zoneId: ZoneId;
  travelSeconds: number;
  waitSeconds: number;
}

export function unitInterval(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

/** Reinforce productive zones and decay unused preferences, with a fixed-weight ablation. */
export function updateMyceliumWeight(
  currentW: number,
  fulfilledShareU: number,
  normalizedCostC: number,
  params: MyceliumUpdateParams = {},
): number {
  if (params.freezeWeights) return currentW;

  const lambda = unitInterval(params.lambda ?? 0.1);
  const eta = unitInterval(params.eta ?? 0.25);
  const next = (1 - lambda) * unitInterval(currentW) +
    (eta * unitInterval(fulfilledShareU)) / (1 + Math.max(0, normalizedCostC));
  return Number(unitInterval(next).toFixed(4));
}

/** Update once per completed wave using unique pick requests and aggregate task costs. */
export function updateMyceliumWeights(
  weights: MyceliumWeights,
  completedPicks: readonly CompletedPickObservation[],
  params: MyceliumUpdateParams & { costScaleSeconds?: number } = {},
): MyceliumWeights {
  if (params.freezeWeights) return weights;

  const costScale = params.costScaleSeconds ?? 60;
  if (!Number.isFinite(costScale) || costScale <= 0) {
    throw new RangeError('costScaleSeconds must be positive and finite.');
  }

  const totals = new Map<string, { count: number; zones: Map<ZoneId, { count: number; seconds: number }> }>();
  const counted = new Set<string>();
  for (const pick of completedPicks) {
    if (counted.has(pick.taskId) || !Number.isFinite(pick.travelSeconds) || pick.travelSeconds < 0 ||
        !Number.isFinite(pick.waitSeconds) || pick.waitSeconds < 0) continue;

    counted.add(pick.taskId);
    const bySku = totals.get(pick.skuId) ?? { count: 0, zones: new Map() };
    const byZone = bySku.zones.get(pick.zoneId) ?? { count: 0, seconds: 0 };
    byZone.count += 1;
    byZone.seconds += pick.travelSeconds + pick.waitSeconds;
    bySku.count += 1;
    bySku.zones.set(pick.zoneId, byZone);
    totals.set(pick.skuId, bySku);
  }

  const skuIds = new Set([...Object.keys(weights), ...totals.keys()]);
  const updated = new Map<string, Record<ZoneId, number>>();
  for (const skuId of skuIds) {
    const bySku = totals.get(skuId);
    const next = { Z1: INITIAL_ZONE_WEIGHT, Z2: INITIAL_ZONE_WEIGHT, Z3: INITIAL_ZONE_WEIGHT };
    for (const zone of ZONES) {
      const byZone = bySku?.zones.get(zone);
      const share = byZone && bySku ? byZone.count / bySku.count : 0;
      const cost = byZone ? (byZone.seconds / byZone.count) / costScale : 0;
      next[zone] = updateMyceliumWeight(weights[skuId]?.[zone] ?? INITIAL_ZONE_WEIGHT, share, cost, params);
    }
    updated.set(skuId, next);
  }
  return Object.fromEntries(updated);
}
