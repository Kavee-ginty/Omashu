import { describe, expect, it } from 'vitest';
import { createDefaultLayout } from '../src/data/defaultWarehouse';
import { GRID_SIZE, moveLayoutNode, validateConnectivity } from '../src/modules/layout';
import { createLayoutDrag, previewLayoutDrag, updateLayoutDrag } from '../src/components/layoutEditorInteractions';
import { editEditorLayout, toEditorHistory, undoEditor, redoEditor } from '../src/components/layoutEditorHistory';
import { createLayoutHistory } from '../src/modules/layout';
import { configureShelves, physicalRackId } from '../src/modules/layout/shelves';

describe('direct layout editing', () => {
  it('moves a junction while retaining connections, closures and machine references', () => {
    const layout = createDefaultLayout();
    const node = layout.nodes.find(n => n.id === 'BOT_A1')!;
    const segment = layout.segments.find(s => s.from === node.id || s.to === node.id)!;
    const other = layout.nodes.find(n => n.id === (segment.from === node.id ? segment.to : segment.from))!;
    const moved = moveLayoutNode(layout, node.id, node.x + 24, node.y - 24);
    const next = moved.nodes.find(n => n.id === node.id)!;
    expect(next.x % GRID_SIZE).toBe(0);
    expect(next.y % GRID_SIZE).toBe(0);
    expect(moved.segments.map(s => [s.id, s.from, s.to, s.status])).toEqual(layout.segments.map(s => [s.id, s.from, s.to, s.status]));
    expect(moved.machines).toEqual(layout.machines);
    expect(moved.segments.find(s => s.id === segment.id)!.lengthMeters).toBeCloseTo(
      segment.lengthMeters * Math.hypot(next.x - other.x, next.y - other.y) / Math.hypot(node.x - other.x, node.y - other.y), 6);
    expect(validateConnectivity(moved)).toEqual(validateConnectivity(layout));
    expect(layout.nodes.find(n => n.id === node.id)).toBe(node);
  });

  it('moves shelves attached to an access point together without changing shelf identity or capacity', () => {
    const layout = createDefaultLayout();
    const source = layout.nodes.find(n => n.kind === 'rack_access')!;
    const moved = moveLayoutNode(layout, source.id, source.x + 24, source.y);
    const target = moved.nodes.find(n => n.id === source.id)!;
    for (const bin of layout.bins) {
      const next = moved.bins.find(b => b.id === bin.id)!;
      expect(next).toEqual(bin.accessNodeId === source.id ? { ...bin, x: bin.x + target.x - source.x, y: bin.y + target.y - source.y } : bin);
    }
  });

  it('rejects overlaps, out-of-bounds and non-finite moves before changing the graph', () => {
    const layout = createDefaultLayout();
    const other = { ...layout.nodes[1], x: 240, y: 240 };
    const fixture = { ...layout, nodes: layout.nodes.map(n => n.id === other.id ? other : n) };
    expect(() => moveLayoutNode(fixture, layout.nodes[0].id, 240, 240)).toThrow('overlap');
    expect(() => moveLayoutNode(layout, 'MISSING', 24, 24)).toThrow('missing');
    expect(() => moveLayoutNode(layout, layout.nodes[0].id, -50, 24)).toThrow('outside');
    expect(() => moveLayoutNode(layout, layout.nodes[0].id, NaN, 24)).toThrow('finite');
    expect(() => moveLayoutNode(layout, 'MID_A1', 144, 0)).toThrow('rack');
  });

  it('keeps a click still, previews a captured drag and commits the whole movement as one undo step', () => {
    const layout = createDefaultLayout();
    const drag = createLayoutDrag('node', 'BOT_A1', { x: 140, y: 380 }, { x: 200, y: 400 }, 7);
    const click = updateLayoutDrag(drag, { x: 141, y: 381 }, { x: 203, y: 403 });
    expect(click.moved).toBe(false);
    expect(previewLayoutDrag(layout, click)).toBe(layout);
    const moved = updateLayoutDrag(drag, { x: 164, y: 356 }, { x: 224, y: 376 });
    const preview = previewLayoutDrag(layout, moved);
    expect(preview.nodes.find(n => n.id === 'BOT_A1')).toMatchObject({ x: 168, y: 360 });
    const history = editEditorLayout(toEditorHistory(createLayoutHistory(layout), []), () => preview);
    expect(history.past).toHaveLength(1);
    expect(undoEditor(history).present.layout).toBe(layout);
    expect(redoEditor(undoEditor(history)).present.layout).toBe(preview);
    // Cancel uses the untouched base rather than the derived preview.
    expect(layout.nodes.find(n => n.id === 'BOT_A1')).toMatchObject({ x: 140, y: 380 });
  });

  it('preserves a rack grab offset and moves every shelf in its physical rack', () => {
    const layout = createDefaultLayout();
    const bin = layout.bins[0];
    const drag = createLayoutDrag('rack', bin.id, { x: bin.x + 10, y: bin.y + 10 }, { x: 20, y: 20 }, 1);
    const moved = updateLayoutDrag(drag, { x: bin.x + 58, y: bin.y + 34 }, { x: 68, y: 44 });
    const preview = previewLayoutDrag(layout, moved);
    expect(preview.bins.find(b => b.id === bin.id)).toMatchObject({ x: 216, y: 192 });
    expect(layout.bins[0]).toBe(bin);
  });

  it('does not jump a legacy offset rack backwards when dragging right', () => {
    const layout = createDefaultLayout();
    const bin = layout.bins[0];
    const drag = createLayoutDrag('rack', bin.id, { x: 170, y: bin.y }, { x: 100, y: 100 }, 1);
    const preview = previewLayoutDrag(layout, updateLayoutDrag(drag, { x: 194, y: bin.y }, { x: 124, y: 100 }));
    expect(preview.bins.find(b => b.id === bin.id)!.x).toBe(192);
    const left = previewLayoutDrag(layout, updateLayoutDrag(drag, { x: 122, y: bin.y }, { x: 52, y: 100 }));
    expect(left.bins.find(b => b.id === bin.id)!.x).toBe(120);
  });

  it('allocates a free rack number in the destination aisle while retaining shelf IDs', () => {
    const base = createDefaultLayout();
    const layout = base.bins.reduce((next, bin) => configureShelves(next, bin.id, 3), base);
    const source = layout.bins[0];
    const drag = createLayoutDrag('rack', source.id, { x: 170, y: 175 }, { x: 100, y: 100 }, 1);
    const next = previewLayoutDrag(layout, updateLayoutDrag(drag, { x: 280, y: 175 }, { x: 210, y: 100 }));
    const shelves = next.bins.filter(bin => physicalRackId(bin) === physicalRackId(source));
    expect(shelves).toHaveLength(3);
    expect(shelves.every(bin => bin.aisleId === 'A2' && bin.rackNumber === 4)).toBe(true);
    expect(shelves.map(bin => [bin.id, bin.shelfNumber, bin.maxCapacityUnits])).toEqual(
      layout.bins.filter(bin => physicalRackId(bin) === physicalRackId(source)).map(bin => [bin.id, bin.shelfNumber, bin.maxCapacityUnits]));
  });
});
