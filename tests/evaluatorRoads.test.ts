import { expect, it } from 'vitest';
import { roadPaths } from '../src/components/evaluator/roadPaths';

function floor(lines: number[][]) {
  const nodes = lines.flatMap(([x1, y1, x2, y2], i) => [{ id: `a${i}`, x: x1, y: y1 }, { id: `b${i}`, x: x2, y: y2 }]);
  const segments = lines.map((_, i) => ({ id: `E${i}`, from: `a${i}`, to: `b${i}`, status: 'OPEN' }));
  return { nodes, segments };
}

it('draws reversed and collinear overlapping edges once with continuous dashes', () => {
  const paths = roadPaths(floor([[0, 0, 40, 0], [40, 0, 0, 0], [20, 0, 80, 0], [80, 0, 100, 0]]));
  expect(paths.pavement).toBe('M0 0L100 0');
  expect(paths.markings).toBe(paths.pavement);
});

it('consolidates parallel markings inside one paved corridor without removing pavement', () => {
  const layout = floor([[0, 760, 400, 760], [0, 800, 400, 800]]);
  const original = JSON.stringify(layout);
  const paths = roadPaths(layout);
  expect(paths.pavement).toBe('M0 760L400 760 M0 800L400 800');
  expect(paths.markings).toBe('M0 780L400 780');
  expect(JSON.stringify(layout)).toBe(original);
});

it('trims only the duplicate overlap of a nearby spur and preserves separate aisles', () => {
  const paths = roadPaths(floor([[0, 0, 100, 0], [80, 20, 140, 20], [0, 160, 100, 160]]));
  expect(paths.markings).toContain('M100 20L140 20');
  expect(paths.markings).not.toContain('M80 20');
  expect(paths.markings).toContain('M0 160L100 160');
});
