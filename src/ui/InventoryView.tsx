import { KitPhoto } from './KitPhoto';
import { useState } from 'react';
import { compareKits, pieceCounts, shortages, EMPTY_INVENTORY, adjustLoose, setKitQty, type Kit } from '../core';
import { useStore } from './store';
import { LayoutPreview } from './TrackPieces';

export function InventoryView() {
  const { currentLayout, collection, otherCollections, kits, inventory, owned, catalog: cat, update } = useStore();
  const [query, setQuery] = useState('');
  const [newName, setNewName] = useState('');
  const names = [collection, ...otherCollections.map((c) => c.name)].sort();
  const switchTo = (name: string) => {
    update((s) => ({
      ...s,
      inventory: s.otherCollections.find((c) => c.name === name)?.inventory ?? EMPTY_INVENTORY,
      collection: name,
      otherCollections: [...s.otherCollections.filter((c) => c.name !== name), { name: s.collection, inventory: s.inventory }],
    }));
    setNewName('');
  };
  const used = pieceCounts(currentLayout.pieces, cat);
  const missing = shortages(used, owned);
  const suggestions = compareKits(used, owned, kits);
  const describe = (counts: Record<string, number>) =>
    Object.entries(counts)
      .map(([code, n]) => n + ' × ' + code)
      .join(', ');
  const [showAddKit, setShowAddKit] = useState(false);

  const setKit = (id: string, qty: number) => update((s) => ({ ...s, inventory: setKitQty(s.inventory, id, qty) }));
  const loose = (code: string, d: number) => update((s) => ({ ...s, inventory: adjustLoose(s.inventory, code, d) }));
  const removeKit = (id: string) => {
    if (!confirm('Delete this custom kit?')) return;
    update((s) => ({
      ...s,
      otherCollections: s.otherCollections.map((c) => ({ ...c, inventory: setKitQty(c.inventory, id, 0) })),
      customKits: s.customKits.filter((k) => k.id !== id),
      inventory: setKitQty(s.inventory, id, 0),
    }));
  };

  // alternate ways of using one physical piece (e.g. the lid on the bucket) aren't stocked separately
  const all = cat.all().filter((t) => t.stockCode === t.code);
  const trackTotal = all.filter((t) => t.isTrack).reduce((a, t) => a + (owned[t.code] ?? 0), 0);
  const supportTotal = all.filter((t) => !t.isTrack).reduce((a, t) => a + (owned[t.code] ?? 0), 0);

  return (
    <div className="page">
      <section>
        <h2>My track</h2>
        <form
          className="collection"
          onSubmit={(e) => {
            e.preventDefault();
            if (newName.trim() && !names.includes(newName.trim())) switchTo(newName.trim());
          }}
        >
          <label>
            Collection{' '}
            <select aria-label="Collection" value={collection} onChange={(e) => switchTo(e.target.value)}>
              {names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <input
            aria-label="New collection name"
            placeholder="New collection name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button disabled={!newName.trim() || names.includes(newName.trim())}>Create empty collection</button>
        </form>
        <details className="card" open={!!Object.keys(missing).length}>
          <summary>Track shopping list · {currentLayout.name}</summary>
          <p>{describe(missing) || 'No missing track.'} Check raised supports separately in Build.</p>
          {suggestions.length > 0 && (
            <>
              <strong>What if you add one kit?</strong>
              <ul>
                {suggestions.slice(0, 5).map(({ kit, covered, left }) => (
                  <li key={kit.id}>
                    {kit.model ?? kit.id} · {kit.name} covers {covered}. Still needed — {describe(left) || 'nothing'}
                  </li>
                ))}
              </ul>
            </>
          )}
        </details>
        <h2>My kits</h2>
        <input
          type="search"
          aria-label="Search kits"
          placeholder="Product number or name"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <p className="muted">Add the sets you own. Their pieces are added to your collection.</p>
        <div className="kit-grid">
          {kits
            .filter((k) => [k.model, k.id, k.name].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
            .map((k) => {
              const qty = inventory.kits[k.id] ?? 0;
              const n = Object.entries(k.pieces).reduce((a, [c, v]) => a + (cat.has(c) && cat.get(c).isTrack ? v : 0), 0);
              return (
                <div key={k.id} className={`card kit ${qty ? 'owned' : ''}`}>
                  <div className="kit-head">
                    <div>
                      <strong>{k.name}</strong>
                      <div className="muted small">
                        {k.model && <>Model {k.model} · </>}
                        {n} track pieces{k.custom && ' · custom'}
                      </div>
                    </div>
                    <Stepper value={qty} onChange={(v) => setKit(k.id, v)} label={`${k.name} quantity`} />
                  </div>
                  <div className="chips">
                    {Object.entries(k.pieces).map(([code, v]) => (
                      <span key={code} className="chip" title={cat.has(code) ? cat.get(code).name : code}>
                        {v}× {code}
                      </span>
                    ))}
                  </div>
                  <KitPhoto id={k.id} name={k.name} />
                  <details>
                    <summary>Identify by track shapes</summary>
                    <div className="chips">
                      {Object.entries(k.pieces)
                        .filter(([c]) => cat.has(c) && cat.get(c).isTrack)
                        .map(([code, n]) => (
                          <div key={code} style={{ width: 72 }}>
                            <LayoutPreview cat={cat} pieces={[{ uid: code, code, x: 0, y: 0, z: 0, rot: 0 }]} size={50} />
                            {n}× {code}
                          </div>
                        ))}
                    </div>
                  </details>
                  {k.extras && <div className="muted small">Also: {k.extras.join(', ')}</div>}
                  {k.custom && (
                    <button className="link danger" onClick={() => removeKit(k.id)}>
                      Delete kit
                    </button>
                  )}
                </div>
              );
            })}
        </div>
        {showAddKit ? (
          <KitEditor onDone={() => setShowAddKit(false)} />
        ) : (
          <button onClick={() => setShowAddKit(true)}>+ Define a kit</button>
        )}
      </section>

      <section>
        <h2>All pieces</h2>
        <p className="muted">
          You own {trackTotal} track pieces and {supportTotal} supports. Use + and − to add loose pieces or record lost or broken ones.
        </p>
        <div style={{ overflowX: 'auto' }}>
          <table className="inv-table">
            <thead>
              <tr>
                <th />
                <th>Code</th>
                <th>Piece</th>
                <th>From kits</th>
                <th>Loose</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {all.map((t) => {
                const total = owned[t.code] ?? 0;
                const l = inventory.loose[t.code] ?? 0;
                return (
                  <tr key={t.code} className={total ? '' : 'zero'}>
                    <td className="thumb">
                      {t.isTrack ? (
                        <LayoutPreview cat={cat} pieces={[{ uid: t.code, code: t.code, x: 0, y: 0, rot: 0, z: 0 }]} size={32} />
                      ) : (
                        <span className="swatch" style={{ background: t.color }} />
                      )}
                    </td>
                    <td>{t.code}</td>
                    <td>{t.name}</td>
                    <td>{Math.max(0, total - l)}</td>
                    <td>
                      <Stepper value={l} min={-99} onChange={(v) => loose(t.code, v - l)} label={`Loose ${t.code}`} />
                    </td>
                    <td>
                      <strong>{total}</strong>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function Stepper({
  value,
  onChange,
  min = 0,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  label: string;
}) {
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button onClick={() => onChange(Math.max(min, value - 1))} aria-label="decrease" disabled={value <= min}>
        −
      </button>
      <span className="val">{value}</span>
      <button onClick={() => onChange(value + 1)} aria-label="increase">
        +
      </button>
    </span>
  );
}

function KitEditor({ onDone }: { onDone: () => void }) {
  const { catalog: cat, update, kits } = useStore();
  const [name, setName] = useState('');
  const [model, setModel] = useState('');
  const [pieces, setPieces] = useState<Record<string, number>>({});
  const save = () => {
    const id = (model || name).trim().replace(/\s+/g, '-').toUpperCase() || `KIT${Date.now()}`;
    if (kits.some((k) => k.id === id)) return alert('A kit with that model/name already exists.');
    const clean = Object.fromEntries(Object.entries(pieces).filter(([, v]) => v > 0));
    if (!name.trim() || !Object.keys(clean).length) return alert('Give the kit a name and at least one piece.');
    const kit: Kit = { id, name: name.trim(), model: model.trim() || undefined, pieces: clean, custom: true };
    update((s) => ({ ...s, customKits: [...s.customKits, kit] }));
    onDone();
  };
  return (
    <div className="card editor">
      <h3>New kit</h3>
      <label>
        Name <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Track expansion pack" />
      </label>
      <label>
        Model number <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="optional, e.g. ABC12" />
      </label>
      <div className="kit-pieces">
        {cat
          .all()
          .filter((t) => t.stockCode === t.code)
          .map((t) => (
            <div key={t.code} className="kp">
              <span>
                <strong>{t.code}</strong> {t.name}
              </span>
              <Stepper value={pieces[t.code] ?? 0} onChange={(v) => setPieces({ ...pieces, [t.code]: v })} label={t.code} />
            </div>
          ))}
      </div>
      <div className="row">
        <button className="primary" onClick={save}>
          Save kit
        </button>
        <button onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}
