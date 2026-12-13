import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createDefaultLayout } from '../src/data/defaultWarehouse';
import { FloorWorkerView, type WorkerFeedTask } from '../src/components/FloorWorkerView';
import { WarehousePlan, aisleName, taskRoute } from '../src/components/WarehousePlan';

const layout = createDefaultLayout();
const task: WorkerFeedTask = {
  id: 'TSK-1', kind: 'Putaway', step: 'Started', binId: 'A2-B01', skuName: 'Fabric',
  aisleLabel: 'Aisle 2', zoneLabel: 'Zone A', quantityLabel: '2 rolls', routeSummary: '',
  distanceMeters: 30, etaSeconds: 25,
  pathNodeIds: ['RECEIVING', 'BOT_A1', 'BOT_A2', 'MID_A2', 'BOT_A2', 'BOT_A3'],
};

describe('worker route drawing', () => {
  it('uses supervisor artwork and confirmed stock while retaining worker route guidance', () => {
    const html = renderToStaticMarkup(createElement(FloorWorkerView, {
      layout, tasks: [task],
      stock: [{ skuId: 'SKU-1', binId: 'A1-B01', quantity: 2, confirmed: true }],
      onAdvanceStep: () => {}, onWait: () => {}, onReportBlocked: () => {},
    }));
    expect(html).toContain('data-appearance="evaluator"');
    expect(html).toContain('floor-concrete.svg');
    expect(html.match(/rack-stocked\.svg/g)).toHaveLength(1);
    expect(html).toContain('rack-empty.svg');
    expect(html).toContain('dock-opening.svg');
    const points = taskRoute(layout, task).map(node => `${node.x},${node.y}`).join(' ');
    expect(html).toContain(`class="ops-route-line" points="${points}"`);
    expect(html).toContain('stroke="#d4ff3a"');
    expect(html).toContain('Start at Goods in');
    expect(html).toContain('Destination');
    expect(html).not.toContain('Inspect Aisle');
  });

  it('ends this leg at the selected bin access point', () => {
    expect(taskRoute(layout, task).map(node => node.id)).toEqual(task.pathNodeIds!.slice(0, 4));
  });

  it('withholds directions through the reported aisle even when the layout still lists it as open', () => {
    expect(taskRoute(layout, {...task, avoidedAisleId: 'A1', currentNodeId: 'TOP_A1',
      pathNodeIds: ['TOP_A1', 'MID_A1', 'BOT_A1', 'BOT_A2', 'MID_A2']})).toEqual([]);
    expect(taskRoute(layout, {...task, avoidedAisleId: 'A2'})).toEqual([]);
  });

  it('withholds a disconnected path or a path to a closed segment', () => {
    expect(taskRoute(layout, {...task, pathNodeIds: ['RECEIVING', 'MID_A2']})).toEqual([]);
    const closed = {...layout, segments: layout.segments.map(s => s.aisleId === 'A2'
      ? {...s, status: 'CLOSED' as const} : s)};
    expect(taskRoute(closed, task)).toEqual([]);
  });
});


describe('aisle display names', () => {
  it('numbers legacy generated aisles after existing numbered aisles without changing their references', () => {
    const legacy = {...layout, segments: [...layout.segments,
      {...layout.segments[0], id: 'extra-1', aisleId: 'AISLE_1796838206026'},
      {...layout.segments[0], id: 'extra-2', aisleId: 'AISLE_1796838208881'}]};
    expect(aisleName('A1', legacy)).toBe('Aisle 1');
    expect(aisleName('AISLE_1796838206026', legacy)).toBe('Aisle 7');
    expect(aisleName('AISLE_1796838208881', legacy)).toBe('Aisle 8');
  });
});

it('uses the final return leg instead of replaying earlier visits to a repeated node', () => {
  const returning = {...task, isBatch: true, currentNodeId:'BOT_A1',
    pathNodeIds:['RECEIVING','BOT_A1','MID_A1','BOT_A1','RECEIVING'],
    stops:[{id:'S1',stopIndex:0,skuId:'SKU-1',binId:'A1-B01',quantity:1,status:'CONFIRMED' as const}],
    returnPathNodeIds:['BOT_A1','RECEIVING']};
  expect(taskRoute(layout, returning).map(n=>n.id)).toEqual(['BOT_A1','RECEIVING']);
});


it.each([
 ['RECEIVING','BOT_A1','MID_A1'],
 ['RECEIVING','BOT_A1','BOT_A2','BOT_A3','BOT_A4','BOT_A5','BOT_A6','DISPATCH'],
])('keeps the complete warehouse and its intrinsic aspect ratio for route %j',(...ids)=>{
 const route=ids.map(id=>layout.nodes.find(n=>n.id===id)!);
 const html=renderToStaticMarkup(createElement(WarehousePlan,{layout,route,binId:'A1-B01'}));
 expect(html).toContain(`viewBox="0 0 ${layout.width} ${layout.height}"`);
 expect(html).toContain(`width="${layout.width}" height="${layout.height}"`);
 expect(html).toContain('ops-route-line');
 expect(html).toContain('Warehouse route to');
});
