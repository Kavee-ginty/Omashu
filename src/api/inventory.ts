import type {
  HolidayEvent,
  IntakeManifest,
  SKU,
  ScanDirective,
  SortCart,
  StockRecord,
} from '../types';
import { api, idempotencyKey, listAll } from './client';

export type NewSku = Pick<SKU, 'id' | 'name' | 'barcode' | 'handlingUnit' | 'sizeEnvelope'>;
export interface ProductEventTags {
  tags: string[];
  source: 'llm';
  baseDemand?: number;
  adjustedDemand?: number;
}
export type ConveyorScanResult = ScanDirective & { productEventTags?: ProductEventTags | null };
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
    shelfHandlingPenalty?: number;
    relocationPenalty: number;
  };
  trace: { reason: string };
}

function write<T>(path: string, body?: object, key = idempotencyKey()) {
  return api<T>(path, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

export const inventoryApi = {
  tagProduct: (name: string, signal?: AbortSignal) => api<ProductEventTags>('/api/products/event-tags', {
    method: 'POST',
    body: JSON.stringify({ name }),
    signal,
  }),
  async lookup(barcode: string): Promise<SKU | null> {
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
  activeManifest: () => api<{ manifest: IntakeManifest | null; carts: SortCart[] }>('/api/intake/manifests/active'),
  startManifest: (label: string, cartCapacity = 25) =>
    write<{ manifest: IntakeManifest; carts: SortCart[] }>('/api/intake/manifests', { label, cartCapacity }),
  scanConveyorPackage: (manifestId: string, barcode: string, quantity = 1, sample = false) =>
    write<ConveyorScanResult>(`/api/intake/manifests/${encodeURIComponent(manifestId)}/scan`, { barcode, quantity, sample }),
  dispatchCart: (cartId: string) =>
    write<{ cart: SortCart; dispatchedTasks: unknown[]; nextCart?: SortCart }>(
      `/api/intake/carts/${encodeURIComponent(cartId)}/dispatch`,
    ),
  closeManifest: (manifestId: string) =>
    write<{ manifest: IntakeManifest; carts: SortCart[]; dispatchedTasks: unknown[] }>(
      `/api/intake/manifests/${encodeURIComponent(manifestId)}/close`,
    ),
};
