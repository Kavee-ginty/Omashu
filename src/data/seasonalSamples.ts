import type { inventoryApi, NewSku } from '../api/inventory';
import type { SKU } from '../types';

// Product identities only. The LLM supplies event tags when each product is scanned.
export const SEASONAL_SAMPLE_PRODUCTS: readonly NewSku[] = [
  { id: 'DEMO-SEASON-001', barcode: 'OMASHU-SEASON-001', name: 'Christmas tree baubles', handlingUnit: 'item', sizeEnvelope: 'S' },
  { id: 'DEMO-SEASON-002', barcode: 'OMASHU-SEASON-002', name: 'Reindeer tree ornaments', handlingUnit: 'item', sizeEnvelope: 'S' },
  { id: 'DEMO-SEASON-003', barcode: 'OMASHU-SEASON-003', name: 'Santa stockings', handlingUnit: 'item', sizeEnvelope: 'S' },
  { id: 'DEMO-SEASON-004', barcode: 'OMASHU-SEASON-004', name: 'Christmas gift wrapping paper', handlingUnit: 'item', sizeEnvelope: 'M' },
  { id: 'DEMO-SEASON-005', barcode: 'OMASHU-SEASON-005', name: 'New Year party hats', handlingUnit: 'item', sizeEnvelope: 'S' },
  { id: 'DEMO-SEASON-006', barcode: 'OMASHU-SEASON-006', name: 'New Year countdown balloons', handlingUnit: 'item', sizeEnvelope: 'S' },
  { id: 'DEMO-SEASON-007', barcode: 'OMASHU-SEASON-007', name: 'New Year celebration confetti', handlingUnit: 'item', sizeEnvelope: 'S' },
  { id: 'DEMO-SEASON-008', barcode: 'OMASHU-SEASON-008', name: 'Valentine heart gift boxes', handlingUnit: 'item', sizeEnvelope: 'M' },
  { id: 'DEMO-SEASON-009', barcode: 'OMASHU-SEASON-009', name: 'Vesak lanterns', handlingUnit: 'item', sizeEnvelope: 'M' },
  { id: 'DEMO-SEASON-010', barcode: 'OMASHU-SEASON-010', name: '11.11 sale gift bundle', handlingUnit: 'item', sizeEnvelope: 'M' },
];

export function isSeasonalSample(sku: Pick<SKU, 'id' | 'barcode' | 'name'>) {
  return SEASONAL_SAMPLE_PRODUCTS.some((sample) =>
    sku.id === sample.id && sku.barcode === sample.barcode && sku.name === sample.name);
}

export async function registerSeasonalSamples(
  actions: Pick<typeof inventoryApi, 'lookup' | 'register'>,
  onSkuCreated: (sku: SKU) => void,
) {
  for (const draft of SEASONAL_SAMPLE_PRODUCTS) {
    let sku = await actions.lookup(draft.barcode!);
    if (!sku) {
      try { sku = await actions.register(draft); }
      catch (error) {
        // Another tab may have registered this exact sample in the meantime.
        sku = await actions.lookup(draft.barcode!);
        if (!sku) throw error;
      }
    }
    if (sku.id !== draft.id || sku.name !== draft.name) {
      throw new Error(`Sample barcode ${draft.barcode} already belongs to another product.`);
    }
    onSkuCreated(sku);
  }
}
