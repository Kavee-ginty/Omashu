import { useMemo } from 'react';
import { barcodeBars } from './sampleBarcodes';

export function SampleBarcode({ value }: { value: string }) {
  const { bars, width } = useMemo(() => barcodeBars(value), [value]);
  return (
    <svg
      role="img"
      aria-label={`Barcode ${value}`}
      viewBox={`0 0 ${width} 120`}
      width={width * 2}
      height={240}
      className="sample-barcode-image"
      shapeRendering="crispEdges"
    >
      <rect width={width} height="120" fill="#fff" />
      <g fill="#000">
        {bars.map((bar) => <rect key={bar.x} x={bar.x} y="8" width={bar.width} height="82" />)}
      </g>
      <text x={width / 2} y="111" textAnchor="middle" fontFamily="monospace" fontSize="12" fill="#000">
        {value}
      </text>
    </svg>
  );
}
