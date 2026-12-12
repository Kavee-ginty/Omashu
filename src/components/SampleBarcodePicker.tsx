import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Barcode, Check, Grid2X2, X } from 'lucide-react';
import type { SKU } from '../types';
import { SampleBarcode } from './SampleBarcode';
import { sampleProducts } from './sampleBarcodes';
import { readableText } from './displayText';

export function SampleBarcodePicker({ skus, pending, quantity, notice, error, onScan }: {
  skus: SKU[];
  pending: boolean;
  quantity: number;
  notice: string;
  error: string;
  onScan: (barcode: string) => void;
}) {
  const products = useMemo(() => sampleProducts(skus), [skus]);
  const [opened, setOpened] = useState(false);
  const [selectedCode, setSelectedCode] = useState('');
  const [sheet, setSheet] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = products.find((product) => product.barcode === selectedCode) ?? products[0];

  useEffect(() => {
    if (opened && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [opened]);

  const close = () => dialog.current?.close();
  const select = (code: string) => { setSelectedCode(code); setSubmitted(false); setSheet(false); };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="ops-secondary"
        disabled={pending || !products.length}
        onClick={() => { setOpened(true); setSubmitted(false); }}
      >
        Scan sample barcode
      </button>
      {opened && selected && createPortal(
        <dialog
          ref={dialog}
          className="sample-barcode-dialog"
          aria-labelledby="sample-barcode-title"
          onClose={() => { setOpened(false); trigger.current?.focus(); }}
        >
          <header className="sample-barcode-header">
            <div>
              <h2 id="sample-barcode-title">Sample barcodes</h2>
              <p>{products.length} catalogue products</p>
            </div>
            <button type="button" onClick={close} className="sample-barcode-close" aria-label="Close sample barcodes">
              <X size={20} />
            </button>
          </header>
          <div className="sample-barcode-toolbar">
            <button type="button" className="ops-secondary" onClick={() => setSheet(!sheet)} aria-pressed={sheet}>
              <Grid2X2 size={16} />{sheet ? 'Back to selected barcode' : `Show all ${products.length} barcodes`}
            </button>
          </div>
          {sheet ? (
            <div className="sample-barcode-sheet">
              {products.map((product) => (
                <section key={product.barcode} className="sample-barcode-label">
                  <h3>{product.name}</h3>
                  <SampleBarcode value={product.barcode} />
                  <button type="button" className="ops-secondary" onClick={() => select(product.barcode)}>
                    Select product
                  </button>
                </section>
              ))}
            </div>
          ) : (
            <div className="sample-barcode-workspace">
              <nav className="sample-barcode-products" aria-label="Sample products">
                {products.map((product) => (
                  <button
                    key={product.barcode}
                    type="button"
                    aria-pressed={selected.barcode === product.barcode}
                    disabled={pending}
                    onClick={() => select(product.barcode)}
                  >
                    <span>{product.name}</span>
                    <small>{product.barcode}</small>
                  </button>
                ))}
              </nav>
              <section className="sample-barcode-preview" aria-label="Selected sample barcode">
                <div className="sample-barcode-label">
                  <h3>{selected.name}</h3>
                  <p>{selected.handlingUnit} · Size {selected.sizeEnvelope}</p>
                  <SampleBarcode value={selected.barcode} />
                </div>
                <div className="sample-barcode-action">
                  <span>Quantity: {quantity}</span>
                  <button type="button" className="ops-primary" disabled={pending} onClick={() => {
                    setSubmitted(true);
                    onScan(selected.barcode);
                  }}>
                    <Barcode size={18} />{pending ? 'Scanning...' : 'Scan sample barcode'}
                  </button>
                </div>
                {submitted && (
                  <div className={`sample-barcode-feedback${error ? ' sample-barcode-error' : ''}`} role={error ? 'alert' : 'status'} aria-live="polite">
                    {pending ? 'Scanning selected product...' : error ? readableText(error) : notice ? <><Check size={16} />{readableText(notice)}</> : null}
                  </div>
                )}
              </section>
            </div>
          )}
        </dialog>, document.body,
      )}
    </>
  );
}
