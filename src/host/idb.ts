/** Key/value store on IndexedDB (localStorage is too small for figure crops). */
let dbp: Promise<IDBDatabase> | null = null;
const memory = new Map<string, unknown>(); // used when IndexedDB is unavailable

function open(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((ok, fail) => {
    const r = indexedDB.open('paperdeck', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  }));
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction('kv', mode);
  const req = fn(tx.objectStore('kv'));
  return new Promise((ok, fail) => {
    tx.oncomplete = () => ok(req.result);
    tx.onabort = tx.onerror = () => fail(tx.error ?? req.error);
  });
}

let available: Promise<boolean> | null = null;
const usable = () =>
  (available ??= open().then(
    () => true,
    (e) => {
      console.warn('[paperdeck] IndexedDB unavailable, decks will not survive a reload', e);
      return false;
    },
  ));

export async function idbGet(key: string): Promise<unknown> {
  return (await usable()) ? run('readonly', (s) => s.get(key)) : memory.get(key);
}
export async function idbSet(key: string, value: unknown): Promise<void> {
  if (await usable()) await run('readwrite', (s) => s.put(value, key));
  else memory.set(key, value);
}
export async function idbDelete(key: string): Promise<void> {
  if (await usable()) await run('readwrite', (s) => s.delete(key));
  else memory.delete(key);
}
