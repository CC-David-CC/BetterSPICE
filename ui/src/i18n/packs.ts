// Language packs: the installed packs, the one in use, and the loader (G1, G2).
// Packs come from two places: the ones shipped with the app (lang/index.json beside the page lists them) and, in the
// desktop app, the packs folder (BetterSPICE/lang in the user's settings folder). A pack in the folder wins over a
// shipped one with the same file name. English (lang/en.json, every text of the app) is the baseline: it gives each
// pack's count, and any text a pack lacks stays English. The choice is kept and applied at the next start.
import { signal } from '@preact/signals';
import { readPack, compile, coverage, type ReadPack, type Compiled } from './translate';
import { applyPack } from './dom';

export interface LangPack {
  id: string;          // file name without .json, e.g. 'en', 'zh-CN'
  file: string;        // e.g. 'en.json'
  native: string;      // name in its own script
  english: string;     // name in English
  done: number;        // texts present
  total: number;       // texts in en.json
  by: string;
  ver: string;
}

/** Text count of en.json; 0 until the loader reads the real file. */
export const ENGLISH: LangPack = { id: 'en', file: 'en.json', native: 'English', english: 'English (baseline)', done: 0, total: 0, by: 'BetterSPICE', ver: '' };

export const installedPacks = signal<LangPack[]>([ENGLISH]);
export const activePack = signal<string>('en');
/** The last pack that could not be read, as a short message. */
export const packError = signal<string>('');

/** Set by the loader: opens the packs folder in the system file manager. Null where there is no packs folder. */
export const packsFolder = signal<null | (() => void | Promise<void>)>(null);

const KEY = 'bs.lang';
const texts = new Map<string, string>();      // id -> the pack file's text
let baseline: string[] | null = null;

const base = () => ((import.meta as any).env?.BASE_URL ?? '/') + 'lang/';
async function getText(url: string): Promise<string | null> {
  try { const r = await fetch(url, { cache: 'no-cache' }); return r.ok ? await r.text() : null; } catch { return null; }
}
async function desktop(): Promise<null | (<T>(cmd: string, args?: Record<string, unknown>) => Promise<T>)> {
  if (typeof window === 'undefined' || !(window as any).__TAURI_INTERNALS__) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke;
}

function toRow(id: string, p: ReadPack): LangPack {
  const c = baseline ? coverage(p.texts, baseline) : { done: p.texts.size, total: p.texts.size };
  return { id, file: id + '.json', native: p.meta.native, english: p.meta.english, done: c.done, total: c.total, by: p.meta.author || 'unknown', ver: p.meta.version };
}

let baseVer = '';

/** Read the shipped packs and the packs folder again, and refresh the list. */
export async function refreshPacks(): Promise<void> {
  if (!baseline) {
    const en = await getText(base() + 'en.json');
    if (en) { try { const p = readPack('en', en); baseline = [...p.texts.keys()]; baseVer = p.meta.version; } catch { baseline = null; } }
  }
  const found = new Map<string, string>();
  const idx = await getText(base() + 'index.json');
  if (idx) {
    let ids: unknown = [];
    try { ids = JSON.parse(idx); } catch { /* a broken index ships nothing */ }
    for (const id of Array.isArray(ids) ? ids : []) {
      if (typeof id !== 'string' || id === 'en' || !/^[\w-]+$/.test(id)) continue;
      const t = await getText(base() + id + '.json');
      if (t) found.set(id, t);
    }
  }
  const invoke = await desktop();
  if (invoke) {
    try {
      for (const f of await invoke<{ id: string; text: string }[]>('lang_packs')) if (f.id !== 'en') found.set(f.id, f.text);
    } catch { /* no packs folder: the shipped packs only */ }
    packsFolder.value = () => invoke('open_lang_folder');
  }
  texts.clear();
  const rows: LangPack[] = [{ ...ENGLISH, done: baseline?.length ?? 0, total: baseline?.length ?? 0, ver: baseVer }];
  const bad: string[] = [];
  // shipped packs in index.json order, then the packs folder's by name
  for (const [id, t] of found) {
    try { rows.push(toRow(id, readPack(id, t))); texts.set(id, t); } catch (e) { bad.push((e as Error).message); }
  }
  packError.value = bad.join(' ');
  installedPacks.value = rows;
  // the pack in use was edited or removed: show its new texts, or English
  const a = activePack.peek();
  if (a !== 'en' && !texts.has(a)) { activePack.value = 'en'; apply('en'); }
  else if (a !== 'en' && applied && applied.text !== texts.get(a)) apply(a);
}

let applied: { id: string; text: string; c: Compiled } | null = null;
function apply(id: string) {
  if (id === 'en' || !texts.has(id)) { applied = null; applyPack(null); return; }
  const text = texts.get(id)!;
  if (applied?.id !== id || applied.text !== text) applied = { id, text, c: compile(readPack(id, text).texts) };
  applyPack(applied.c, id);
}

/** Switch language: applies at once, no restart, and is kept for the next start. */
export function usePack(id: string) {
  if (!installedPacks.peek().some(p => p.id === id)) return;
  activePack.value = id;
  try { localStorage.setItem(KEY, id); } catch { /* storage blocked: applies for this session */ }
  apply(id);
}

/** At start: list the packs, then show the app in the pack chosen last time. */
export async function startPacks(): Promise<void> {
  await refreshPacks();
  let id = 'en';
  try { id = localStorage.getItem(KEY) || 'en'; } catch { /* storage blocked: English */ }
  if (id !== 'en' && installedPacks.peek().some(p => p.id === id)) { activePack.value = id; apply(id); }
}

/** The English texts in en.json order (the baseline), [] until the loader has read en.json. */
export const baselineTexts = (): string[] => baseline ?? [];

/** A pack file's text as read last, or null. */
export const packText = (id: string): string | null => texts.get(id) ?? null;

let where: string[] | null = null;
/** Where each baseline text shows ("Toolbar.tsx · shell / SimulateGroup"), from lang/where.json, by text. */
export async function wherePlaces(): Promise<Map<string, string>> {
  if (!where) {
    const t = await getText(base() + 'where.json');
    try {
      const w = t ? JSON.parse(t) as { places: string[]; at: number[]; line?: number[] } : null;
      where = w ? w.at.map(i => w.places[i] ?? '') : [];
      lines = w?.line ?? [];
    } catch { where = []; }
  }
  const m = new Map<string, string>();
  (baseline ?? []).forEach((s, i) => { m.set(s, where![i] ?? ''); whereLine.set(s, lines[i] ?? 0); });
  return m;
}
let lines: number[] = [];
/** The line of its file each text is on (filled by wherePlaces), to list a file's texts in the order they show. */
export const whereLine = new Map<string, number>();

/** Edit texts > Save: the pack goes into the packs folder (desktop) or is downloaded (browser). The saved path or name. */
export async function savePack(id: string, text: string): Promise<string | null> {
  const invoke = await desktop();
  if (invoke) {
    const p = await invoke<string>('save_lang_pack', { id, text });
    await refreshPacks();
    return p;
  }
  const { downloadText } = await import('@/shell/files');
  downloadText(id + '.json', text);
  return id + '.json';
}

/** Make a new pack > Save pack…: the Save dialog in the packs folder (desktop), with "How to translate.txt" next to the
 *  pack; two downloads in the browser. The saved path or name, null on cancel. */
export async function saveNewPack(name: string, text: string, howTo: string): Promise<string | null> {
  const invoke = await desktop();
  if (invoke) {
    const p = await invoke<string | null>('save_new_lang_pack', { name, text, howTo });
    if (p) await refreshPacks();
    return p;
  }
  const { downloadText } = await import('@/shell/files');
  downloadText(name, text);
  downloadText('How to translate.txt', howTo, 'text/plain');
  return name;
}

export interface PackCheck { id: string; file: string; total: number; missing: string[]; extra: string[] }
/** Check packs: for each pack, the baseline texts it lacks (they show in English) and the texts it has that en.json does not. */
export function checkPacks(): PackCheck[] {
  const base = baseline ?? [], set = new Set(base);
  return installedPacks.peek().map(p => {
    if (p.id === 'en') return { id: 'en', file: 'en.json', total: base.length, missing: [], extra: [] };
    let t = new Map<string, string>();
    try { t = readPack(p.id, texts.get(p.id) ?? '{}').texts; } catch { /* unreadable: listed by packError */ }
    return { id: p.id, file: p.file, total: base.length, missing: base.filter(s => !t.has(s)), extra: [...t.keys()].filter(k => !set.has(k)) };
  });
}
