import { expect, it } from 'vitest';
import { primaryLabAction } from '../src/components/evaluator/labPlayback';

it('starts another storing delivery after completion instead of invoking pickup', () => {
  const completed = {phase: 'complete', lorry: 'empty'};
  expect(primaryLabAction('storing', completed)).toBe('delivery');
  expect(primaryLabAction('pickup', completed)).toBe('pick');
});

it('uses the selected procedure for an initial or stopped warehouse', () => {
  for (const state of [{phase: 'delivery',lorry: 'parked'}, {phase: 'stopped',lorry: 'empty'}]) {
    expect(primaryLabAction('storing', state)).toBe('delivery');
    expect(primaryLabAction('pickup', state)).toBe('pick');
  }
});

it('pauses or resumes active storing and explicit pickup previews without starting a new run', () => {
  for (const mode of ['storing', 'pickup'] as const) {
    expect(primaryLabAction(mode, {phase: 'delivery',lorry: 'unloading'})).toBe('toggle');
    expect(primaryLabAction(mode, {phase: 'picking',lorry: 'empty'})).toBe('toggle');
  }
});
