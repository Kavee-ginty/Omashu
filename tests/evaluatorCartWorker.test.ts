import { expect, it } from 'vitest';
import type { LabState, LabVehicle } from '../src/api/evaluatorLab';
import { cartWorkerPose } from '../src/components/evaluator/CartWorker';

const layout = { bins: [{ id: 'B1', rackId: 'R1' }], racks: [{ id: 'R1', x: 180, y: 100, height: 200 }] } as LabState['layout'];
const cart = { x: 100, y: 200, heading: 0 } as LabVehicle;

it('keeps the driver standing between parcels and boards only for departure', () => {
  expect(cartWorkerPose(cart, 10, layout)).toBeNull();
  const loading = { ...cart, cartHandling: { kind: 'load' as const, startedAt: 10, duration: 4 } };
  const start = cartWorkerPose(loading, 10, layout)!;
  const carrying = cartWorkerPose(loading, 11.6, layout)!;
  const end = cartWorkerPose(loading, 14, layout)!;
  expect(carrying.carrying).toBe(true);
  expect(carrying.x).not.toBe(start.x);
  expect([end.x, end.y]).not.toEqual([start.x, start.y]);
  expect(end.carrying).toBe(false);
  const waiting = cartWorkerPose({ ...cart, workerStanding: true }, 14, layout)!;
  expect([waiting.x, waiting.y]).toEqual([end.x, end.y]);
  const nextParcel = cartWorkerPose({ ...loading, cartHandling: { ...loading.cartHandling, startedAt: 15, dismount: false } }, 15, layout)!;
  expect([nextParcel.x, nextParcel.y]).toEqual([waiting.x, waiting.y]);
  const boarded = cartWorkerPose({ ...cart, cartHandling: { kind: 'board', startedAt: 20, duration: 2 } }, 22, layout)!;
  expect([boarded.x, boarded.y]).toEqual([start.x, start.y]);
  expect(cart.x).toBe(100);
});

it('stays beside the cart after unloading while departure clearance is pending', () => {
  const unloading = { ...cart, cartHandling: { kind: 'putaway' as const, startedAt: 10, duration: 4, binId: 'B1' } };
  const finished = cartWorkerPose(unloading, 14, layout)!;
  const waiting = cartWorkerPose({ ...cart, workerStanding: true }, 100, layout)!;
  expect([finished.x, finished.y]).toEqual([waiting.x, waiting.y]);
  expect(waiting.carrying).toBe(false);
});

it('carries goods to the assigned shelf and reverses that transfer for retrieval', () => {
  const handling = { startedAt: 0, duration: 4, binId: 'B1' };
  const putaway = { ...cart, cartHandling: { ...handling, kind: 'putaway' as const } };
  const pick = { ...cart, cartHandling: { ...handling, kind: 'pick' as const } };
  const atShelf = cartWorkerPose(putaway, 2.6, layout)!;
  expect(atShelf.x).toBe(166);
  expect(atShelf.y).toBe(200);
  expect(atShelf.carrying).toBe(false);
  const collecting = cartWorkerPose(pick, 1.2, layout)!;
  expect(collecting.x).toBeCloseTo(atShelf.x);
  expect(collecting.carrying).toBe(true);
});
