import { expect, it } from 'vitest';
import type { LabState } from '../src/api/evaluatorLab';
import { interpolateMotion } from '../src/components/evaluator/useMotion';
it('renders intermediate poses and takes the short heading rotation without confirming future stock', () => {
  const a = { tick: 3, vehicles: [{ id: 'F1', x: 10, y: 20, heading: 350 }], stock: [] } as unknown as LabState;
  const b = { tick: 4, vehicles: [{ id: 'F1', x: 30, y: 20, heading: 10 }], stock: [{ quantity: 1 }] } as unknown as LabState;
  const mid = interpolateMotion(a, b, .5);
  expect(mid.vehicles[0].x).toBe(20);
  expect(mid.vehicles[0].y).toBe(20);
  expect(mid.vehicles[0].heading).toBe(370);
  expect(mid.stock).toEqual([]);
  expect(interpolateMotion(a, b, 1)).toBe(b);
});

it('uses server poses for the machine and loader without inventing loading confirmations', () => {
  const a = { tick: 10, vehicles: [], machine: { id: 'M1', x: 0, y: 10, heading: 0 },
    loader: { x: 100, y: 20, heading: 90, carrying: true }, loaded: 2 } as unknown as LabState;
  const b = { ...a, tick: 11, machine: { ...a.machine!, x: 20 },
    loader: { ...a.loader!, x: 120, carrying: false }, loaded: 3 } as LabState;
  const mid = interpolateMotion(a, b, .5);
  expect(mid.machine?.x).toBe(10);
  expect(mid.loader?.x).toBe(110);
  expect(mid.loader?.carrying).toBe(true);
  expect(mid.loaded).toBe(2);
  expect(interpolateMotion(a, b, 1).loaded).toBe(3);
});
