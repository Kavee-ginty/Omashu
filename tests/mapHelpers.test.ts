import { describe, expect, it } from 'vitest';
import { createDefaultLayout, createSyntheticSKUs } from '../src/data/defaultWarehouse';
import { createLayoutHistory, deleteAisle, editLayout, redoLayout, toggleAisleStatus, undoLayout } from '../src/modules/layout';
import { performSignOut } from '../src/api/liveWarehouse';
import {
  buildMachineMarkers,
  buildPickOrderPayload,
  buildWorkerMarkers,
  finishRackDrag,
  formatPseudonymousWorkers,
  getPickBinOptions,
  resolveNearestRackPlacement,
  updateRackProperties,
  validatePickOrderRelease,
} from '../src/components/mapHelpers';

describe('T07 supervisor map helpers', () => {
  const layout = createDefaultLayout();

  it('snaps dropped racks and resolves nearest aisle access node even after A1 removal', () => {
    const z3Rack = resolveNearestRackPlacement(layout, 686, 238);
    expect(z3Rack).toMatchObject({ x: 696, y: 240, zoneId: 'Z3', aisleId: 'A6', accessNodeId: 'MID_A6' });

    const withoutA1 = layout.segments
      .filter((seg) => seg.aisleId === 'A1')
      .reduce((acc, seg) => deleteAisle(acc, seg.id), layout);
    const fallbackRack = resolveNearestRackPlacement(withoutA1, 140, 240);
    expect(fallbackRack.aisleId).not.toBe('A1');
    expect(
      withoutA1.segments.some(
        (s) =>
          s.aisleId === fallbackRack.aisleId &&
          (s.from === fallbackRack.accessNodeId || s.to === fallbackRack.accessNodeId),
      ),
    ).toBe(true);

    const noAisles = { ...layout, segments: layout.segments.filter((s) => !s.aisleId) };
    expect(() => resolveNearestRackPlacement(noAisles, 240, 240)).toThrow('aisle');
  });

  it('computes pick bin options subtracting active outbound stock and flags closed aisles', () => {
    const skus = createSyntheticSKUs(5, 42);
    const stock = [{ skuId: skus[0].id, binId: 'A1-B01', quantity: 10, confirmed: true }];
    const activeTasks = [{ id: 'TSK-1', skuId: skus[0].id, fromBinId: 'A1-B01', quantity: 4, status: 'assigned' }];
    const closedLayout = toggleAisleStatus(layout, 'A1', 'CLOSED');

    const options = getPickBinOptions(skus, stock, closedLayout, activeTasks, skus[0].id);
    expect(options).toEqual([
      { binId: 'A1-B01', aisleId: 'A1', zoneId: 'Z1', availableQuantity: 6, aisleClosed: true },
    ]);
  });

  it('blocks pick release for unavailable workers, oversubscribed stock, closed aisles, or restricted bins', () => {
    const stock = [{ skuId: 'SKU-001', binId: 'A1-B01', quantity: 8, confirmed: true }];
    const activeTasks = [{ id: 'TSK-1', skuId: 'SKU-001', fromBinId: 'A1-B01', quantity: 3, status: 'started' }];

    expect(
      validatePickOrderRelease(
        { skuId: 'SKU-001', fromBinId: 'A1-B01', quantity: 2, assignedTo: 'w1' },
        layout,
        stock,
        activeTasks,
        ['w1'],
      ),
    ).toEqual({ ok: false, error: 'Selected worker is marked unavailable.' });

    expect(
      validatePickOrderRelease(
        { skuId: 'SKU-001', fromBinId: 'A1-B01', quantity: 6, assignedTo: 'w2' },
        layout,
        stock,
        activeTasks,
        ['w1'],
      ),
    ).toEqual({ ok: false, error: 'Only 5 unreserved unit(s) available in Bin A1-B01.' });

    const closedLayout = toggleAisleStatus(layout, 'A1', 'CLOSED');
    expect(
      validatePickOrderRelease(
        { skuId: 'SKU-001', fromBinId: 'A1-B01', quantity: 2, assignedTo: 'w2' },
        closedLayout,
        stock,
        activeTasks,
        ['w1'],
      ),
    ).toEqual({ ok: false, error: 'Aisle A1 is closed. Reopen it before releasing a pick order.' });

    const restrictedLayout = {
      ...layout,
      bins: layout.bins.map((b) => (b.id === 'A1-B01' ? { ...b, status: 'RESTRICTED' as const } : b)),
    };
    expect(
      validatePickOrderRelease(
        { skuId: 'SKU-001', fromBinId: 'A1-B01', quantity: 2, assignedTo: 'w2' },
        restrictedLayout,
        stock,
        activeTasks,
        ['w1'],
      ),
    ).toEqual({ ok: false, error: 'Bin A1-B01 is restricted.' });

    expect(
      validatePickOrderRelease(
        { skuId: 'SKU-001', fromBinId: 'A1-B01', quantity: 5, assignedTo: 'w2' },
        layout,
        stock,
        activeTasks,
        ['w1'],
      ),
    ).toEqual({ ok: true });
  });

  it('formats pseudonymous worker labels and builds worker and machine map markers', () => {
    const workers = formatPseudonymousWorkers([{ id: 'w-b' }, { id: 'w-a' }]);
    expect(workers).toEqual([
      { id: 'w-a', label: 'Worker 1' },
      { id: 'w-b', label: 'Worker 2' },
    ]);

    const markers = buildWorkerMarkers(
      layout,
      workers,
      [{ id: 'TSK-9', skuId: 'SKU-001', fromBinId: 'A3-B02', quantity: 2, assignedTo: workers[0].id, status: 'started' }],
      [workers[1].id],
    );
    expect(markers[0]).toMatchObject({ id: workers[0].id, status: 'available', activeTaskId: 'TSK-9' });
    expect(markers[1]).toMatchObject({ id: workers[1].id, status: 'unavailable' });
    expect(buildMachineMarkers(layout)).toHaveLength(1);
  });

  it('updates rack properties cleanly through layout undo/redo history', () => {
    const initial = createLayoutHistory(layout);
    const resized = editLayout(initial, (cur) =>
      updateRackProperties(cur, 'A1-B01', { maxCapacityUnits: 160, zoneId: 'Z2', maxEnvelope: 'XL' }),
    );
    expect(resized.present.bins.find((b) => b.id === 'A1-B01')).toMatchObject({
      maxCapacityUnits: 160,
      zoneId: 'Z2',
      maxEnvelope: 'XL',
    });
    expect(undoLayout(resized).present.bins.find((b) => b.id === 'A1-B01')?.maxCapacityUnits).toBe(120);
    expect(redoLayout(undoLayout(resized)).present.bins.find((b) => b.id === 'A1-B01')?.maxCapacityUnits).toBe(160);
    expect(() => updateRackProperties(layout, 'MISSING', { maxEnvelope: 'S' })).toThrow('Rack is missing.');
  });

  it('normalizes POST /api/tasks pick payload and strips blank orderRef', () => {
    expect(
      buildPickOrderPayload({
        skuId: 'SKU-001',
        fromBinId: 'A1-B01',
        quantity: 3,
        assignedTo: 'w1',
        orderRef: '  ',
      }),
    ).toEqual({
      kind: 'pick',
      skuId: 'SKU-001',
      fromBinId: 'A1-B01',
      quantity: 3,
      assignedTo: 'w1',
    });

    expect(
      buildPickOrderPayload({
        skuId: 'SKU-001',
        fromBinId: 'A1-B01',
        quantity: 3,
        assignedTo: 'w1',
        orderRef: ' ORD-77 ',
      }),
    ).toEqual({
      kind: 'pick',
      skuId: 'SKU-001',
      fromBinId: 'A1-B01',
      quantity: 3,
      assignedTo: 'w1',
      orderRef: 'ORD-77',
    });
  });

  it('clears warehouse state in performSignOut even when remote logout rejects', async () => {
    let cleared = false;
    await expect(
      performSignOut(
        async () => {
          throw new Error('401 Unauthorized');
        },
        () => {
          cleared = true;
        },
      ),
    ).resolves.toBeUndefined();
    expect(cleared).toBe(true);
  });

  it('commits rack drag only when moved over threshold and cancels on pointer leave', () => {
    expect(finishRackDrag({ binId: 'A1-B01', x: 100, y: 100 }, { x: 130, y: 100 })).toBe('A1-B01');
    expect(finishRackDrag({ binId: 'A1-B01', x: 100, y: 100 }, { x: 102, y: 102 })).toBeNull();
    expect(finishRackDrag({ binId: 'A1-B01', x: 100, y: 100 }, null)).toBeNull();
    expect(finishRackDrag(null, { x: 130, y: 100 })).toBeNull();
  });
});
