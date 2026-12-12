import type { LabState } from '../../api/evaluatorLab';

// Finishing a run must not silently change the procedure selected in settings.
// The separate rush-preview action can still retrieve the stored delivery.
export function primaryLabAction(mode: 'storing' | 'pickup', state: Pick<LabState, 'phase' | 'lorry'>): 'delivery' | 'pick' | 'toggle' {
  const active = state.lorry !== 'parked' && !['complete', 'stopped', 'timeout'].includes(state.phase);
  return active ? 'toggle' : mode === 'pickup' ? 'pick' : 'delivery';
}
