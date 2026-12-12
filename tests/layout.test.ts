import { describe, expect, it } from 'vitest';
import { createDefaultLayout } from '../src/data/defaultWarehouse';
import {
  addAisle, addMachineTrack, addRack, createDaraz500LayoutPreset, createLayoutHistory, deleteAisle, deleteMachineTrack,
  deleteRack, editLayout, moveRack, moveStation, redoLayout, resizeRack, snapToGrid, toggleAisleStatus,
  undoLayout, validateConnectivity,
} from '../src/modules/layout';

describe('T02 layout editor', () => {
  const layout = createDefaultLayout();

  it('snaps rack and station positions and supports rack edits', () => {
    const rack = { ...layout.bins[0], id: 'NEW', x: 151, y: 201 };
    const added = addRack(layout, rack);
    expect(added.bins.at(-1)).toMatchObject({ x: 144, y: 192 });
    expect(snapToGrid(37)).toBe(48);
    expect(moveRack(added, 'NEW', 181, 222).bins.at(-1)).toMatchObject({ x: 192, y: 216 });
    expect(resizeRack(added, 'NEW', 75).bins.at(-1)?.maxCapacityUnits).toBe(75);
    expect(deleteRack(added, 'NEW').bins).toHaveLength(layout.bins.length);
    expect(moveStation(layout, 'receiving', 97, 409).nodes.find((node) => node.kind === 'receiving'))
      .toMatchObject({ x: 96, y: 408 });
    expect(() => addRack(layout, layout.bins[0])).toThrow('Duplicate');
  });

  it('adds connected aisles and machine tracks with valid references', () => {
    const aisle = { id: 'NEW_AISLE', from: 'BOT_A1', to: 'MID_A1', lengthMeters: 3,
      status: 'OPEN' as const, isSharedCrossing: false };
    const withAisle = addAisle(layout, aisle);
    expect(withAisle.segments.at(-1)?.id).toBe('NEW_AISLE');
    expect(deleteAisle(withAisle, 'NEW_AISLE').segments).toHaveLength(layout.segments.length);
    expect(addMachineTrack(withAisle, { id: 'NEW_MACHINE', name: 'New', segmentIds: ['NEW_AISLE'],
      cycleSeconds: 10, clearanceBufferSeconds: 2 }).machines).toHaveLength(2);
    expect(deleteMachineTrack(layout, 'M1').machines).toHaveLength(0);
    expect(() => deleteAisle(addMachineTrack(withAisle, { id: 'M2', name: 'New',
      segmentIds: ['NEW_AISLE'], cycleSeconds: 10, clearanceBufferSeconds: 2 }), 'NEW_AISLE')).toThrow('machine track');
    expect(() => addAisle(layout, { ...aisle, to: 'MISSING' })).toThrow();
  });

  it('checks receiving to dispatch and inaccessible racks using open segments', () => {
    expect(validateConnectivity(layout)).toEqual({ connected: true, unreachableBinIds: [] });
    const cut = { ...layout, segments: layout.segments.map((segment) =>
      segment.id === 'SEG_BOT_A6_DISP' ? { ...segment, status: 'CLOSED' as const } : segment) };
    expect(validateConnectivity(cut).connected).toBe(false);
    const isolated = toggleAisleStatus(layout, 'A1', 'CLOSED');
    expect(validateConnectivity(isolated).unreachableBinIds).toContain('A1-B01');
  });

  it('undoes and redoes edits and clears redo after a new edit', () => {
    const initial = createLayoutHistory(layout);
    const changed = editLayout(initial, (current) => moveRack(current, layout.bins[0].id, 240, 240));
    expect(undoLayout(changed).present).toBe(layout);
    expect(redoLayout(undoLayout(changed)).present).toBe(changed.present);
    expect(editLayout(undoLayout(changed), (current) => resizeRack(current, layout.bins[0].id, 50)).future).toEqual([]);
  });

  it('builds a connected Daraz 500-package preset with >= 7200 capacity and XXL bins', () => {
    const envelopeRank = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL'] as const;
    const preset = createDaraz500LayoutPreset(layout);
    expect(preset.bins.length).toBeGreaterThanOrEqual(48);
    const totalCapacity = preset.bins.reduce((sum, bin) => sum + bin.maxCapacityUnits, 0);
    expect(totalCapacity).toBeGreaterThanOrEqual(7200);
    expect(preset.bins.some((bin) => bin.maxEnvelope === 'XXL')).toBe(true);
    expect(validateConnectivity(preset).connected).toBe(true);

    const baseById = new Map(layout.bins.map((bin) => [bin.id, bin]));
    for (const presetBin of preset.bins) {
      const baseBin = baseById.get(presetBin.id);
      if (baseBin) {
        expect(envelopeRank.indexOf(presetBin.maxEnvelope)).toBeGreaterThanOrEqual(
          envelopeRank.indexOf(baseBin.maxEnvelope),
        );
        expect(presetBin.maxCapacityUnits).toBeGreaterThanOrEqual(baseBin.maxCapacityUnits);
      }
    }
  });
});
