import type { WarehouseLayout } from '../types';
import type { LayoutHistory } from '../modules/layout';

interface EditorSnapshot {
  layout: WarehouseLayout;
  trackSegments: string[];
}

export interface EditorHistory {
  version: 1;
  present: EditorSnapshot;
  past: EditorSnapshot[];
  future: EditorSnapshot[];
}

// Keep the existing mounted editor's layout history and in-progress drawing
// when upgrading the local UI. No draft needs to be saved or discarded.
export function toEditorHistory(history: LayoutHistory | EditorHistory, trackSegments: string[]): EditorHistory {
  if ('version' in history) return history;
  return {
    version: 1,
    present: { layout: history.present, trackSegments },
    past: [
      ...history.past.map(layout => ({ layout, trackSegments: [] })),
      ...trackSegments.map((_, index) => ({ layout: history.present, trackSegments: trackSegments.slice(0, index) })),
    ],
    future: trackSegments.length ? [] : history.future.map(layout => ({ layout, trackSegments: [] })),
  };
}

export function toggleTrackSegment(history: EditorHistory, id: string): EditorHistory {
  if (!history.present.layout.segments.some(segment => segment.id === id)) return history;
  const selected = history.present.trackSegments;
  return {
    ...history,
    present: { ...history.present, trackSegments: selected.includes(id) ? selected.filter(item => item !== id) : [...selected, id] },
    past: [...history.past, history.present], future: [],
  };
}

export function editorSegmentState(tool: 'select' | 'machine', id: string, selectedId: string | null, draft: readonly string[]) {
  if (tool === 'machine') return draft.includes(id) ? 'track-draft' : undefined;
  return selectedId === id ? 'selection' : undefined;
}

/** Cancel only unfinished drawing, keeping actual layout edits undoable. */
export function discardTrackDraft(history: EditorHistory): EditorHistory {
  const present = { ...history.present, trackSegments: [] };
  const past: EditorSnapshot[] = [];
  for (const snapshot of history.past) {
    if (past.at(-1)?.layout !== snapshot.layout) past.push({ ...snapshot, trackSegments: [] });
  }
  while (past.at(-1)?.layout === present.layout) past.pop();
  const future: EditorSnapshot[] = [];
  let previous = present.layout;
  for (const snapshot of history.future) {
    if (snapshot.layout !== previous) future.push({ ...snapshot, trackSegments: [] });
    previous = snapshot.layout;
  }
  return { ...history, present, past, future };
}

export function editEditorLayout(history: EditorHistory, edit: (layout: WarehouseLayout) => WarehouseLayout, finishTrack = false): EditorHistory {
  const layout = edit(history.present.layout);
  if (layout === history.present.layout) return history;
  const trackSegments = finishTrack ? [] : history.present.trackSegments.filter(id => layout.segments.some(segment => segment.id === id));
  let past = history.past;
  let before = history.present;
  if (finishTrack) {
    // Finalizing a drawing creates one object. Undo removes that complete
    // track instead of leaving its preview painted on top of the map.
    past = [...past];
    while (past.at(-1)?.layout === before.layout) past.pop();
    before = { ...before, trackSegments: [] };
  }
  return { ...history, present: { layout, trackSegments }, past: [...past, before], future: [] };
}

export function undoEditor(history: EditorHistory): EditorHistory {
  if (!history.past.length) return history;
  return { ...history, present: history.past.at(-1)!, past: history.past.slice(0, -1), future: [history.present, ...history.future] };
}

export function redoEditor(history: EditorHistory): EditorHistory {
  if (!history.future.length) return history;
  return { ...history, present: history.future[0], past: [...history.past, history.present], future: history.future.slice(1) };
}
