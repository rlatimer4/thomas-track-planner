import type { Catalog } from './catalog';
import { dist, type Sample } from './geometry';
import { computeConnectivity, portKey, worldSamples, type PlacedPiece, type PortRef } from './layout';

export interface RunPath {
  points: (Sample & { distance: number; uid: string })[];
  length: number;
  repeatAt?: number;
  end: 'loop' | 'trap' | 'open end' | 'buffer' | 'switch derailment';
}

/** Follow fixed switch settings until reaching an end or repeating a directed entry. */
export function traceRun(
  cat: Catalog,
  pieces: PlacedPiece[],
  start: PortRef,
  branches: ReadonlyMap<string, number>,
  conn = computeConnectivity(cat, pieces),
): RunPath {
  const byId = new Map(pieces.map((p) => [p.uid, p]));
  const seen = new Map<string, number>();
  const points: RunPath['points'] = [];
  let length = 0;
  let entry: PortRef | undefined = start;
  while (entry) {
    const key = portKey(entry);
    const repeatAt = seen.get(key);
    if (repeatAt !== undefined) return { points, length, repeatAt, end: repeatAt === 0 ? 'loop' : 'trap' };
    seen.set(key, length);
    const piece = byId.get(entry.uid)!;
    const t = cat.get(piece.code);
    const from: string = entry.port;
    const exits: string[] = t.routes[from] ?? [];
    const choice = branches.get(piece.uid) ?? 0;
    const to: string | undefined = exits[choice] ?? exits[0];
    if (to && !cat.params.trailingPushThrough && t.routes[to]?.length > 1 && t.routes[to][choice] !== from)
      return { points, length, end: 'switch derailment' };
    const index = t.paths?.findIndex((p) => (p.from === from && p.to === to) || (p.to === from && p.from === to)) ?? -1;
    if (index < 0) return { points, length, end: 'buffer' };
    const samples = worldSamples(cat, piece)[index];
    if (t.paths![index].from !== from) samples.reverse();
    for (const sample of samples) {
      const last = points.at(-1);
      if (last) length += Math.hypot(dist(last, sample), (sample.z - last.z) * cat.params.levelHeight);
      points.push({ ...sample, distance: length, uid: piece.uid });
    }
    if (!to) return { points, length, end: 'buffer' };
    entry = conn.links.get(portKey({ uid: piece.uid, port: to }));
  }
  return { points, length, end: 'open end' };
}

export function positionAt(run: RunPath, distance: number) {
  if (!run.points.length) return;
  if (distance > run.length && run.repeatAt !== undefined && run.length > run.repeatAt)
    distance = run.repeatAt + ((distance - run.repeatAt) % (run.length - run.repeatAt));
  distance = Math.max(0, Math.min(run.length, distance));
  let lo = 0,
    hi = run.points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (run.points[mid].distance <= distance) lo = mid;
    else hi = mid;
  }
  const a = run.points[lo],
    b = run.points[hi];
  const f = (distance - a.distance) / (b.distance - a.distance || 1);
  return {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    z: a.z + (b.z - a.z) * f,
    yaw: Math.atan2(b.y - a.y, b.x - a.x),
    uid: a.uid,
  };
}

/** Sample the swept consist at intervals short enough to catch a side impact. */
export function trafficAt(cat: Catalog, run: RunPath, count: number, travel: number, opposing: boolean, faster: boolean) {
  const width = cat.params.vehicleWidth;
  const length = cat.params.trainLength;
  const samples = Math.max(1, Math.min(100, Math.ceil(length / Math.max(width * 0.6, 10))));
  const trains = Array.from({ length: count }, (_, i) => {
    const reverse = opposing && i % 2 === 1;
    const offset = (i * run.length) / count;
    const speed = faster && i % 2 === 1 ? 1.3 : 1;
    const direction = reverse ? -1 : 1;
    const front = offset + direction * travel * speed;
    const parts = [];
    for (let j = 0; j < samples; j++) {
      let d = front - (direction * j * length) / samples;
      if (run.end === 'loop' && run.length) d = ((d % run.length) + run.length) % run.length;
      else if (d < 0 || (d > run.length && run.repeatAt === undefined)) continue;
      const point = positionAt(run, d);
      if (point) parts.push({ ...point, yaw: point.yaw + (reverse ? Math.PI : 0) });
    }
    return parts;
  });
  for (let i = 0; i < count; i++)
    for (let j = 0; j < i; j++) {
      for (const a of trains[i])
        for (const b of trains[j]) {
          if (Math.abs(a.z - b.z) >= cat.params.clearanceLevels || dist(a, b) >= width) continue;
          const dot = Math.cos(a.yaw - b.yaw);
          const collision = dot < -0.6 ? 'Head-on collision' : dot > 0.6 ? 'Rear-end collision' : 'Crossing collision';
          return { trains, collision };
        }
    }
  return { trains, collision: undefined };
}
