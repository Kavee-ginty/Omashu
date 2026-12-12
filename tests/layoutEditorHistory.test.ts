import { expect, it } from 'vitest';
import { createDefaultLayout } from '../src/data/defaultWarehouse';
import { addMachineTrack, createLayoutHistory, deleteMachineTrack, editLayout, moveRack } from '../src/modules/layout';
import { editEditorLayout, redoEditor, toEditorHistory, toggleTrackSegment, undoEditor } from '../src/components/layoutEditorHistory';

function fixture() {
  const layout = createDefaultLayout();
  return { layout, history: toEditorHistory(createLayoutHistory(layout), []), a: layout.segments[0].id, b: layout.segments[1].id };
}

it('undoes and redoes each drawing selection, including deselecting a segment', () => {
  const { layout, history, a, b } = fixture();
  const first = toggleTrackSegment(history, a);
  const second = toggleTrackSegment(first, b);
  const removed = toggleTrackSegment(second, a);
  expect(removed.present.trackSegments).toEqual([b]);
  expect(undoEditor(removed).present.trackSegments).toEqual([a, b]);
  expect(undoEditor(undoEditor(second)).present.trackSegments).toEqual([]);
  expect(redoEditor(undoEditor(second)).present.trackSegments).toEqual([a, b]);
  expect(second.present.layout).toBe(layout);
  expect(history.present.trackSegments).toEqual([]);
});

it('undoes a completed machine track as one whole object without leaving its draft drawn', () => {
  const { layout, history, a, b } = fixture();
  const drawing = toggleTrackSegment(toggleTrackSegment(history, a), b);
  const committed = editEditorLayout(drawing, current => addMachineTrack(current, {
    id: 'NEW-TRACK', name: 'New track', segmentIds: drawing.present.trackSegments,
    cycleSeconds: 42, clearanceBufferSeconds: 4,
  }), true);
  expect(committed.present.layout.machines).toHaveLength(layout.machines.length + 1);
  expect(committed.present.trackSegments).toEqual([]);
  const undone = undoEditor(committed);
  expect(undone.present.layout).toBe(layout);
  expect(undone.present.trackSegments).toEqual([]);
  expect(undone.past).toHaveLength(0);
  expect(redoEditor(undone).present).toBe(committed.present);
});

it('keeps track drawing and rack edits in chronological order', () => {
  const { layout, history, a, b } = fixture();
  const drawing = toggleTrackSegment(history, a);
  const moved = editEditorLayout(drawing, current => moveRack(current, current.bins[0].id, 240, 240));
  const nextSegment = toggleTrackSegment(moved, b);
  expect(undoEditor(nextSegment).present).toBe(moved.present);
  const beforeMove = undoEditor(undoEditor(nextSegment));
  expect(beforeMove.present.layout).toBe(layout);
  expect(beforeMove.present.trackSegments).toEqual([a]);
  expect(undoEditor(beforeMove).present.trackSegments).toEqual([]);
});

it('restores a removed track and preserves a failed drawing without changing history', () => {
  const { layout, history, a } = fixture();
  const removed = editEditorLayout(history, current => deleteMachineTrack(current, current.machines[0].id));
  expect(undoEditor(removed).present.layout).toBe(layout);
  const drawing = toggleTrackSegment(history, a);
  const before = JSON.stringify(drawing);
  expect(() => editEditorLayout(drawing, current => addMachineTrack(current, {
    id: 'INVALID', name: 'Invalid track', segmentIds: ['MISSING'], cycleSeconds: 42, clearanceBufferSeconds: 4,
  }), true)).toThrow();
  expect(JSON.stringify(drawing)).toBe(before);
  expect(drawing.present.trackSegments).toEqual([a]);
});

it('drops redo only after a new actual change, and ignores missing segment selections', () => {
  const { history, a, b } = fixture();
  const undone = undoEditor(toggleTrackSegment(history, a));
  expect(undone.future).toHaveLength(1);
  expect(toggleTrackSegment(undone, 'MISSING')).toBe(undone);
  expect(editEditorLayout(undone, layout => layout)).toBe(undone);
  expect(toggleTrackSegment(undone, b).future).toEqual([]);
});

it('preserves an already mounted editor layout and drawing when upgrading its history', () => {
  const { layout, a, b } = fixture();
  const legacy = editLayout(createLayoutHistory(layout), current => moveRack(current, current.bins[0].id, 240, 240));
  const history = toEditorHistory(legacy, [a, b]);
  expect(history.present.layout).toBe(legacy.present);
  expect(undoEditor(history).present.trackSegments).toEqual([a]);
  expect(undoEditor(undoEditor(history)).present.layout).toBe(legacy.present);
  expect(undoEditor(undoEditor(undoEditor(history))).present.layout).toBe(layout);
  expect(toEditorHistory(history, [])).toBe(history);
});
