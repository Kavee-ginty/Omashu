import { expect, it } from 'vitest';
import { groupSupervisorOrders } from '../src/components/supervisorOrders';
import type { CustomerOrder } from '../src/types';

it('keeps pending, dispatched and partial work active without mixing finished orders', () => {
  const orders = (['PENDING','COMPLETED','PARTIAL','CANCELLED','DISPATCHED'] as const).map((status, index): CustomerOrder => ({
    id: String(index), orderRef: String(index), status, lines: [], createdAt: `2026-12-${10 + index}T00:00:00Z`,
  }));
  const groups = groupSupervisorOrders(orders);
  expect(groups.active.map(order => order.status)).toEqual(['DISPATCHED','PARTIAL','PENDING']);
  expect(groups.completed.map(order => order.status)).toEqual(['COMPLETED']);
  expect(groups.cancelled.map(order => order.status)).toEqual(['CANCELLED']);
  expect(orders.map(order => order.status)).toEqual(['PENDING','COMPLETED','PARTIAL','CANCELLED','DISPATCHED']);
});
