import { useEffect, useRef, useState } from 'react';

export function InventoryBarcodeCamera({ onScan, onClose }: {
  onScan: (barcode: string) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const preview = video.current;
    if (!preview) return;
    let active = true;
    let stop: (() => void) | undefined;

    void (async () => {
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (!active) return;
        const controls = await new BrowserMultiFormatReader().decodeFromVideoDevice(undefined, preview, (result, _, scanner) => {
          if (!active || !result) return;
          active = false;
          scanner.stop();
          onScan(result.getText());
        });
        stop = () => controls.stop();
        if (!active) stop();
      } catch {
        if (active) setError('Camera unavailable. Check camera permission or enter the barcode manually.');
      }
    })();

    return () => {
      active = false;
      stop?.();
      if (preview.srcObject instanceof MediaStream) {
        preview.srcObject.getTracks().forEach((track) => track.stop());
      }
    };
  }, [onScan]);

  return (
    <div className="space-y-2">
      <video ref={video} muted playsInline aria-label="Barcode camera preview" className="w-full rounded-xl bg-[#eeeee8]" />
      {error && <p role="alert">{error}</p>}
      <button type="button" onClick={onClose} className="underline">Close camera</button>
    </div>
  );
}
