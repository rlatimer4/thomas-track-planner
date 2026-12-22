import { alignLocked, type Preset } from './preferences';
import { traceRun } from './running';
/**
 * Automatic layout generation.
 *
 * Strategy
 * 1. Main line: every curve in the system turns by the same angle with the same radius,
 *    and the straight-like pieces (straights, switch through-legs, station lanes) are
 *    multiples of half a straight. Climbing pieces have the same plan shape as a curve. A loop closes exactly when (a) the sequence of
 *    curves closes on its own and (b) the straight runs in opposite headings have equal
 *    total length. We enumerate closing curve sequences ("turn words"), then size the
 *    straight runs to satisfy (b). This finds exact loops quickly without blind search.
 * 2. Elevation: some curves of the loop are made climbing curves (AL/AR/AR1), as a
 *    balanced up/down sequence so the line never goes below ground or above level 3.
 *    This lets figure-8s cross over themselves on a raised section.
 * 3. Decoration: straights on the finished loop are swapped for same-length switches to
 *    add passing loops, sidings with buffer stops, offset double track and the station.
 *    Branch connections are found by a small bounded search.
 * 4. Every candidate is checked by the same validator the builder uses, and scored with
 *    railroad design rules in mind (continuous running, no dead ends without buffers,
 *    grade separation at crossings, no switches on grades, tangents between reverse
 *    curves, supports available for raised track, fits the space). Interesting layouts
 *    score higher: bridge crossings, height, and compact footprints (see SCORE_WEIGHTS).
 */
import { angleDiff, dist, normDeg, stepPose, type Pose, type Sample, type Vec } from './geometry';
import type { Catalog, PieceType } from './catalog';
import type { Counts } from './inventory';
import { placeAt, placeChain, startPose, type ChainStep } from './build';
import {
  computeConnectivity,
  idlePorts,
  layoutBounds,
  newUid,
  normalizeOrigin,
  pieceCounts,
  portKey,
  portsMate,
  rotateLayout,
  worldPorts,
  worldBlockers,
  worldSamples,
  type PlacedPiece,
  type WorldPort,
} from './layout';
import { validateLayout, type Issue, type SupportJoint } from './validate';
import { findClosure } from './closure';

export type LayoutStyle = 'any' | 'loop' | 'figure8';

export interface AutoGenOptions {
  preset?: Preset;
  locked?: PlacedPiece[];
  required?: string[];
  favorites?: string[];
  minRun?: number;
  maxReach?: number;
  requireCapacity?: boolean;
  bridgeTarget?: number;
  preferTunnel?: boolean;
  simple?: boolean;
  owned: Counts;
  /** Available floor/table space in mm; omit for unlimited. */
  maxWidth?: number;
  maxDepth?: number;
  style?: LayoutStyle;
  wantSidings?: boolean;
  wantElevation?: boolean;
  wantStation?: boolean;
  /**
   * Use as many of the owned pieces as possible: the longest loops, extra straights, every climb, and as many
   * stations, passing loops and sidings as fit, with pieces used weighted much more heavily in the score.
   */
  useAll?: boolean;
  /** Add as many loops as the switches allow: loops across the middle and passing loops, before sidings. */
  manyLoops?: boolean;
  /**
   * How extra track is added. 'classic' decorates the main loop with stations, passing loops and sidings.
   * 'branching' grows forks anywhere in the layout and keeps one only when an exact track closes it back into the
   * layout, so every fork forms a loop.
   */
  method?: 'classic' | 'branching';
  /**
   * Allow raised joints that the supports you own can't hold (you'll prop them up with something else). Without it,
   * layouts needing more supports than you own are left out.
   */
  improvisedSupports?: boolean;
  /** Number of layouts to return. */
  results?: number;
  timeBudgetMs?: number;
  /** Deterministic search cap for reproducible comparisons. */
  maxAttempts?: number;
  seed?: number;
}

export interface Candidate {
  name: string;
  pieces: PlacedPiece[];
  score: number;
  features: string[];
  breakdown: Record<string, number>;
  issues: Issue[];
  width: number;
  depth: number;
  counts: Counts;
  /** Every raised joint and what holds it up, for drawing. */
  supports: SupportJoint[];
}

// ---------------------------------------------------------------- utilities

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rng = () => number;
const randInt = (rng: Rng, lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));
const pick = <T>(rng: Rng, xs: T[]): T => xs[Math.floor(rng() * xs.length)];
function shuffle<T>(rng: Rng, xs: T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Spatial hash of centre-line samples for fast overlap checks. */
class SampleGrid {
  private cells = new Map<string, Sample[]>();
  constructor(private cell: number) {}
  private key(x: number, y: number) {
    return `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)}`;
  }
  add(samples: Sample[]) {
    for (const s of samples) {
      const k = this.key(s.x, s.y);
      (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(s);
    }
  }
  /** True if any sample comes closer than `gap` at a similar height, ignoring points near `ignore`. */
  hits(samples: Sample[], gap: number, clearance: number, ignore: Vec[], ignoreR: number): boolean {
    for (const s of samples) {
      if (ignore.some((p) => dist(p, s) < ignoreR)) continue;
      const cx = Math.floor(s.x / this.cell);
      const cy = Math.floor(s.y / this.cell);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const o of this.cells.get(`${cx + dx},${cy + dy}`) ?? []) {
            if (Math.abs(o.z - s.z) >= clearance - 1e-6) continue;
            if (dist(o, s) < gap && !ignore.some((p) => dist(p, o) < ignoreR)) return true;
          }
    }
    return false;
  }
}

// ---------------------------------------------------------------- piece pools

interface Pools {
  straight: string[];
  curve: string[];
  /** Climbing curves, by which way they turn while going UP (+1 right, -1 left). */
  rampByTurn: Record<number, string[]>;
  buffer: string[];
}

/** True if two piece types have the same ports (within 0.5 mm / 0.5°). */
function sameGeometry(a: PieceType, b: PieceType): boolean {
  if (a.ports.length !== b.ports.length) return false;
  return a.ports.every((p) => {
    const q = b.ports.find((x) => x.id === p.id);
    return q && Math.hypot(p.x - q.x, p.y - q.y) < 0.5 && Math.abs(normDeg(p.dir - q.dir + 180) - 180) < 0.5 && p.z === q.z;
  });
}

// plain pieces are preferred; feature pieces (stop levers, wide beds) are used last
const PREFERENCE = ['S1', 'C', 'AL', 'TU4', 'ES3', 'CU4', 'AR', 'AR1', 'RRT', 'BT1', 'CHT', 'CS2', 'DOCK'];
const prefIndex = (code: string) => {
  const i = PREFERENCE.indexOf(code);
  return i < 0 ? PREFERENCE.length : i;
};

export function piecePools(cat: Catalog): Pools {
  const ref = (code: string) => (cat.has(code) ? cat.get(code) : undefined);
  const S = ref('S1');
  const C = ref('C');
  const sorted = (xs: PieceType[]) => xs.map((t) => t.code).sort((a, b) => prefIndex(a) - prefIndex(b));
  const tracks = cat.trackPieces();
  // A one-route station or accessory can replace a plain slot if its ends match.
  // Keep multi-lane stations in the dedicated station placement algorithm.
  const inline = (t: PieceType) => t.paths?.length === 1 && t.paths[0].to && t.stockCode === t.code;
  // a climbing curve is usable in a loop when its plan shape is a standard curve (either hand)
  const climbTurn = (t: PieceType): number => {
    if (t.category !== 'ramp' || t.ports.length !== 2 || !C) return 0;
    const [lo, hi] = [...t.ports].sort((x, y) => x.z - y.z);
    if (hi.z - lo.z !== 1) return 0;
    const turn = angleDiff(hi.dir, lo.dir + 180);
    const chord = Math.hypot(hi.x - lo.x, hi.y - lo.y);
    const [ca, cb] = C.ports;
    const cChord = Math.hypot(ca.x - cb.x, ca.y - cb.y);
    if (Math.abs(Math.abs(turn) - cat.standardTurn()) > 0.5 || Math.abs(chord - cChord) > 0.5) return 0;
    if (lo.id !== 'a') return 0; // generator enters ramps at 'a' to climb
    return Math.sign(turn);
  };
  return {
    straight: S ? sorted(tracks.filter((t) => inline(t) && sameGeometry(t, S))) : [],
    curve: C ? sorted(tracks.filter((t) => inline(t) && sameGeometry(t, C))) : [],
    rampByTurn: {
      1: sorted(tracks.filter((t) => climbTurn(t) === 1)),
      [-1]: sorted(tracks.filter((t) => climbTurn(t) === -1)),
    },
    buffer: sorted(tracks.filter((t) => t.category === 'buffer')),
  };
}

const poolCount = (owned: Counts, codes: string[]) => codes.reduce((a, c) => a + (owned[c] ?? 0), 0);

/** Take one piece from a pool, honouring a preference function. */
function takeFrom(avail: Counts, codes: string[], prefer?: (code: string) => number): string | undefined {
  let best: string | undefined;
  let rank = Infinity;
  for (const code of codes) {
    if (!(avail[code] > 0)) continue;
    const score = prefer?.(code) ?? 0;
    if (score < rank) {
      best = code;
      rank = score;
      if (!prefer) break;
    }
  }
  if (best) avail[best]--;
  return best;
}

// ---------------------------------------------------------------- turn words

/** A closed sequence of curve turns: +1 right, -1 left. */
export type TurnWord = number[];

function canonical(word: TurnWord): string {
  // smallest rotation, so cyclic shifts dedupe
  let best = '';
  for (let i = 0; i < word.length; i++) {
    const s = [...word.slice(i), ...word.slice(0, i)].map((t) => (t > 0 ? 'R' : 'L')).join('');
    if (!best || s < best) best = s;
  }
  return best;
}

/** Number of places (cyclically) where the turn direction flips. */
function directionChanges(word: TurnWord): number {
  let n = 0;
  for (let i = 0; i < word.length; i++) if (word[i] !== word[(i + 1) % word.length]) n++;
  return n;
}

/**
 * Enumerate candidate curve sequences with at most `maxCurves` curves whose total turn is
 * one full circle (a loop) or zero (figure-8 style). Straight runs between the curves are
 * sized later to close the shape. Words that wiggle back and forth (many direction
 * changes) make poor railways and are skipped.
 */
export function closingWords(maxCurves: number, angle: number, allowNetZero: boolean): TurnWord[] {
  const perCircle = Math.round(360 / angle);
  if (Math.abs(perCircle * angle - 360) > 1e-6) return [];
  const out = new Map<string, TurnWord>();
  const limit = Math.min(maxCurves, 16);
  const rec = (word: number[], sum: number) => {
    const n = word.length;
    if (n >= perCircle - 2 && (sum === perCircle || (allowNetZero && sum === 0 && n >= perCircle))) {
      const changes = directionChanges(word);
      if (changes <= (sum === 0 ? 2 : 4)) {
        const k = canonical(word);
        if (!out.has(k)) out.set(k, [...word]);
      }
    }
    if (n === limit) return;
    const remaining = limit - n;
    for (const t of [1, -1]) {
      const s2 = sum + t;
      const canLoop = Math.abs(perCircle - s2) <= remaining - 1;
      const canZero = allowNetZero && Math.abs(s2) <= remaining - 1;
      if (n === 0 && t < 0) continue; // mirror images are added later
      if (canLoop || canZero) {
        word.push(t);
        rec(word, s2);
        word.pop();
      }
    }
  };
  rec([], 0);
  return [...out.values()];
}

// ---------------------------------------------------------------- main loop

type Slot =
  /** climb: +1 climbs one level through this curve, -1 descends, 0 flat */
  { kind: 'curve'; turn: number; climb: number } | { kind: 'straight' };

interface LoopPlan {
  word: TurnWord;
  slots: Slot[];
  ramps: number;
}

interface LoopGeometry {
  perCircle: number;
  /** half a straight, mm: the length unit for runs */
  unit: number;
  radius: number;
  angle: number;
  /** allowed closing error, mm */
  tolerance: number;
  /** highest level the generator may climb to */
  maxLevel: number;
}

/** Displacement of the curves alone (no straights), and the heading of each run. */
function curveSkeleton(word: TurnWord, g: LoopGeometry) {
  let pose: Pose = { x: 0, y: 0, dir: 0, z: 0 };
  const headings: number[] = [];
  for (const t of word) {
    pose = stepPose(pose, { kind: 'arc', r: g.radius, turn: t * g.angle });
    headings.push(((Math.round(pose.dir / g.angle) % g.perCircle) + g.perCircle) % g.perCircle);
  }
  return { dx: pose.x, dy: pose.y, headings };
}

/**
 * Choose which curves of the word climb or descend. Climbing pieces are curves, so a
 * right-hand curve can climb on a piece that turns right going up, or descend on one that
 * turns left going up (travelling down a ramp turns the other way). The sequence of ups
 * and downs is balanced and never goes below ground or above `maxLevel`.
 */
function assignClimbs(
  rng: Rng,
  word: TurnWord,
  pairs: number,
  rampsOwned: Record<number, number>,
  maxLevel: number,
  /** Climb all the way up first, then all the way down (to reach the bucket's top). */
  peak = false,
): number[] | undefined {
  const m = word.length;
  const climbs = Array(m).fill(0);
  if (pairs === 0) return climbs;
  if (2 * pairs > m) return undefined;
  for (let attempt = 0; attempt < (peak ? 40 : 12); attempt++) {
    const idx = shuffle(rng, [...Array(m).keys()])
      .slice(0, 2 * pairs)
      .sort((a, b) => a - b);
    const seq: number[] = [];
    let z = 0,
      ups = pairs,
      downs = pairs;
    while (ups + downs > 0) {
      const canUp = ups > 0 && z < maxLevel;
      const canDown = downs > 0 && z > 0;
      const up = canUp && (peak || !canDown || rng() < 0.5);
      seq.push(up ? 1 : -1);
      z += up ? 1 : -1;
      if (up) ups--;
      else downs--;
    }
    // pieces needed: going up through a turn t needs a ramp that turns t going up; going down needs -t
    const need: Record<number, number> = { 1: 0, [-1]: 0 };
    idx.forEach((i, k) => (need[word[i] * seq[k]] += 1));
    if (need[1] > (rampsOwned[1] ?? 0) || need[-1] > (rampsOwned[-1] ?? 0)) continue;
    idx.forEach((i, k) => (climbs[i] = seq[k]));
    return climbs;
  }
  return undefined;
}

/**
 * Build a slot plan for one turn word: decide which curves climb and how many straights
 * each run between curves gets so the loop closes (within tolerance).
 */
function planLoop(
  rng: Rng,
  word: TurnWord,
  g: LoopGeometry,
  budget: { straight: number; rampsOwned: Record<number, number>; fill?: boolean | 'long' },
  rampPairs: number,
  peak = false,
): LoopPlan | undefined {
  const m = word.length;
  const { dx, dy, headings } = curveSkeleton(word, g);
  const half = g.perCircle / 2;
  if (g.perCircle % 2 !== 0) return undefined;
  const climbs = assignClimbs(rng, word, rampPairs, budget.rampsOwned, g.maxLevel, peak);
  if (!climbs) return undefined;
  // at the peak, a straight right after the last climb carries the track over the bucket
  const lastUp = climbs.lastIndexOf(1);
  const runsOf = (k: number) => headings.map((h, i) => (h === k ? i : -1)).filter((i) => i >= 0);

  // Solve sum_k net_k * unit * e_k = -(dx, dy), where e_k is the direction of heading k and
  // net_k = T_k - T_{k+half} is the straight length in heading k minus the opposite heading.
  // Straights are 2 units long, so nets are even. Enumerate the nets of headings 1..half-1 and
  // pick heading 0's net to cancel x; keep combinations that also cancel y within tolerance.
  const solutions: number[][] = [];
  const step = 360 / g.perCircle;
  const dirs = Array.from({ length: half }, (_, k) => ({
    x: Math.cos((k * step * Math.PI) / 180),
    y: Math.sin((k * step * Math.PI) / 180),
  }));
  const tx = -dx / g.unit;
  const ty = -dy / g.unit;
  const range = half <= 3 ? 8 : 5;
  const nets = Array(half).fill(0);
  const search = (k: number, sx: number, sy: number) => {
    if (k === half) {
      const n0f = tx - sx;
      for (const n0 of [2 * Math.floor(n0f / 2), 2 * Math.ceil(n0f / 2)]) {
        const ex = (n0 + sx - tx) * g.unit;
        const ey = (sy - ty) * g.unit;
        if (Math.hypot(ex, ey) <= g.tolerance) solutions.push([n0, ...nets.slice(1)]);
      }
      return;
    }
    for (let m = -range; m <= range; m++) {
      nets[k] = 2 * m;
      search(k + 1, sx + 2 * m * dirs[k].x, sy + 2 * m * dirs[k].y);
    }
  };
  if (half >= 1) search(1, 0, 0);
  if (!solutions.length) return undefined;

  for (const net of shuffle(rng, solutions).slice(0, 6)) {
    const s = Array(m).fill(0);
    let ok = true;
    // for long runs, only one pair of opposite sides is lengthened (there aren't enough straights for all)
    const longSide = randInt(rng, 0, half - 1);
    for (let k = 0; k < half && ok; k++) {
      // straights are 2 units long: 2*(sA - sB) = net_k
      if (net[k] % 2 !== 0) {
        ok = false;
        break;
      }
      const d = net[k] / 2;
      const A = runsOf(k);
      const B = runsOf(k + half);
      // extra straights on both sides keep the loop closed; filling uses more of them
      // long runs leave room for passing loops (a branch needs about 3 1/2 straights to swing out and back)
      const extra =
        A.length && B.length
          ? budget.fill === 'long'
            ? k === longSide
              ? randInt(rng, 3, 5)
              : 0
            : budget.fill
              ? randInt(rng, 0, 3)
              : rng() < 0.5
                ? 0
                : randInt(rng, 0, 2)
          : 0;
      let sA = Math.max(d, 0) + extra;
      let sB = Math.max(-d, 0) + extra;
      if ((sA > 0 && !A.length) || (sB > 0 && !B.length)) {
        ok = false;
        break;
      }
      if (budget.fill === 'long') {
        // keep each side's straights together in one long run
        if (sA > 0) s[pick(rng, A)] += sA;
        if (sB > 0) s[pick(rng, B)] += sB;
      } else {
        while (sA-- > 0) s[pick(rng, A)]++;
        while (sB-- > 0) s[pick(rng, B)]++;
      }
    }
    if (!ok) continue;
    if (peak && s[lastUp] < 1) continue;
    if (s.reduce((a, b) => a + b, 0) > budget.straight) continue;
    const slots: Slot[] = [];
    for (let i = 0; i < m; i++) {
      slots.push({ kind: 'curve', turn: word[i], climb: climbs[i] });
      for (let j = 0; j < s[i]; j++) slots.push({ kind: 'straight' });
    }
    return { word, slots, ramps: 2 * rampPairs };
  }
  return undefined;
}

interface Built {
  pieces: PlacedPiece[];
  /** uid for each slot, in loop order */
  order: string[];
}

function buildLoop(cat: Catalog, pools: Pools, plan: LoopPlan, owned: Counts, priority: Map<string, number>): Built | undefined {
  const avail = { ...owned };
  // Prioritize one copy of each requested feature, then resume normal stock order.
  const rank = (code: string, fallback: number) => (avail[code] === owned[code] ? (priority.get(code) ?? fallback) : fallback);
  const steps: ChainStep[] = [];
  // track the level so raised sections get support-friendly pieces
  let z = 0;
  for (const slot of plan.slots) {
    let code: string | undefined;
    if (slot.kind === 'curve' && slot.climb !== 0) {
      // up through turn t: a ramp turning t going up, entered low. Down: one turning -t, entered high.
      const pool = pools.rampByTurn[slot.turn * slot.climb] ?? [];
      code = takeFrom(avail, pool, (c) => rank(c, prefIndex(c)));
      if (!code) return undefined;
      steps.push(slot.climb > 0 ? { code, inPort: 'a', outPort: 'b' } : { code, inPort: 'b', outPort: 'a' });
      z += slot.climb;
    } else if (slot.kind === 'curve') {
      code = takeFrom(avail, pools.curve, (c) => rank(c, z > 0 && c === 'CU4' ? -1 : prefIndex(c)));
      if (!code) return undefined;
      steps.push({ code, inPort: slot.turn > 0 ? 'a' : 'b', outPort: slot.turn > 0 ? 'b' : 'a' });
    } else {
      code = takeFrom(avail, pools.straight, (c) => rank(c, z > 0 && (c === 'TU4' || c === 'ES3') ? -1 : prefIndex(c)));
      if (!code) return undefined;
      steps.push({ code, inPort: 'a', outPort: 'b' });
    }
  }
  const { pieces, end } = placeChain(cat, startPose(), steps);
  const first = worldPorts(cat, pieces[0]).find((p) => p.port === steps[0].inPort)!;
  if (!portsMate(end, first, cat.params)) return undefined;
  return { pieces, order: pieces.map((p) => p.uid) };
}

// ---------------------------------------------------------------- decoration

interface DecorState {
  pieces: PlacedPiece[];
  order: string[];
  avail: Counts;
  features: string[];
  /** When set, changes that need more supports than these owned pieces provide are refused. */
  supportsOwned?: Counts;
  /** Switches next to a ramp in the current pieces (so a change can be refused for adding one). */
  onGrade?: number;
  /** Track and body points of the current pieces, for a fast first check of new track. */
  grid?: SampleGrid;
}

/** Level of the track on top of the bucket. */
const BUCKET_LEVEL = 4;

const SWITCH_RIGHT = ['TR', 'SWB'];
const SWITCH_LEFT = ['TL'];

function piecePortPose(cat: Catalog, piece: PlacedPiece, port: string): WorldPort {
  return worldPorts(cat, piece).find((p) => p.port === port)!;
}

/** Replace a straight in the loop with another same-length piece entered through `inPort`. */
function replaceInline(cat: Catalog, st: DecorState, uid: string, code: string, inPort: string): PlacedPiece {
  const old = st.pieces.find((p) => p.uid === uid)!;
  const a = piecePortPose(cat, old, 'a');
  const target: Pose = { x: a.x, y: a.y, dir: normDeg(a.dir + 180), z: a.z };
  const { piece } = placeAt(cat, target, code, inPort, uid);
  return piece;
}

function gridOf(cat: Catalog, pieces: PlacedPiece[]): SampleGrid {
  const g = new SampleGrid(cat.params.trackWidth);
  for (const p of pieces) {
    for (const s of worldSamples(cat, p)) g.add(s);
    g.add(worldBlockers(cat, p));
  }
  return g;
}

/**
 * Bounded search for a chain of straights/curves from `from` (an outward port) that
 * mates with `to`. Used to close passing loops between two switch branches.
 */
function connectPorts(
  cat: Catalog,
  pools: Pools,
  existing: PlacedPiece[],
  from: WorldPort,
  to: WorldPort,
  avail: Counts,
  maxDepth: number,
): PlacedPiece[] | undefined {
  const params = cat.params;
  const grid = gridOf(cat, existing);
  const gap = params.trackWidth * 0.85;
  const S = params.straight;
  const moves: { pool: string[]; inPort: string; outPort: string }[] = [
    { pool: pools.straight, inPort: 'a', outPort: 'b' },
    { pool: pools.curve, inPort: 'a', outPort: 'b' },
    { pool: pools.curve, inPort: 'b', outPort: 'a' },
  ];
  const path: PlacedPiece[] = [];
  const pathSamples: Sample[][] = [];
  let found: PlacedPiece[] | undefined;
  let nodes = 0;
  const rec = (cur: Pose, depth: number) => {
    if (found || nodes++ > 4000) return;
    if (path.length > 0 && portsMate(cur, to, params)) {
      found = [...path];
      return;
    }
    if (depth === 0) return;
    if (dist(cur, to) > depth * S + params.joinTolerance) return;
    const options = moves
      .map((m) => {
        const code = m.pool.find((c) => (avail[c] ?? 0) > 0);
        if (!code) return undefined;
        const { piece, ports } = placeAt(cat, cur, code, m.inPort);
        const out = ports.find((p) => p.port === m.outPort)!;
        return { code, piece, out, d: dist(out, to) };
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
      .sort((a, b) => a.d - b.d);
    for (const o of options) {
      const samples = worldSamples(cat, o.piece).flat();
      const ignore = [cur, o.out, to, from];
      if (grid.hits(samples, gap, params.clearanceLevels, ignore, params.trackWidth)) continue;
      // the new piece must not fold back onto the path built so far (skip the piece it joins)
      const local = new SampleGrid(params.trackWidth);
      pathSamples.slice(0, -1).forEach((ss) => local.add(ss));
      if (local.hits(samples, gap, params.clearanceLevels, ignore, params.trackWidth)) continue;
      avail[o.code]--;
      path.push(o.piece);
      pathSamples.push(samples);
      rec(o.out, depth - 1);
      path.pop();
      pathSamples.pop();
      avail[o.code]++;
      if (found) return;
    }
  };
  rec(from, maxDepth);
  if (found) for (const p of found) avail[p.code]--;
  return found;
}

/** Runs of consecutive ground-level straights in loop order (indices into order). */
function straightRuns(cat: Catalog, st: DecorState, pools: Pools): number[][] {
  const byUid = new Map(st.pieces.map((p) => [p.uid, p]));
  const runs: number[][] = [];
  let cur: number[] = [];
  st.order.forEach((uid, i) => {
    const p = byUid.get(uid)!;
    const flat = cat.get(p.code).ports.every((q) => q.z + p.z === p.z) && p.z === 0;
    if (pools.straight.includes(p.code) && flat) cur.push(i);
    else {
      if (cur.length) runs.push(cur);
      cur = [];
    }
  });
  if (cur.length) runs.push(cur);
  return runs;
}

/**
 * Accept `next` as the layout if its shape is sound: no errors, open ends or misaligned joints; within the supports
 * owned (when that's required); and, with `noNewGrade`, no more switches next to a ramp than before. One quick
 * validation covers all of it.
 */
function tryCommit(cat: Catalog, st: DecorState, next: PlacedPiece[], noNewGrade = false): boolean {
  // fast first check: new track mustn't run into what's already there (ignoring where it joins)
  const prior = new Set(st.pieces.map((p) => p.uid));
  const added = next.filter((p) => !prior.has(p.uid));
  if (added.length) {
    st.grid ??= gridOf(cat, st.pieces);
    const changed = next.filter((p) => !added.includes(p) && st.pieces.find((q) => q.uid === p.uid) !== p);
    const joints = [...added, ...changed].flatMap((p) => worldPorts(cat, p));
    const gap = cat.params.trackWidth * 0.85;
    if (added.some((p) => st.grid!.hits(worldSamples(cat, p).flat(), gap, cat.params.clearanceLevels, joints, cat.params.trackWidth))) {
      return false;
    }
  }
  const v = validateLayout(cat, next, { quick: true, owned: st.supportsOwned });
  const bad = v.issues.some((i) => i.severity === 'error' || i.rule === 'open-end' || i.rule === 'misaligned');
  if (bad) return false;
  if (st.supportsOwned && Object.keys(v.supports.unsupported).length) return false;
  const grade = v.issues.filter((i) => i.rule === 'switch-on-grade').length;
  if (noNewGrade && grade > (st.onGrade ?? Infinity)) return false;
  st.pieces = next;
  st.onGrade = grade;
  st.grid = undefined;
  return true;
}

function withReplaced(st: DecorState, repl: PlacedPiece[], extra: PlacedPiece[] = []): PlacedPiece[] {
  const m = new Map(repl.map((p) => [p.uid, p]));
  return [...st.pieces.map((p) => m.get(p.uid) ?? p), ...extra];
}

function giveBack(st: DecorState, codes: string[]) {
  for (const c of codes) st.avail[c] = (st.avail[c] ?? 0) + 1;
}

function addStation(cat: Catalog, st: DecorState, pools: Pools, rng: Rng, withStation: boolean): boolean {
  const need = withStation ? ['PR', 'LS', 'PL'] : ['PR', 'PL'];
  if (need.some((c) => !cat.has(c) || (st.avail[c] ?? 0) < 1)) return false;
  // make the passing section long enough to hold a train clear of both switches:
  // k extra straights on the main line between the switches, and k matching ones on the second lane
  const S = cat.params.straight;
  const base = withStation ? S : 0;
  const k = Math.max(0, Math.ceil((cat.params.trainLength - base) / S));
  const laneAvail = { ...st.avail };
  const lane: string[] = [];
  for (let i = 0; i < k; i++) {
    const c = takeFrom(laneAvail, pools.straight);
    if (!c) return false;
    lane.push(c);
  }
  const width = need.length + k;
  for (const run of shuffle(rng, straightRuns(cat, st, pools))) {
    if (run.length < width) continue;
    const startIdx = randInt(rng, 0, run.length - width);
    const window = run.slice(startIdx, startIdx + width).map((i) => st.order[i]);
    const firstUid = window[0];
    const lastUid = window[width - 1];
    const lsUid = withStation ? window[width - 2] : undefined;
    for (const mirrored of shuffle(rng, [false, true])) {
      // right-hand lane: PR fwd, straights, [LS fwd], PL rev. Left-hand: PL fwd, straights, [LS rev], PR rev.
      const first = replaceInline(cat, st, firstUid, mirrored ? 'PL' : 'PR', 'a');
      const last = replaceInline(cat, st, lastUid, mirrored ? 'PR' : 'PL', 'b');
      const ls = lsUid ? replaceInline(cat, st, lsUid, 'LS', mirrored ? 'b' : 'a') : undefined;
      const laneChain = placeChain(
        cat,
        piecePortPose(cat, first, 'c'),
        lane.map((code) => ({ code, inPort: 'a', outPort: 'b' })),
      ).pieces;
      const freed = [firstUid, lastUid, ...(lsUid ? [lsUid] : [])].map((u) => st.pieces.find((p) => p.uid === u)!.code);
      if (!tryCommit(cat, st, withReplaced(st, [first, last, ...(ls ? [ls] : [])], laneChain))) continue;
      st.avail = laneAvail;
      giveBack(st, freed);
      need.forEach((c) => st.avail[c]--);
      st.features.push(withStation ? 'Loading station with two lanes' : 'Double-track passing section');
      return true;
    }
  }
  return false;
}

function addSiding(cat: Catalog, st: DecorState, pools: Pools, rng: Rng): boolean {
  // a pair of switches on the loop whose branches are joined by a new track
  const right = SWITCH_RIGHT.filter((c) => cat.has(c) && (st.avail[c] ?? 0) > 0);
  const left = SWITCH_LEFT.filter((c) => cat.has(c) && (st.avail[c] ?? 0) > 0);
  const runs = straightRuns(cat, st, pools).filter((r) => r.length >= 2);
  for (const run of shuffle(rng, runs)) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const i = randInt(rng, 0, run.length - 2);
      const j = randInt(rng, i + 1, run.length - 1);
      const uA = st.order[run[i]];
      const uB = st.order[run[j]];
      // facing switch at A diverging to one side; trailing switch at B joining from the same side
      for (const side of shuffle(rng, ['right', 'left'] as const)) {
        const codeA = side === 'right' ? right[0] : left[0];
        // trailing (entered at b) switch whose branch is on the same side must be the other hand
        const codeB = side === 'right' ? left[0] : (right.find((c) => c !== codeA) ?? right[0]);
        if (!codeA || !codeB) continue;
        if (codeA === codeB && (st.avail[codeA] ?? 0) < 2) continue;
        const pA = replaceInline(cat, st, uA, codeA, 'a');
        const pB = replaceInline(cat, st, uB, codeB, 'b');
        const base = withReplaced(st, [pA, pB]);
        const from = piecePortPose(cat, pA, 'c');
        const to = piecePortPose(cat, pB, 'c');
        const avail = { ...st.avail };
        avail[codeA]--;
        avail[codeB]--;
        if ((avail[codeA] ?? 0) < 0 || (avail[codeB] ?? 0) < 0) continue;
        // the two replaced straights become available again
        const freed = [st.pieces.find((p) => p.uid === uA)!.code, st.pieces.find((p) => p.uid === uB)!.code];
        freed.forEach((c) => (avail[c] = (avail[c] ?? 0) + 1));
        const link = connectPorts(cat, pools, base, from, to, avail, 8);
        if (!link) continue;
        if (!tryCommit(cat, st, [...base, ...link])) continue;
        st.avail = avail;
        st.features.push('Passing loop');
        return true;
      }
    }
  }
  return false;
}

function addSpur(cat: Catalog, st: DecorState, pools: Pools, rng: Rng): boolean {
  const buffer = pools.buffer.find((c) => (st.avail[c] ?? 0) > 0);
  if (!buffer) return false;
  const switches = [...SWITCH_RIGHT, ...SWITCH_LEFT].filter((c) => cat.has(c) && (st.avail[c] ?? 0) > 0);
  if (!switches.length) return false;
  const runs = straightRuns(cat, st, pools);
  for (const run of shuffle(rng, runs)) {
    for (const idx of shuffle(rng, run).slice(0, 3)) {
      const uid = st.order[idx];
      for (const code of shuffle(rng, switches)) {
        for (const inPort of shuffle(rng, ['a', 'b'])) {
          const sw = replaceInline(cat, st, uid, code, inPort);
          const freed = st.pieces.find((p) => p.uid === uid)!.code;
          const avail = { ...st.avail, [freed]: (st.avail[freed] ?? 0) + 1 };
          avail[code]--;
          const branch = piecePortPose(cat, sw, 'c');
          // enough straights to hold a train clear of the switch, then the buffer
          const minLen = Math.ceil(cat.params.trainLength / cat.params.straight);
          for (const len of [minLen, minLen + 1]) {
            const a2 = { ...avail };
            const steps: ChainStep[] = [];
            let ok = true;
            for (let k = 0; k < len; k++) {
              const s = takeFrom(a2, pools.straight);
              if (!s) {
                ok = false;
                break;
              }
              steps.push({ code: s, inPort: 'a', outPort: 'b' });
            }
            if (!ok) continue;
            const buf = takeFrom(a2, [buffer]);
            if (!buf) continue;
            const chain = placeChain(cat, branch, steps);
            const { piece: bp } = placeAt(cat, chain.end, buf, 'a');
            if (!tryCommit(cat, st, [...withReplaced(st, [sw]), ...chain.pieces, bp])) continue;
            st.avail = a2;
            st.features.push('Siding with buffer stop');
            return true;
          }
        }
      }
    }
  }
  return false;
}

/** Loop straights at ground level or at `level`, with each one's piece. */
function loopStraights(cat: Catalog, st: DecorState, pools: Pools, level: number): PlacedPiece[] {
  const byUid = new Map(st.pieces.map((p) => [p.uid, p]));
  return st.order
    .map((uid) => byUid.get(uid)!)
    .filter((p) => pools.straight.includes(p.code) && cat.get(p.code).ports.every((q) => q.z + p.z === level));
}

/** Run the loop over the top of the bucket: one of its top tracks replaces a straight at level 4. */
function addBucketTop(cat: Catalog, st: DecorState, pools: Pools, rng: Rng): boolean {
  if (!cat.has('BKT') || (st.avail.BKT ?? 0) < 1) return false;
  for (const p of shuffle(rng, loopStraights(cat, st, pools, BUCKET_LEVEL))) {
    // either top track, either way round
    for (const inPort of shuffle(rng, ['a', 'b', 'c', 'd'])) {
      const bucket = replaceInline(cat, st, p.uid, 'BKT', inPort);
      if (!tryCommit(cat, st, withReplaced(st, [bucket]))) continue;
      giveBack(st, [p.code]);
      st.avail.BKT--;
      st.features.push('Runs over the top of the track bucket');
      return true;
    }
  }
  return false;
}

/** Stand the bucket over a ground-level straight of the loop, so trains run through its tunnel. */
function addBucketTunnel(cat: Catalog, st: DecorState, pools: Pools, rng: Rng): boolean {
  if (!cat.has('BKT') || (st.avail.BKT ?? 0) < 1) return false;
  const tunnelLength = cat.get('BKT').bodyRect ? cat.get('BKT').ports.find((q) => q.id === 'b')!.x : 0;
  for (const p of shuffle(rng, loopStraights(cat, st, pools, 0)).slice(0, 8)) {
    const a = piecePortPose(cat, p, 'a');
    const b = piecePortPose(cat, p, 'b');
    const len = dist(a, b);
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const rot = normDeg((Math.atan2(uy, ux) * 180) / Math.PI);
    // centre the tunnel on the middle of the straight
    const off = (len - tunnelLength) / 2;
    const bucket: PlacedPiece = { uid: newUid(), code: 'BKT', x: a.x + ux * off, y: a.y + uy * off, rot, z: 0 };
    if (!tryCommit(cat, st, [...st.pieces, bucket])) continue;
    st.avail.BKT--;
    st.features.push('Tunnel through the track bucket');
    return true;
  }
  return false;
}

/**
 * Put the bucket lid in place of a straight at level 1 and use its side forks as track: either a balloon loop
 * joining its left and right forks (trains can turn round on it), or one fork running to a switch on another
 * level-1 straight, with a buffer stop on the other.
 */
function addLidLoop(cat: Catalog, st: DecorState, pools: Pools, rng: Rng): boolean {
  if (!cat.has('XB') || (st.avail.XB ?? 0) < 1) return false;
  const level1 = loopStraights(cat, st, pools, 1);
  const switches = [...SWITCH_RIGHT, ...SWITCH_LEFT].filter((c) => cat.has(c));
  for (const p of shuffle(rng, level1).slice(0, 4)) {
    for (const inPort of shuffle(rng, ['a', 'b'])) {
      const lid = replaceInline(cat, st, p.uid, 'XB', inPort);
      const base = withReplaced(st, [lid]);
      const avail = { ...st.avail, [p.code]: (st.avail[p.code] ?? 0) + 1 };
      avail.XB--;
      const fork = (port: string) => piecePortPose(cat, lid, port);
      // balloon: left fork round to the right fork
      const balloon = connectPorts(cat, pools, base, fork('c'), fork('d'), { ...avail }, 9);
      if (balloon) {
        const used = { ...avail };
        for (const q of balloon) used[q.code]--;
        if (tryCommit(cat, st, [...base, ...balloon])) {
          st.avail = used;
          st.features.push('Balloon loop on the bucket lid');
          return true;
        }
      }
      // one fork to a switch on another level-1 straight, a buffer on the other
      const buffer = pools.buffer.find((c) => (avail[c] ?? 0) > 0);
      if (!buffer) continue;
      for (const other of shuffle(
        rng,
        level1.filter((q) => q.uid !== p.uid),
      ).slice(0, 3)) {
        const code = switches.find((c) => (avail[c] ?? 0) > 0);
        if (!code) break;
        for (const [use, cap] of shuffle(rng, [
          ['c', 'd'],
          ['d', 'c'],
        ])) {
          const sw = replaceInline(cat, st, other.uid, code, pick(rng, ['a', 'b']));
          const a2 = { ...avail, [other.code]: (avail[other.code] ?? 0) + 1 };
          a2[code]--;
          const next = withReplaced(st, [lid, sw]);
          const link = connectPorts(cat, pools, next, fork(use), piecePortPose(cat, sw, 'c'), a2, 9);
          if (!link) continue;
          a2[buffer]--;
          const end = placeAt(cat, fork(cap), buffer, 'a').piece;
          if (!tryCommit(cat, st, [...next, ...link, end])) continue;
          st.avail = a2;
          st.features.push('Second loop from the bucket lid fork');
          return true;
        }
      }
    }
  }
  return false;
}

/** Put the bucket lid in place of a straight at level 1: it holds itself up, and its side legs end in buffer stops. */
function addLidFork(cat: Catalog, st: DecorState, pools: Pools, rng: Rng): boolean {
  if (!cat.has('XB') || (st.avail.XB ?? 0) < 1) return false;
  const buffers = pools.buffer.flatMap((c) => Array(Math.max(0, st.avail[c] ?? 0)).fill(c) as string[]);
  if (buffers.length < 2) return false;
  for (const p of shuffle(rng, loopStraights(cat, st, pools, 1)).slice(0, 6)) {
    for (const inPort of shuffle(rng, ['a', 'b'])) {
      const lid = replaceInline(cat, st, p.uid, 'XB', inPort);
      const ends = ['c', 'd'].map((port) => placeAt(cat, piecePortPose(cat, lid, port), buffers[port === 'c' ? 0 : 1], 'a').piece);
      if (!tryCommit(cat, st, withReplaced(st, [lid], ends))) continue;
      giveBack(st, [p.code]);
      st.avail.XB--;
      st.avail[buffers[0]]--;
      st.avail[buffers[1]]--;
      st.features.push('Bucket lid as a raised 3-way fork');
      return true;
    }
  }
  return false;
}

/**
 * Join two straights on different sides of the loop with a pair of switches and a new track between them,
 * giving a second loop through the middle.
 */
function addSecondLoop(cat: Catalog, st: DecorState, pools: Pools, rng: Rng): boolean {
  const switches = [...SWITCH_RIGHT, ...SWITCH_LEFT].filter((c) => cat.has(c));
  const runs = straightRuns(cat, st, pools);
  if (runs.length < 2) return false;
  let tries = 0;
  for (let attempt = 0; attempt < 12 && tries < 8; attempt++) {
    const [r1, r2] = shuffle(rng, runs).slice(0, 2);
    const uA = st.order[pick(rng, r1)];
    const uB = st.order[pick(rng, r2)];
    // spend the most plentiful switches, so a left and a right stay for passing loops
    const byStock = [...switches].sort((x, y) => (st.avail[y] ?? 0) - (st.avail[x] ?? 0));
    const codeA = rng() < 0.75 ? byStock[0] : pick(rng, switches);
    const codeB = rng() < 0.75 ? byStock[0] : pick(rng, switches);
    const avail = { ...st.avail };
    avail[codeA] = (avail[codeA] ?? 0) - 1;
    avail[codeB] = (avail[codeB] ?? 0) - 1;
    if (avail[codeA] < 0 || avail[codeB] < 0) continue;
    const pA = replaceInline(cat, st, uA, codeA, pick(rng, ['a', 'b']));
    const pB = replaceInline(cat, st, uB, codeB, pick(rng, ['a', 'b']));
    const base = withReplaced(st, [pA, pB]);
    const freed = [st.pieces.find((p) => p.uid === uA)!.code, st.pieces.find((p) => p.uid === uB)!.code];
    freed.forEach((c) => (avail[c] = (avail[c] ?? 0) + 1));
    tries++;
    const link = connectPorts(cat, pools, base, piecePortPose(cat, pA, 'c'), piecePortPose(cat, pB, 'c'), avail, 10);
    if (!link) continue;
    // don't put the new switches straight onto a ramp
    const next = [...base, ...link];
    if (!tryCommit(cat, st, next, true)) continue;
    st.avail = avail;
    st.features.push('Second loop through the middle');
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- branching (closes every fork)

/** Straights anywhere in the layout (main loop or branches) that are level end to end. */
function flatStraights(cat: Catalog, st: DecorState, pools: Pools): PlacedPiece[] {
  return st.pieces.filter((p) => {
    if (!pools.straight.includes(p.code)) return false;
    const z = cat.get(p.code).ports.map((q) => q.z);
    return z.every((v) => v === z[0]);
  });
}

/**
 * Close the open end `from` back into the layout: put a switch on some straight and find exact track from `from`
 * to its branch. Returns the switch, the track and what's left, without changing `st`.
 */
function closeIntoLayout(
  cat: Catalog,
  st: DecorState,
  pools: Pools,
  rng: Rng,
  from: WorldPort,
  base: PlacedPiece[],
  avail: Counts,
  skip: Set<string>,
): { sw: PlacedPiece; track: PlacedPiece[]; avail: Counts } | undefined {
  const switches = [...SWITCH_RIGHT, ...SWITCH_LEFT].filter((c) => cat.has(c) && (avail[c] ?? 0) > 0);
  if (!switches.length) return undefined;
  const view: DecorState = { ...st, pieces: base };
  for (const target of shuffle(
    rng,
    flatStraights(cat, view, pools).filter((q) => !skip.has(q.uid)),
  ).slice(0, 6)) {
    for (const code of shuffle(rng, switches).slice(0, 2)) {
      for (const inPort of shuffle(rng, ['a', 'b'])) {
        const sw = replaceInline(cat, view, target.uid, code, inPort);
        const left = { ...avail, [target.code]: (avail[target.code] ?? 0) + 1 };
        left[code]--;
        const found = findClosure(cat, pools, from, piecePortPose(cat, sw, 'c'), left, { rng, hills: [0, 2], maxLevel: BUCKET_LEVEL })[0];
        if (!found) continue;
        for (const [c, n] of Object.entries(found.used)) left[c] -= n;
        return { sw, track: found.pieces, avail: left };
      }
    }
  }
  return undefined;
}

/** Fork off a straight with a switch and close the branch back into the layout: one more loop. */
function addClosedFork(cat: Catalog, st: DecorState, pools: Pools, rng: Rng): boolean {
  const switches = [...SWITCH_RIGHT, ...SWITCH_LEFT].filter((c) => cat.has(c) && (st.avail[c] ?? 0) > 0);
  if (!switches.length) return false;
  for (const site of shuffle(rng, flatStraights(cat, st, pools)).slice(0, 5)) {
    // spend the most plentiful switch, so the scarce hand stays for later
    const code = rng() < 0.7 ? [...switches].sort((x, y) => (st.avail[y] ?? 0) - (st.avail[x] ?? 0))[0] : pick(rng, switches);
    const fork = replaceInline(cat, st, site.uid, code, pick(rng, ['a', 'b']));
    const avail = { ...st.avail, [site.code]: (st.avail[site.code] ?? 0) + 1 };
    avail[code]--;
    const base = withReplaced(st, [fork]);
    const closed = closeIntoLayout(cat, st, pools, rng, piecePortPose(cat, fork, 'c'), base, avail, new Set([site.uid]));
    if (!closed) continue;
    const next = base.map((p) => (p.uid === closed.sw.uid ? closed.sw : p)).concat(closed.track);
    if (!tryCommit(cat, st, next, true)) continue;
    st.avail = closed.avail;
    st.features.push('Loop closed from a fork');
    return true;
  }
  return false;
}

/** The lid on a level-1 straight with both side forks closed: a balloon loop, or each fork into the layout. */
function addClosedLid(cat: Catalog, st: DecorState, pools: Pools, rng: Rng): boolean {
  if (!cat.has('XB') || (st.avail.XB ?? 0) < 1) return false;
  for (const site of shuffle(rng, loopStraights(cat, st, pools, 1)).slice(0, 4)) {
    for (const inPort of shuffle(rng, ['a', 'b'])) {
      const lid = replaceInline(cat, st, site.uid, 'XB', inPort);
      const base = withReplaced(st, [lid]);
      const avail = { ...st.avail, [site.code]: (st.avail[site.code] ?? 0) + 1 };
      avail.XB--;
      const fork = (port: string) => piecePortPose(cat, lid, port);
      const balloon = findClosure(cat, pools, fork('c'), fork('d'), avail, { rng, hills: [0], maxLevel: BUCKET_LEVEL })[0];
      if (balloon) {
        const left = { ...avail };
        for (const [c, n] of Object.entries(balloon.used)) left[c] -= n;
        if (tryCommit(cat, st, [...base, ...balloon.pieces])) {
          st.avail = left;
          st.features.push('Balloon loop on the bucket lid');
          return true;
        }
      }
      const skip = new Set([site.uid]);
      const first = closeIntoLayout(cat, st, pools, rng, fork('c'), base, avail, skip);
      if (!first) continue;
      const mid = base.map((p) => (p.uid === first.sw.uid ? first.sw : p)).concat(first.track);
      skip.add(first.sw.uid);
      const second = closeIntoLayout(cat, st, pools, rng, fork('d'), mid, first.avail, skip);
      if (!second) continue;
      const next = mid.map((p) => (p.uid === second.sw.uid ? second.sw : p)).concat(second.track);
      if (!tryCommit(cat, st, next)) continue;
      st.avail = second.avail;
      st.features.push('Both bucket lid forks lead into the layout');
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------- scoring

/**
 * Places where track passes over other track with enough headroom (bridges, figure-8 crossovers,
 * ground track through the bucket's tunnel). Nearby points of the same crossing count once.
 */
export function bridgeCrossings(cat: Catalog, pieces: PlacedPiece[]): Vec[] {
  const headroom = cat.params.clearanceLevels;
  const cell = cat.params.straight / 2;
  type Seg = { uid: string; a: Sample; b: Sample };
  const segs: Seg[] = [];
  // a free-standing piece with nothing joined to it (the bucket over a tunnel) carries no train on top
  const linked = new Set([...computeConnectivity(cat, pieces).links.keys()].map((k) => k.split(':')[0]));
  for (const p of pieces.filter((q) => !cat.get(q.code).body || linked.has(q.uid)))
    for (const path of worldSamples(cat, p)) for (let i = 1; i < path.length; i++) segs.push({ uid: p.uid, a: path[i - 1], b: path[i] });
  // bucket segments by every grid cell their bounding box touches
  const grid = new Map<string, number[]>();
  segs.forEach((g, i) => {
    for (let x = Math.floor(Math.min(g.a.x, g.b.x) / cell); x <= Math.floor(Math.max(g.a.x, g.b.x) / cell); x++)
      for (let y = Math.floor(Math.min(g.a.y, g.b.y) / cell); y <= Math.floor(Math.max(g.a.y, g.b.y) / cell); y++) {
        const k = `${x},${y}`;
        (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
      }
  });
  const sites: Vec[] = [];
  const seen = new Set<string>();
  for (const ids of grid.values())
    for (let m = 0; m < ids.length; m++)
      for (let n = m + 1; n < ids.length; n++) {
        const [i, j] = ids[m] < ids[n] ? [ids[m], ids[n]] : [ids[n], ids[m]];
        const key = `${i},${j}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const g = segs[i];
        const h = segs[j];
        if (g.uid === h.uid) continue;
        // where the two centre-lines cross in plan, and the height of each there
        const rx = g.b.x - g.a.x;
        const ry = g.b.y - g.a.y;
        const sx = h.b.x - h.a.x;
        const sy = h.b.y - h.a.y;
        const den = rx * sy - ry * sx;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((h.a.x - g.a.x) * sy - (h.a.y - g.a.y) * sx) / den;
        const u = ((h.a.x - g.a.x) * ry - (h.a.y - g.a.y) * rx) / den;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        const zg = g.a.z + t * (g.b.z - g.a.z);
        const zh = h.a.z + u * (h.b.z - h.a.z);
        if (Math.abs(zg - zh) < headroom - 1e-6) continue;
        const at = { x: g.a.x + t * rx, y: g.a.y + t * ry };
        if (!sites.some((q) => dist(q, at) < cat.params.straight)) sites.push(at);
      }
  return sites;
}

/** Highest level any track a train can use reaches (the bucket's unused top doesn't count). */
function trackMaxLevel(cat: Catalog, pieces: PlacedPiece[]): number {
  const conn = computeConnectivity(cat, pieces);
  const idle = idlePorts(cat, pieces, conn);
  return Math.max(0, ...conn.ports.filter((q) => !idle.has(portKey(q))).map((q) => q.z));
}

/** Total centre-line length of all track, mm. */
function trackLength(cat: Catalog, pieces: PlacedPiece[]): number {
  let total = 0;
  for (const p of pieces)
    for (const path of worldSamples(cat, p)) for (let i = 1; i < path.length; i++) total += dist(path[i - 1], path[i]);
  return total;
}

/** Share of the track (by length) that runs above the floor. */
function raisedShare(cat: Catalog, pieces: PlacedPiece[]): number {
  let raised = 0;
  let total = 0;
  for (const p of pieces)
    for (const path of worldSamples(cat, p))
      for (let i = 1; i < path.length; i++) {
        const d = dist(path[i - 1], path[i]);
        total += d;
        if ((path[i - 1].z + path[i].z) / 2 > 0.5) raised += d;
      }
  return total ? raised / total : 0;
}

/** Points for each part of the score, so the UI can explain it. */
export const SCORE_WEIGHTS = {
  /** Points for using all the track you own (scaled by the share used). */
  piecesUsed: 60,
  /** The same, when asked to use all the pieces. */
  piecesUsedAll: 250,
  /** Points for each loop beyond the first. */
  perLoop: 15,
  /** The same, when asked for many loops. */
  perLoopMany: 40,
  maxLoops: 4,
  continuousRunning: 20,
  perFeature: 8,
  perCrossing: 30,
  maxCrossings: 3,
  perLevel: 10,
  raisedShare: 30,
  /** Points per unit of coverage (track area / footprint area). */
  compactness: 150,
  maxCompactness: 45,
} as const;

/**
 * Independent loops in the track: joins minus junctions plus separate sections (the graph's cycle count). Each
 * separate route through a piece is its own junction, so the station's two lanes or a crossing's two tracks don't
 * join. A plain oval or figure-8 is 1; each passing loop, station double track or loop across the middle adds one.
 */
export function countLoops(cat: Catalog, pieces: PlacedPiece[], existing?: ReturnType<typeof computeConnectivity>): number {
  const track = pieces.filter((p) => cat.get(p.code).isTrack);
  const conn = existing ?? computeConnectivity(cat, track);
  // node for each port: the piece plus the group of ports its routes join
  const nodeOf = new Map<string, string>();
  for (const p of track) {
    const t = cat.get(p.code);
    for (const port of t.ports) {
      if (nodeOf.has(`${p.uid}:${port.id}`)) continue;
      const stack = [port.id];
      const seen = new Set(stack);
      while (stack.length)
        for (const next of t.routes[stack.pop()!] ?? [])
          if (!seen.has(next)) {
            seen.add(next);
            stack.push(next);
          }
      seen.forEach((id) => nodeOf.set(`${p.uid}:${id}`, `${p.uid}#${port.id}`));
    }
  }
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    if (!parent.has(x)) parent.set(x, x);
    while (parent.get(x) !== x) x = parent.get(x)!;
    return x;
  };
  let edges = 0;
  for (const [k, mate] of conn.links) {
    const other = `${mate.uid}:${mate.port}`;
    if (k > other) continue; // each join once
    edges++;
    parent.set(find(nodeOf.get(k)!), find(nodeOf.get(other)!));
  }
  // only junctions something is joined to (the bucket's unused top doesn't count)
  const joined = new Set([...conn.links.keys()].map((k) => nodeOf.get(k)!));
  const sections = new Set([...joined].map(find)).size;
  return Math.max(0, edges - joined.size + sections);
}

function scoreCandidate(
  cat: Catalog,
  pieces: PlacedPiece[],
  owned: Counts,
  features: string[],
  useAll = false,
  manyLoops = false,
  improvised = false,
) {
  const W = SCORE_WEIGHTS;
  const v = validateLayout(cat, pieces, { owned });
  const trackOwned = Object.entries(owned).reduce((a, [c, n]) => a + (cat.has(c) && cat.get(c).isTrack ? n : 0), 0);
  const used = pieces.length;
  const breakdown: Record<string, number> = {};
  breakdown['Pieces used'] = Math.round((useAll ? W.piecesUsedAll : W.piecesUsed) * Math.min(1, used / Math.max(1, trackOwned)));
  breakdown['Continuous running'] = v.running.onCycle.size > 0 ? W.continuousRunning : -50;
  breakdown['Track features'] = features.length * W.perFeature;
  // bridges: track crossing over other track
  const crossings = bridgeCrossings(cat, pieces).length;
  breakdown['Bridge crossings'] = W.perCrossing * Math.min(crossings, W.maxCrossings);
  // verticality: how high it climbs, and how much of it is up in the air
  const maxZ = trackMaxLevel(cat, pieces);
  breakdown['Height'] = W.perLevel * maxZ + Math.round(W.raisedShare * raisedShare(cat, pieces));
  // compactness: how densely the track fills its footprint
  const b = layoutBounds(cat, pieces);
  const coverage = (trackLength(cat, pieces) * cat.params.trackWidth) / Math.max(1, b.width * b.height);
  breakdown['Compact'] = Math.round(Math.min(W.maxCompactness, W.compactness * coverage));
  const loops = countLoops(cat, pieces, v.conn);
  breakdown['Loops'] = (manyLoops ? W.perLoopMany : W.perLoop) * Math.min(Math.max(0, loops - 1), W.maxLoops);
  const rev = v.issues.filter((i) => i.rule === 'reverse-curve').length;
  breakdown['S-bends'] = -6 * rev;
  // ramps back to back are how the bucket sets climb, so a long climb costs less than other warnings
  const steep = v.issues.filter((i) => i.rule === 'steep-climb').length;
  const warn = v.issues.filter((i) => i.severity === 'warning' && i.rule !== 'steep-climb').length;
  breakdown['Warnings'] = -8 * warn;
  breakdown['Long climbs'] = -2 * steep;
  const unsupported = Object.values(v.supports.unsupported).reduce((a, b) => a + b, 0);
  // improvised supports are fine when asked for; otherwise the layout isn't offered at all (see the driver)
  breakdown[improvised ? 'Improvised supports' : 'Unsupported joints'] = (improvised ? -2 : -6) * unsupported;
  const errors = v.issues.filter((i) => i.severity === 'error').length;
  breakdown['Errors'] = -100 * errors;
  const score = Object.values(breakdown).reduce((a, b) => a + b, 0);
  return {
    score,
    breakdown,
    issues: v.issues,
    conn: v.conn,
    valid: errors === 0,
    crossings,
    used,
    trackOwned,
    loops,
    unsupported,
    joints: v.supports.joints,
    usedSupports: v.supports.used,
  };
}

function describe(word: TurnWord, features: string[], maxZ: number, crossings = 0, loops = 1): string {
  const net = word.reduce((a, b) => a + b, 0);
  const hasLeft = word.some((t) => t < 0);
  let shape = net === 0 ? 'Figure-8' : hasLeft ? 'Bent loop' : 'Oval loop';
  if (crossings > 0 && net !== 0) shape += ' with bridge';
  else if (maxZ > 0 && net !== 0) shape += ' with hill';
  if (features.some((f) => f.includes('station'))) shape += ' + station';
  else if (features.some((f) => f.includes('Passing') || f.includes('Double'))) shape += ' + passing loop';
  if (features.some((f) => f.includes('Siding'))) shape += ' + siding';
  if (loops >= 3) shape += ` (${loops} loops)`;
  return shape;
}

// ---------------------------------------------------------------- driver

export function generateLayouts(cat: Catalog, opts: AutoGenOptions): Candidate[] {
  const owned = opts.owned;
  const rng = mulberry32(opts.seed ?? Date.now());
  const budgetMs = opts.timeBudgetMs ?? 2500;
  const t0 = Date.now();
  const priority = new Map<string, number>();
  for (const code of opts.favorites ?? []) priority.set(code, -2);
  for (const code of opts.required ?? []) {
    if (!cat.has(code) || !(owned[cat.get(code).stockCode] > 0)) return [];
    priority.set(code, -3);
  }
  const pools = piecePools(cat);
  const nCurves = poolCount(owned, pools.curve);
  const nStraight = poolCount(owned, pools.straight);
  const rampsOwned = { 1: poolCount(owned, pools.rampByTurn[1]), [-1]: poolCount(owned, pools.rampByTurn[-1]) };
  const nRamp = rampsOwned[1] + rampsOwned[-1];
  const angle = cat.standardTurn();
  const perCircle = Math.round(360 / angle);
  const style = opts.style ?? 'any';
  // climbing pieces are curves too, so they count towards the turns of a loop
  const nTurns = nCurves + nRamp;
  if (nTurns < perCircle - 2) return [];
  const geom: LoopGeometry = {
    perCircle,
    unit: cat.params.straight / 2,
    radius: cat.params.curveRadius,
    angle,
    tolerance: Math.min(cat.params.joinTolerance * 0.75, 9),
    maxLevel: 3,
  };

  const words = closingWords(nTurns, angle, style !== 'loop').filter((w) => {
    const net = w.reduce((a, b) => a + b, 0);
    if (style === 'loop') return net !== 0;
    if (style === 'figure8') return net === 0;
    return true;
  });
  if (!words.length) return [];
  // mirror images too
  const allWords = [...words, ...words.filter((w) => w.some((t) => t < 0)).map((w) => w.map((t) => -t))];

  const fig8Words = allWords.filter((w) => w.reduce((a, b) => a + b, 0) === 0);
  const longest = Math.max(...allWords.map((w) => w.length));
  const longWords = allWords.filter((w) => w.length >= longest - 1);
  // plain ovals (and figure-8s) with few curves leave long straight sides for passing loops and cross-overs
  const ovalWords = allWords.filter((w) => w.length <= perCircle + 2 && directionChanges(w) <= 2);

  // the bucket's top tracks are at level 4: reachable with four pairs of ramps
  const canTopBucket = opts.wantElevation !== false && cat.has('BKT') && (owned.BKT ?? 0) > 0 && Math.floor(nRamp / 2) >= BUCKET_LEVEL;

  // using everything climbs as high as it can, but only when supports can be improvised: with just the supports
  // owned, every height is tried and the ones they can hold are kept
  const climbAll = !!opts.useAll && !!opts.improvisedSupports;
  const results = new Map<string, Candidate>();
  // A slot sequence always consumes the same stock within this search. Reuse
  // the bare loop check while still trying independent decorations each time.
  const grades = new Map<string, number>();
  let attempts = 0;
  while (Date.now() - t0 < budgetMs && attempts < (opts.maxAttempts ?? 1_000_000)) {
    attempts++;
    // figure-8s give a bridge crossing, so offer them often when any shape is allowed
    // to use all the pieces, mostly try the longest loops (they use every curve)
    const pool =
      opts.manyLoops && ovalWords.length && rng() < 0.7
        ? ovalWords
        : opts.useAll && rng() < 0.7
          ? longWords
          : style === 'any' && fig8Words.length && rng() < 0.4
            ? fig8Words
            : allWords;
    const word = pick(rng, pool);
    const net = word.reduce((a, b) => a + b, 0);
    // figure-8s need a raised crossing; loops get a hill sometimes when asked
    const maxPairs = Math.min(Math.floor(nRamp / 2), 3);
    let pairs = 0;
    // more climbs make taller layouts; lean towards them
    const climbPairs = () => Math.max(randInt(rng, 1, maxPairs), randInt(rng, 1, maxPairs));
    if (net === 0) {
      if (maxPairs < 1) continue;
      pairs = climbAll ? maxPairs : climbPairs();
    } else if (opts.wantElevation !== false && maxPairs > 0 && (opts.useAll || rng() < (opts.manyLoops ? 0.4 : 0.85))) {
      pairs = climbAll ? maxPairs : climbPairs();
    }
    // sometimes climb to the bucket's top (level 4) to run over it
    const toBucket = canTopBucket && (climbAll || rng() < 0.35);
    if (toBucket) pairs = BUCKET_LEVEL;
    // curves the word needs beyond the climbing ones must be plain curves
    if (word.length - 2 * pairs > nCurves) continue;
    const plan = planLoop(
      rng,
      word,
      toBucket ? { ...geom, maxLevel: BUCKET_LEVEL } : geom,
      { straight: nStraight, rampsOwned, fill: opts.manyLoops ? 'long' : opts.useAll },
      pairs,
      toBucket,
    );
    if (!plan) continue;
    const key = plan.slots.map((s) => (s.kind === 'straight' ? 'S' : String((s.turn > 0 ? 2 : 5) + s.climb))).join('');
    let onGrade = grades.get(key);
    if (onGrade === -1) continue;
    const built = buildLoop(cat, pools, plan, owned, priority);
    if (!built) continue;
    const strict = opts.improvisedSupports ? undefined : owned;
    if (onGrade === undefined) {
      const base = validateLayout(cat, built.pieces, { quick: true, owned: strict });
      const invalid =
        base.issues.some((i) => i.severity === 'error' || i.rule === 'open-end') ||
        (strict && Object.keys(base.supports.unsupported).length > 0);
      onGrade = invalid ? -1 : base.issues.filter((i) => i.rule === 'switch-on-grade').length;
      if (grades.size < 10000) grades.set(key, onGrade);
      if (invalid) continue;
    }

    // decorate
    const avail: Counts = { ...owned };
    for (const [c, n] of Object.entries(pieceCounts(built.pieces, cat))) avail[c] -= n;
    const st: DecorState = {
      pieces: built.pieces,
      order: built.order,
      avail,
      features: [],
      supportsOwned: strict,
      onGrade,
    };
    // a climb to level 4 was made for the bucket: put it there first
    if (toBucket && !addBucketTop(cat, st, pools, rng)) continue;
    const always = !!opts.useAll;
    if (priority.has('LS') || (opts.wantStation !== false && (always || opts.manyLoops || rng() < 0.8)))
      addStation(cat, st, pools, rng, true) || addStation(cat, st, pools, rng, false);
    const many = !!opts.manyLoops;
    if (opts.method === 'branching') {
      // forks anywhere, each closed into a loop; the lid's forks closed too
      const tries = many || always ? 8 : 4;
      for (let i = 0, fails = 0; i < tries && fails < 2; i++) if (!addClosedFork(cat, st, pools, rng)) fails++;
      addClosedLid(cat, st, pools, rng);
      // deliberate dead ends only when asked to use everything
      if (always) for (let i = 0; i < 3 && addSpur(cat, st, pools, rng); i++);
    } else if (many) {
      // loops first, while there are switches for them
      // (passing loops on one side rarely close with 60-degree switches: their branch needs about 3.3 straights,
      // so the offset-switch double track above is the way to get one)
      for (let i = 0; i < 4 && addSecondLoop(cat, st, pools, rng); i++);
    } else if (opts.wantSidings !== false && (always || rng() < 0.35)) addSecondLoop(cat, st, pools, rng);
    if (opts.method !== 'branching') {
      if (always || rng() < 0.5) addLidLoop(cat, st, pools, rng) || addLidFork(cat, st, pools, rng);
      if (opts.wantSidings !== false) {
        if (always || rng() < 0.6) addSiding(cat, st, pools, rng);
        if (always || rng() < 0.7) addSpur(cat, st, pools, rng);
        // using all the pieces: keep adding sidings while there's room for them
        if (always) for (let i = 0; i < 3 && addSpur(cat, st, pools, rng); i++);
      }
    }
    // last, so it doesn't take a straight a station or siding needed
    if (priority.has('BKT') || always || rng() < 0.5) addBucketTunnel(cat, st, pools, rng);

    // fit the space
    let pieces = normalizeOrigin(cat, st.pieces);
    let b = layoutBounds(cat, pieces);
    const W = opts.maxWidth ?? Infinity;
    const D = opts.maxDepth ?? Infinity;
    if (b.width > W || b.height > D) {
      if (b.height <= W && b.width <= D) {
        pieces = normalizeOrigin(cat, rotateLayout(pieces, 90));
        b = layoutBounds(cat, pieces);
      } else continue;
    }
    // landscape orientation reads better
    if (b.height > b.width && b.width <= D && b.height <= W) {
      pieces = normalizeOrigin(cat, rotateLayout(pieces, 90));
      b = layoutBounds(cat, pieces);
    }

    if (opts.locked?.length) {
      const aligned = alignLocked(pieces, opts.locked);
      if (!aligned) continue;
      pieces = aligned;
      b = layoutBounds(cat, pieces);
      if (b.width > W || b.height > D) continue;
    }
    if (opts.maxReach && Math.min(b.width, b.height) > opts.maxReach * 2) continue;
    const counts = pieceCounts(pieces, cat);
    const includes = (code: string) => !!counts[code] || pieces.some((p) => p.code === code);
    if (opts.required?.some((code) => cat.get(code).isTrack && !includes(code))) continue;
    const s = scoreCandidate(cat, pieces, owned, st.features, opts.useAll, opts.manyLoops, opts.improvisedSupports);
    if (!s.valid || opts.required?.some((code) => !cat.get(code).isTrack && !s.usedSupports[code])) continue;
    // only what your supports can hold, unless improvising
    if (s.unsupported > 0 && !opts.improvisedSupports) continue;
    const maxZ = trackMaxLevel(cat, pieces);
    if (opts.requireCapacity && s.issues.some((i) => i.rule === 'capacity')) continue;
    const extra: Record<string, number> = {};
    if (opts.favorites?.length) extra['Favorites'] = 15 * opts.favorites.filter((c) => includes(c) || s.usedSupports[c]).length;
    if (opts.bridgeTarget !== undefined) extra['Bridge target'] = -20 * Math.abs(opts.bridgeTarget - s.crossings);
    if (opts.preferTunnel) extra['Tunnel'] = st.features.some((f) => /tunnel/i.test(f)) ? 45 : 0;
    if (opts.simple)
      extra['Assembly effort'] =
        -pieces.length - 8 * (s.joints.length + pieces.filter((p) => cat.get(p.code).category === 'switch').length);
    if (opts.preset === 'Small Space') extra['Floor area'] = -Math.round((b.width * b.height) / 5000);
    if (opts.preset === 'Mountain Adventure') extra['Mountain'] = 20 * (s.crossings + maxZ);
    let distance = 0;
    if (opts.minRun || opts.preset) {
      // Compare the two default switch settings from the main line.
      const start = s.conn.ports[0];
      if (!start) continue;
      const runs = [new Map<string, number>(), new Map(pieces.map((p) => [p.uid, 1]))].map((branches) =>
        traceRun(cat, pieces, start, branches, s.conn),
      );
      distance = Math.max(...runs.map((r) => (r.end === 'loop' ? r.length : 0)));
      if (opts.minRun && distance < opts.minRun) continue;
      extra['Simulated return'] = runs.filter((r) => r.end === 'loop').length * 8;
      if (opts.preset === 'Grand Tour') extra['Circuit length'] = Math.round(distance / 40);
    }
    Object.assign(s.breakdown, extra);
    s.score += Object.values(extra).reduce((a, b) => a + b, 0);
    const sig = `${canonical(word)}|${Object.entries(counts)
      .sort()
      .map(([k, v]) => `${k}${v}`)
      .join(',')}|${st.features.sort().join(',')}`;
    const prev = results.get(sig);
    if (prev && prev.score >= s.score) continue;
    results.set(sig, {
      name: describe(word, st.features, maxZ, s.crossings, s.loops),
      pieces,
      score: s.score,
      features: [
        ...(distance ? [`Test circuit ${(distance / 1000).toFixed(2)} m`] : []),
        `Uses ${s.used} of ${s.trackOwned} track pieces`,
        ...(s.loops > 1 ? [`${s.loops} loops`] : []),
        ...(s.unsupported > 0 ? [`${s.unsupported} raised joint${s.unsupported > 1 ? 's' : ''} on improvised supports`] : []),
        // the same feature added more than once is listed once with a count
        ...[...new Set(st.features)].map((f) => {
          const n = st.features.filter((x) => x === f).length;
          return n > 1 ? `${f} (×${n})` : f;
        }),
        ...(maxZ > 0 ? [`Raised to level ${maxZ}`] : []),
        ...(net === 0 ? ['Crosses over itself'] : []),
        ...(s.crossings > 0 ? [`${s.crossings} bridge crossing${s.crossings > 1 ? 's' : ''}`] : []),
      ],
      breakdown: s.breakdown,
      supports: s.joints,
      issues: s.issues,
      width: Math.round(b.width),
      depth: Math.round(b.height),
      counts,
    });
  }

  // best first, but keep variety of shapes
  const sorted = [...results.values()].sort((a, b) => b.score - a.score);
  const want = opts.results ?? 6;
  const out: Candidate[] = [];
  const names = new Map<string, number>();
  for (const c of sorted) {
    const n = names.get(c.name) ?? 0;
    if (n >= 2) continue;
    names.set(c.name, n + 1);
    out.push(c);
    if (out.length >= want) break;
  }
  for (const c of sorted) {
    if (out.length >= want) break;
    if (!out.includes(c)) out.push(c);
  }
  return out;
}
