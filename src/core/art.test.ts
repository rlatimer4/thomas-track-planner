import { describe, expect, it } from 'vitest';
import {
  Catalog,
  drawLayers,
  groupIssues,
  layoutToSvg,
  pieceArt,
  pieceShadow,
  placeChain,
  placeLabels,
  shade,
  startPose,
  step,
  supportArt,
  validateLayout,
  type Issue,
  type Shape,
} from './index';

const cat = new Catalog();
const S = step('S1');

describe('track drawing', () => {
  it('draws every track piece without broken numbers', () => {
    for (const t of cat.trackPieces()) {
      const art = pieceArt(cat, t.code);
      const all: Shape[] = [
        ...art.base,
        ...art.track,
        ...art.top,
        ...pieceShadow(cat, { uid: 'p', code: t.code, x: 0, y: 0, rot: 30, z: 1 }),
      ];
      expect(art.track.length, t.code).toBeGreaterThan(0);
      for (const s of all) expect(JSON.stringify(s), t.code).not.toMatch(/NaN|null|undefined|Infinity/);
    }
  });

  it('draws custom pieces, including colours that are not #rrggbb', () => {
    const custom = new Catalog(cat.params, [
      { code: 'ODD', name: 'Odd', category: 'straight', description: '', color: 'teal', paths: [{ from: 'a', to: 'b', length: 0.01 }] },
    ]);
    expect(pieceArt(custom, 'ODD').track.length).toBeGreaterThan(0);
    expect(shade('teal', 0.5)).toBe('teal');
    expect(shade('#000000', 0.5)).toBe('#808080');
  });

  it('throws longer shadows from higher track', () => {
    const start = (z: number) =>
      pieceShadow(cat, { uid: 'p', code: 'S1', x: 0, y: 0, rot: 0, z })[0]
        .d.match(/^M([\d.-]+) ([\d.-]+)/)!
        .slice(1)
        .map(Number);
    const [ground, two, four] = [0, 2, 4].map(start);
    expect(two[1]).toBeGreaterThan(ground[1]);
    expect(four[1]).toBeGreaterThan(two[1]);
    // a climbing piece's shadow drifts away from it along its length
    const climb = pieceShadow(cat, { uid: 'p', code: 'AL', x: 0, y: 0, rot: 0, z: 0 })[0].d;
    const flat = pieceShadow(cat, { uid: 'p', code: 'AL', x: 0, y: 0, rot: 0, z: 1 })[0].d;
    expect(climb).not.toBe(flat);
  });

  it('draws the lowest track first and keeps a level together', () => {
    const { pieces } = placeChain(cat, startPose(), [S, step('AR'), S, S]);
    const layers = drawLayers(cat, [...pieces].reverse());
    expect(layers.map((l) => l.level)).toEqual([0, 1]);
    expect(layers.map((l) => l.pieces.length)).toEqual([1, 3]);
    expect(drawLayers(cat, [])).toEqual([]);
  });

  it('draws supports where there are some and leaves the rest to a warning', () => {
    const { pieces } = placeChain(cat, startPose(0, 0, 0, 1), [S]);
    const byUid = new Map(pieces.map((p) => [p.uid, p]));
    const held = validateLayout(cat, pieces, { owned: { S1: 1, RR1: 2 } }).supports.joints;
    expect(held.every((j) => supportArt(cat, j, byUid).length > 0)).toBe(true);
    const bare = validateLayout(cat, pieces, { owned: { S1: 1 } }).supports.joints;
    expect(bare.every((j) => supportArt(cat, j, byUid).length === 0)).toBe(true);
  });

  it('exports a picture with codes, levels and footprint, and copes with an empty layout', () => {
    const { pieces } = placeChain(cat, startPose(), [S, step('AR')]);
    const svg = layoutToSvg(cat, pieces);
    expect(svg).toContain('>S1</text>');
    expect(svg).toContain('>AR</text>');
    expect(svg).toContain('Footprint:');
    expect(svg).not.toMatch(/NaN|undefined/);
    expect(layoutToSvg(cat, [])).not.toMatch(/NaN|Infinity|undefined/);
  });
});

describe('label placement', () => {
  const box = { w: 60, h: 20 };
  const hit = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
    Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2;

  it('keeps labels off the track, off other tags and off each other', () => {
    const track = Array.from({ length: 100 }, (_, i) => ({ x: i * 8, y: 0 }));
    const tags = [{ x: 400, y: 0, w: 50, h: 23 }];
    const items = [380, 420, 460].map((x) => ({ x, y: 0, ...box }));
    const placed = placeLabels(items, track, tags, 40);
    expect(placed).toHaveLength(3);
    placed.forEach((p, i) => {
      expect(track.some((t) => Math.abs(t.x - p.x) < p.w / 2 && Math.abs(t.y - p.y) < p.h / 2)).toBe(false);
      expect(hit(p, tags[0])).toBe(false);
      placed.slice(i + 1).forEach((q) => expect(hit(p, q)).toBe(false));
    });
  });

  it('still places a label when there is no clear space', () => {
    const track = Array.from({ length: 900 }, (_, i) => ({ x: (i % 30) * 10 - 150, y: Math.floor(i / 30) * 10 - 150 }));
    expect(placeLabels([{ x: 0, y: 0, ...box }], track, [], 40)).toHaveLength(1);
  });
});

describe('grouped checks', () => {
  it('combines repeats and puts problems first', () => {
    const make = (rule: string, severity: Issue['severity'], uid: string): Issue => ({ rule, severity, message: uid, uids: [uid, 'x'] });
    const g = groupIssues([
      make('reverse-curve', 'info', 'a'),
      make('overlap', 'error', 'b'),
      make('reverse-curve', 'info', 'c'),
      make('open-end', 'warning', 'd'),
    ]);
    expect(g.map((x) => [x.rule, x.items.length])).toEqual([
      ['overlap', 1],
      ['open-end', 1],
      ['reverse-curve', 2],
    ]);
    expect(g[2].uids).toEqual(['a', 'x', 'c']);
    expect(groupIssues([])).toEqual([]);
  });
});
