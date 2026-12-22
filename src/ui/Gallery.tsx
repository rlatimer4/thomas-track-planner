import { useMemo } from 'react';
import { layoutBounds, makeLayoutFile, newLayout, placeChain, startPose, step, type Layout } from '../core';
import { fmtLen, useStore } from './store';
import { LayoutPreview } from './TrackPieces';
import { saveTextFile } from './platform';

export function Gallery({ onOpen }: { onOpen: () => void }) {
  const { layouts, catalog, update, units } = useStore();
  const examples = useMemo(
    () =>
      [0, 1, 3].map((n, i) => {
        const half = [step('C'), step('C'), step('C'), ...Array(n).fill(step('S1'))];
        return {
          ...newLayout(['First circle', 'Short oval', 'Long oval'][i]),
          pieces: placeChain(catalog, startPose(), [...half, ...half]).pieces,
        };
      }),
    [catalog],
  );
  const open = (layout: Layout, copy: boolean) => {
    const next = copy ? { ...newLayout(layout.name), pieces: layout.pieces } : layout;
    update((s) => ({ ...s, layouts: copy ? [...s.layouts, next] : s.layouts, currentLayoutId: next.id }));
    onOpen();
  };
  function card(layout: Layout, copy: boolean) {
    const { pieces, name } = layout;
    if (pieces.some((p) => !catalog.has(p.code)))
      return (
        <div key={layout.id} className="card">
          {name} · Missing track definitions
        </div>
      );
    const { width, height } = layoutBounds(catalog, pieces);
    const file = () => JSON.stringify(makeLayoutFile(layout, catalog), null, 2);
    const filename = name.replace(/[^\w-]+/g, '_') + '.track.json';
    return (
      <article key={layout.id} className="card result">
        <div className="floor art">
          {pieces.length > 0 ? <LayoutPreview cat={catalog} pieces={pieces} size={200} /> : <span className="muted">No track yet</span>}
        </div>
        <h3>{name}</h3>
        <p className="muted">
          {pieces.length} pieces · {fmtLen(width, units)} × {fmtLen(height, units)}
        </p>
        <div className="row">
          <button className="primary" onClick={() => open(layout, copy)}>
            {copy ? 'Use a copy' : 'Open'}
          </button>
          <button onClick={() => saveTextFile(filename, file(), 'Track layout', 'json')}>Download</button>
          {navigator.canShare?.({ files: [new File([''], filename, { type: 'application/json' })] }) && (
            <button
              onClick={async () => {
                try {
                  await navigator.share({ title: name, files: [new File([file()], filename, { type: 'application/json' })] });
                } catch (error) {
                  if ((error as Error).name !== 'AbortError') alert('Sharing unavailable. Use Download instead.');
                }
              }}
            >
              Share
            </button>
          )}
        </div>
      </article>
    );
  }
  return (
    <div className="page">
      <h2>Layout gallery</h2>
      <p>
        Layouts stay on this device. Send a downloaded plan to a friend and open it with Import in Build. It includes custom track
        definitions. Exchange kits and individual definitions in Catalog.
      </p>
      <h3>Saved layouts</h3>
      <div className="results">{layouts.map((l) => card(l, false))}</div>
      <h3>Starter layouts</h3>
      <div className="results">{examples.map((l) => card(l, true))}</div>
    </div>
  );
}
