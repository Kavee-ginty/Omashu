import type { HolidayEvent, SKU, StockRecord } from '../types';
import { api, idempotencyKey, listAll } from './client';

export type NewSku = Pick<SKU, 'id' | 'name' | 'barcode' | 'handlingUnit' | 'sizeEnvelope'>;
export type DemandEventInput = Pick<HolidayEvent, 'name' | 'date' | 'seasonTag' | 'multiplier'>;
export type StockCount = Pick<StockRecord, 'skuId' | 'binId'> & {
  expectedQuantity: number;
  countedQuantity: number;
  reason: string;
};

export interface PutawayCandidate {
  binId: string;
  zoneId: string;
  score: number;
  components: {
    w: number;
    demandDistancePenalty: number;
    pressurePenalty: number;
    relocationPenalty: number;
  };
  trace: { reason: string };
}

function write<T>(path: string, body: object, key = idempotencyKey()) {
  return api<T>(path, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(body),
  });
}

export const inventoryApi = {
  async lookup(barcode: string) {
    const [sku] = await api<SKU[]>(`/api/skus?barcode=${encodeURIComponent(barcode)}&limit=1`);
    return sku ?? null;
  },
  register: (sku: NewSku) => write<SKU>('/api/skus', sku),
  recommend: (skuId: string, quantity: number) => api<{ ranked: PutawayCandidate[] }>('/api/placements/recommend', {
    method: 'POST',
    body: JSON.stringify({ skuId, quantity }),
  }),
  correct: (count: StockCount, key: string) =>
    write<Omit<StockRecord, 'confirmed'>>('/api/inventory/corrections', count, key),
  demandEvents: () => listAll<HolidayEvent>('/api/demand-events'),
  addDemandEvent: (event: DemandEventInput) => write<HolidayEvent>('/api/demand-events', event),
};
