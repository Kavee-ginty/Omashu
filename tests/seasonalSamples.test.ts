import { expect, it, vi } from 'vitest';
import type { NewSku } from '../src/api/inventory';
import type { SKU } from '../src/types';
import { registerSeasonalSamples, SEASONAL_SAMPLE_PRODUCTS } from '../src/data/seasonalSamples';

function fixture() {
  const saved = new Map<string, SKU>();
  const actions = {
    lookup: vi.fn(async (barcode: string) => saved.get(barcode) ?? null),
    register: vi.fn(async (draft: NewSku): Promise<SKU> => {
      const sku: SKU = { ...draft, expectedDemand: .25, abcClass: 'C', seasonTags: [] };
      saved.set(draft.barcode!, sku);
      return sku;
    }),
  };
  return { saved, actions, created: vi.fn() };
}

it('registers ten identities through the normal catalogue API, without predefined AI tags or quantities', async () => {
  const { saved, actions, created } = fixture();
  await registerSeasonalSamples(actions, created);
  await registerSeasonalSamples(actions, created);
  expect(saved.size).toBe(10);
  expect(actions.register).toHaveBeenCalledTimes(10);
  expect(created).toHaveBeenCalledTimes(20);
  for (const [draft] of actions.register.mock.calls) {
    expect(Object.keys(draft).sort()).toEqual(['barcode', 'handlingUnit', 'id', 'name', 'sizeEnvelope']);
  }
});

it('preserves an existing different product instead of repurposing its barcode', async () => {
  const { saved, actions, created } = fixture();
  const first = SEASONAL_SAMPLE_PRODUCTS[0];
  const other: SKU = { ...first, id: 'OTHER', name: 'Existing product', expectedDemand: .3, abcClass: 'C', seasonTags: [] };
  saved.set(first.barcode!, other);
  await expect(registerSeasonalSamples(actions, created)).rejects.toThrow('already belongs to another product');
  expect(actions.register).not.toHaveBeenCalled();
  expect(saved.get(first.barcode!)).toEqual(other);
});

it('reuses the same sample if another tab creates it during registration', async () => {
  const { saved, actions, created } = fixture();
  const first = SEASONAL_SAMPLE_PRODUCTS[0];
  saved.set(first.barcode!, { ...first, expectedDemand: .25, abcClass: 'C', seasonTags: [] });
  actions.lookup.mockResolvedValueOnce(null);
  actions.register.mockRejectedValueOnce(new Error('Concurrent registration'));
  await registerSeasonalSamples(actions, created);
  expect(saved.size).toBe(10);
  expect(created).toHaveBeenCalledTimes(10);
});
