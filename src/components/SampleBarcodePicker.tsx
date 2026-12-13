import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Barcode, Check, Grid2X2, X } from 'lucide-react';
import type { SKU } from '../types';
import { isSeasonalSample, SEASONAL_SAMPLE_PRODUCTS } from '../data/seasonalSamples';
import { SampleBarcode } from './SampleBarcode';
import { sampleProducts } from './sampleBarcodes';
import { readableText } from './displayText';

export function SampleBarcodePicker({ skus, pending, quantity, notice, error, onScan, onAddSeasonal }: {
  skus: SKU[];
  pending: boolean;
  quantity: number;
  notice: string;
  error: string;
  onScan: (barcode: string) => void;
  onAddSeasonal: () => void;
}) {
  const products = useMemo(() => sampleProducts(skus), [skus]);
  const [opened, setOpened] = useState(false);
  const [selectedCode, setSelectedCode] = useState('');
  const [sheet, setSheet] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [seasonalOnly, setSeasonalOnly] = useState(true);
  const [adding, setAdding] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const seasonal = products.filter(isSeasonalSample);
  const visible = seasonalOnly && seasonal.length ? seasonal : products;
  const selected = visible.find((product) => product.barcode === selectedCode) ?? visible[0];
  const missingSeasonal = seasonal.length < SEASONAL_SAMPLE_PRODUCTS.length;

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
        disabled={pending}
        onClick={() => { setOpened(true); setSubmitted(false); }}
      >
        Scan sample barcode
      </button>
      {opened && createPortal(
        <dialog
          ref={dialog}
          className="sample-barcode-dialog"
          aria-labelledby="sample-barcode-title"
          onClose={() => { setOpened(false); trigger.current?.focus(); }}
        >
          <header className="sample-barcode-header">
            <div>
              <h2 id="sample-barcode-title">Sample barcodes</h2>
              <p>{visible.length} {seasonalOnly && seasonal.length ? 'seasonal' : 'catalogue'} products</p>
            </div>
            <button type="button" onClick={close} className="sample-barcode-close" aria-label="Close sample barcodes">
              <X size={20} />
            </button>
          </header>
          <div className="sample-barcode-toolbar">
            {!!seasonal.length && <>
              <button type="button" className="ops-secondary" aria-pressed={seasonalOnly} onClick={() => { setSeasonalOnly(true); setSubmitted(false); }}>
                Seasonal samples ({seasonal.length})
              </button>
              <button type="button" className="ops-secondary" aria-pressed={!seasonalOnly} onClick={() => { setSeasonalOnly(false); setSubmitted(false); }}>
                All samples ({products.length})
              </button>
            </>}
            {missingSeasonal && <button type="button" className="ops-secondary" disabled={pending} onClick={() => {
              setSubmitted(true); setSeasonalOnly(true); setSheet(false); setAdding(true); onAddSeasonal();
            }}>
              {pending && adding ? 'Adding samples...' : 'Add 10 seasonal samples'}
            </button>}
            <button type="button" className="ops-secondary" onClick={() => setSheet(!sheet)} aria-pressed={sheet}>
              <Grid2X2 size={16} />{sheet ? 'Back to selected barcode' : `Show all ${visible.length} barcodes`}
            </button>
          </div>
          {sheet ? (
            <div className="sample-barcode-sheet">
              {visible.map((product) => (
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
                {visible.map((product) => (
                  <button
                    key={product.barcode}
                    type="button"
                    aria-pressed={selected?.barcode === product.barcode}
                    disabled={pending}
                    onClick={() => select(product.barcode)}
                  >
                    <span>{product.name}</span>
                    <small>{product.barcode}</small>
                  </button>
                ))}
              </nav>
              <section className="sample-barcode-preview" aria-label="Selected sample barcode">
                {selected ? <>
                <div className="sample-barcode-label">
                  <h3>{selected.name}</h3>
                  <p>{selected.handlingUnit} · Size {selected.sizeEnvelope}</p>
                  <SampleBarcode value={selected.barcode} />
                </div>
                <div className="sample-barcode-action">
                  <span>Quantity: {quantity}</span>
                  <button type="button" className="ops-primary" disabled={pending} onClick={() => {
                    setSubmitted(true);
                    setAdding(false);
                    close();
                    onScan(selected.barcode);
                  }}>
                    <Barcode size={18} />{pending ? 'Scanning...' : 'Scan sample barcode'}
                  </button>
                </div>
                </> : <p>No sample products registered yet.</p>}
                {submitted && (
                  <div className={`sample-barcode-feedback${error ? ' sample-barcode-error' : ''}`} role={error ? 'alert' : 'status'} aria-live="polite">
                    {pending ? adding ? 'Adding seasonal sample products...' : 'Scanning selected product...' : error ? readableText(error) : notice ? <><Check size={16} />{readableText(notice)}</> : null}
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
