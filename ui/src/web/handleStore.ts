// The stored file handles of the hosted web app: every file opened or saved with the browser's pickers, newest first, with
// the ones the File menu lists as "recent". The logic is here over a small key-value interface (`KV`), so tests run it on a
// Map; `idbKV()` is the real store (IndexedDB keeps a FileSystemFileHandle as it is). No other imports.

export interface Rec { id: string; name: string; handle: any; time: number; recent: boolean }
export interface KV {
  all(): Promise<Rec[]>;
  put(r: Rec): Promise<void>;
  del(id: string): Promise<void>;
}

/** Most files the recent list shows (the desktop shows 8 in the menu). */
export const RECENT_MAX = 10;

/** A KV over a Map (tests). */
export function memoryKV(): KV & { map: Map<string, Rec> } {
  const map = new Map<string, Rec>();
  return { map, all: async () => [...map.values()], put: async r => { map.set(r.id, r); }, del: async id => { map.delete(id); } };
}

const DB = 'betterspice-files', OS = 'handles';
let dbp: Promise<IDBDatabase> | null = null;
/** One connection for the page. A newer page version (or a deleted database) closes it, and the next call opens again. */
function openDb(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') { rej(new Error('IndexedDB is not available in this browser')); return; }
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(OS, { keyPath: 'id' }); };
    r.onsuccess = () => { const db = r.result; db.onversionchange = () => { db.close(); dbp = null; }; db.onclose = () => { dbp = null; }; res(db); };
    r.onerror = () => rej(new Error(`Cannot open the file handle store: ${r.error?.message || 'unknown error'}`));
  });
  dbp.catch(() => { dbp = null; });
  return dbp;
}
/** The real store: IndexedDB database "betterspice-files". */
export function idbKV(): KV {
  return {
    async all() {
      const db = await openDb();
      return new Promise((res, rej) => { const q = db.transaction(OS).objectStore(OS).getAll(); q.onsuccess = () => res((q.result || []) as Rec[]); q.onerror = () => rej(q.error); });
    },
    async put(r) {
      const db = await openDb();
      await new Promise<void>((res, rej) => { const t = db.transaction(OS, 'readwrite'); t.objectStore(OS).put(r); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
    },
    async del(id) {
      const db = await openDb();
      await new Promise<void>((res, rej) => { const t = db.transaction(OS, 'readwrite'); t.objectStore(OS).delete(id); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
    },
  };
}

let seq = 0;
const newId = () => `h${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 7)}`;

async function same(a: any, b: any): Promise<boolean> {
  try { return a === b || (typeof a?.isSameEntry === 'function' && await a.isSameEntry(b)); } catch { return false; }
}

export class HandleStore {
  constructor(private kv: KV, private now: () => number = Date.now) {}

  /** Keep `handle` (a file just opened or saved): the same file as a stored one only moves it to the top. Resolves the record. */
  async remember(handle: any, recent = true): Promise<Rec> {
    const all = await this.kv.all();
    let old: Rec | undefined;
    for (const r of all) if (await same(r.handle, handle)) { old = r; break; }
    const time = Math.max(this.now(), ...all.map(r => r.time + 1));
    const rec: Rec = { id: old?.id ?? newId(), name: String(handle?.name ?? ''), handle, time, recent: recent || !!old?.recent };
    await this.kv.put(rec);
    // past the limit the oldest leave the list (their records stay while a tab may still use them: prune() clears them)
    const listed = (await this.kv.all()).filter(r => r.recent).sort((a, b) => b.time - a.time);
    for (const r of listed.slice(RECENT_MAX)) await this.kv.put({ ...r, recent: false });
    return rec;
  }
  async get(id: string): Promise<Rec | undefined> { return (await this.kv.all()).find(r => r.id === id); }
  /** The recent list, newest first. */
  async recent(): Promise<Rec[]> { return (await this.kv.all()).filter(r => r.recent).sort((a, b) => b.time - a.time).slice(0, RECENT_MAX); }
  /** A file that cannot be opened any more: gone from the store altogether. */
  async forget(id: string): Promise<void> { await this.kv.del(id); }
  /** Empty the list. Resolves the ids it held, oldest first, for Undo (`restore`). */
  async clearRecent(): Promise<string[]> {
    const was = await this.recent();
    for (const r of was) await this.kv.put({ ...r, recent: false });
    return was.map(r => r.id).reverse();
  }
  async restore(ids: string[]): Promise<void> {
    const all = await this.kv.all();
    for (const id of ids) { const r = all.find(x => x.id === id); if (r) await this.kv.put({ ...r, recent: true }); }
  }
  /** Delete the records that are neither recent nor in `keep` (the ones tabs use). Resolves how many. */
  async prune(keep: Iterable<string>): Promise<number> {
    const k = new Set(keep); let n = 0;
    for (const r of await this.kv.all()) if (!r.recent && !k.has(r.id)) { await this.kv.del(r.id); n++; }
    return n;
  }
}

/* ------------------------------------------------------------ pure helpers */

/** The poll rule of the file watch: at most every `every` ms, and only while the page is visible. */
export function shouldPoll(visible: boolean, now: number, last: number, every = 2000): boolean {
  return visible && now - last >= every;
}
/** Has the file changed since this tab read or wrote it? `mtime` 0 = never read: always look. */
export function fileMoved(prev: { mtime: number; size: number }, now: { lastModified: number; size: number }): boolean {
  return prev.mtime === 0 || prev.mtime !== now.lastModified || prev.size !== now.size;
}
/** A file name with the .bsc extension when it has none of .bsc / .json. */
export function bscName(n: string): string { return /\.(bsc|json)$/i.test(n) ? n : n + '.bsc'; }
/** True for the errors that mean the file or its permission is gone for good (a stale handle). */
export function staleError(e: unknown): boolean {
  return /^(NotFoundError|NotAllowedError|SecurityError|InvalidStateError|TypeMismatchError)$/.test(String((e as { name?: string })?.name ?? ''));
}
