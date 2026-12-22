import { useMemo } from 'react';
import { artBounds, assemblyPlan, layoutBounds, pieceCounts, worldSamples, type Counts, type AssemblyStep } from '../core';
import { fmtLen, useStore } from './store';
import { LayoutPreview, SupportMarks, TrackLayers } from './TrackPieces';
import { Icon } from './icons';

function list(counts: Counts) {
  return Object.entries(counts)
    .map(([code, n]) => n + ' × ' + code)
    .join(', ');
}

function supportStep(j: AssemblyStep['supports'][number]) {
  if (j.self) return 'built-in support';
  if (!j.uses) return 'stop, support missing';
  if (j.inPlace) return 'rests on the ' + Object.keys(j.uses).join(', ') + ' already placed';
  return 'place ' + list(j.uses) + (j.carries ? ', to hold both ends of a straight' : '');
}

function Instruction({ step }: { step: AssemblyStep }) {
  const { catalog } = useStore();
  const { piece, connections, supports } = step;
  return (
    <>
      <span className="step-detail">
        <LayoutPreview cat={catalog} pieces={[piece]} showPorts labelPorts size={108} supports={supports} />
      </span>
      <strong>
        {piece.code} · {catalog.get(piece.code).name}
      </strong>
      {supports.map((j, i) => (
        <div key={i}>
          Level {j.level} — {supportStep(j)}
        </div>
      ))}
      <div>
        {connections.length
          ? connections.map((c) => 'Join end ' + c.end + ' to end ' + c.mate + ' of step ' + c.step + '.').join(' ')
          : 'Start a new section.'}{' '}
        Turn {Math.round(((piece.rot % 360) + 360) % 360)}° clockwise from the catalog view.
      </div>
    </>
  );
}

export function BuildAlong() {
  const { catalog, currentLayout, owned, units, assembly, update } = useStore();
  const { id, name } = currentLayout;
  const pieces = useMemo(() => currentLayout.pieces.filter((p) => catalog.has(p.code)), [catalog, currentLayout]);
  const { steps, supports } = useMemo(() => assemblyPlan(catalog, pieces, owned), [catalog, pieces, owned]);
  if (pieces.length !== currentLayout.pieces.length)
    return <div className="page">Restore missing catalog pieces before building this plan.</div>;
  if (!steps.length)
    return (
      <div className="page">
        <h2>Build Along</h2>
        <p>Add track in Build or open an Auto design to get started.</p>
      </div>
    );
  const signature = JSON.stringify(steps);
  const saved = assembly[id];
  const done = saved?.signature === signature ? saved.done : 0;
  const advance = (n: number) => update((s) => ({ ...s, assembly: { ...s.assembly, [id]: { signature, done: n } } }));
  const { width, height } = layoutBounds(catalog, pieces);
  const area = artBounds(catalog, pieces);
  const current = steps[done];
  const order = new Map(steps.map((s, i) => [s.piece.uid, i]));
  const marks = current ? [...steps.filter((s) => s !== current), current] : steps;
  // supports appear on the drawing as their step is reached
  const placed = steps.slice(0, done + 1).flatMap((s) => s.supports);
  const remaining = pieceCounts(
    steps.slice(done).map((s) => s.piece),
    catalog,
  );
  return (
    <section className="page guide">
      <h2>{name}</h2>
      <p>
        {fmtLen(width, units)} × {fmtLen(height, units)} · {steps.length} pieces
      </p>
      <svg
        className="floor"
        role="img"
        aria-label="Track in assembly order"
        viewBox={[area.x - 40, area.y - 40, area.w + 80, area.h + 80].join(' ')}
      >
        <TrackLayers
          cat={catalog}
          pieces={pieces}
          joints={placed}
          selected={(uid) => uid === current?.piece.uid}
          dimmed={(uid) => order.get(uid)! > done}
        />
        <SupportMarks cat={catalog} pieces={pieces} joints={current?.supports ?? []} scale={600 / (width + 80)} />
        {/* the current step's number goes on last, so a later piece above it can't cover it */}
        {marks.map(({ piece }) => {
          const i = order.get(piece.uid)!;
          const path = worldSamples(catalog, piece)[0];
          const { x, y } = path[Math.floor(path.length / 2)];
          return (
            <g key={piece.uid} transform={`translate(${x} ${y})`} className={`step-mark ${i < done ? 'done' : i === done ? 'now' : ''}`}>
              <circle r={i === done ? 26 : 17} strokeWidth={3} />
              <text textAnchor="middle" dy="0.35em" fontSize={i === done ? 24 : 18}>
                {i + 1}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="guide-controls">
        <div aria-live="polite">
          {/* how far along the plan is */}
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}>
            <i style={{ width: `${(100 * done) / steps.length}%` }} />
          </div>
          <h3>{current ? 'Step ' + (done + 1) + ' of ' + steps.length : 'All steps complete'}</h3>
          {current && <Instruction step={current} />}
        </div>
        <button disabled={!done} onClick={() => advance(done - 1)}>
          Back
        </button>
        {current ? (
          <button className="primary" onClick={() => advance(done + 1)}>
            Mark complete
          </button>
        ) : (
          <button onClick={() => advance(0)}>Start over</button>
        )}
        <button onClick={() => window.print()}>
          <Icon name="print" size={17} /> Print plan
        </button>
        {current && <p>Track left — {list(remaining)}</p>}
      </div>
      {supports.joints.some((j) => !j.uses && !j.self) && (
        <p className="warn">Some supports are missing. Check all raised joints before running a train.</p>
      )}
      <p>
        Gather {list(pieceCounts(pieces, catalog))}
        {Object.keys(supports.used).length > 0 && ', ' + list(supports.used)}
      </p>
      <ol className="guide-list">
        {steps.map((step) => (
          <li key={step.piece.uid}>
            <Instruction step={step} />
          </li>
        ))}
      </ol>
    </section>
  );
}
