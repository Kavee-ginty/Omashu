import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { WarehouseLayout } from '../types';
import { ConfirmDialog } from './ui/ConfirmDialog';

export function AisleRemoval({ layout, segmentId, disabled, onRemove }: {
  layout: WarehouseLayout;
  segmentId: string;
  disabled: boolean;
  onRemove: (withTracks: boolean) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const tracks = layout.machines.filter(machine => machine.segmentIds.includes(segmentId));
  return <div className="mt-5 space-y-4">
    <p className="font-mono text-sm">{segmentId}</p>
    {tracks.length > 0 && <p className="ops-editor-hint">Used by machine {tracks.length === 1 ? 'track' : 'tracks'}: {tracks.map(track => track.name).join(', ')}.</p>}
    <button type="button" disabled={disabled} className="ops-secondary ops-remove-aisle"
      onClick={() => tracks.length ? setConfirm(true) : onRemove(false)}><Trash2 size={16}/>
      {tracks.length ? `Remove aisle and ${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}` : 'Remove aisle'}
    </button>
    {confirm && <ConfirmDialog title="Remove aisle and machine tracks?" confirmLabel="Remove aisle and tracks"
      onClose={() => setConfirm(false)} onConfirm={() => { setConfirm(false); onRemove(true); }}>
      <p>Removing this aisle also removes these machine tracks from the layout draft:</p>
      <ul>{tracks.map(track => <li key={track.id}>{track.name}</li>)}</ul>
      <p>Undo restores the aisle and tracks together. Save layout applies the draft.</p>
    </ConfirmDialog>}
  </div>;
}
