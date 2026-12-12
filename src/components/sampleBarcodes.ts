import JsBarcode from 'jsbarcode';
import type { SKU } from '../types';
import { isSeasonalSample } from '../data/seasonalSamples';

export type SampleProduct = SKU & { barcode: string };
const supportedBarcode = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,31}$/;

export function sampleProducts(skus: readonly SKU[], limit = 20): SampleProduct[] {
  const seen = new Set<string>();
  return [...skus].sort((a, b) =>
    Number(isSeasonalSample(b)) - Number(isSeasonalSample(a)) || a.id.localeCompare(b.id),
  ).filter((sku): sku is SampleProduct => {
    if (!sku.barcode || !supportedBarcode.test(sku.barcode) || seen.has(sku.barcode)) return false;
    seen.add(sku.barcode);
    return true;
  }).slice(0, limit);
}

export function barcodeBars(value: string) {
  if (!supportedBarcode.test(value)) throw new Error('Unsupported catalogue barcode.');
  const output: { encodings?: { data: string }[] } = {};
  JsBarcode(output, value, { format: 'CODE128', displayValue: false, margin: 0 });
  const modules = output.encodings?.map((encoding) => encoding.data).join('');
  if (!modules) throw new Error('Barcode could not be generated.');
  // Twenty blank modules at each end keep the quiet zones clear at every size.
  const quiet = 20;
  const bars: { x: number; width: number }[] = [];
  for (let x = 0; x < modules.length;) {
    if (modules[x] !== '1') { x += 1; continue; }
    const start = x;
    while (modules[x] === '1') x += 1;
    bars.push({ x: quiet + start, width: x - start });
  }
  return { bars, width: modules.length + quiet * 2 };
}
