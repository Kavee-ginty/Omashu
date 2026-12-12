import { afterEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LabBenchmarks } from '../src/components/evaluator/LabBenchmarks';
import { labBenchmarkWorker, type BenchmarkResult } from '../src/api/evaluatorLab';
import { labWorkload } from '../src/data/evaluatorWorkloads';

function report(): BenchmarkResult {
  const row = { rushStarted: true, storing: { duration: 40, stored: 2, meters: 20, unfinished: 0, outcome: 'complete' }, duration: 30, meters: 12, waitSeconds: 1, picked: 2, loaded: 2, unfinished: 0, outcome: 'complete' };
  return { scope: 'placement', configuration: labWorkload('compact', 'mixed', 'normal'), engineVersion: 'test-engine', simulationVersion: 'test-sim', presetVersion: 4, computeSeconds: 1, summaries: [], runs: [], assumptions: { baseline: 'First available eligible shelf' },
    seasonal: { comparisonKind: 'placement', changedPlacements: 1, pairedPlacements: 2, accessByTheme: [], events: [], orders: ['LAB-01','LAB-02'], runs: [{ ...row, policy: 'Omashu' }, { ...row, policy: 'Simple placement', duration: 35 }] } };
}
const render = (result: BenchmarkResult) => renderToStaticMarkup(createElement(LabBenchmarks, {job: {id: 'test',status: 'complete',progress: 100,result},running: false}));
afterEach(() => vi.unstubAllGlobals());

it('reports storing and pickup separately with baseline first and measured signed difference', () => {
  const html=render(report());
  expect(html).toContain('Does smarter storing make pickup faster?');
  expect(html.indexOf('<th>Simple placement</th>')).toBeLessThan(html.indexOf('<th>Omashu</th>'));
  expect(html).toContain('-5.0 s');
  expect(html).toContain('Packages loaded');
  expect(html).toContain('Simulation · Synthetic data');
  expect(html).toContain('Shelf-depth obstruction and packages moved aside are not modelled.');
});

it('does not report shorter incomplete work as a pickup saving', () => {
  const result=report();result.seasonal!.runs[0]={...result.seasonal!.runs[0],outcome:'timeout',duration:1,unfinished:1,loaded:1};
  const html=render(result);
  expect(html).toContain('Time limit reached');
  expect(html).not.toContain('-34.0 s');
  expect(html).toContain('Not compared');
});

it('keeps legacy seasonal reports identifiable', () => {
  const result=report();delete result.seasonal!.comparisonKind;result.scope='seasonal';
  result.seasonal!.runs[0].policy='Seasonal preparation';result.seasonal!.runs[1].policy='Normal demand';
  const html=render(result);
  expect(html).toContain('Does seasonal preparation help this rush?');
  expect(html).not.toContain('Does smarter storing make pickup faster?');
});

it('requests the new comparison only on the dedicated benchmark endpoint', async () => {
  const fetch=vi.fn().mockResolvedValue({ok:true,json:async()=>({id:'job',status:'queued',progress:0})});vi.stubGlobal('fetch',fetch);
  const initial={stock:[],weights:{}};
  await labBenchmarkWorker.placement({id:'worker',token:'synthetic'},initial,'placement-test');
  const [url,request]=fetch.mock.calls[0];
  expect(url).toBe('/api/lab-benchmarks/sessions/worker/seasonal-comparison');
  expect(JSON.parse(request.body)).toEqual({key:'placement-test',initialState:initial,comparison:'placement'});
});
