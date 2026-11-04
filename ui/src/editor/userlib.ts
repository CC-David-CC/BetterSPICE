// User parts library: .bspart parts and .bssym symbols the user (Part Wizard, Symbol editor) or an AI agent
// (create_part / create_symbol) made, plus the repo parts in parts/library. Desktop: %APPDATA%/BetterSPICE/parts
// (needs the desktop commands user_parts_dir / list_dir; until they exist, IndexedDB is used there too).
// Browser: IndexedDB "betterspice-parts". AG3's library tree shows `userParts` as the "My parts" family and
// calls placeUserPart(id) to start placing one.
import { signal } from '@preact/signals';
import * as C from '../state/circuit';
import { bspartToDraft, draftPart, type PartDraft } from './bspart';
import { setPartLookup } from './docops';
import { auditSymbol, registerSymbol, findSymbol, symbolDocSvg, symbolSvg, type SymbolDoc } from './symbols/index';
import { isDesktop } from '../agent/desktop';

export interface UserPart {
  /** "user:<file>" (user folder), "lib:<file>" (parts/library) */
  id: string;
  kind: 'part' | 'symbol';
  source: 'user' | 'library';
  /** file name, e.g. "ap2112k-3.3.bspart" or "ap2112.bssym" */
  file: string;
  /** MPN for parts, symbol name / id for symbols */
  name: string;
  description?: string;
  /** device type and variant the part simulates as (parts); "subckt" for symbols */
  type?: string;
  variant?: string;
  /** custom symbol id, when the part has one (or the symbol itself) */
  symbol?: string;
  /** the parsed .bspart / .bssym */
  data: any;
  /** why it cannot be placed (invalid file), or undefined */
  error?: string;
}

/** Every user and library part / symbol, sorted by name. AG3: "My parts" family = source 'user'. */
export const userParts = signal<UserPart[]>([]);
/** True once the user folder and parts/library have been read. */
export const userLibReady = signal(false);
/** Where user parts are stored ("IndexedDB (browser)" or the desktop folder path). */
export const userLibLocation = signal('');

/* ------------------------------------------------------------ storage */
interface Store { list(): Promise<{ file: string; text: string }[]>; write(file: string, text: string): Promise<void>; remove(file: string): Promise<void>; where: string }

const DB = 'betterspice-parts', OS = 'files';
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    if (typeof indexedDB === 'undefined') { rej(new Error('IndexedDB is not available in this browser')); return; }
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(OS, { keyPath: 'file' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(new Error(`Cannot open the parts database: ${r.error?.message || 'unknown error'}`));
  });
}
const idbStore: Store = {
  where: 'IndexedDB (this browser)',
  async list() {
    const db = await idb();
    return new Promise((res, rej) => { const q = db.transaction(OS).objectStore(OS).getAll(); q.onsuccess = () => res((q.result || []).map((x: any) => ({ file: x.file, text: x.text }))); q.onerror = () => rej(q.error); });
  },
  async write(file, text) {
    const db = await idb();
    await new Promise<void>((res, rej) => { const t = db.transaction(OS, 'readwrite'); t.objectStore(OS).put({ file, text, mtime: Date.now() }); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
  },
  async remove(file) {
    const db = await idb();
    await new Promise<void>((res, rej) => { const t = db.transaction(OS, 'readwrite'); t.objectStore(OS).delete(file); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
  },
};

async function desktopStore(): Promise<Store | null> {
  if (!isDesktop()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const dir = await invoke<string>('user_parts_dir'); // creates %APPDATA%/BetterSPICE/parts
    const sep = dir.includes('\\') ? '\\' : '/';
    return {
      where: dir,
      async list() {
        const names = await invoke<string[]>('list_dir', { path: dir });
        const out: { file: string; text: string }[] = [];
        for (const n of names) if (/\.(bspart|bssym)$/i.test(n)) out.push({ file: n, text: await invoke<string>('read_text', { path: dir + sep + n }) });
        return out;
      },
      write: (file, text) => invoke('write_text', { path: dir + sep + file, text }),
      remove: (file) => invoke('remove_file', { path: dir + sep + file }),
    };
  } catch {
    return null; // desktop build without the parts-folder commands: IndexedDB in the webview
  }
}

let store: Store | null = null;
async function getStore(): Promise<Store> {
  if (!store) store = (await desktopStore()) || idbStore;
  userLibLocation.value = store.where;
  return store;
}

/* ------------------------------------------------------------ parsing */
const libFiles = import.meta.glob('../../../parts/library/*.{bspart,bssym}', { query: '?raw', import: 'default' });

function parseItem(file: string, text: string, source: 'user' | 'library'): UserPart {
  const id = (source === 'user' ? 'user:' : 'lib:') + file;
  let j: any;
  try { j = JSON.parse(text); } catch (e) { return { id, kind: file.endsWith('.bssym') ? 'symbol' : 'part', source, file, name: file, data: null, error: `${file} is not valid JSON: ${e instanceof Error ? e.message : e}` }; }
  if (file.endsWith('.bssym') || (j && j.bssym !== undefined && j.bspart === undefined)) {
    const a = auditSymbol(j);
    const it: UserPart = { id, kind: 'symbol', source, file, name: String(j?.name || j?.id || file), description: j?.description, type: 'subckt', symbol: j?.id, data: j };
    if (a.errors.length) it.error = `${file}: ${a.errors[0]}`;
    else registerSymbol(j as SymbolDoc, source === 'user' || !findSymbol(j.id));
    return it;
  }
  try {
    const d = bspartToDraft(j);
    if (d.symbol) registerSymbol(d.symbol, source === 'user' || !findSymbol(d.symbol.id));
    return { id, kind: 'part', source, file, name: d.ref, description: d.description, type: d.type, variant: d.variant, symbol: d.symbol?.id, data: j };
  } catch (e) {
    return { id, kind: 'part', source, file, name: String(j?.identity?.mpn || file), description: j?.identity?.description, data: j, error: `${file}: ${e instanceof Error ? e.message : e}` };
  }
}

function setItems(items: UserPart[]) {
  items.sort((a, b) => (a.source === b.source ? 0 : a.source === 'user' ? -1 : 1) || a.name.localeCompare(b.name));
  userParts.value = items;
}

/** Read parts/library and the user folder (call once at startup; safe to call again to refresh). */
export async function loadUserLibrary(): Promise<UserPart[]> {
  const items: UserPart[] = [];
  for (const k of Object.keys(libFiles)) {
    try { items.push(parseItem(k.split('/').pop()!, String(await libFiles[k]()), 'library')); } catch (e) { console.error('parts/library read failed', k, e); }
  }
  try {
    const s = await getStore();
    for (const f of await s.list()) items.push(parseItem(f.file, f.text, 'user'));
  } catch (e) {
    console.error('user parts library unavailable', e);
  }
  setItems(items);
  userLibReady.value = true;
  return items;
}

/* ------------------------------------------------------------ lookup (place_part) */
const key = (s: string) => s.trim().toLowerCase();
/** A part by MPN, file name or item id: user parts first, then parts/library. */
export function findUserPart(ref: string): UserPart | undefined {
  const k = key(ref).replace(/^(user|lib):/, '');
  const list = userParts.peek().filter(p => p.kind === 'part' && !p.error);
  return list.find(p => key(p.id) === key(ref)) || list.find(p => key(p.name) === k) || list.find(p => key(p.file) === k || key(p.file.replace(/\.bspart$/i, '')) === k);
}
setPartLookup(ref => findUserPart(ref)?.data);

/* ------------------------------------------------------------ save */
const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9.+_-]+/g, '-').replace(/^-+|-+$/g, '') || 'part';
const fnv = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return h.toString(16).padStart(8, '0'); };
/** User-folder file for an MPN / symbol id: the item that already is this one keeps its file; a readable slug
 *  otherwise, plus a hash of the exact name when another item owns that slug ("LM358/A" and "LM358-A" both slug to
 *  lm358-a, and saving one must not overwrite the other). */
function userFile(ident: string, ext: string, same: (p: UserPart) => boolean): string {
  const mine = userParts.peek().filter(p => p.source === 'user' && p.file.endsWith(ext));
  const own = mine.find(same);
  if (own) return own.file;
  const f = slug(ident) + ext;
  return mine.some(p => p.file === f) ? `${slug(ident)}-${fnv(ident.trim())}${ext}` : f;
}

/** Save a .bspart to the user folder (replaces a user part with the same MPN). Returns the item. Throws with the reason. */
export async function saveUserPart(bspart: any): Promise<UserPart> {
  const d = bspartToDraft(bspart);
  const file = userFile(d.ref, '.bspart', p => p.kind === 'part' && key(p.name) === key(d.ref));
  const text = JSON.stringify(bspart, null, 2) + '\n';
  await (await getStore()).write(file, text);
  const it = parseItem(file, text, 'user');
  setItems([...userParts.peek().filter(p => p.id !== it.id), it]);
  return it;
}
/** Save a .bssym to the user folder. Throws with the first validation error. */
export async function saveUserSymbol(sym: SymbolDoc): Promise<UserPart> {
  const a = auditSymbol(sym);
  if (a.errors.length) throw new Error(a.errors[0]);
  const file = userFile(sym.id, '.bssym', p => p.kind === 'symbol' && p.symbol === sym.id);
  const text = JSON.stringify({ bssym: 1, ...sym }, null, 2) + '\n';
  await (await getStore()).write(file, text);
  const it = parseItem(file, text, 'user');
  setItems([...userParts.peek().filter(p => p.id !== it.id), it]);
  return it;
}
/** Remove a user part / symbol file (library items cannot be removed). */
export async function removeUserItem(id: string): Promise<boolean> {
  const it = userParts.peek().find(p => p.id === id);
  if (!it || it.source !== 'user') return false;
  await (await getStore()).remove(it.file);
  setItems(userParts.peek().filter(p => p.id !== id));
  return true;
}

/* ------------------------------------------------------------ place */
/** Part draft of a library item (symbols place as a generic subcircuit with the symbol's pins). */
export function itemDraft(it: UserPart): PartDraft {
  if (it.error) throw new Error(it.error);
  if (it.kind === 'part') return bspartToDraft(it.data);
  const sym = it.data as SymbolDoc;
  const names = sym.pins.filter(p => p.role !== 'nc').map(p => (p.name || p.number).replace(/[\s:]+/g, '_'));
  const sides = sym.pins.filter(p => p.role !== 'nc').map(p => p.side);
  return {
    ref: sym.id, type: 'subckt', name: sym.name || sym.id,
    p: { title: sym.title || sym.name || sym.id, pinout: names.map((n, i) => `${n}:${sides[i]}`).join(' ') },
    symbol: sym, symPins: sym.pins.filter(p => p.role !== 'nc').map(p => p.number),
  };
}

/** The library symbol under an id the open circuit can use. A circuit keeps its own copy of each symbol it uses: after the
 *  symbol was edited in the library, placing it there got the old drawing, or was refused when the pins had changed
 *  ("symbol has no pin number 3"). The new version goes in beside the old one ("my-sym-2"), so parts already placed stay. */
function docVersion(sym: SymbolDoc): SymbolDoc {
  const same = (a: SymbolDoc, b: SymbolDoc) => { const { bssym: _a, id: _i, ...x } = a, { bssym: _b, id: _j, ...y } = b; return JSON.stringify(x) === JSON.stringify(y); };
  const have = (C.doc.peek().symbols || {}) as Record<string, SymbolDoc>;
  let id = sym.id;
  for (let k = 2; have[id] && !same(have[id], sym); k++) id = `${sym.id}-${k}`;
  return id === sym.id ? sym : { ...sym, id };
}

/** Start placing a user / library part (click on the canvas drops it; Ctrl+R rotates, Ctrl+E mirrors). Returns false with a Diag when it cannot be placed. */
export function placeUserPart(id: string): boolean {
  const it = userParts.peek().find(p => p.id === id) || findUserPart(id);
  if (!it) { reject(`No part "${id}" in the parts library.`, 'Refresh the library or check the id.'); return false; }
  let d: PartDraft;
  try { d = itemDraft(it); } catch (e) { reject(`${it.name} cannot be placed: ${e instanceof Error ? e.message : e}`, 'Fix the file (Part Wizard or Symbol editor) and save it again.'); return false; }
  if (d.symbol) { d = { ...d, symbol: docVersion(d.symbol) }; registerSymbol(d.symbol!); }
  const part = draftPart(d);
  const { type, variant, p, ...extra } = part;
  C.startPlacing(type, variant, p, Object.keys(extra).length ? extra : undefined, d.name);
  return true;
}
function reject(message: string, fix: string) {
  C.docDiags.value = [...C.docDiags.peek().filter(x => x.message !== message), { severity: 'error', code: 'E_PART', message, fix, parts: [], at: [], time: null, source: 'editor' }];
}

/** SVG tile of a library item (custom symbol, or the built-in symbol of its device). */
export function userPartSvg(id: string, opts: { width?: number; height?: number } = {}): string {
  const it = userParts.peek().find(p => p.id === id);
  if (!it) return '';
  try {
    const d = itemDraft(it);
    if (d.symbol) return symbolDocSvg(d.symbol, opts);
    return symbolSvg(d.type, d.variant, { ...opts, params: d.p });
  } catch { return ''; }
}

/* ------------------------------------------------------------ AI ops land in the user library too */
C.onChange(e => {
  if (e.history || e.kind === 'load') return;
  for (const op of e.ops as any[]) {
    if (op?.op === 'create_symbol' && op.symbol?.id) {
      const sym = (e.doc.symbols as any)?.[op.symbol.id];
      if (sym) { registerSymbol(sym); saveUserSymbol(sym).catch(err => console.error('saving symbol to the user library failed', err)); }
    } else if (op?.op === 'create_part' && op.bspart) {
      saveUserPart(op.bspart).catch(err => console.error('saving part to the user library failed', err));
    }
  }
});

if (typeof window !== 'undefined') loadUserLibrary();
