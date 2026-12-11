import type { TaskStop } from '../types';
export function currentShelfStops<T extends TaskStop>(stops: T[]): T[] {
  const pending=stops.filter(s=>s.status==='PENDING');
  const end=pending.findIndex(s=>s.binId!==pending[0]?.binId);
  return end<0 ? pending : pending.slice(0,end);
}
