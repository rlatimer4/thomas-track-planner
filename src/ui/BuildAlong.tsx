import { useMemo } from 'react';
import { assemblyPlan, layoutBounds, pieceCounts, worldSamples, type Counts, type AssemblyStep } from '../core';
import { fmtLen, useStore } from './store';
import { LayoutPreview, TrackPiece, SupportMarks } from './TrackPieces';

function list(counts: Counts) {
  return Object.entries(counts)
    .map(([code, n]) => n + ' × ' + code)
    .join(', ');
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
          Level {j.level} — {j.self ? 'built-in support' : j.uses ? 'place ' + list(j.uses) : 'stop, support missing'}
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
        <h2>Build Along</h2>Add track in Build or open an Auto design to get started.
      </div>
    );
  const signature = JSON.stringify(steps);
  const saved = assembly[id];
  const done = saved?.signature === signature ? saved.done : 0;
  const advance = (n: number) => update((s) => ({ ...s, assembly: { ...s.assembly, [id]: { signature, done: n } } }));
  const { minX, minY, width, height } = layoutBounds(catalog, pieces);
  const current = steps[done];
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
      <svg role="img" aria-label="Track in assembly order" viewBox={[minX - 40, minY - 40, width + 80, height + 80].join(' ')}>
        {steps.map(({ piece }, i) => (
          <TrackPiece key={piece.uid} cat={catalog} piece={piece} selected={i === done} dimmed={i > done} />
        ))}
        <SupportMarks joints={current?.supports ?? []} scale={600 / (width + 80)} labels />
        {steps.map(({ piece }, i) => {
          const path = worldSamples(catalog, piece)[0];
          const { x, y } = path[Math.floor(path.length / 2)];
          return (
            <g key={piece.uid} transform={`translate(${x} ${y})`}>
              <circle r={i === done ? 24 : 17} fill={i === done ? '#1d4ed8' : 'white'} stroke="#172554" strokeWidth={2} />
              <text textAnchor="middle" dy="0.35em" fill={i === done ? 'white' : '#172554'} fontSize={18} fontWeight="bold">
                {i + 1}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="guide-controls">
        <div aria-live="polite">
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
        <button onClick={() => window.print()}>Print plan</button>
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
