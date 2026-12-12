import { expect, it } from 'vitest';
import { panForZoom, warehouseCamera } from '../src/components/evaluator/warehouseCamera';

it('fits the top and bottom and centers the complete scene beside settings', () => {
  const viewport = { w: 1380, h: 760 };
  const c = warehouseCamera(viewport);
  expect((0 - c.y) * c.scale).toBeCloseTo(0);
  expect((1200 - c.y) * c.scale).toBeCloseTo(viewport.h);
  expect((792 - c.x) * c.scale).toBeCloseTo(viewport.w / 2);
  expect((-16 - c.x) * c.scale).toBeCloseTo(viewport.w - (1600 - c.x) * c.scale);
  expect((-16 - c.x) * c.scale).toBeGreaterThanOrEqual(0);
  expect((1600 - c.x) * c.scale).toBeLessThanOrEqual(viewport.w);
});

it('recomputes fit for the space beside an open sidebar without hiding the receiving lorry', () => {
  const open = warehouseCamera({ w: 1540, h: 1000 });
  const closed = warehouseCamera({ w: 1920, h: 1000 });
  expect(open.x).not.toBe(closed.x);
  expect((-16 - open.x) * open.scale).toBeCloseTo(1540 - (1600 - open.x) * open.scale);
  expect(open.y).toBeCloseTo(0);
  expect(closed.centerX).toBe(792);
});

it('contains the warehouse and centers vertically on a narrow screen', () => {
  const viewport = { w: 360, h: 720 }, c = warehouseCamera(viewport);
  expect((-16 - c.x) * c.scale).toBeCloseTo(0);
  expect((1600 - c.x) * c.scale).toBeCloseTo(viewport.w);
  expect((600 - c.y) * c.scale).toBeCloseTo(viewport.h / 2);
  expect(c.y).toBeLessThan(0);
});

it('keeps the world point under the cursor stable during wheel zoom after panning', () => {
  const viewport = { w: 1320, h: 840 }, pointer = { x: 280, y: 390 }, pan = { x: -50, y: 70 };
  const before = warehouseCamera(viewport, 1.5, pan);
  const nextPan = panForZoom(viewport, 1.5, pan, 2.5, pointer);
  const after = warehouseCamera(viewport, 2.5, nextPan);
  expect(before.x + pointer.x / before.scale).toBeCloseTo(after.x + pointer.x / after.scale);
  expect(before.y + pointer.y / before.scale).toBeCloseTo(after.y + pointer.y / after.scale);
  expect(warehouseCamera(viewport, 1, { x: 0, y: 0 })).toEqual(warehouseCamera(viewport));
});
