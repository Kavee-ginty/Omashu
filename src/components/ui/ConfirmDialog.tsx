import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

export function ConfirmDialog({ title, children, confirmLabel, onConfirm, onClose }: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement;
    node?.showModal();
    cancel.current?.focus();
    return () => {
      node?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  return createPortal(
    <dialog ref={dialog} className="app-confirm-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <header>
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="app-confirm-close" aria-label="Close confirmation" onClick={onClose}><X size={20} /></button>
      </header>
      <div id={descriptionId} className="app-confirm-description">{children}</div>
      <footer>
        <button ref={cancel} type="button" className="ops-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="ops-primary" onClick={onConfirm}>{confirmLabel}</button>
      </footer>
    </dialog>,
    document.body,
  );
}
