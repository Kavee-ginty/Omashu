import { useEffect, useRef } from 'react';

export function RunCompleteDialog({ ready, failed = false, onBenchmarks, onClose }: { ready: boolean; failed?: boolean; onBenchmarks: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current; const previous = document.activeElement;
    node?.showModal();
    return () => { node?.close(); if (previous instanceof HTMLElement) previous.focus(); };
  }, []);
  return <dialog ref={dialog} className="lab-completion-dialog" aria-labelledby="lab-completion-title" onCancel={e => { e.preventDefault(); onClose(); }}>
    <button className="lab-dialog-close" aria-label="Close completion" onClick={onClose}>×</button>
    <h2 id="lab-completion-title">Your run completed successfully.</h2>
    <p>{ready ? 'Your benchmark report is ready.' : failed ? 'Benchmarks need attention. You can retry them in the report.' : 'Benchmarks are still processing. You can check their progress.'}</p>
    <button className="lab-primary" onClick={onBenchmarks}>See benchmarks</button>
  </dialog>;
}
