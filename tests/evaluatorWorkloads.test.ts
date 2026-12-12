import { describe, expect, it } from 'vitest';
import { LAB_LAYOUTS, LAB_LOADS, LAB_SCENARIOS, labWorkload } from '../src/data/evaluatorWorkloads';
describe('Hosted Lab reproducible inputs', () => {
  it('replays the same manifest while different seeds change package order', () => {
    const a = labWorkload('reference', 'mixed', 'normal', 42);
    expect(a).toEqual(labWorkload('reference', 'mixed', 'normal', 42));
    expect(a.manifest).not.toEqual(labWorkload('reference', 'mixed', 'normal', 7).manifest);
  });
  it('keeps all preset workloads inside the API limits and eligible catalogue', () => {
    for (const [layout] of LAB_LAYOUTS) for (const [load, , count] of LAB_LOADS) for (const [scenario] of LAB_SCENARIOS) {
      const config = labWorkload(layout, load, scenario);
      expect(config.manifest.length).toBe(scenario === 'seasonal_surge' ? Math.ceil(count * 1.3) : count);
      for (const p of config.manifest) {
        const id = Number(p.skuId.slice(4));
        expect(id).toBeGreaterThanOrEqual(1); expect(id).toBeLessThanOrEqual(60); expect(p.quantity).toBe(1);
        if (load === 'small') expect(id % 3).toBe(0);
        if (load === 'bulky') expect(id % 3).toBe(2);
      }
    }
  });
});
