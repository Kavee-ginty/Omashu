import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { BlockControls } from '../src/components/evaluator/BlockControls';
import { toggleBlockedAisle, normaliseLabConditions, labWorkload, type LabConditions } from '../src/data/evaluatorWorkloads';

it('allows four selected aisles, rejects a fifth and frees a slot when one is removed', () => {
  let conditions: LabConditions = { blockedAisle: false, blockedAisles: [], machineCrossing: false, christmasNextWeek: false };
  for (const id of ['A1','A3','A7','A10']) conditions = toggleBlockedAisle(conditions,id);
  expect(conditions.blockedAisles).toEqual(['A1','A3','A7','A10']);
  expect(toggleBlockedAisle(conditions,'A5')).toBe(conditions);
  conditions=toggleBlockedAisle(conditions,'A3');
  expect(toggleBlockedAisle(conditions,'A5').blockedAisles).toEqual(['A1','A7','A10','A5']);
});

it('retains the exact blockage selection across seeded benchmark inputs', () => {
  const conditions={blockedAisle:true,blockedAisles:['A2','A4','A9'],machineCrossing:true,christmasNextWeek:false};
  const workload=labWorkload('compact','mixed','aisle_closure_crossing',42,conditions);
  expect(workload.conditions).toEqual(conditions);
  expect(labWorkload('compact','mixed','aisle_closure_crossing',43,conditions).conditions).toEqual(conditions);
});

it('normalises old profiles once instead of repeatedly reconfiguring a restored session', () => {
  const legacy=normaliseLabConditions(undefined,'aisle_closure_crossing');
  expect(legacy.blockedAisles).toEqual(['A1']);
  expect(legacy.machineCrossing).toBe(true);
  expect(normaliseLabConditions(legacy,'aisle_closure_crossing')).toEqual(legacy);
  expect(toggleBlockedAisle({blockedAisle:true,machineCrossing:false,christmasNextWeek:false},'A1').blockedAisles).toEqual([]);
});

it('labels sites and disables only unselected options at the limit', () => {
  const sites=Array.from({length:10},(_,i)=>({id:`A${i+1}`,label:`Aisle ${i+1}`,location:'North',segmentId:`E${i}`,segmentIds:[`E${i}`],barrierWidth:70,x:0,y:0}));
  const html=renderToStaticMarkup(createElement(BlockControls,{sites,selected:['A1','A2','A3','A10'],disabled:false,onToggle:()=>{}}));
  expect(html).toContain('Block A10');
  expect(html).toContain('<span>A1</span>');
  expect(html).toContain('<span>A10</span>');
  expect(html).not.toContain('North');
  expect(html).not.toContain('Aisle 1');
  expect(html.match(/disabled=""/g)?.length).toBe(6);
  expect(html.match(/checked=""/g)?.length).toBe(4);
  expect(html).toContain('4/4');
});


it('keeps the selected cart count in simulation and paired benchmark workloads', () => {
  const workload=labWorkload('compact','mixed','normal',42,undefined,2);
  expect(workload.cartCount).toBe(2);
  expect(labWorkload('compact','mixed','normal',101,workload.conditions,workload.cartCount).cartCount).toBe(2);
  expect(labWorkload('compact','mixed','normal').cartCount).toBe(3);
});
