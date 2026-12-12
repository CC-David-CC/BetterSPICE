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

/** Read the shipped packs and the packs folder again, and refresh the list. */
export async function refreshPacks(): Promise<void> {
  if (!baseline) {
    const en = await getText(base() + 'en.json');
    if (en) { try { baseline = [...readPack('en', en).texts.keys()]; } catch { baseline = null; } }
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
  const rows: LangPack[] = [{ ...ENGLISH, done: baseline?.length ?? 0, total: baseline?.length ?? 0 }];
  const bad: string[] = [];
  for (const [id, t] of [...found].sort((a, b) => a[0].localeCompare(b[0]))) {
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
