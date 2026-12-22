import { expect, it } from 'vitest';
import { alignLocked, Catalog, placeChain, step, startPose, positionAt, traceRun, generateLayouts, rotateLayout } from './index';
const cat = new Catalog();
const circle = placeChain(cat, startPose(), Array(6).fill(step('C'))).pieces;
it('returns to the start at constant circuit distance', () => {
  const run = traceRun(cat, circle, { uid: circle[0].uid, port: 'a' }, new Map());
  expect(run.end).toBe('loop');
  expect(run.length).toBeCloseTo(400 * Math.PI, 0);
  expect(positionAt(run, run.length + 100)?.x).toBeCloseTo(positionAt(run, 100)!.x);
  expect(traceRun(cat, circle.slice(0, 4), { uid: circle[0].uid, port: 'a' }, new Map()).end).toBe('open end');
});
it('preserves locked poses exactly, or refuses a mismatch', () => {
  const fixed = rotateLayout(circle.slice(0, 2), 30);
  expect(alignLocked(circle, fixed)?.slice(0, 2)).toEqual(fixed);
  expect(alignLocked(circle, [{ ...fixed[0], code: 'S1' }])).toBeUndefined();
});
it('filters circuit length, required codes, reach and locks in the search', () => {
  const options = { owned: { C: 6, S1: 4 }, timeBudgetMs: 500, seed: 7, locked: circle.slice(0, 1), required: ['C'], minRun: 1100 };
  const results = generateLayouts(cat, options);
  expect(results.length).toBeGreaterThan(0);
  for (const result of results) expect(result.pieces).toContainEqual(circle[0]);
  expect(generateLayouts(cat, { ...options, maxReach: 5 })).toHaveLength(0);
  expect(generateLayouts(cat, { ...options, required: ['BKT'] })).toHaveLength(0);
  expect(generateLayouts(cat, { ...options, minRun: 50000 })).toHaveLength(0);
});
import { trafficAt } from './running';
it('detects opposing and catching trains separately', () => {
  const run = traceRun(cat, circle, { uid: circle[0].uid, port: 'a' }, new Map());
  expect(trafficAt(cat, run, 2, 0, false, false).collision).toBeUndefined();
  expect(trafficAt(cat, run, 2, run.length / 4, true, false).collision).toBe('Head-on collision');
  expect(trafficAt(cat, run, 2, run.length / 0.6, false, true).collision).toBe('Rear-end collision');
});
it('respects facing and trailing switch settings', () => {
  const point = { uid: 's', code: 'TR', x: 0, y: 0, z: 0, rot: 0 };
  const start = { uid: 's', port: 'a' };
  const straight = traceRun(cat, [point], start, new Map());
  const turn = traceRun(cat, [point], start, new Map([['s', 1]]));
  expect(straight.points.at(-1)!.y).toBeCloseTo(0);
  expect(turn.points.at(-1)!.y).toBeGreaterThan(0);
  const strict = new Catalog({ ...cat.params, trailingPushThrough: 0 });
  expect(traceRun(strict, [point], { uid: 's', port: 'c' }, new Map()).end).toBe('switch derailment');
  expect(traceRun(strict, [point], { uid: 's', port: 'c' }, new Map([['s', 1]])).end).toBe('open end');
});

it('can select every exit of a three-way bucket lid', () => {
  const lid = { uid: 'lid', code: 'XB', x: 0, y: 0, z: 0, rot: 0 };
  const ends = [0, 1, 2].map((i) => traceRun(cat, [lid], { uid: lid.uid, port: 'a' }, new Map([[lid.uid, i]])).points.at(-1)!.y);
  expect(new Set(ends).size).toBe(3);
});

it('chooses a required one-lane station and a favorite curve even when plain pieces are abundant', () => {
  const custom = new Catalog(cat.params, [
    {
      code: 'DEPOT',
      name: 'Depot',
      category: 'station',
      color: '#235abc',
      description: 'Straight platform',
      paths: [{ from: 'a', to: 'b' }],
      body: { along: 0, side: 0.15, width: 0.5, length: 1, zMin: 0, zMax: 2 },
    },
  ]);
  const options = { owned: { C: 6, S1: 8, DEPOT: 1, DOCK: 1 }, required: ['DEPOT'], favorites: ['DOCK'], maxAttempts: 120, seed: 42 };
  const results = generateLayouts(custom, options);
  expect(results.length).toBeGreaterThan(0);
  for (const c of results) {
    expect(c.counts.DEPOT).toBe(1);
    expect(c.counts.DOCK).toBe(1);
    expect(c.breakdown.Favorites).toBe(15);
  }
  expect(generateLayouts(custom, { ...options, required: ['UNKNOWN'] })).toEqual([]);
});
