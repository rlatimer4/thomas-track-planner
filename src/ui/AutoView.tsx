import { addCounts, presets, type Preset, groupIssues } from '../core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { newLayout, type AutoGenOptions, type Candidate, type LayoutStyle } from '../core';
import { useStore, fmtLen, parseLen } from './store';
import { LayoutPreview } from './TrackPieces';
import { Icon } from './icons';
import type { AutoGenRequest } from './autogen.worker';

const PRINCIPLES = [
  ['Continuous running', 'Every layout has a closed main loop, so motorized engines keep running without stopping at an end.'],
  ['No open ends', 'Every track end connects to another piece. Sidings end in a buffer stop.'],
  ['Grade separation', 'Track only crosses itself on a raised section (ramps up and over), never at the same level.'],
  ['Gentle grades', 'Ramps climb at most two levels and come back down. Switches are never placed directly on a ramp.'],
  ['Easements', 'Curves that turn opposite ways back to back (S-bends) are penalized; a straight between them runs smoother.'],
  ['Passing places', 'Offset switches form double-track sections and the two-lane station so two engines can pass or wait.'],
  ['Support check', 'Raised joints are matched against the supports you own (piers and support pairs with a deck).'],
  ['Uses what you own', 'Only pieces in your inventory are used, and the space limit is respected.'],
  [
    'Interesting and compact',
    'Bridges where track crosses over itself score highest, then height, using more of your track, and a compact footprint.',
  ],
];

export function AutoView({ onOpen }: { onOpen: () => void }) {
  const { currentLayout, kits, collection, catalog: cat, params, customPieces, owned, units, update, space } = useStore();
  const locked = currentLayout.pieces.filter((p) => currentLayout.lockedIds?.includes(p.uid));
  const [preset, setPreset] = useState<Preset | ''>('');
  const [simple, setSimple] = useState(false);
  const [requireCapacity, setCapacity] = useState(false);
  const [preferTunnel, setTunnel] = useState(false);
  const [bridges, setBridges] = useState('');
  const [reach, setReach] = useState('');
  const [run, setRun] = useState('');
  const [required, setRequired] = useState('');
  const [favorites, setFavorites] = useState('');
  const codes = (text: string) => [
    ...new Set(
      text
        .trim()
        .split(/[,\s]+/)
        .filter(Boolean)
        .map((c) => c.toUpperCase()),
    ),
  ];
  const [extraKit, setExtraKit] = useState('');
  const available = extraKit ? addCounts(owned, kits.find((k) => k.id === extraKit)?.pieces ?? {}) : owned;
  const [resultSource, setResultSource] = useState('');
  const [style, setStyle] = useState<LayoutStyle>('any');
  const toUnits = (mm: number) => Math.round(units === 'cm' ? mm / 10 : mm / 25.4);
  const [limit, setLimit] = useState(!!space);
  const [w, setW] = useState(space ? toUnits(space.width) : units === 'cm' ? 200 : 78);
  const [d, setD] = useState(space ? toUnits(space.depth) : units === 'cm' ? 150 : 60);
  const [sidings, setSidings] = useState(true);
  const [elevation, setElevation] = useState(true);
  const [station, setStation] = useState(true);
  const [useAll, setUseAll] = useState(false);
  const [manyLoops, setManyLoops] = useState(false);
  const [method, setMethod] = useState<'classic' | 'branching'>('branching');
  const [improvised, setImprovised] = useState(false);
  const [seconds, setSeconds] = useState(3);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Candidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const worker = useRef<Worker | null>(null);

  useEffect(() => () => worker.current?.terminate(), []);

  function choosePreset(value: Preset | '') {
    setPreset(value);
    const easy = value === 'Toddler Friendly';
    setSimple(easy);
    setStyle(easy ? 'loop' : 'any');
    setMethod(easy ? 'classic' : 'branching');
    setSidings(!easy);
    setElevation(!easy && value !== 'Small Space');
    setStation(!easy);
    setManyLoops(value === 'Busy Railway');
    setUseAll(value === 'Maximum Track' || value === 'Grand Tour');
    setTunnel(value === 'Mountain Adventure');
    setBridges(value === 'Mountain Adventure' ? '2' : '');
    setCapacity(value === 'Busy Railway');
    setImprovised(false);
  }

  const generate = () => {
    worker.current?.terminate();
    const missing = codes(required).filter((c) => !cat.has(c) || !(available[cat.get(c).stockCode] > 0));
    if (missing.length) {
      setBusy(false);
      setError('Required pieces unavailable in this search — ' + missing.join(', '));
      setResults(null);
      return;
    }
    const wk = new Worker(new URL('./autogen.worker.ts', import.meta.url), { type: 'module' });
    worker.current = wk;
    setBusy(true);
    setError(null);
    const options: AutoGenOptions = {
      owned: available,
      preset: preset || undefined,
      locked,
      simple,
      requireCapacity,
      preferTunnel,
      required: codes(required),
      favorites: codes(favorites),
      bridgeTarget: bridges === '' ? undefined : Math.max(0, Math.round(+bridges)),
      minRun: parseLen(+run, units),
      maxReach: parseLen(+reach, units),
      style,
      wantSidings: sidings,
      wantElevation: elevation,
      wantStation: station,
      useAll,
      manyLoops,
      method,
      improvisedSupports: improvised,
      maxWidth: limit ? parseLen(w, units) : undefined,
      maxDepth: limit ? parseLen(d, units) : undefined,
      results: 8,
      timeBudgetMs: seconds * 1000,
      seed: Math.floor(Math.random() * 1e9),
    };
    wk.onmessage = (e) => {
      setBusy(false);
      if (e.data.ok) {
        setResultSource(collection + (extraKit ? ' + ' + extraKit : ''));
        setResults(e.data.results);
      } else setError(e.data.error);
      wk.terminate();
    };
    wk.onerror = (e) => {
      setBusy(false);
      setError(e.message);
    };
    wk.postMessage({ params, customPieces, options } satisfies AutoGenRequest);
  };

  const open = (c: Candidate) => {
    const l = {
      ...newLayout(c.name),
      pieces: c.pieces,
      lockedIds: locked.filter((p) => c.pieces.some((q) => q.uid === p.uid)).map((p) => p.uid),
    };
    update((s) => ({ ...s, layouts: [...s.layouts, l], currentLayoutId: l.id }));
    onOpen();
  };

  return (
    <div className="page">
      <section>
        <h2>Auto design</h2>
        <p className="muted">Generates layouts from the pieces you own, following basic railroad design rules.</p>
        {locked.length > 0 && (
          <p>
            Keeping {locked.length} locked pieces from {currentLayout.name}. Unlock in Build to remove this constraint.
          </p>
        )}
        <label className="preset">
          Design preset{' '}
          <select value={preset} onChange={(e) => choosePreset(e.target.value as Preset | '')}>
            <option value="">Custom</option>
            {presets.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <details className="card">
          <summary>Design constraints and preferences</summary>
          <div className="options">
            <label>
              Add required piece
              <select value="" onChange={(e) => setRequired(codes(required + ',' + e.target.value).join(', '))}>
                <option value="">Choose from available pieces</option>
                {cat
                  .all()
                  .filter((t) => available[t.stockCode] > 0 && !codes(required).includes(t.code))
                  .map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.code} · {t.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Required codes <input placeholder="S1, C" value={required} onChange={(e) => setRequired(e.target.value)} />
            </label>
            <label>
              Favorite codes <input placeholder="PR, PL" value={favorites} onChange={(e) => setFavorites(e.target.value)} />
            </label>
            <label>
              Minimum test circuit ({units}) <input type="number" min="0" value={run} onChange={(e) => setRun(e.target.value)} />
            </label>
            <label>
              Reach from opposite edges ({units}) <input type="number" min="0" value={reach} onChange={(e) => setReach(e.target.value)} />
            </label>
            <label>
              Preferred bridge crossings <input type="number" min="0" value={bridges} onChange={(e) => setBridges(e.target.value)} />
            </label>
            <label className="check">
              <input type="checkbox" checked={preferTunnel} onChange={(e) => setTunnel(e.target.checked)} /> Prefer a tunnel
            </label>
            <label className="check">
              <input type="checkbox" checked={simple} onChange={(e) => setSimple(e.target.checked)} /> Favor easy assembly
            </label>
            <label className="check">
              <input type="checkbox" checked={requireCapacity} onChange={(e) => setCapacity(e.target.checked)} /> Require capacity for{' '}
              {params.engineCount} engines (set in Settings)
            </label>
          </div>
          <p>
            Use track or support codes separated by commas. Only supports allocated to raised joints count. Circuit length tests the main
            entry with switches set to their first and alternate routes. Reach assumes access from both long sides.
          </p>
        </details>
        {results && <p>Results for {resultSource}</p>}
        <div className="card options">
          <label>
            What if I add one kit?
            <select disabled={busy} value={extraKit} onChange={(e) => setExtraKit(e.target.value)}>
              <option value="">{collection} only</option>
              {kits.map((k) => (
                <option value={k.id} key={k.id}>
                  {k.model ?? k.id} · {k.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Shape
            <select value={style} onChange={(e) => setStyle(e.target.value as LayoutStyle)}>
              <option value="any">Any</option>
              <option value="loop">Loops only</option>
              <option value="figure8">Figure-8 (crosses over itself)</option>
            </select>
          </label>
          <label title="Branching grows forks anywhere and keeps one only when track closes it back into the layout, so every fork forms a loop. Classic adds stations, passing loops and sidings to the main loop.">
            Method
            <select value={method} onChange={(e) => setMethod(e.target.value as 'classic' | 'branching')}>
              <option value="branching">Branching (closes every fork)</option>
              <option value="classic">Classic</option>
            </select>
          </label>
          <label className="check">
            <input type="checkbox" checked={sidings} onChange={(e) => setSidings(e.target.checked)} /> Sidings & passing loops
          </label>
          <label className="check">
            <input type="checkbox" checked={station} onChange={(e) => setStation(e.target.checked)} /> Station
          </label>
          <label className="check">
            <input type="checkbox" checked={elevation} onChange={(e) => setElevation(e.target.checked)} /> Hills & bridges
          </label>
          <label
            className="check"
            title="Add as many loops as your switches allow: loops across the middle and the station's double track, built on a plain oval with long sides."
          >
            <input type="checkbox" checked={manyLoops} onChange={(e) => setManyLoops(e.target.checked)} /> Many loops
          </label>
          <label
            className="check"
            title="Use as many of your pieces as fit: the biggest loops, every climb, and as many sidings and passing loops as possible."
          >
            <input type="checkbox" checked={useAll} onChange={(e) => setUseAll(e.target.checked)} /> Use all my pieces
          </label>
          <label
            className="check"
            title="Allow raised joints your supports can't hold, to prop up with something else (blocks, books). Without it, only layouts your supports can hold are offered."
          >
            <input type="checkbox" checked={improvised} onChange={(e) => setImprovised(e.target.checked)} /> Improvised supports
          </label>
          <label className="check">
            <input type="checkbox" checked={limit} onChange={(e) => setLimit(e.target.checked)} /> Fit in a space
          </label>
          {limit && (
            <span className="dims">
              <input type="number" value={w} min={20} onChange={(e) => setW(+e.target.value)} aria-label="width" /> ×{' '}
              <input type="number" value={d} min={20} onChange={(e) => setD(+e.target.value)} aria-label="depth" /> {units}
            </span>
          )}
          <label>
            Search time
            <select value={seconds} onChange={(e) => setSeconds(+e.target.value)}>
              <option value={2}>Quick (2 s)</option>
              <option value={3}>Normal (3 s)</option>
              <option value={8}>Thorough (8 s)</option>
            </select>
          </label>
          <button className="primary big" onClick={generate} disabled={busy}>
            <Icon name="wand" /> {busy ? 'Designing…' : results ? 'Generate again' : 'Generate layouts'}
          </button>
        </div>
        {error && <p className="bad">Error: {error}</p>}
        {results && results.length === 0 && (
          <p className="warn">
            No matching layout found in this search. Check required codes and locked pieces or increase search time. Try removing the space
            limit or adding pieces.
          </p>
        )}
        {results && results.length > 0 && (
          <div className="results">
            {results.map((c, i) => (
              <ResultCard key={i} c={c} improvised={improvised}>
                <button className="primary" onClick={() => open(c)}>
                  Open in builder
                </button>
              </ResultCard>
            ))}
          </div>
        )}
      </section>
      <section>
        <h3>Design rules used</h3>
        <dl className="principles">
          {PRINCIPLES.map(([t, d2]) => (
            <div key={t}>
              <dt>{t}</dt>
              <dd>{d2}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

/** One generated layout: big drawing, what makes it special, and any notes combined and tucked away. */
function ResultCard({ c, improvised, children }: { c: Candidate; improvised: boolean; children: ReactNode }) {
  const { catalog: cat, units } = useStore();
  const groups = groupIssues(c.issues.filter((i) => i.severity !== 'error'));
  const warnings = groups.filter((g) => g.severity === 'warning');
  const notes = groups.filter((g) => g.severity === 'info');
  return (
    <article className="card result">
      <div className="floor art">
        <LayoutPreview cat={cat} pieces={c.pieces} size={270} supports={c.supports} improvised={improvised} />
      </div>
      <div className="result-head">
        <h3>{c.name}</h3>
        <span
          className="score"
          title={Object.entries(c.breakdown)
            .map(([k, v]) => `${k}: ${v > 0 ? '+' : ''}${v}`)
            .join('\n')}
        >
          {Math.round(c.score)} pts
        </span>
      </div>
      <p className="muted">
        {c.pieces.length} pieces · {fmtLen(c.width, units)} × {fmtLen(c.depth, units)}
      </p>
      <ul className="tags">
        {c.features.map((f) => (
          <li key={f}>{f}</li>
        ))}
      </ul>
      {warnings.map((g) => (
        <p key={g.rule} className="heads-up">
          <Icon name="warning" size={17} />
          <span>
            <strong>{g.title}</strong>
            {g.items.length > 1 && ` ×${g.items.length}`}. {g.items[0].message}
          </span>
        </p>
      ))}
      {notes.length > 0 && (
        <details className="notes">
          <summary>
            {notes.length} note{notes.length > 1 ? 's' : ''}
          </summary>
          <ul>
            {notes.map((g) => (
              <li key={g.rule}>
                <strong>{g.title}</strong>
                {g.items.length > 1 && ` ×${g.items.length}`}. {g.items[0].message}
              </li>
            ))}
          </ul>
        </details>
      )}
      {children}
    </article>
  );
}
