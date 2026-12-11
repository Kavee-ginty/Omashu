import { useEffect, useRef, useState } from 'react';
import type { LabState } from '../../api/evaluatorLab';

export function interpolateMotion(a: LabState, b: LabState, alpha: number): LabState {
  if (alpha >= 1) return b;
  const pose = <T extends { x: number; y: number; heading: number }>(from: T, to: T): T => ({ ...from,
    x: from.x + (to.x - from.x) * alpha, y: from.y + (to.y - from.y) * alpha,
    heading: from.heading + (((to.heading - from.heading + 540) % 360) - 180) * Math.min(1, alpha * 3) });
  return { ...a, tick: a.tick + (b.tick - a.tick) * alpha,
    machine: a.machine && b.machine ? pose(a.machine, b.machine) : a.machine,
    loader: a.loader && b.loader ? pose(a.loader, b.loader) : a.loader,
    vehicles: a.vehicles.map(v => {
    const next = b.vehicles.find(n => n.id === v.id);
    if (!next) return v;
    const angle = ((next.heading - v.heading + 540) % 360) - 180;
    return { ...v, x: v.x + (next.x - v.x) * alpha, y: v.y + (next.y - v.y) * alpha,
      heading: v.heading + angle * Math.min(1, alpha * 3) };
  }) };
}

export function useMotion(source: LabState | null, playing: boolean, speed: number) {
  const [display, setDisplay] = useState(source);
  const base = useRef(source);
  const queue = useRef<LabState[]>([]);
  const elapsed = useRef(0);
  const clock = useRef({ playing, speed, terminal: false }); clock.current = { playing, speed, terminal: source?.phase === 'complete' || source?.phase === 'timeout' };
  const reduced = useRef(false);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => { reduced.current = query.matches; };
    update(); query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!source) { base.current = null; queue.current = []; setDisplay(null); return; }
    if (!base.current || source.tick < base.current.tick || source.lorry === 'parked' || source.phase === 'stopped' || (!clock.current.playing && !source.frames)) {
      base.current = source; queue.current = []; elapsed.current = 0; setDisplay(source); return;
    }
    const last = queue.current.at(-1)?.tick ?? base.current.tick;
    const samples = source.frames?.length ? source.frames.map(f => ({ ...source, ...f, frames: undefined })) : [source];
    queue.current.push(...samples.filter(s => s.tick > last));
  }, [source]);
  useEffect(() => {
    let frame = 0; let previous = performance.now();
    const animate = (now: number) => {
      const delta = Math.min(.1, (now - previous) / 1000); previous = now;
      if ((clock.current.playing || clock.current.terminal) && base.current && queue.current.length) {
        elapsed.current += delta * clock.current.speed;
        while (queue.current.length && elapsed.current >= queue.current[0].tick - base.current.tick) {
          const next = queue.current.shift()!;
          elapsed.current -= Math.max(0, next.tick - base.current.tick); base.current = next;
        }
        const next = queue.current[0];
        setDisplay(next && !reduced.current ? interpolateMotion(base.current, next, elapsed.current / Math.max(.001, next.tick - base.current.tick)) : base.current);
        if (!next) elapsed.current = 0;
      }
      frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, []);
  return display;
}
