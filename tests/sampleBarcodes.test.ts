import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BitArray, Code128Reader } from '@zxing/library';
import { describe, expect, it } from 'vitest';
import type { SKU } from '../src/types';
import { SampleBarcode } from '../src/components/SampleBarcode';
import { barcodeBars, sampleProducts } from '../src/components/sampleBarcodes';
import { SEASONAL_SAMPLE_PRODUCTS } from '../src/data/seasonalSamples';

const catalogue: SKU[] = Array.from({ length: 25 }, (_, index) => ({
  id: `PRODUCT-${String(index + 1).padStart(2, '0')}`,
  name: `Catalogue product ${index + 1}`,
  barcode: `LIVE-20261209-A-BAR-${String(index + 1).padStart(3, '0')}`,
  handlingUnit: 'carton', sizeEnvelope: 'S', expectedDemand: .3, abcClass: 'C', seasonTags: [],
}));

function decodeRenderedSvg(value: string) {
  const svg = renderToStaticMarkup(createElement(SampleBarcode, { value }));
  const width = Number(svg.match(/viewBox="0 0 (\d+) 120"/)?.[1]);
  const row = new BitArray(width * 3);
  // Read a horizontal scanline from the actual rendered bars, rather than the encoder's data.
  const bars = [...svg.matchAll(/<rect x="(\d+)" y="8" width="(\d+)" height="82"/g)];
  expect(bars.length).toBeGreaterThan(0);
  for (const [, x, length] of bars) {
    row.setRange(Number(x) * 3, (Number(x) + Number(length)) * 3);
  }
  return new Code128Reader().decodeRow(40, row).getText();
}

describe('Visible catalogue sample barcodes', () => {
  it('selects 20 unique registered barcodes without modifying or inventing products', () => {
    const products = [...catalogue].reverse();
    const before = [...products];
    const samples = sampleProducts([...products, { ...catalogue[0], id: 'DUPLICATE' },
      { ...catalogue[0], id: 'INVALID', barcode: 'NOT SCANNABLE' },
      { ...catalogue[0], id: 'MISSING', barcode: undefined }]);
    expect(samples).toHaveLength(20);
    expect(new Set(samples.map((sku) => sku.barcode)).size).toBe(20);
    expect(samples.every((sku) => catalogue.some((item) => item.barcode === sku.barcode))).toBe(true);
    expect(products).toEqual(before);
  });

  it('decodes every rendered sample label with the camera scanner library', () => {
    for (const sku of sampleProducts(catalogue)) {
      expect(decodeRenderedSvg(sku.barcode)).toBe(sku.barcode);
    }
  });

  it('decodes all ten seasonal examples and gives them priority in the twenty-label set', () => {
    const seasonal: SKU[] = SEASONAL_SAMPLE_PRODUCTS.map((draft) => ({
      ...draft, expectedDemand: .25, abcClass: 'C', seasonTags: [],
    }));
    const samples = sampleProducts([...catalogue, ...seasonal]);
    expect(samples).toHaveLength(20);
    expect(samples.slice(0, 10).map((sku) => sku.id)).toEqual(seasonal.map((sku) => sku.id));
    for (const sku of seasonal) expect(decodeRenderedSvg(sku.barcode!)).toBe(sku.barcode);
    expect(SEASONAL_SAMPLE_PRODUCTS).toHaveLength(10);
    expect(SEASONAL_SAMPLE_PRODUCTS.every((draft) => !('seasonTags' in draft) && !('aiEventTags' in draft))).toBe(true);
  });

  it('handles numeric, mixed case and maximum-length codes with clear quiet zones', () => {
    for (const value of ['8901000000011', 'Sample-abC-123', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456']) {
      expect(decodeRenderedSvg(value)).toBe(value);
      const encoded = barcodeBars(value);
      expect(encoded.bars[0].x).toBe(20);
      const last = encoded.bars.at(-1)!;
      expect(encoded.width - last.x - last.width).toBe(20);
    }
  });

  it('does not create a fake barcode when the catalogue is empty', () => {
    expect(sampleProducts([])).toEqual([]);
    expect(() => barcodeBars('')).toThrow();
    expect(() => barcodeBars('INVALID CODE')).toThrow();
  });
});
