import { describe, expect, it } from 'vitest';
import {
  createDefaultLayout,
  createInitialWeights,
  createSyntheticSKUs,
} from '../src/data/defaultWarehouse';
import { toggleAisleStatus } from '../src/modules/layout';
import { fitsSizeEnvelope } from '../src/modules/inventory';
import { findShortestPath } from '../src/modules/routing';
import { rankEligiblePlacements, updateMyceliumWeight } from '../src/modules/storage';

describe('Omashu foundation contracts', () => {
  it('builds a connected 6-aisle / 3-zone default layout', () => {
    const layout = createDefaultLayout();
    expect(layout.zones).toEqual(['Z1', 'Z2', 'Z3']);
    expect(layout.bins).toHaveLength(18);
    const route = findShortestPath(layout, 'RECEIVING', 'DISPATCH');
    expect(route.reachable).toBe(true);
    expect(route.totalMeters).toBeGreaterThan(0);
  });

  it('reroutes around a closed aisle', () => {
    const layout = createDefaultLayout();
    const closed = toggleAisleStatus(layout, 'A3', 'CLOSED');
    const route = findShortestPath(closed, 'TOP_A3', 'BOT_A3');
    expect(route.reachable).toBe(true);
    expect(route.pathNodeIds).not.toContain('MID_A3');
  });

  it('enforces DMN size-envelope rules and mycelium weight updates', () => {
    const layout = createDefaultLayout();
    const skus = createSyntheticSKUs(60, 42);
    const weights = createInitialWeights(skus);
    const ranked = rankEligiblePlacements(skus[0], layout.bins, weights);

    expect(ranked.length).toBeGreaterThan(0);
    for (const r of ranked) {
      const bin = layout.bins.find((b) => b.id === r.binId)!;
      expect(fitsSizeEnvelope(skus[0], bin)).toBe(true);
    }

    const reinforced = updateMyceliumWeight(0.5, 0.8, 0.2);
    const decayed = updateMyceliumWeight(0.5, 0, 0);
    expect(reinforced).toBeGreaterThan(0.5);
    expect(decayed).toBeLessThan(0.5);
  });
});
