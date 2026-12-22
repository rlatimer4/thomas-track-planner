import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  angleDiff,
  attachPose,
  computeConnectivity,
  dirVec,
  groupIssues,
  layoutBounds,
  layoutToSvg,
  makeLayoutFile,
  mergePieces,
  parseLayoutFile,
  newLayout,
  placeAt,
  placeChain,
  portKey,
  rotate,
  startPose,
  step,
  validateLayout,
  worldPorts,
  worldSamples,
  type Issue,
  type IssueGroup,
  type Layout,
  type PieceCategory,
  type PlacedPiece,
  type PieceType,
  type WorldPort,
} from '../core';
import { useStore, fmtLen } from './store';
import { LayoutPreview, SupportMarks, TrackLayers } from './TrackPieces';
import { Icon, Menu, Tool } from './icons';
import { openTextFile, saveTextFile } from './platform';

type Selection = { kind: 'port'; uid: string; port: string } | { kind: 'piece'; uid: string } | null;
interface View {
  tx: number;
  ty: number;
  s: number;
}

const MAX_HISTORY = 200;

/** Palette sections, in the order people reach for them. */
const SECTIONS: { title: string; categories: PieceCategory[] }[] = [
  { title: 'Straights', categories: ['straight'] },
  { title: 'Curves', categories: ['curve'] },
  { title: 'Switches', categories: ['switch'] },
  { title: 'Climbs', categories: ['ramp'] },
  { title: 'Stations and crossings', categories: ['station', 'crossing', 'bridge'] },
  { title: 'Buffer stops', categories: ['buffer'] },
];

export function Builder({ onAutoDesign }: { onAutoDesign: () => void }) {
  const { catalog: cat, owned, currentLayout, saveLayout, update, layouts, units, space, customPieces } = useStore();
  // pieces whose definition is gone (e.g. a deleted custom piece) are left out rather than breaking the view
  const [pieces, setPiecesRaw] = useState<PlacedPiece[]>(() => currentLayout.pieces.filter((p) => cat.has(p.code)));
  const [past, setPast] = useState<PlacedPiece[][]>([]);
  const [future, setFuture] = useState<PlacedPiece[][]>([]);
  const [sel, setSel] = useState<Selection>(null);
  // several pieces selected at once (box select, Shift+click, Ctrl+A)
  const [group, setGroup] = useState<string[]>([]);
  const [boxMode, setBoxMode] = useState(false);
  const [box, setBox] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null);
  const [lastPlaced, setLastPlaced] = useState<{
    uid: string;
    target: WorldPort | { x: number; y: number; dir: number; z: number };
    inPort: string;
  } | null>(null);
  const [view, setView] = useState<View>({ tx: 300, ty: 250, s: 0.5 });
  const [labels, setLabels] = useState(true);
  const [showFootprint, setShowFootprint] = useState(false);
  const [showSupports, setShowSupports] = useState(true);
  const [onlyOwned, setOnlyOwned] = useState(true);
  const [panel, setPanel] = useState<'issues' | 'parts' | null>(typeof window !== 'undefined' && window.innerWidth > 900 ? 'issues' : null);
  const [focusIssue, setFocusIssue] = useState<Issue | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // Commit finished edits before navigation. Drag previews stay local until release.
  const commitPieces = (next: PlacedPiece[]) => {
    setPiecesRaw(next);
    saveLayout({ ...currentLayout, pieces: next });
  };

  // event handlers are re-created every render, so `pieces` here is always current
  const setPieces = (next: PlacedPiece[] | ((p: PlacedPiece[]) => PlacedPiece[])) => {
    const value = typeof next === 'function' ? next(pieces) : next;
    if (value === pieces) return;
    setPast((h) => [...h.slice(-MAX_HISTORY), pieces]);
    setFuture([]);
    commitPieces(value);
  };

  const undo = () => {
    if (!past.length) return;
    setFuture((f) => [pieces, ...f]);
    commitPieces(past[past.length - 1]);
    setPast((h) => h.slice(0, -1));
    setSel(null);
    setGroup([]);
    setLastPlaced(null);
  };
  const redo = () => {
    if (!future.length) return;
    setPast((h) => [...h, pieces]);
    commitPieces(future[0]);
    setFuture((f) => f.slice(1));
    setSel(null);
    setGroup([]);
  };

  const validation = useMemo(() => validateLayout(cat, pieces, { owned, space: space ?? undefined }), [cat, pieces, owned, space]);
  const openPorts = validation.conn.open;
  const problemUids = useMemo(() => {
    const s = new Set<string>();
    for (const i of validation.issues) if (i.severity === 'error') i.uids.forEach((u) => s.add(u));
    return s;
  }, [validation]);

  const selectedPort: WorldPort | undefined =
    sel?.kind === 'port' ? openPorts.find((p) => p.uid === sel.uid && p.port === sel.port) : undefined;
  const selectedPiece = sel?.kind === 'piece' ? pieces.find((p) => p.uid === sel.uid) : undefined;
  const groupSet = new Set(group.filter((u) => pieces.some((p) => p.uid === u)));
  /** Pieces the edit tools act on: the multi-selection, or the single selected piece. */
  const selectedUids = groupSet.size ? [...groupSet] : selectedPiece ? [selectedPiece.uid] : [];
  const isSelected = (uid: string) => groupSet.has(uid) || (sel?.kind === 'piece' && sel.uid === uid);
  const selectOnly = (uids: string[]) => {
    setLastPlaced(null);
    if (uids.length === 1) {
      setGroup([]);
      setSel({ kind: 'piece', uid: uids[0] });
    } else {
      setGroup(uids);
      setSel(null);
    }
  };
  const centreOf = (p: PlacedPiece) => {
    const pts = worldSamples(cat, p).flat();
    return { x: pts.reduce((a, q) => a + q.x, 0) / pts.length, y: pts.reduce((a, q) => a + q.y, 0) / pts.length };
  };

  // ------------------------------------------------------------ view helpers
  const toWorld = useCallback(
    (clientX: number, clientY: number) => {
      const r = svgRef.current!.getBoundingClientRect();
      return { x: (clientX - r.left - view.tx) / view.s, y: (clientY - r.top - view.ty) / view.s };
    },
    [view],
  );

  const fit = useCallback(
    (which: PlacedPiece[] = pieces) => {
      const el = svgRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (!which.length) {
        setView({ tx: r.width / 2, ty: r.height / 2, s: 0.5 });
        return;
      }
      const b = layoutBounds(cat, which);
      const pad = 60;
      const s = Math.min((r.width - 2 * pad) / Math.max(b.width, 200), (r.height - 2 * pad) / Math.max(b.height, 200), 2);
      setView({ s, tx: r.width / 2 - (b.minX + b.width / 2) * s, ty: r.height / 2 - (b.minY + b.height / 2) * s });
    },
    [cat, pieces],
  );

  useEffect(() => {
    fit(currentLayout.pieces);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ------------------------------------------------------------ editing
  const exitPortFor = (t: PieceType, inPort: string) => t.routes[inPort]?.[0];

  const place = (code: string) => {
    const t = cat.get(code);
    let target: { x: number; y: number; dir: number; z: number };
    if (selectedPort) target = selectedPort;
    else if (!pieces.length) target = { x: 0, y: 0, dir: 0, z: 0 };
    else {
      // drop free near the middle of the screen
      const r = svgRef.current!.getBoundingClientRect();
      const c = toWorld(r.left + r.width / 2, r.top + r.height / 2);
      target = { ...c, dir: 0, z: 0 };
    }
    const inPort = t.ports[0].id;
    const { piece } = placeAt(cat, target, code, inPort);
    setPieces((ps) => [...ps, piece]);
    setLastPlaced({ uid: piece.uid, target, inPort });
    const exit = exitPortFor(t, inPort);
    setSel(exit ? { kind: 'port', uid: piece.uid, port: exit } : { kind: 'piece', uid: piece.uid });
  };

  /** Re-attach the last placed piece through its next port (turns curves left/right, flips switches and ramps). */
  const turnLast = () => {
    if (!lastPlaced) return;
    const piece = pieces.find((p) => p.uid === lastPlaced.uid);
    if (!piece) return;
    const t = cat.get(piece.code);
    if (t.ports.length < 2) return;
    const idx = t.ports.findIndex((p) => p.id === lastPlaced.inPort);
    const inPort = t.ports[(idx + 1) % t.ports.length].id;
    const pose = attachPose(cat, lastPlaced.target, piece.code, inPort);
    const next = { ...piece, ...pose };
    setPieces((ps) => ps.map((p) => (p.uid === piece.uid ? next : p)));
    setLastPlaced({ ...lastPlaced, inPort });
    const exit = exitPortFor(t, inPort);
    if (exit) setSel({ kind: 'port', uid: piece.uid, port: exit });
  };

  const removeSelected = () => {
    if (groupSet.size) {
      setPieces((ps) => ps.filter((p) => !groupSet.has(p.uid)));
      setGroup([]);
      setSel(null);
      setLastPlaced(null);
      return;
    }
    const uid = sel?.kind === 'piece' ? sel.uid : lastPlaced?.uid;
    if (!uid) return;
    // after deleting, select the open end it was attached to so building can continue
    const mates = worldPorts(
      cat,
      pieces.find((p) => p.uid === uid)!,
    )
      .map((wp) => validation.conn.links.get(portKey(wp)))
      .filter(Boolean);
    setPieces((ps) => ps.filter((p) => p.uid !== uid));
    setLastPlaced(null);
    setSel(mates[0] ? { kind: 'port', uid: mates[0]!.uid, port: mates[0]!.port } : null);
  };

  const rotateSelected = (deg: number) => {
    if (!selectedUids.length) return;
    const chosen = new Set(selectedUids);
    // turn the whole selection about its middle
    const pts = pieces.filter((p) => chosen.has(p.uid)).flatMap((p) => worldSamples(cat, p).flat());
    const c = { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length };
    setPieces((ps) =>
      ps.map((p) => {
        if (!chosen.has(p.uid)) return p;
        const r = rotate({ x: p.x - c.x, y: p.y - c.y }, deg);
        return { ...p, x: c.x + r.x, y: c.y + r.y, rot: (p.rot + deg + 360) % 360 };
      }),
    );
  };

  const raiseSelected = (dz: number) => {
    if (!selectedUids.length) return;
    const chosen = new Set(selectedUids);
    setPieces((ps) => ps.map((p) => (chosen.has(p.uid) ? { ...p, z: Math.max(-3, p.z + dz) } : p)));
  };

  const clearAll = () => {
    if (pieces.length && !confirm('Remove all pieces from this layout?')) return;
    setPieces([]);
    setSel(null);
    setGroup([]);
    setLastPlaced(null);
  };

  // snap a dragged piece onto a nearby open end
  const snap = (piece: PlacedPiece): PlacedPiece => {
    // open ends of everything else, ignoring the dragged piece (it may already count as joined)
    const others = computeConnectivity(
      cat,
      pieces.filter((p) => p.uid !== piece.uid),
    ).open;
    let best: { d: number; pose: Omit<PlacedPiece, 'uid' | 'code'> } | undefined;
    for (const mine of worldPorts(cat, piece)) {
      for (const o of others) {
        const d = Math.hypot(o.x - mine.x, o.y - mine.y);
        if (d > 40) continue;
        if (Math.abs(angleDiff(mine.dir, o.dir + 180)) > 25) continue;
        if (!best || d < best.d) best = { d, pose: attachPose(cat, o, piece.code, mine.port) };
      }
    }
    return best ? { ...piece, ...best.pose } : piece;
  };

  // snap a dragged group by sliding it so one of its open ends meets a nearby open end of the rest
  const snapGroup = (all: PlacedPiece[], uids: Set<string>): PlacedPiece[] => {
    const others = computeConnectivity(
      cat,
      all.filter((p) => !uids.has(p.uid)),
    ).open;
    const ownOpen = computeConnectivity(
      cat,
      all.filter((p) => uids.has(p.uid)),
    ).open;
    let best: { d: number; dx: number; dy: number } | undefined;
    for (const mine of ownOpen)
      for (const o of others) {
        const d = Math.hypot(o.x - mine.x, o.y - mine.y);
        if (d > 40 || Math.abs(angleDiff(mine.dir, o.dir + 180)) > 25) continue;
        if (!best || d < best.d) best = { d, dx: o.x - mine.x, dy: o.y - mine.y };
      }
    if (!best) return all;
    const { dx, dy } = best;
    return all.map((p) => (uids.has(p.uid) ? { ...p, x: p.x + dx, y: p.y + dy } : p));
  };

  // ------------------------------------------------------------ pointer handling
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<
    | { kind: 'pan'; startX: number; startY: number; view: View }
    | {
        kind: 'drag';
        uids: Set<string>;
        start: { x: number; y: number };
        orig: Map<string, PlacedPiece>;
        moved: boolean;
        before: PlacedPiece[];
      }
    | { kind: 'box'; start: { x: number; y: number }; add: boolean; onPiece?: string }
    | { kind: 'pinch'; dist: number; mid: { x: number; y: number }; view: View }
    | null
  >(null);

  const onBackgroundDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view };
      return;
    }
    if (boxMode || e.shiftKey) {
      const start = toWorld(e.clientX, e.clientY);
      gesture.current = { kind: 'box', start, add: e.ctrlKey || e.metaKey };
      setBox({ a: start, b: start });
      return;
    }
    gesture.current = { kind: 'pan', startX: e.clientX, startY: e.clientY, view };
  };

  const onPieceDown = (e: React.PointerEvent, uid: string) => {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // Shift/Ctrl/Cmd+click adds or removes a piece from the selection
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const current = selectedUids;
      selectOnly(current.includes(uid) ? current.filter((u) => u !== uid) : [...current, uid]);
      gesture.current = null;
      return;
    }
    // in Select mode a drag that starts on an unselected piece draws a box, like one started on empty space
    if (boxMode && !groupSet.has(uid)) {
      const start = toWorld(e.clientX, e.clientY);
      gesture.current = { kind: 'box', start, add: false, onPiece: uid };
      setBox({ a: start, b: start });
      return;
    }
    // dragging a piece of the multi-selection moves all of it; otherwise just this piece
    const uids = groupSet.has(uid) ? new Set(groupSet) : new Set([uid]);
    if (!groupSet.has(uid)) {
      setGroup([]);
      setSel({ kind: 'piece', uid });
    }
    const orig = new Map(pieces.filter((p) => uids.has(p.uid)).map((p) => [p.uid, p] as const));
    gesture.current = { kind: 'drag', uids, start: toWorld(e.clientX, e.clientY), orig, moved: false, before: pieces };
  };

  const onMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'pinch' && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const r = svgRef.current!.getBoundingClientRect();
      const k = d / g.dist;
      const s = Math.min(4, Math.max(0.05, g.view.s * k));
      const mx = g.mid.x - r.left;
      const my = g.mid.y - r.top;
      setView({ s, tx: mx - ((mx - g.view.tx) / g.view.s) * s, ty: my - ((my - g.view.ty) / g.view.s) * s });
    } else if (g.kind === 'pan') {
      setView({ ...g.view, tx: g.view.tx + e.clientX - g.startX, ty: g.view.ty + e.clientY - g.startY });
    } else if (g.kind === 'drag') {
      const w = toWorld(e.clientX, e.clientY);
      const dx = w.x - g.start.x;
      const dy = w.y - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) * view.s < 4) return;
      g.moved = true;
      setPiecesRaw((ps) =>
        ps.map((p) => {
          const o = g.orig.get(p.uid);
          return o ? { ...o, x: o.x + dx, y: o.y + dy } : p;
        }),
      );
    } else if (g.kind === 'box') {
      setBox({ a: g.start, b: toWorld(e.clientX, e.clientY) });
    }
  };

  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g?.kind === 'drag' && g.moved) {
      commitPieces(g.uids.size === 1 ? pieces.map((p) => (g.uids.has(p.uid) ? snap(p) : p)) : snapGroup(pieces, g.uids));
      setPast((h) => [...h.slice(-MAX_HISTORY), g.before]);
      setFuture([]);
    } else if (g?.kind === 'pan' && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) < 4) {
      setSel(null);
      setGroup([]);
    } else if (g?.kind === 'box' && box && g.onPiece && Math.hypot(box.b.x - box.a.x, box.b.y - box.a.y) * view.s < 4) {
      // a click (not a drag) on a piece selects it
      selectOnly([g.onPiece]);
      setBox(null);
    } else if (g?.kind === 'box' && box) {
      // select the pieces whose middle is inside the box
      const x0 = Math.min(box.a.x, box.b.x);
      const x1 = Math.max(box.a.x, box.b.x);
      const y0 = Math.min(box.a.y, box.b.y);
      const y1 = Math.max(box.a.y, box.b.y);
      const inside = pieces
        .filter((p) => {
          const c = centreOf(p);
          return c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1;
        })
        .map((p) => p.uid);
      const next = g.add ? [...new Set([...selectedUids, ...inside])] : inside;
      if (next.length) selectOnly(next);
      else {
        setSel(null);
        setGroup([]);
      }
      setBox(null);
    }
    if (pointers.current.size === 0) gesture.current = null;
  };

  const onWheel = (e: React.WheelEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const k = Math.exp(-e.deltaY * 0.0015);
    const s = Math.min(4, Math.max(0.05, view.s * k));
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    setView({ s, tx: mx - ((mx - view.tx) / view.s) * s, ty: my - ((my - view.ty) / view.s) * s });
  };

  // ------------------------------------------------------------ keyboard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select')) return;
      if (e.key === ' ' && (e.target as HTMLElement).closest('button, a, summary')) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (e.key === 'Delete' || e.key === 'Backspace') removeSelected();
      else if (e.key.toLowerCase() === 'f' || e.key === ' ') {
        e.preventDefault();
        turnLast();
      } else if (e.key.toLowerCase() === 'r') rotateSelected(e.shiftKey ? -45 : 45);
      else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        selectOnly(pieces.map((p) => p.uid));
      } else if (e.key === 'Escape') {
        setSel(null);
        setGroup([]);
        setBox(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ------------------------------------------------------------ layouts
  const switchLayout = (id: string) => update((s) => ({ ...s, currentLayoutId: id }));
  const createLayout = () => {
    const l = newLayout(`Layout ${layouts.length + 1}`);
    update((s) => ({ ...s, layouts: [...s.layouts, l], currentLayoutId: l.id }));
  };
  const duplicateLayout = () => {
    const l: Layout = { ...newLayout(`${currentLayout.name} copy`), pieces };
    update((s) => ({ ...s, layouts: [...s.layouts, l], currentLayoutId: l.id }));
  };
  const deleteLayout = () => {
    if (!confirm(`Delete "${currentLayout.name}"?`)) return;
    update((s) => {
      const rest = s.layouts.filter((l) => l.id !== currentLayout.id);
      const keep = rest.length ? rest : [newLayout('My layout')];
      const assembly = { ...s.assembly };
      delete assembly[currentLayout.id];
      return { ...s, assembly, layouts: keep, currentLayoutId: keep[0].id };
    });
  };
  const rename = (name: string) => saveLayout({ ...currentLayout, name, pieces });

  const exportJson = () =>
    saveTextFile(
      `${currentLayout.name.replace(/[^\w-]+/g, '_')}.track.json`,
      JSON.stringify(makeLayoutFile({ ...currentLayout, pieces }, cat), null, 2),
      'Track layout',
      'json',
    );
  const exportSvg = () =>
    saveTextFile(
      `${currentLayout.name.replace(/[^\w-]+/g, '_')}.svg`,
      layoutToSvg(cat, pieces, { labels, supports: showSupports ? validation.supports.joints : undefined }),
      'SVG image',
      'svg',
    );
  const importJson = async () => {
    const text = await openTextFile('Track layout', 'json');
    if (!text) return;
    try {
      const file = parseLayoutFile(text);
      // bring in any custom pieces the layout needs; existing pieces with the same code are kept
      const builtins = new Set(
        cat
          .all()
          .filter((t) => !t.custom)
          .map((t) => t.code),
      );
      const merge = mergePieces(customPieces, file.pieces, builtins);
      const known = new Set([...builtins, ...merge.merged.map((p) => p.code)]);
      const unknown = [...new Set(file.layout.pieces.filter((p) => !known.has(p.code)).map((p) => p.code))];
      if (unknown.length) throw new Error(`It uses pieces this app doesn't know: ${unknown.join(', ')}.`);
      const imported: Layout = { ...newLayout(file.layout.name ?? 'Imported layout'), pieces: file.layout.pieces };
      update((s) => ({ ...s, customPieces: merge.merged, layouts: [...s.layouts, imported], currentLayoutId: imported.id }));
      const notes = [
        merge.added.length ? `Added custom pieces: ${merge.added.join(', ')}.` : '',
        merge.conflicts.length ? `Kept your own version of: ${merge.conflicts.join(', ')} (the file's version differs).` : '',
      ].filter(Boolean);
      if (notes.length) alert(notes.join('\n'));
    } catch (err) {
      alert(`Could not import: ${(err as Error).message}`);
    }
  };

  // ------------------------------------------------------------ render
  const used = validation.counts;
  const palette = cat
    .trackPieces()
    .filter((t) => !onlyOwned || (owned[t.stockCode] ?? 0) > 0)
    .sort((a, b) => a.category.localeCompare(b.category) || a.code.localeCompare(b.code));
  // open-end markers and their arrows, which support notes keep clear of
  const portBoxes = useMemo(() => {
    const r = 16 / Math.max(view.s, 0.3);
    return openPorts.map((p) => {
      const d = dirVec(p.dir);
      return { x: p.x + d.x * r * 0.7, y: p.y + d.y * r * 0.7, w: r * (2.2 + 1.4 * Math.abs(d.x)), h: r * (2.2 + 1.4 * Math.abs(d.y)) };
    });
  }, [openPorts, view.s]);
  const errors = validation.issues.filter((i) => i.severity === 'error').length;
  const warnings = validation.issues.filter((i) => i.severity === 'warning').length;
  const bounds = layoutBounds(cat, pieces);
  const focusUids = new Set(focusIssue?.uids ?? []);

  return (
    <div className="builder">
      <div className="toolbar" role="toolbar" aria-label="Layout tools">
        <input className="name" value={currentLayout.name} onChange={(e) => rename(e.target.value)} aria-label="Layout name" />
        <Menu icon="chevron" label="Layouts" title="Open another layout, or make a new one">
          <div className="menu-title">Open</div>
          <div className="menu-scroll">
            {layouts.map((l) => (
              <button key={l.id} className={l.id === currentLayout.id ? 'current' : ''} onClick={() => switchLayout(l.id)}>
                {l.id === currentLayout.id ? <Icon name="check" size={16} /> : <span className="gap" />}
                <span>{l.name || 'Untitled'}</span>
              </button>
            ))}
          </div>
          <hr />
          <button onClick={createLayout}>
            <Icon name="plus" size={16} /> New layout
          </button>
          <button onClick={duplicateLayout}>
            <Icon name="copy" size={16} /> Copy this layout
          </button>
          <button className="danger" onClick={deleteLayout}>
            <Icon name="trash" size={16} /> Delete this layout
          </button>
        </Menu>
        <span className="sep" />
        <Tool icon="undo" label="Undo" onClick={undo} disabled={!past.length} title="Undo (Ctrl+Z)" />
        <Tool icon="redo" label="Redo" onClick={redo} disabled={!future.length} title="Redo (Ctrl+Shift+Z)" />
        <span className="sep" />
        <Tool
          icon="turn"
          label="Turn"
          onClick={turnLast}
          disabled={!lastPlaced}
          title="Turn the last piece: left/right, or another switch leg (F)"
        />
        <Tool
          icon="rotate"
          label="Rotate"
          onClick={() => rotateSelected(45)}
          disabled={!selectedUids.length}
          title="Rotate selected 45° (R)"
        />
        <Tool icon="up" label="Up" onClick={() => raiseSelected(1)} disabled={!selectedUids.length} title="Raise selected one level" />
        <Tool icon="down" label="Down" onClick={() => raiseSelected(-1)} disabled={!selectedUids.length} title="Lower selected one level" />
        <Tool
          icon="trash"
          label="Remove"
          onClick={removeSelected}
          disabled={!selectedUids.length && !lastPlaced}
          title="Remove selected (Del)"
        />
        <Tool
          icon="select"
          label="Select"
          pressed={boxMode}
          onClick={() => setBoxMode((b) => !b)}
          title="Box select: drag over pieces to select them (or Shift+drag at any time). Ctrl+drag adds to the selection; Ctrl+A selects all."
        />
        {(selectedUids.length > 0 || !!currentLayout.lockedIds?.length) && (
          <Tool
            icon={currentLayout.lockedIds?.length ? 'unlock' : 'lock'}
            label={currentLayout.lockedIds?.length ? 'Unlock section' : 'Lock for Auto design'}
            onClick={() => saveLayout({ ...currentLayout, lockedIds: currentLayout.lockedIds?.length ? [] : selectedUids })}
          />
        )}
        <span className="spacer" />
        <Tool icon="fit" label="Fit" onClick={() => fit()} title="Zoom to fit" />
        <Menu icon="eye" label="Show" title="Choose what is drawn on the layout" keepOpen>
          <label className="check">
            <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> Piece codes and levels
          </label>
          <label className="check">
            <input type="checkbox" checked={showSupports} onChange={(e) => setShowSupports(e.target.checked)} /> Supports
          </label>
          <label className="check">
            <input type="checkbox" checked={showFootprint} onChange={(e) => setShowFootprint(e.target.checked)} /> Footprint
          </label>
        </Menu>
        <Menu icon="more" label="More" title="Save, open and clear">
          <button onClick={exportJson}>
            <Icon name="download" size={16} /> Export layout file
          </button>
          <button onClick={importJson}>
            <Icon name="upload" size={16} /> Import layout file
          </button>
          <button onClick={exportSvg}>
            <Icon name="picture" size={16} /> Save as picture (SVG)
          </button>
          <hr />
          <button className="danger" onClick={clearAll}>
            <Icon name="trash" size={16} /> Clear all pieces
          </button>
        </Menu>
      </div>

      <div className="builder-body">
        <aside className="palette" aria-label="Pieces">
          <div className="palette-head">
            <strong>Pieces</strong>
            <label className="check small">
              <input type="checkbox" checked={onlyOwned} onChange={(e) => setOnlyOwned(e.target.checked)} /> owned only
            </label>
          </div>
          <div className="palette-hint">
            {groupSet.size
              ? `${groupSet.size} pieces selected: drag one to move them all, R to rotate, Del to remove.`
              : boxMode
                ? 'Drag a box over the pieces to select.'
                : selectedPort
                  ? `Adding at the selected end (level ${selectedPort.z}).`
                  : pieces.length
                    ? 'Tap a green end to attach, or a piece to move it.'
                    : 'Tap a piece to start.'}
          </div>
          <div className="palette-list">
            {SECTIONS.map(({ title, categories }) => {
              const items = palette.filter((t) => categories.includes(t.category));
              return (
                items.length > 0 && (
                  <section key={title} className="palette-section">
                    <h3>{title}</h3>
                    <div className="palette-grid">
                      {items.map((t) => {
                        const have = owned[t.stockCode] ?? 0;
                        const left = have - (used[t.stockCode] ?? 0);
                        return (
                          <button
                            key={t.code}
                            className={`palette-item ${left <= 0 ? 'none-left' : ''}`}
                            onClick={() => place(t.code)}
                            title={`${t.name}. ${t.description}`}
                          >
                            <PieceIcon cat={cat} t={t} />
                            <span className="pi-code">{t.code}</span>
                            <span className={`pi-count ${left < 0 ? 'neg' : ''}`} title={have ? `${left} of ${have} left` : 'None owned'}>
                              {have ? `${left}/${have}` : '—'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )
              );
            })}
            {!palette.length && <p className="muted small">No pieces yet. Add your kits in My track, or untick “owned only”.</p>}
          </div>
        </aside>

        <div className="canvas-wrap">
          <svg
            ref={svgRef}
            className="canvas"
            onPointerDown={onBackgroundDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onWheel={onWheel}
            data-testid="canvas"
          >
            <defs>
              {/* floorboards 10 cm wide, so the floor doubles as a ruler */}
              <pattern id="floor" width={1100} height={400} patternUnits="userSpaceOnUse">
                <rect width={1100} height={400} className="board a" />
                <rect y={100} width={1100} height={100} className="board b" />
                <rect y={300} width={1100} height={100} className="board c" />
                <path
                  className="grain"
                  d="M40 34q160-14 340 2t420-6M620 66q180 12 400-4M90 152q240 16 520-2M700 128q160-10 330 6M20 246q220-16 430 4M560 268q230 14 480-6M140 338q260 14 470-4M760 366q140-8 280 4"
                />
                <path className="joint" d="M0 0H1100M0 100H1100M0 200H1100M0 300H1100M260 0V100M810 100V200M480 200V300M1010 300V400" />
              </pattern>
            </defs>
            <g transform={`translate(${view.tx} ${view.ty}) scale(${view.s})`}>
              <rect x={-20000} y={-20000} width={40000} height={40000} fill="url(#floor)" />
              {showFootprint && pieces.length > 0 && <Footprint bounds={bounds} space={space} scale={view.s} units={units} />}
              <TrackLayers
                cat={cat}
                pieces={pieces}
                joints={showSupports ? validation.supports.joints : undefined}
                labels={labels}
                selected={isSelected}
                problem={(uid) => problemUids.has(uid)}
                pointed={(uid) => focusUids.has(uid)}
                onPointerDown={onPieceDown}
              />
              {showSupports && (
                <SupportMarks
                  cat={cat}
                  pieces={pieces}
                  joints={validation.supports.joints}
                  scale={view.s}
                  tags={labels}
                  avoid={portBoxes}
                />
              )}
              {openPorts.map((p) => {
                const isSel = selectedPort && p.uid === selectedPort.uid && p.port === selectedPort.port;
                const d = dirVec(p.dir);
                const r = 16 / Math.max(view.s, 0.3);
                return (
                  <g
                    key={`${p.uid}:${p.port}`}
                    className={`port ${isSel ? 'selected' : ''}`}
                    data-port={`${p.uid}:${p.port}`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSel({ kind: 'port', uid: p.uid, port: p.port });
                      setGroup([]);
                      setLastPlaced(null);
                    }}
                  >
                    <circle cx={p.x} cy={p.y} r={r * 1.6} fill="transparent" />
                    <line x1={p.x} y1={p.y} x2={p.x + d.x * r * 1.8} y2={p.y + d.y * r * 1.8} strokeWidth={7 / Math.max(view.s, 0.3)} />
                    <circle className="knob" cx={p.x} cy={p.y} r={r} strokeWidth={3 / view.s} />
                    {p.z !== 0 && (
                      <text x={p.x} y={p.y} className="port-z" fontSize={r * 1.1} textAnchor="middle" dominantBaseline="central">
                        {p.z}
                      </text>
                    )}
                  </g>
                );
              })}
              {box && (
                <rect
                  x={Math.min(box.a.x, box.b.x)}
                  y={Math.min(box.a.y, box.b.y)}
                  width={Math.abs(box.b.x - box.a.x)}
                  height={Math.abs(box.b.y - box.a.y)}
                  fill="rgba(59,130,246,0.1)"
                  stroke="#3b82f6"
                  strokeWidth={2 / view.s}
                  strokeDasharray={`${8 / view.s} ${6 / view.s}`}
                  pointerEvents="none"
                />
              )}
              {focusIssue?.at && (
                <circle
                  cx={focusIssue.at.x}
                  cy={focusIssue.at.y}
                  r={60}
                  fill="none"
                  stroke="#ef4444"
                  strokeWidth={6}
                  strokeDasharray="12 8"
                />
              )}
            </g>
          </svg>
          {!pieces.length && (
            <div className="empty-layout">
              <StarterPicture cat={cat} />
              <h2>Lay your first piece of track</h2>
              <p>Tap a piece in the list to put it on the floor. Each new piece joins the end you’ve selected, so keep tapping to build.</p>
              <div className="row">
                <button className="primary" onClick={() => place('C')}>
                  Start with a curve
                </button>
                <button onClick={onAutoDesign}>Design one for me</button>
              </div>
            </div>
          )}
          <div className="canvas-status">
            <span>{pieces.length} pieces</span>
            {pieces.length > 0 && (
              <span>
                {fmtLen(bounds.width, units)} × {fmtLen(bounds.height, units)}
              </span>
            )}
            <span className={errors ? 'bad' : warnings ? 'warn' : 'good'}>
              {errors
                ? `${errors} error${errors > 1 ? 's' : ''}`
                : warnings
                  ? `${warnings} warning${warnings > 1 ? 's' : ''}`
                  : pieces.length
                    ? 'All good'
                    : ''}
            </span>
            {validation.running.loopCount > 0 && (
              <span>
                {validation.running.loopCount} loop{validation.running.loopCount > 1 ? 's' : ''}
              </span>
            )}
          </div>
          <div className="panel-toggle">
            <button className={panel === 'issues' ? 'on' : ''} onClick={() => setPanel(panel === 'issues' ? null : 'issues')}>
              <Icon name={errors ? 'error' : warnings ? 'warning' : 'check'} size={17} /> Checks
              {errors + warnings > 0 && <b className={errors ? 'bad' : 'warn'}>{errors + warnings}</b>}
            </button>
            <button className={panel === 'parts' ? 'on' : ''} onClick={() => setPanel(panel === 'parts' ? null : 'parts')}>
              <Icon name="parts" size={17} /> Parts
            </button>
          </div>
        </div>

        {panel && (
          <aside className="side-panel">
            {panel === 'issues' ? (
              <IssueList issues={validation.issues} empty={!pieces.length} onFocus={setFocusIssue} focused={focusIssue} />
            ) : (
              <PartsList used={used} owned={owned} supports={validation.supports} />
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

/** Dashed outline of the area the layout covers, with its size, and the user's space for comparison. */
function Footprint({
  bounds: b,
  space,
  scale,
  units,
}: {
  bounds: ReturnType<typeof layoutBounds>;
  space: { width: number; depth: number } | null;
  scale: number;
  units: 'cm' | 'in';
}) {
  const fs = 15 / Math.max(scale, 0.05);
  const gap = 30 / Math.max(scale, 0.05);
  const sw = 2 / Math.max(scale, 0.05);
  const fits = space && b.width <= space.width + 0.5 && b.height <= space.depth + 0.5;
  const fitsRotated = space && b.height <= space.width + 0.5 && b.width <= space.depth + 0.5;
  const spaceColor = fits ? '#16a34a' : fitsRotated ? '#d97706' : '#dc2626';
  return (
    <g className="footprint" pointerEvents="none">
      {space && (
        <>
          <rect
            x={b.minX}
            y={b.minY}
            width={space.width}
            height={space.depth}
            fill={spaceColor}
            fillOpacity={0.05}
            stroke={spaceColor}
            strokeWidth={sw}
            strokeDasharray={`${sw * 6} ${sw * 4}`}
          />
          <text x={b.minX + space.width} y={b.minY + space.depth + fs * 1.4} fontSize={fs} textAnchor="end" fill={spaceColor}>
            Your space {fmtLen(space.width, units)} × {fmtLen(space.depth, units)}
            {fits ? ' — fits' : fitsRotated ? ' — fits if turned 90°' : ' — too small'}
          </text>
        </>
      )}
      <rect x={b.minX} y={b.minY} width={b.width} height={b.height} fill="none" className="measure" strokeWidth={sw} />
      {/* width along the top */}
      <line x1={b.minX} y1={b.minY - gap} x2={b.maxX} y2={b.minY - gap} className="measure" strokeWidth={sw} />
      <line x1={b.minX} y1={b.minY - gap * 1.4} x2={b.minX} y2={b.minY - gap * 0.6} className="measure" strokeWidth={sw} />
      <line x1={b.maxX} y1={b.minY - gap * 1.4} x2={b.maxX} y2={b.minY - gap * 0.6} className="measure" strokeWidth={sw} />
      <text x={(b.minX + b.maxX) / 2} y={b.minY - gap - fs * 0.4} fontSize={fs} textAnchor="middle" className="measure-text">
        {fmtLen(b.width, units)}
      </text>
      {/* depth along the left */}
      <line x1={b.minX - gap} y1={b.minY} x2={b.minX - gap} y2={b.maxY} className="measure" strokeWidth={sw} />
      <line x1={b.minX - gap * 1.4} y1={b.minY} x2={b.minX - gap * 0.6} y2={b.minY} className="measure" strokeWidth={sw} />
      <line x1={b.minX - gap * 1.4} y1={b.maxY} x2={b.minX - gap * 0.6} y2={b.maxY} className="measure" strokeWidth={sw} />
      <text
        x={b.minX - gap - fs * 0.4}
        y={(b.minY + b.maxY) / 2}
        fontSize={fs}
        textAnchor="middle"
        className="measure-text"
        transform={`rotate(-90 ${b.minX - gap - fs * 0.4} ${(b.minY + b.maxY) / 2})`}
      >
        {fmtLen(b.height, units)}
      </text>
    </g>
  );
}

function PieceIcon({ cat, t }: { cat: ReturnType<typeof useStore>['catalog']; t: PieceType }) {
  const piece = useMemo<PlacedPiece[]>(() => [{ uid: `icon-${t.code}`, code: t.code, x: 0, y: 0, rot: 0, z: 0 }], [t.code]);
  return (
    <span className="pi-icon" aria-hidden>
      <LayoutPreview cat={cat} pieces={piece} size={48} />
    </span>
  );
}

/** A small oval, to show where this is going. */
function StarterPicture({ cat }: { cat: ReturnType<typeof useStore>['catalog'] }) {
  const pieces = useMemo(() => {
    if (!cat.has('C') || !cat.has('S1')) return [];
    const half = [step('C'), step('C'), step('C'), step('S1')];
    return placeChain(cat, startPose(), [...half, ...half]).pieces;
  }, [cat]);
  return pieces.length ? <LayoutPreview cat={cat} pieces={pieces} size={130} /> : null;
}

function IssueList({
  issues,
  empty,
  onFocus,
  focused,
}: {
  issues: Issue[];
  empty: boolean;
  onFocus: (i: Issue | null) => void;
  focused: Issue | null;
}) {
  const groups = useMemo(() => groupIssues(issues), [issues]);
  if (empty)
    return (
      <div className="issues">
        <h3>Checks</h3>
        <p className="muted">As you build, this lists anything that won’t fit, won’t run or needs a support.</p>
      </div>
    );
  const problems = groups.filter((g) => g.severity !== 'info');
  const notes = groups.filter((g) => g.severity === 'info');
  const card = (g: IssueGroup) => <IssueCard key={g.severity + g.rule} group={g} onFocus={onFocus} focused={focused} />;
  return (
    <div className="issues">
      <h3>Checks</h3>
      {problems.length ? (
        <ul>{problems.map(card)}</ul>
      ) : (
        <p className="all-good">
          <Icon name="check" size={18} /> Nothing to fix. Every end is connected and you have the pieces.
        </p>
      )}
      {notes.length > 0 && (
        <>
          <h4>Good to know</h4>
          <ul>{notes.map(card)}</ul>
        </>
      )}
    </div>
  );
}

/** One kind of finding. Pointing at it highlights all its pieces; each finding inside can be picked out too. */
function IssueCard({ group: g, onFocus, focused }: { group: IssueGroup; onFocus: (i: Issue | null) => void; focused: Issue | null }) {
  const [open, setOpen] = useState(false);
  const whole = useMemo<Issue>(() => (g.items.length === 1 ? g.items[0] : { ...g.items[0], uids: g.uids, at: undefined }), [g]);
  const messages = new Set(g.items.map((i) => i.message));
  return (
    <li className={`issue ${g.severity} ${focused && (focused === whole || g.items.includes(focused)) ? 'focused' : ''}`}>
      <button
        className="issue-head"
        aria-expanded={open}
        onMouseEnter={() => onFocus(whole)}
        onMouseLeave={() => onFocus(null)}
        onClick={() => {
          setOpen(!open);
          onFocus(open ? null : whole);
        }}
      >
        <Icon name={g.severity} size={18} />
        <span>
          <strong>
            <span className="sr-only">{g.severity}: </span>
            {g.title}
          </strong>
          {messages.size === 1 && <span className="message">{g.items[0].message}</span>}
        </span>
        {g.items.length > 1 && <b className="count">×{g.items.length}</b>}
      </button>
      {messages.size > 1 && (
        <ul className="findings">
          {g.items.map((i, n) => (
            <li key={n}>
              <button onMouseEnter={() => onFocus(i)} onMouseLeave={() => onFocus(null)} onClick={() => onFocus(focused === i ? null : i)}>
                {i.message}
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && g.why && <p className="why">{g.why}</p>}
    </li>
  );
}

function PartsList({
  used,
  owned,
  supports,
}: {
  used: Record<string, number>;
  owned: Record<string, number>;
  supports: ReturnType<typeof validateLayout>['supports'];
}) {
  const { catalog: cat } = useStore();
  const rows = Object.entries(used).sort();
  const supportRows = Object.entries(supports.used).sort();
  return (
    <div className="parts">
      <h3>Parts used</h3>
      <table>
        <thead>
          <tr>
            <th>Code</th>
            <th>Piece</th>
            <th>Used</th>
            <th>Own</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([code, n]) => (
            <tr key={code} className={n > (owned[code] ?? 0) ? 'short' : ''}>
              <td>{code}</td>
              <td>{cat.has(code) ? cat.get(code).name : code}</td>
              <td>{n}</td>
              <td>{owned[code] ?? 0}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {Object.keys(supports.needed).length > 0 && (
        <>
          <h3>Supports</h3>
          <p className="muted">
            Raised joints:{' '}
            {Object.entries(supports.needed)
              .map(([l, n]) => `${n} at level ${l}`)
              .join(', ')}
            .
          </p>
          {supportRows.length > 0 && <p className="muted">Uses: {supportRows.map(([c, n]) => `${n}× ${c}`).join(', ')}.</p>}
        </>
      )}
    </div>
  );
}
