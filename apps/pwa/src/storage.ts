/**
 * Shared IndexedDB persistence layer (`m2-store`) for Markdown2 PWA:
 * - `reviews`: local & imported peer reviews keyed by document fingerprint
 * - `codecs`: cached `.ecdc` models keyed by `sha256:<hex>`
 * - `scripts`: local display modification scripts collection
 * - `script_kv`: per-script key/value storage (`M2.storage`)
 *
 * Gracefully falls back to an in-memory Map when `indexedDB` is unavailable
 * (e.g., Node/Vitest or restricted private-browsing contexts).
 */

const DB_NAME = 'm2-store';
const DB_VERSION = 1;
export type StoreName = 'reviews' | 'codecs' | 'scripts' | 'script_kv';
const STORES: readonly StoreName[] = ['reviews', 'codecs', 'scripts', 'script_kv'];

const memoryFallback = new Map<StoreName, Map<string, unknown>>();
for (const s of STORES) memoryFallback.set(s, new Map());

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof globalThis.indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise !== null) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of STORES) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function idbGet<T>(store: StoreName, key: string): Promise<T | undefined> {
  const db = await openDb();
  if (db === null) return memoryFallback.get(store)?.get(key) as T | undefined;
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error('idbGet failed'));
  });
}

export async function idbSet<T>(store: StoreName, key: string, value: T): Promise<void> {
  const db = await openDb();
  if (db === null) {
    memoryFallback.get(store)?.set(key, value);
    return;
  }
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('idbSet failed'));
  });
}

export async function idbDelete(store: StoreName, key: string): Promise<void> {
  const db = await openDb();
  if (db === null) {
    memoryFallback.get(store)?.delete(key);
    return;
  }
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('idbDelete failed'));
  });
}

export async function idbGetAll<T>(store: StoreName): Promise<Array<{ key: string; value: T }>> {
  const db = await openDb();
  if (db === null) {
    return [...(memoryFallback.get(store)?.entries() ?? [])].map(([key, value]) => ({
      key,
      value: value as T,
    }));
  }
  return new Promise<Array<{ key: string; value: T }>>((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const obj = tx.objectStore(store);
    const keysReq = obj.getAllKeys();
    const valsReq = obj.getAll();
    tx.oncomplete = () => {
      const keys = keysReq.result;
      const vals = valsReq.result;
      const out: Array<{ key: string; value: T }> = [];
      for (let i = 0; i < keys.length; i++) {
        out.push({ key: String(keys[i]), value: vals[i] as T });
      }
      resolve(out);
    };
    tx.onerror = () => reject(tx.error ?? new Error('idbGetAll failed'));
  });
}
