import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { roadPaths } from '../src/components/evaluator/roadPaths';
import type { LabState } from '../src/api/evaluatorLab';

const layouts = JSON.parse(execFileSync('python', ['-c',
  'import json; from omashu.lab_simulation import LAYOUTS,build_layout; print(json.dumps([build_layout(p) for p in LAYOUTS]))'],
{ env: { ...process.env, PYTHONPATH: resolve('backend/python') } }).toString()) as LabState['layout'][];
const embed = (name: string) => `data:image/svg+xml;base64,${readFileSync(`public/assets/evaluator/${name}.svg`).toString('base64')}`;
const shell = embed('warehouse-shell'), rack = embed('rack-stocked');
const report: object[] = [];
const pictures: string[] = [];
for (const [row, layout] of layouts.entries()) {
  const original = JSON.stringify(layout);
  const paths = roadPaths(layout);
  const lines = [...paths.markings.matchAll(/M([\d.-]+) ([\d.-]+)L([\d.-]+) ([\d.-]+)/g)].map(match => {
    const [x1, y1, x2, y2] = match.slice(1).map(Number);
    return y1 === y2 ? { axis: 'x', fixed: y1, start: x1, end: x2 } : { axis: 'y', fixed: x1, start: y1, end: y2 };
  });
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const a = lines[i], b = lines[j];
    if (a.axis === b.axis && Math.abs(a.fixed - b.fixed) < 44 && Math.min(a.end, b.end) > Math.max(a.start, b.start))
      throw new Error(`${layout.id}: duplicate overlapping corridor marking`);
  }
  if (JSON.stringify(layout) !== original) throw new Error(`${layout.id}: routing graph mutated`);
  const nodes = new Map(layout.nodes.map(n => [n.id, n]));
  const before = layout.segments.map(e => { const a = nodes.get(e.from)!, b = nodes.get(e.to)!; return `M${a.x} ${a.y}L${b.x} ${b.y}`; }).join(' ');
  report.push({ layout: layout.id, graphSegments: layout.segments.length, continuousMarkings: lines.length, duplicateParallelMarkings: 0, graphUnchanged: true });
  for (const [column, markings] of [before, paths.markings].entries()) {
    pictures.push(`<g transform="translate(${column * 800} ${row * 625})"><text x="20" y="20" font-family="sans-serif" font-size="18">${layout.id}: ${column ? 'cleaned markings' : 'previous markings'}</text><svg y="25" width="800" height="600" viewBox="0 0 1600 1200"><image href="${shell}" width="1600" height="1200"/><g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${paths.pavement}" stroke="#c9ba6e" stroke-width="50"/><path d="${paths.pavement}" stroke="#8d9689" stroke-width="44"/><path d="${markings}" stroke="#d7d6b5" stroke-width="1.5" stroke-dasharray="10 12"/></g>${layout.racks.map(r => `<image href="${rack}" x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}"/>`).join('')}</svg></g>`);
  }
}
mkdirSync('tmp', { recursive: true });
writeFileSync('tmp/evaluator-road-review.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="3125"><rect width="100%" height="100%" fill="#f5f3e8"/>${pictures.join('')}</svg>`);
writeFileSync('tmp/evaluator-road-checks.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
