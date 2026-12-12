import type { CustomerOrder } from '../types';

export function groupSupervisorOrders<T extends CustomerOrder>(orders: T[]) {
  const newest = [...orders].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  return {
    active: newest.filter(order => order.status !== 'COMPLETED' && order.status !== 'CANCELLED'),
    completed: newest.filter(order => order.status === 'COMPLETED'),
    cancelled: newest.filter(order => order.status === 'CANCELLED'),
  };
}
