/**
 * How track is drawn: moulded plastic seen from above, lit from the top left.
 *
 * Everything is plain data (SVG path strings with paint), so the builder, the previews and the exported
 * picture all share one drawing. A piece's art is in its own frame and is placed with a transform; shadows
 * depend on the light, not the piece, so they are worked out in world coordinates.
 */
import type { Catalog, PieceType } from './catalog';
import { rotate, type Sample, type Vec } from './geometry';
import { layoutBounds, topLevel, worldPorts, worldSamples, type PlacedPiece } from './layout';
import type { SupportJoint } from './validate';

/** Colour of each level's badge, from the floor up. */
export const LEVEL_COLORS = ['#5b6b7c', '#0284c7', '#7c3aed', '#c02683', '#be123c'];

export interface Shape {
  d: string;
  fill?: string;
  stroke?: string;
  width?: number;
  dash?: string;
  dashOffset?: number;
  opacity?: number;
  round?: boolean;
}

export interface PieceArt {
  /** The piece's outline, for the selection glow. */
  outline: string[];
  outlineWidth: number;
  /** How far the drawing reaches from the middle of the track, mm (docks and platforms are wider than track). */
  reach: number;
  /** Drawn underneath the rails: aprons, platforms, bodies. */
  base: Shape[];
  /** Beds, sleepers, rails and joints. */
  track: Shape[];
  /** Levers, stop plates, slope arrows. */
  top: Shape[];
}

// ---------------------------------------------------------------- colour and path helpers

/** Mix a #rrggbb colour towards white (amount > 0) or black (amount < 0). */
export function shade(hex: string, amount: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const to = amount < 0 ? 0 : 255;
  const k = Math.min(1, Math.abs(amount));
  return (
    '#' +
    [16, 8, 0]
      .map((shift) => {
        const c = (n >> shift) & 255;
        return Math.round(c + (to - c) * k)
          .toString(16)
          .padStart(2, '0');
      })
      .join('')
  );
}

const f = (v: number) => (Math.abs(v) < 0.05 ? '0' : v.toFixed(1));

export function polyline(pts: Vec[], closed = false): string {
  return pts.map((p, i) => `${i ? 'L' : 'M'}${f(p.x)} ${f(p.y)}`).join('') + (closed ? 'Z' : '');
}

/** Shift a sampled path sideways (positive = right of travel, y pointing down). */
export function offsetPath(samples: Vec[], d: number): Vec[] {
  return samples.map((s, i) => {
    const a = samples[Math.max(0, i - 1)];
    const b = samples[Math.min(samples.length - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: s.x - ((b.y - a.y) / len) * d, y: s.y + ((b.x - a.x) / len) * d };
  });
}

interface Frame extends Vec {
  dir: number;
}

/** Position and heading part-way along a sampled path (0 = start, 1 = end). */
function frameAt(path: Vec[], t: number): Frame {
  const i = Math.min(path.length - 1, Math.max(0, Math.round(t * (path.length - 1))));
  const a = path[Math.max(0, i - 1)];
  const b = path[Math.min(path.length - 1, i + 1)];
  return { ...path[i], dir: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI };
}

/** A point given along and to the right of a frame. */
function at(fr: Frame, along: number, side: number): Vec {
  const r = rotate({ x: along, y: side }, fr.dir);
  return { x: fr.x + r.x, y: fr.y + r.y };
}

/** Rounded rectangle centred `along`/`side` from a frame. */
function block(fr: Frame, along: number, side: number, l: number, w: number, r = 4): string {
  const k = Math.min(r, l / 2, w / 2);
  const p = (x: number, y: number) => {
    const q = at(fr, along + x, side + y);
    return `${f(q.x)} ${f(q.y)}`;
  };
  const x = l / 2;
  const y = w / 2;
  return (
    `M${p(-x + k, -y)}L${p(x - k, -y)}Q${p(x, -y)} ${p(x, -y + k)}L${p(x, y - k)}Q${p(x, y)} ${p(x - k, y)}` +
    `L${p(-x + k, y)}Q${p(-x, y)} ${p(-x, y - k)}L${p(-x, -y + k)}Q${p(-x, -y)} ${p(-x + k, -y)}Z`
  );
}

function disc(c: Vec, r: number): string {
  return `M${f(c.x - r)} ${f(c.y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
}

const pathLength = (pts: Vec[]) => pts.reduce((a, p, i) => (i ? a + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);

// ---------------------------------------------------------------- pieces

const RED = '#e0392f';
const TABBED = new Set(['TU4', 'CU4', 'T2', 'TU2']);

/** One lane of track along a path. */
function lane(path: Vec[], color: string, tw: number, flat: boolean): Shape[] {
  const d = polyline(path);
  const len = pathLength(path);
  // a whole number of sleepers, with half a gap at each end so neighbouring pieces run on evenly
  const pitch = len / Math.max(1, Math.round(len / 15));
  const sleeper = pitch * 0.56;
  const shapes: Shape[] = flat
    ? [
        { d, stroke: shade(color, -0.18), width: tw },
        { d, stroke: color, width: tw * 0.84 },
      ]
    : [
        { d, stroke: shade(color, -0.5), width: tw * 0.8 },
        { d, stroke: shade(color, -0.12), width: tw, dash: `${f(sleeper)} ${f(pitch - sleeper)}`, dashOffset: -(pitch - sleeper) / 2 },
      ];
  for (const side of [-1, 1]) {
    const rail = polyline(offsetPath(path, side * tw * 0.27));
    shapes.push({ d: rail, stroke: shade(color, -0.45), width: tw * 0.2 });
    shapes.push({ d: rail, stroke: shade(color, 0.22), width: tw * 0.14 });
    shapes.push({ d: polyline(offsetPath(path, side * tw * 0.27 - tw * 0.025)), stroke: shade(color, 0.6), width: tw * 0.035 });
  }
  return shapes;
}

/** The line where a piece ends, so separate pieces read as separate. */
function seams(t: PieceType, tw: number): Shape {
  const d = t.ports
    .map((p) => {
      const fr = { x: p.x, y: p.y, dir: p.dir };
      return polyline([at(fr, -1, -tw * 0.46), at(fr, -1, tw * 0.46)]);
    })
    .join('');
  return { d, stroke: shade(t.color, -0.62), width: 2.4 };
}

/** Wide strip under the track: a platform, a dock or a broad bed. */
function apron(paths: Vec[][], color: string, width: number, edge: number, planks?: string): Shape[] {
  const d = paths.map((p) => polyline(p)).join('');
  return [
    { d, stroke: shade(color, -0.35), width: width + edge },
    { d, stroke: color, width },
    ...(planks ? [{ d, stroke: shade(color, -0.16), width: width - 2, dash: planks }] : []),
  ];
}

function bodyArt(t: PieceType): Shape[] {
  const r = t.bodyRect!;
  const c: Frame = { x: r.x + r.w / 2, y: r.y + r.h / 2, dir: 0 };
  // a tall body on a station or a made-up piece is a building; otherwise it's a moulded base
  if (t.category === 'station' || t.category === 'straight') {
    const roof = '#d2643f';
    return [
      { d: block(c, 0, 0, r.w, r.h, 5), fill: shade(roof, -0.4) },
      { d: block(c, 0, -r.h / 4, r.w - 6, r.h / 2 - 2, 3), fill: shade(roof, 0.15) },
      { d: block(c, 0, r.h / 4, r.w - 6, r.h / 2 - 2, 3), fill: roof },
    ];
  }
  const shapes: Shape[] = [
    { d: block(c, 0, 0, r.w + 10, r.h + 10, 26), fill: shade(t.color, -0.32) },
    { d: block(c, 0, 0, r.w - 4, r.h - 4, 20), fill: shade(t.color, 0.12) },
    { d: block(c, 2, 2, r.w - 26, r.h - 26, 14), fill: shade(t.color, -0.04) },
  ];
  if (r.tunnel) {
    // dark mouths at both ends of the tunnel, joined by its dashed walls
    for (const s of [-1, 1]) shapes.push({ d: block(c, s * (r.w / 2 - 3), -c.y, 16, 2 * r.tunnel, 7), fill: '#26313d' });
    const walls = [-1, 1].map((s) =>
      polyline([at({ x: r.x, y: 0, dir: 0 }, 8, s * r.tunnel!), at({ x: r.x, y: 0, dir: 0 }, r.w - 8, s * r.tunnel!)]),
    );
    shapes.push({ d: walls.join(''), stroke: shade(t.color, -0.5), width: 2.5, dash: '9 7' });
  }
  return shapes;
}

/** Which side of its straight leg a switch branches to: 1 right, -1 left. */
function branchSide(t: PieceType): number {
  const [main, ...rest] = t.samples;
  const end = main[main.length - 1];
  const fr = frameAt(main, 1);
  const other = rest[0]?.[rest[0].length - 1];
  if (!other) return 1;
  const rel = rotate({ x: other.x - end.x, y: other.y - end.y }, -fr.dir);
  return rel.y >= 0 ? 1 : -1;
}

function draw(t: PieceType, tw: number): PieceArt {
  const base: Shape[] = [];
  const top: Shape[] = [];
  let track: Shape[] = [];
  const main = t.samples[0];

  if (t.bodyRect) base.push(...bodyArt(t));
  if (t.category === 'station') base.unshift(...apron(t.samples, '#dbe1e6', tw * 1.9, 6, '3 26'));
  if (t.code === 'DOCK') {
    // water beyond the outside of the curve, then the planked deck
    const water = offsetPath(main, -tw * 0.95);
    base.push({ d: polyline(water), stroke: '#4fb4e3', width: tw * 0.85, round: true });
    base.push({ d: polyline(offsetPath(main, -tw * 1.08)), stroke: '#a9def5', width: 2.5, dash: '14 12', round: true });
    base.push(...apron([main], '#c08d59', tw * 1.55, 5, '2 9'));
  }
  if (t.code === 'BT1') {
    const inner = main.slice(Math.floor(main.length * 0.2), Math.ceil(main.length * 0.8));
    base.push({ d: polyline(inner), stroke: shade(t.color, -0.3), width: tw * 1.6 + 5, round: true });
    base.push({ d: polyline(inner), stroke: shade(t.color, 0.12), width: tw * 1.6, round: true });
  }
  if (t.code === 'SWB')
    base.push(
      { d: block(frameAt(main, 0.5), 0, 20, 196, 122, 34), fill: shade(t.color, -0.35) },
      { d: block(frameAt(main, 0.5), 0, 20, 186, 112, 30), fill: shade(t.color, 0.28) },
    );
  if (t.supportedPorts?.length && t.samples.length === 1) {
    // rock heaped under the end it holds up
    const high = main.slice(Math.floor(main.length * 0.45));
    for (const [side, w, c] of [
      [0, 1.42, '#6d4a3a'],
      [-0.1, 1.24, '#94705c'],
    ] as const)
      base.push({ d: polyline(offsetPath(high, side * tw)), stroke: c, width: tw * w, dash: '26 5 14 4' });
  }
  if (TABBED.has(t.code)) {
    for (const k of [0.28, 0.72])
      for (const s of [-1, 1]) base.push({ d: block(frameAt(main, k), 0, s * (tw * 0.58), 13, tw * 0.34, 3), fill: shade(t.color, -0.25) });
  }

  if (t.category === 'buffer') {
    const end = frameAt(main, 1);
    const bar = tw * 1.24;
    track = lane(main, '#4a6b91', tw, false);
    top.push(
      { d: block(end, -3, 0, 24, bar, 6), fill: shade(t.color, -0.4) },
      { d: block(end, -5, -1, 21, bar - 3, 5), fill: t.color },
      ...[-0.36, 0, 0.36].map((s): Shape => ({ d: block(end, -5, s * bar - 1, 21, bar * 0.13, 1), fill: '#fff6e0' })),
    );
  } else {
    const flat = t.category === 'station' || t.code === 'RRT';
    // the branch first, so the straight leg runs clean through a switch
    for (const path of [...t.samples].reverse()) track.push(...lane(path, t.color, tw, flat));
  }
  track.push(seams(t, tw));

  if (t.code === 'RRT')
    top.push({
      d: polyline(
        [at(frameAt(main, 0.5), -30, 0), at(frameAt(main, 0.5), 0, -8), at(frameAt(main, 0.5), 30, 0), at(frameAt(main, 0.5), 0, 8)],
        true,
      ),
      fill: shade(t.color, 0.5),
    });

  if (t.stop)
    t.samples.forEach((path, i) => {
      const fr = frameAt(path, 0.5);
      const side = i === 0 ? -1 : 1;
      top.push(
        { d: block(fr, 0, 0, 58, tw * 0.3, 4), fill: shade(RED, -0.35) },
        { d: block(fr, -1, -1, 56, tw * 0.25, 3), fill: RED },
        { d: block(fr, 0, side * tw * 0.78, 30, tw * 0.44, 5), fill: '#66717d' },
        { d: disc(at(fr, 5, side * tw * 0.8), 6.5), fill: shade(RED, -0.35) },
        { d: disc(at(fr, 4, side * tw * 0.8 - 1), 5.5), fill: shade(RED, 0.15) },
      );
    });

  if (t.category === 'switch' && !t.body) {
    const fr = frameAt(main, 0.24);
    const side = -branchSide(t);
    top.push(
      { d: block(fr, 0, side * tw * 0.66, 9, tw * 0.36, 3), fill: shade(RED, -0.25) },
      { d: disc(at(fr, 0, side * tw * 0.86), 8.5), fill: shade(RED, -0.35) },
      { d: disc(at(fr, -1, side * tw * 0.86 - 1), 7), fill: shade(RED, 0.12) },
    );
  }

  // arrows pointing up the slope, clear of the middle where the code goes
  t.samples.forEach((path) => {
    const rise = path[path.length - 1].z - path[0].z;
    if (!rise) return;
    for (const k of [0.2, 0.8]) {
      const fr = frameAt(path, k);
      const s = Math.sign(rise);
      top.push({ d: polyline([at(fr, -s * 5, -8), at(fr, s * 5, 0), at(fr, -s * 5, 8)]), stroke: '#fff', width: 4.5, round: true });
    }
  });

  const outline = t.samples.map((p) => polyline(p));
  if (t.bodyRect)
    outline.push(
      block({ x: t.bodyRect.x + t.bodyRect.w / 2, y: t.bodyRect.y + t.bodyRect.h / 2, dir: 0 }, 0, 0, t.bodyRect.w, t.bodyRect.h, 20),
    );
  const wide =
    t.code === 'DOCK' ? 1.45 : t.stop || t.category === 'station' || t.category === 'switch' ? 1.08 : t.category === 'buffer' ? 0.75 : 0.5;
  if (t.code === 'SWB') outline.push(block(frameAt(main, 0.5), 0, 20, 160, 86, 24));
  // wide enough for the glow to show around platforms, docks and broad beds
  const outlineWidth = t.category === 'station' ? tw * 1.9 + 6 : t.code === 'DOCK' || t.code === 'BT1' ? tw * 1.6 + 5 : tw;
  return { outline, outlineWidth, reach: tw * (t.code === 'SWB' ? 1.5 : wide), base, track, top };
}

const cache = new WeakMap<Catalog, Map<string, PieceArt>>();

/** A piece's drawing in its own frame. Cached per catalogue, so dragging only moves it. */
export function pieceArt(cat: Catalog, code: string): PieceArt {
  let byCode = cache.get(cat);
  if (!byCode) cache.set(cat, (byCode = new Map()));
  let art = byCode.get(code);
  if (!art) byCode.set(code, (art = draw(cat.get(code), cat.params.trackWidth)));
  return art;
}

export const pieceTransform = (p: PlacedPiece) => `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)}) rotate(${p.rot.toFixed(3)})`;

// ---------------------------------------------------------------- height

/** How far a shadow falls per level, mm. The light is at the top left. */
const SHADOW = { x: 13, y: 19 };
/** Even track on the floor has some thickness. */
const THICK = { x: 3, y: 5 };

/** Outline of the shadow a piece throws, in world coordinates; it slides away as the track climbs. */
export function pieceShadow(cat: Catalog, piece: PlacedPiece): Shape[] {
  const tw = cat.params.trackWidth;
  const fall = (s: Sample): Vec => ({ x: s.x + THICK.x + SHADOW.x * s.z, y: s.y + THICK.y + SHADOW.y * s.z });
  const shapes: Shape[] = worldSamples(cat, piece).map((path) => ({ d: polyline(path.map(fall)), stroke: '#000', width: tw }));
  const t = cat.get(piece.code);
  if (t.bodyRect) {
    const r = t.bodyRect;
    const z = Math.min(2, r.zMax) + piece.z;
    const mid = rotate({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, piece.rot);
    const c = { x: piece.x + mid.x + THICK.x + SHADOW.x * z, y: piece.y + mid.y + THICK.y + SHADOW.y * z, dir: piece.rot };
    shapes.push({ d: block(c, 0, 0, r.w + 8, r.h + 8, 24), fill: '#000' });
  }
  return shapes;
}

/** The area a drawing covers, including wide pieces and shadows; for framing previews and pictures. */
export function artBounds(cat: Catalog, pieces: PlacedPiece[]): { x: number; y: number; w: number; h: number } {
  const b = layoutBounds(cat, pieces);
  const side = Math.max(0, ...pieces.map((p) => pieceArt(cat, p.code).reach - cat.params.trackWidth / 2));
  const up = Math.max(0, ...pieces.map((p) => topLevel(cat, p)));
  return {
    x: b.minX - side,
    y: b.minY - side,
    w: b.width + 2 * side + THICK.x + SHADOW.x * up,
    h: b.height + 2 * side + THICK.y + SHADOW.y * up,
  };
}

/**
 * Pieces grouped by the level they reach, lowest first. Drawing each group's shadows before any of its pieces
 * lets high track darken what is below it without shading its own neighbours.
 */
export function drawLayers(cat: Catalog, pieces: PlacedPiece[]): { level: number; pieces: PlacedPiece[] }[] {
  const groups = new Map<number, PlacedPiece[]>();
  for (const p of pieces) {
    const level = Math.round(topLevel(cat, p));
    const g = groups.get(level);
    if (g) g.push(p);
    else groups.set(level, [p]);
  }
  return [...groups].sort(([a], [b]) => a - b).map(([level, ps]) => ({ level, pieces: [...ps].sort((a, b) => a.z - b.z) }));
}

export const levelColor = (z: number) => LEVEL_COLORS[Math.max(0, Math.min(LEVEL_COLORS.length - 1, Math.round(z)))];

/** Where a piece's name tag goes: on the middle of its main path. */
export function pieceTag(cat: Catalog, piece: PlacedPiece): { x: number; y: number; code: string; level: number; w: number; h: number } {
  const path = worldSamples(cat, piece)[0];
  // a buffer is too short to write on, so its tag goes just past the end
  const end = frameAt(path, 1);
  const mid = cat.get(piece.code).category === 'buffer' ? at(end, 34, 0) : path[Math.floor(path.length / 2)];
  const level = Math.max(0, Math.round(topLevel(cat, piece)));
  const h = 23;
  return { x: mid.x, y: mid.y, code: piece.code, level, w: piece.code.length * 11.5 + 13 + (level ? h - 3 : 0), h };
}

// ---------------------------------------------------------------- supports

/** The supports standing under a raised joint, seen from above. Empty when there are none to draw. */
export function supportArt(cat: Catalog, joint: SupportJoint, pieces: Map<string, PlacedPiece>): Shape[] {
  if (!joint.uses) return [];
  const tw = cat.params.trackWidth;
  const owner = pieces.get(joint.pieceIds[0]);
  if (!owner) return [];
  const port = worldPorts(cat, owner).reduce((a, b) =>
    Math.hypot(b.x - joint.x, b.y - joint.y) < Math.hypot(a.x - joint.x, a.y - joint.y) ? b : a,
  );
  const fr: Frame = { x: joint.x, y: joint.y, dir: port.dir };
  const code = Object.keys(joint.uses).filter((c) => c !== 'D1' && cat.has(c))[0];
  const color = code ? cat.get(code).color : '#cf3f38';
  const paired = 'D1' in joint.uses;
  const shapes: Shape[] = [];
  if (paired) shapes.push({ d: block(fr, 0, 0, 17, tw * 1.6, 3), fill: '#8f9ba6' });
  for (const s of [-1, 1]) {
    const side = s * tw * (paired ? 0.72 : 0.62);
    const l = paired ? 26 : 32;
    const w = paired ? 17 : 22;
    shapes.push({ d: block(fr, 2, side + 3, l, w, 5), fill: shade(color, -0.5) });
    shapes.push({ d: block(fr, 0, side, l, w, 5), fill: color });
    shapes.push({ d: block(fr, -1, side - 1, l - 9, w - 8, 3), fill: shade(color, 0.28) });
  }
  return shapes;
}

/** Girders alongside a straight carried by the lift bridge at both ends. */
export function bridgeArt(cat: Catalog, joints: SupportJoint[], pieces: PlacedPiece[]): Shape[] {
  const tw = cat.params.trackWidth;
  const ends = new Map<string, number>();
  for (const j of joints) if (j.uses?.VB) for (const id of j.pieceIds) ends.set(id, (ends.get(id) ?? 0) + 1);
  return pieces
    .filter((p) => (ends.get(p.uid) ?? 0) >= 2)
    .flatMap((p) => {
      const path = worldSamples(cat, p)[0];
      return [-1, 1].flatMap((s): Shape[] => {
        const d = polyline(offsetPath(path, s * tw * 0.64));
        return [
          { d, stroke: '#8f2620', width: 14 },
          { d, stroke: '#cf3f38', width: 10 },
          { d, stroke: '#ee8a80', width: 5, dash: '10 8' },
        ];
      });
    });
}

// ---------------------------------------------------------------- label placement

export interface LabelBox extends Vec {
  w: number;
  h: number;
}

const overlap = (a: LabelBox, b: LabelBox) =>
  Math.max(0, (a.w + b.w) / 2 - Math.abs(a.x - b.x)) * Math.max(0, (a.h + b.h) / 2 - Math.abs(a.y - b.y));

/**
 * Put each label (boxes centred on x, y) beside its anchor where it covers the least: other labels first, then
 * track. Anchors are handled in order, and every spot around an anchor is tried near to far.
 */
export function placeLabels(
  items: { x: number; y: number; w: number; h: number }[],
  track: Vec[],
  taken: LabelBox[],
  clear: number,
): LabelBox[] {
  const placed: LabelBox[] = [];
  for (const it of items) {
    // only what could be reached from here matters
    const far = clear * 2.6 + it.w;
    const near = track.filter((p) => Math.abs(p.x - it.x) < far && Math.abs(p.y - it.y) < far);
    let best: LabelBox | undefined;
    let bestCost = Infinity;
    for (const ring of [1, 1.5, 2.1])
      for (let a = 0; a < 360; a += 30) {
        const ux = Math.cos((a * Math.PI) / 180);
        const uy = Math.sin((a * Math.PI) / 180);
        // push out until the box edge, not its centre, clears the anchor
        const box = { x: it.x + ux * (clear * ring + it.w / 2), y: it.y + uy * (clear * ring + it.h / 2), w: it.w, h: it.h };
        let cost = ring * 4;
        for (const t of [...taken, ...placed]) if (overlap(box, t)) cost += 400;
        for (const p of near)
          if (Math.abs(p.x - box.x) < box.w / 2 + clear * 0.35 && Math.abs(p.y - box.y) < box.h / 2 + clear * 0.35) cost += 6;
        if (cost < bestCost) {
          best = box;
          bestCost = cost;
        }
      }
    placed.push(best!);
  }
  return placed;
}
