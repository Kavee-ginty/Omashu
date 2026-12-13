import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ReceivingDecision } from '../src/components/ReceivingDecision';
import type { ConveyorScanResult } from '../src/api/inventory';
import type { PlacementScore } from '../src/types';

const candidate = (binId: string, score: number): PlacementScore => ({
  binId, zoneId: 'Z3', score, exploredRandomly: false,
  components: { w: .5, demandDistancePenalty: .036, pressurePenalty: .2, relocationPenalty: 0, shelfHandlingPenalty: .005 },
  trace: {ruleChecksPassed:['BIN_OPEN','FIT_S_IN_M','BIN_CAPACITY','SHELF_HANDLING_ALLOWED','DISPATCH_REACHABLE'], ruleChecksFailed:[],
    reason:`Sample package spread to eligible Lane Z3. Selected trace for ${binId}; forecast demand 0.370. Demand 0.250 -> 0.370 using matching upcoming events.`,timestampSec:0},
});
const directive: ConveyorScanResult = {
  targetBinId:'CHOSEN', zoneId:'Z3',
  item:{id:'ITEM',skuId:'TEST',skuName:'Test product',quantity:5,targetBinId:'CHOSEN',scannedAt:'2026-12-13T00:00:00Z'},
  cart:{id:'CART',manifestId:'MAN',zoneId:'Z3',cartNumber:1,status:'FILLING',totalUnits:5,items:[]},
  rankedTop3:[candidate('OTHER-A',.3),candidate('CHOSEN',.259),candidate('OTHER-B',.2)],
  productEventTags:{tags:['christmas'],source:'llm',baseDemand:.25,adjustedDemand:.37},
};
const render = (value = directive) => renderToStaticMarkup(createElement(ReceivingDecision, {directive:value,location:id=>`Shelf ${id}`}));

it('explains the assigned target even when it is not the first returned candidate', () => {
  const html=render();
  expect(html).toContain('Shelf CHOSEN');
  expect(html).toContain('Selected trace for CHOSEN');
  expect(html).not.toContain('Selected trace for OTHER-A');
  expect(html).not.toContain('Highest score among');
  expect(html).toContain('Other shelf options (2)');
  const alternatives=html.slice(html.indexOf('ops-decision-alternatives'));
  expect(alternatives).toContain('Shelf OTHER-A');
  expect(alternatives).toContain('Shelf OTHER-B');
  expect(alternatives).not.toContain('Shelf CHOSEN');
  expect(html).not.toMatch(/<details[^>]*\bopen(?:[ >])/);
  expect(html).toContain('forecast demand 0.370.');
  expect(html).toContain('Product size fits');
  expect(html).toContain('Sample scan:');
  expect(html).toContain('Upcoming events increased expected demand');
});

it('does not substitute an alternative trace when the assigned target has no detailed ranking', () => {
  const html=render({...directive,targetBinId:'UNLISTED'});
  expect(html).toContain('Shelf UNLISTED');
  expect(html).toContain('No detailed ranking was returned');
  expect(html).not.toContain('Product size fits');
  expect(html).not.toContain('Decision details');
});

it('does not claim demand increased when AI tags are unavailable or demand stayed level', () => {
  const unavailable=render({...directive,productEventTags:null});
  expect(unavailable).toContain('AI tags were unavailable');
  expect(unavailable).not.toContain('Upcoming events increased');
  const unchanged=render({...directive,productEventTags:{tags:['christmas'],source:'llm',baseDemand:.25,adjustedDemand:.25}});
  expect(unchanged).not.toContain('Upcoming events increased');
});

it('typesets the assigned shelf values without presenting rounded substitutions as exact', () => {
  const html=render();
  expect(html).toContain('http://www.w3.org/1998/Math/MathML');
  expect(html).toContain('<msub><mi>c</mi><mi>d</mi></msub>');
  expect(html).toContain('approximately 0.500 minus 0.036 minus 0.200 minus 0.000 minus 0.005, approximately 0.259.');
  expect(html).toContain('<mo>≈</mo>');
  expect(html).toContain('<mn>0.259</mn>');
  expect(html).not.toContain('<mn>0.300</mn>');
  expect(html).not.toMatch(/<details[^>]*\bopen(?:[ >])/);
});
