import { useEffect, useMemo, useRef, useState } from 'react';
import { portKey, traceRun, validateLayout, RULES } from '../core';
import { fmtLen, useStore } from './store';
import { mountScene, type PreviewOptions } from './scene';
import { Icon } from './icons';

export default function Preview() {
  const { catalog, currentLayout, owned, units } = useStore();
  const pieces = useMemo(() => currentLayout.pieces.filter((p) => catalog.has(p.code)), [currentLayout, catalog]);
  const host = useRef<HTMLDivElement>(null);
  const [options, set] = useState<PreviewOptions>({
    mode: 'idle',
    count: 1,
    ground: false,
    clearance: false,
    opposing: false,
    faster: false,
  });
  const [start, setStart] = useState(0);
  const [branches, setBranches] = useState(new Map<string, number>());
  const [status, report] = useState('');
  const validation = useMemo(() => validateLayout(catalog, pieces, { owned }), [catalog, pieces, owned]);
  const ports = validation.conn.ports;
  const run = useMemo(
    () => ports[start] && traceRun(catalog, pieces, ports[start], branches, validation.conn),
    [catalog, pieces, start, branches, ports, validation],
  );
  useEffect(() => {
    if (!host.current || !run) return;
    report(options.mode === 'run' ? 'Running trains' : '');
    try {
      return mountScene(host.current, catalog, pieces, owned, run, options, report);
    } catch (error) {
      report('3D preview unavailable. Check WebGL support.');
      console.error(error);
    }
  }, [catalog, pieces, owned, run, options]);
  if (!run)
    return (
      <div className="page">
        <h2>3D</h2>
        <p>Add track in Build to see a 3D preview.</p>
      </div>
    );
  const switches = pieces.filter((p) => Object.values(catalog.get(p.code).routes).some((outs) => outs.length > 1));
  const hazards = validation.issues.filter((i) => ['headroom', 'overlap', 'too-close', 'trailing-switch', 'level-step'].includes(i.rule));
  return (
    <div className="page">
      <h2>{currentLayout.name} · 3D</h2>
      <div className="card options">
        <button className="primary" onClick={() => set({ ...options, mode: 'run' })}>
          <Icon name="play" size={17} /> Run trains
        </button>
        <button onClick={() => set({ ...options, mode: 'idle' })}>
          <Icon name="stop" size={17} /> Stop
        </button>
        <button onClick={() => set({ ...options, mode: 'build' })}>Animate assembly</button>
        <button aria-pressed={options.ground} onClick={() => set({ ...options, ground: !options.ground })}>
          {options.ground ? 'Overview' : 'Ground view'}
        </button>
        <label className="check">
          <input type="checkbox" checked={options.clearance} onChange={(e) => set({ ...options, clearance: e.target.checked })} /> Clearance
        </label>
      </div>
      <div ref={host} className="scene" aria-label="3D track preview" />
      <p role="status">
        {status} · Route ends in {run.end} · {fmtLen(run.length, units)}
      </p>
      <p className="muted">
        Drag to orbit, right-drag to pan, scroll to zoom. Use two fingers to pan and pinch. Focus the view and use arrow keys to orbit and +
        or − to zoom.
      </p>
      <div className="card options">
        <label>
          Start at{' '}
          <select value={start} onChange={(e) => setStart(+e.target.value)}>
            {ports.map((p, i) => (
              <option value={i} key={portKey(p)}>
                {pieces.findIndex((q) => q.uid === p.uid) + 1} · {pieces.find((q) => q.uid === p.uid)?.code} end {p.port}
              </option>
            ))}
          </select>
        </label>
        <label>
          Trains{' '}
          <select aria-label="Trains" value={options.count} onChange={(e) => set({ ...options, count: +e.target.value })}>
            {[1, 2, 3, 4].map((i) => (
              <option key={i}>{i}</option>
            ))}
          </select>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={options.opposing}
            disabled={options.count < 2 || run.end !== 'loop'}
            onChange={(e) => set({ ...options, opposing: e.target.checked })}
          />{' '}
          Opposite directions
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={options.faster}
            disabled={options.count < 2}
            onChange={(e) => set({ ...options, faster: e.target.checked })}
          />{' '}
          Faster second train
        </label>
        {switches.map((p) => {
          const [entry, exits] = Object.entries(catalog.get(p.code).routes).sort((a, b) => b[1].length - a[1].length)[0];
          return (
            <label key={p.uid}>
              Switch {pieces.indexOf(p) + 1} · {p.code}
              <select value={branches.get(p.uid) ?? 0} onChange={(e) => setBranches(new Map(branches).set(p.uid, Number(e.target.value)))}>
                {exits.map((exit, i) => (
                  <option key={exit} value={i}>
                    End {entry} to {exit}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </div>
      <p className="muted">
        Changing controls restarts the preview. Trains follow one selected route. Collision checks approximate each train using the length
        and width in Settings. Red pillars indicate missing supports.
      </p>
      {hazards.map((i, n) => (
        <p key={n} className="warn">
          {RULES[i.rule]?.title} — {i.message}
        </p>
      ))}
    </div>
  );
}
