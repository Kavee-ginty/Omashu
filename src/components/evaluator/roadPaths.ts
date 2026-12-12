import type { LabState } from '../../api/evaluatorLab';

interface Line { axis: 'x' | 'y'; fixed: number; start: number; end: number }
const ROAD_SURFACE_WIDTH = 44;
const path = (line: Line) => line.axis === 'x'
  ? `M${line.start} ${line.fixed}L${line.end} ${line.fixed}`
  : `M${line.fixed} ${line.start}L${line.fixed} ${line.end}`;

function joinLines(lines: Line[]): Line[] {
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    const key = `${line.axis}:${line.fixed}`;
    const group = groups.get(key) ?? [];
    group.push({ ...line }); groups.set(key, group);
  }
  return [...groups.values()].flatMap(group => {
    const merged: Line[] = [];
    for (const line of group.sort((a, b) => a.start - b.start || a.end - b.end)) {
      const last = merged.at(-1);
      if (last && line.start <= last.end) last.end = Math.max(last.end, line.end);
      else merged.push(line);
    }
    return merged;
  });
}

/** Paint the full routing pavement, but only one marking per overlapping corridor. */
export function roadPaths(layout: Pick<LabState['layout'], 'nodes' | 'segments'>) {
  const nodes = new Map(layout.nodes.map(node => [node.id, node]));
  const lines: Line[] = [], otherPaths = new Set<string>();
  for (const edge of layout.segments) {
    const a = nodes.get(edge.from), b = nodes.get(edge.to);
    if (!a || !b || (a.x === b.x && a.y === b.y)) continue;
    if (a.y === b.y) lines.push({ axis: 'x', fixed: a.y, start: Math.min(a.x, b.x), end: Math.max(a.x, b.x) });
    else if (a.x === b.x) lines.push({ axis: 'y', fixed: a.x, start: Math.min(a.y, b.y), end: Math.max(a.y, b.y) });
    else {
      const [first, last] = [a, b].sort((p, q) => p.x - q.x || p.y - q.y);
      otherPaths.add(`M${first.x} ${first.y}L${last.x} ${last.y}`);
    }
  }
  const pavementLines = joinLines(lines);
  // Equal-length parallel paths share one centre marking at their midpoint.
  const extentGroups = new Map<string, Line[]>();
  for (const line of pavementLines) {
    const key = `${line.axis}:${line.start}:${line.end}`;
    const group = extentGroups.get(key) ?? [];
    group.push(line); extentGroups.set(key, group);
  }
  const candidates: Line[] = [];
  for (const group of extentGroups.values()) {
    const clusters: Line[][] = [];
    for (const line of group.sort((a, b) => a.fixed - b.fixed)) {
      const cluster = clusters.at(-1);
      if (cluster && line.fixed - cluster.at(-1)!.fixed < ROAD_SURFACE_WIDTH) cluster.push(line);
      else clusters.push([line]);
    }
    for (const cluster of clusters) candidates.push({ ...cluster[0], fixed: (cluster[0].fixed + cluster.at(-1)!.fixed) / 2 });
  }
  // Keep long continuous markings; trim only the duplicate part of shorter spurs.
  const markings: Line[] = [];
  candidates.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.axis.localeCompare(b.axis) || a.fixed - b.fixed || a.start - b.start);
  for (const candidate of candidates) {
    let pieces = [candidate];
    for (const existing of markings) {
      if (existing.axis !== candidate.axis || Math.abs(existing.fixed - candidate.fixed) >= ROAD_SURFACE_WIDTH) continue;
      pieces = pieces.flatMap(piece => {
        if (existing.end <= piece.start || existing.start >= piece.end) return [piece];
        const remainder: Line[] = [];
        if (piece.start < existing.start) remainder.push({ ...piece, end: existing.start });
        if (piece.end > existing.end) remainder.push({ ...piece, start: existing.end });
        return remainder;
      });
    }
    markings.push(...pieces);
  }
  return {
    pavement: [...pavementLines.map(path), ...otherPaths].join(' '),
    markings: [...joinLines(markings).map(path), ...otherPaths].join(' '),
  };
}
