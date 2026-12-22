import { expect, it } from 'vitest';
import { assemblyPlan, Catalog, placeChain, startPose, step, computeConnectivity } from './index';

const cat = new Catalog();
it('orders connected sections despite shuffled input and closes loops', () => {
  const loop = placeChain(cat, startPose(), Array(6).fill(step('C', 'fwd'))).pieces;
  const { steps } = assemblyPlan(cat, [loop[0], loop[3], loop[5], loop[1], loop[4], loop[2]], {});
  expect(steps.map((s) => s.connections.length)).toEqual([0, 1, 1, 1, 1, 2]);
});
it('prepares raised joints exactly once, before joining both sides', () => {
  const track = placeChain(cat, startPose(0, 0, 0, 1), [step('S1'), step('S1')]).pieces;
  const { steps } = assemblyPlan(cat, track, {});
  expect(steps.map((s) => s.supports.length)).toEqual([2, 1]);
});
it('asks for the bridge once, though it holds two joints', () => {
  const track = placeChain(cat, startPose(0, 0, 0, 2), [step('C'), step('S1'), step('C')]).pieces;
  const { steps } = assemblyPlan(cat, track, { VB: 1 });
  const bridge = steps.flatMap((s) => s.supports).filter((j) => j.uses?.VB);
  expect(bridge.map((j) => j.inPlace)).toEqual([false, true]);
});
it('preserves connectivity under randomized position and orientation', () => {
  let seed = 42;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 100; i++) {
    const pose = startPose(random() * 4000 - 2000, random() * 4000 - 2000, random() * 360);
    const { pieces } = placeChain(cat, pose, Array(6).fill(step('C', 'fwd')));
    expect(computeConnectivity(cat, pieces).open).toHaveLength(0);
    expect(assemblyPlan(cat, pieces, {}).steps.at(-1)?.connections).toHaveLength(2);
  }
});

import { layoutBounds, validateLayout, compareKits } from './index';
it('warns about accumulated play even when individual joints still mate', () => {
  const track = placeChain(cat, startPose(), Array(3).fill(step('S1'))).pieces.map((p, i) => ({ ...p, x: p.x + 8 * i }));
  const v = validateLayout(cat, track);
  expect(v.conn.open).toHaveLength(2);
  expect(v.issues.find((i) => i.rule === 'joint-play')?.message).toContain('16.0 mm');
});
it('includes a rotated bucket body in the footprint', () => {
  const body = cat.get('BKT').body!;
  const bounds = layoutBounds(cat, [{ code: 'BKT', uid: 'b', x: 0, y: 0, rot: 90, z: 0 }]);
  expect(bounds.width).toBeGreaterThanOrEqual(body.width * cat.params.straight - 1e-6);
  expect(bounds.height).toBeGreaterThanOrEqual(body.length * cat.params.straight - 1e-6);
});
it('ranks kit coverage without counting surplus pieces', () => {
  const kits = [
    { id: 'a', name: 'A', pieces: { C: 42, S1: 0 } },
    { id: 'b', name: 'B', pieces: { S1: 2, C: 1 } },
  ];
  expect(compareKits({ S1: 4, C: 6 }, { S1: 1, C: 5 }, kits).map((x) => x.left)).toEqual([{ S1: 1 }, { S1: 3 }]);
});
