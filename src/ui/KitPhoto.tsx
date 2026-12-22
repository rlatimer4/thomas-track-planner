import { useEffect, useState } from 'react';

// Photos never enter layout exports or the small localStorage save.
const database = 'track-planner-kit-photos';
let connection: Promise<IDBDatabase> | undefined;
function openDatabase() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('photos');
    request.onerror = () => {
      connection = undefined;
      reject(request.error);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        connection = undefined;
      };
      resolve(db);
    };
  }));
}
async function photo(id: string, value?: Blob | null) {
  const db = await openDatabase();
  return new Promise<Blob | undefined>((resolve, reject) => {
    const tx = db.transaction('photos', value === undefined ? 'readonly' : 'readwrite');
    const store = tx.objectStore('photos');
    if (value === null) store.delete(id);
    else if (value) store.put(value, id);
    const read = store.get(id);
    tx.oncomplete = () => resolve(read.result);
    tx.onabort = () => reject(tx.error);
  });
}

export function KitPhoto({ id, name }: { id: string; name: string }) {
  const [image, setImage] = useState<Blob>();
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    let active = true;
    photo(id)
      .then((data) => {
        if (active) setImage(data);
      })
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
    return () => {
      active = false;
    };
  }, [id]);
  useEffect(() => {
    if (!image) {
      setUrl('');
      return;
    }
    const src = URL.createObjectURL(image);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [image]);
  async function save(value: File | null) {
    setBusy(true);
    try {
      if (value && !['image/jpeg', 'image/png', 'image/webp'].includes(value.type)) throw Error();
      setImage(await photo(id, value));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {url && <img className="kit-photo" src={url} alt={name + ' reference'} />}
      <details>
        <summary>Reference photo</summary>
        <p>Choose a photo you have permission to use. It stays on this device.</p>
        <input
          type="file"
          aria-label={'Photo for ' + id}
          accept="image/png,image/jpeg,image/webp"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void save(file);
            e.target.value = '';
          }}
        />
        {image && (
          <button disabled={busy} onClick={() => save(null)}>
            Remove photo
          </button>
        )}
        {failed && <p role="alert">Could not access photo storage. Check browser storage and image format.</p>}
      </details>
    </>
  );
}
