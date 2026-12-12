import type { LabState, LabVehicle } from '../../api/evaluatorLab';
import emptySvg from '../../../public/assets/evaluator/forklift-empty.svg?raw';
import loadedSvg from '../../../public/assets/evaluator/forklift-loaded.svg?raw';

const ASSET = '/assets/evaluator/';
// Reuse the approved artwork, hiding its embedded driver only while dismounted.
const bodies = [emptySvg, loadedSvg].map(svg => svg.replace(/<g id="forklift_(?:empty|loaded)_driver"/, '<g visibility="hidden" id="dismounted-driver"'));

export function cartWorkerPose(v: LabVehicle, tick: number, layout: LabState['layout']) {
  const job = v.cartHandling;
  if (!job && !v.workerStanding) return null;
  const angle = v.heading * Math.PI / 180;
  const world = (x: number, y: number): [number, number] => [v.x + x * Math.cos(angle) - y * Math.sin(angle), v.y + x * Math.sin(angle) + y * Math.cos(angle)];
  const seat = world(0, -22), side = world(36, -18), forks = world(0, -46);
  if (!job) return { x: side[0], y: side[1], heading: v.heading, carrying: false, progress: 0,
    kind: 'idle' as const, floor: side, drop: side, floorParcel: false, placedParcel: false };
  const progress = Math.max(0, Math.min(1, (tick - job.startedAt) / Math.max(1, job.duration)));
  if (job.kind === 'board') return { x: side[0] + (seat[0] - side[0]) * progress,
    y: side[1] + (seat[1] - side[1]) * progress, heading: v.heading, carrying: false, progress,
    kind: job.kind, floor: side, drop: side, floorParcel: false, placedParcel: false };
  const bin = layout.bins.find(b => b.id === job.binId);
  const rack = layout.racks.find(r => r.id === bin?.rackId);
  const floor = world(42, -44);
  const shelf: [number, number] = rack ? [rack.x - 14, Math.max(rack.y + 20, Math.min(rack.y + rack.height - 20, v.y))] : floor;
  const pickup = job.kind === 'load' ? floor : job.kind === 'pick' ? shelf : forks;
  const drop = job.kind === 'putaway' ? shelf : job.kind === 'unload' ? floor : forks;
  const points = [job.dismount === false ? side : seat, side, pickup, drop, side, side];
  const times = [0, .15, .3, .65, .85, 1];
  const index = Math.min(4, times.findIndex((t, i) => i > 0 && progress <= t) - 1);
  const segment = Math.max(0, index);
  const amount = (progress - times[segment]) / (times[segment + 1] - times[segment]);
  const a = points[segment], b = points[segment + 1];
  return { x: a[0] + (b[0] - a[0]) * amount, y: a[1] + (b[1] - a[1]) * amount,
    heading: Math.atan2(b[0] - a[0], a[1] - b[1]) * 180 / Math.PI,
    carrying: progress >= .3 && progress < .65, progress, kind: job.kind,
    floor, drop, floorParcel: job.kind === 'load' && progress < .3, placedParcel: progress >= .65 };
}

export function ForkliftSprite({ loaded, dismounted }: { loaded: boolean; dismounted: boolean }) {
  return dismounted
    ? <svg x={-23} y={-56} width={46} height={68} viewBox="0 0 105 155" pointerEvents="none"
      dangerouslySetInnerHTML={{ __html: bodies[loaded ? 1 : 0].replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '') }} />
    : <image href={`${ASSET}forklift-${loaded ? 'loaded' : 'empty'}.svg`} x={-23} y={-56} width={46} height={68} pointerEvents="none" />;
}

export function CartWorker({ worker }: { worker: NonNullable<ReturnType<typeof cartWorkerPose>> }) {
  return <g pointerEvents="none" aria-label={`Cart driver ${worker.kind === 'idle' ? 'waiting beside cart' : worker.kind === 'board' ? 'boarding cart' : worker.kind === 'load' ? 'loading parcels' : worker.kind === 'putaway' ? 'unloading at rack' : worker.kind === 'pick' ? 'collecting at rack' : 'unloading at conveyor'}`}>
    {worker.floorParcel && <image href={`${ASSET}carton-medium.svg`} x={worker.floor[0] - 12} y={worker.floor[1] - 11} width={24} height={22} />}
    {worker.placedParcel && <image href={`${ASSET}carton-medium.svg`} x={worker.drop[0] - 12} y={worker.drop[1] - 11} width={24} height={22} />}
    <g transform={`translate(${worker.x} ${worker.y}) rotate(${worker.heading})`}>
      <ellipse cx={0} cy={6} rx={13} ry={8} fill="#26352c" opacity=".2" />
      <image href={`${ASSET}worker-confirming.svg`} x={-16} y={-17} width={32} height={32} />
      {worker.carrying && <image href={`${ASSET}carton-medium.svg`} x={-12} y={-28} width={24} height={22} />}
    </g>
  </g>;
}
