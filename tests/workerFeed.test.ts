import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FloorWorkerView, type WorkerFeedTask } from '../src/components/FloorWorkerView';

const task = (step: WorkerFeedTask['step']): WorkerFeedTask => ({
  id: 'TSK-TEST', step, kind: 'Pick', skuName: 'Fabric', quantityLabel: '2 rolls',
  zoneLabel: 'Zone A', aisleLabel: 'Aisle 1', binId: 'A1-B01',
  routeSummary: 'Open aisle', distanceMeters: 12, etaSeconds: 10,
});
const render = (tasks: WorkerFeedTask[], page: 'job' | 'queue' | 'history' = 'queue') =>
  renderToStaticMarkup(createElement(FloorWorkerView, {
    tasks, page, onAdvanceStep: () => {}, onWait: () => {}, onReportBlocked: () => {},
    onOpenTask: () => {}, onRefresh: () => {},
  }));

describe('Worker task discovery', () => {
  it.each(['Assigned', 'Started', 'Waiting', 'Arrived', 'Blocked'] as const)(
    'keeps a sole %s task discoverable in Up next', step => {
      const html = render([task(step)]);
      expect(html).toContain('TSK-TEST');
      expect(html).toContain('View task');
      expect(html).toContain('Pick (1)');
    },
  );
  it('keeps completed work in History with no action to start it again', () => {
    expect(render([task('Completed')])).not.toContain('TSK-TEST');
    const history = render([task('Completed')], 'history');
    expect(history).toContain('TSK-TEST');
    expect(history).not.toContain('View task');
  });
  it('names the final pick confirmation after every batch stop is resolved', () => {
    const batch = { ...task('Started'), isBatch: true, stops: [{
      id: 'STOP-1', stopIndex: 0, skuId: 'SKU-1', binId: 'A1-B01', quantity: 2, status: 'CONFIRMED' as const,
    }] };
    expect(render([batch], 'job')).toContain('Complete pick at Goods out');
  });
});
