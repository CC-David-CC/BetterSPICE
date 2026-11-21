// Autosave and crash recovery. Every document with unsaved edits is copied to localStorage a moment after each change
// (browser and desktop WebView alike); on the next start, copies left behind (the window was closed, crashed or the
// tab reloaded without saving) are reopened in their own tabs, marked unsaved, with a toast saying so. A copy is
// dropped once its document is saved or closed. In a plain browser, leaving the page with unsaved edits asks first
// (the desktop app asks in its own close handler).
import * as C from './circuit';
import { showToast } from './ui';
import { saveSession, startupDocs } from './session';
import { tabId, tabAlive, otherTabAlive, beat, forgetTab, startHeartbeat, claimTabId } from './tabs';

export const AUTOSAVE_KEY = 'bspice.autosave.v1';
/** Each browser tab keeps its own copy (`bspice.autosave.v1.<tab id>`); the bare key is what older versions wrote, for all tabs. */
// a function: a duplicated tab's id changes at start (claimTabId)
const ownKey = () => `${AUTOSAVE_KEY}.${tabId}`;
const keysOfCopies = (): string[] => {
  const out: string[] = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && (k === AUTOSAVE_KEY || k.startsWith(AUTOSAVE_KEY + '.'))) out.push(k); }
  return out;
};
/** Remove every autosave copy (the desktop app, one window: "Don't save" on close drops what the last run kept). */
export function dropAllAutosave() { try { for (const k of keysOfCopies()) localStorage.removeItem(k); } catch { /* storage unavailable */ } }
/** Copies that did not reopen at the last start (kept for the user or support, never overwritten by autosave). */
export const AUTOSAVE_FAILED_KEY = 'bspice.autosave.failed';
interface Saved { time: number; docs: { title: string; path: string | null; text: string; sheetFiles?: string[]; base?: string }[] }

let timer: ReturnType<typeof setTimeout> | null = null;
let warned = false;

/** Write the unsaved documents now (or clear the copy when nothing is unsaved). Returns how many were kept. */
export function autosaveNow(): number {
  if (timer) { clearTimeout(timer); timer = null; }
  const docs = C.dirtyDocs();
  try {
    beat();
    if (!docs.length) localStorage.removeItem(ownKey());
    else localStorage.setItem(ownKey(), JSON.stringify({ time: Date.now(), docs } satisfies Saved));
    warned = false;
    saveSession();
  } catch (e) {
    // never silent: a full or blocked storage means unsaved work is not protected
    if (!warned) { warned = true; showToast(`Autosave failed (${e instanceof Error ? e.message : String(e)}): save your work with Ctrl+S.`, 8000); }
  }
  return docs.length;
}

function schedule() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; autosaveNow(); }, 1500);
}

/** Reopen documents an earlier session left unsaved. Returns how many were recovered. `session`: a stored session was
 *  just reopened, written by browser tab `tab` at `time`: that tab's copy is the session's own unsaved circuits (taken
 *  over, not reopened twice) unless it is newer than the session (the session was not written while another tab was open). */
export function recoverAutosave(session?: { tab: string; time: number }): number {
  // this tab's own copy (it was reloaded), the copies of tabs that stopped, and the bare key of older versions; never the
  // copy of a tab that is open right now: that is its live work, not a crash leftover
  let saved: Saved | null = null;
  const claimed: string[] = [];
  try {
    for (const k of keysOfCopies()) {
      const id = k === AUTOSAVE_KEY ? '' : k.slice(AUTOSAVE_KEY.length + 1);
      if (id && tabAlive(id)) continue;
      let one: Saved | null = null;
      try { const s = localStorage.getItem(k); one = s ? JSON.parse(s) : null; } catch { one = null; }
      claimed.push(k);
      if (!one || !Array.isArray(one.docs) || !one.docs.length) continue;
      if (session && id === session.tab && !(Number(one.time) > session.time)) continue;
      saved = saved ? { time: Math.max(saved.time, one.time), docs: [...saved.docs, ...one.docs] } : one;
    }
    // taken over: the copies move into this tab's own, which autosaveNow writes below
    for (const k of claimed) { localStorage.removeItem(k); if (k !== AUTOSAVE_KEY && k !== ownKey()) forgetTab(k.slice(AUTOSAVE_KEY.length + 1)); }
  } catch { /* storage unavailable */ }
  if (!saved || !Array.isArray(saved.docs) || !saved.docs.length) return 0;
  let n = 0;
  const when = new Date(saved.time).toLocaleString();
  const failed: Saved['docs'] = [];
  for (const d of saved.docs) {
    if (typeof d?.text !== 'string') continue;
    const id = C.openTab(d.text, d.path ?? null, 'file');
    // a copy that does not open is kept aside (the next autosave would overwrite it), never dropped silently
    if (id === null) { failed.push(d); continue; }
    // the recovered copy is not on disk yet; its file-backed sheets came embedded and are saved to their files again
    if (Array.isArray(d.sheetFiles)) C.adoptSheetFiles(d.sheetFiles.filter((f: unknown) => typeof f === 'string'));
    C.markUnsaved();
    C.setRestoredBase(typeof d.base === 'string' ? d.base : undefined);
    n++;
  }
  if (failed.length) { try { localStorage.setItem(AUTOSAVE_FAILED_KEY, JSON.stringify({ time: saved.time, docs: failed } satisfies Saved)); } catch { /* storage unavailable */ } }
  const lost = failed.length ? ` ${failed.map(d => d.title).join(', ')} could not be reopened. The copy is kept in browser storage under "${AUTOSAVE_FAILED_KEY}".` : '';
  if (n) showToast(`Recovered ${n} unsaved circuit${n > 1 ? 's' : ''} from ${when}. Save to keep ${n > 1 ? 'them' : 'it'}.${lost}`, 9000);
  else if (lost) showToast(`An autosaved circuit from ${when} could not be reopened:${lost}`, 10000);
  autosaveNow();
  return n;
}

/** Start autosaving (and, unless `recover` is false, reopen what an earlier session left unsaved). */
export function installAutosave(opts: { recover?: boolean; desktop?: boolean; session?: boolean } = {}) {
  let discarded = false;
  const start = async () => {
    // a duplicated browser tab has the id of the tab it came from: it takes its own first
    if (!opts.desktop) await claimTabId();
    // another browser tab is open: its work is its own, this one starts blank (the web app only; the desktop app is one window)
    const another = !opts.desktop && otherTabAlive();
    if (!opts.desktop) startHeartbeat();
    // session: reopen last time's tabs (or one blank sheet), see state/session.ts; otherwise only what a crash left unsaved
    if (opts.session) await startupDocs(discarded, session => (opts.recover !== false ? recoverAutosave(session) : 0), another);
    if (opts.session) autosaveNow();
    else if (opts.recover !== false) recoverAutosave();
    C.onChange(() => schedule());
    // saving, closing or switching documents changes `dirty` / `docs` without a document change
    C.docs.subscribe(() => schedule());
  };
  if (opts.desktop) {
    // desktop: after "Don't save" on close the Rust side leaves a marker; the copy is then dropped, not recovered
    import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke<boolean>('take_autosave_discarded'))
      .then(d => { discarded = !!d; if (discarded) dropAllAutosave(); })
      .catch(e => console.warn('take_autosave_discarded failed. Recovering the autosave copy', e))
      .finally(() => { void start(); });
  } else void start();
  if (!opts.desktop) {
    window.addEventListener('beforeunload', e => {
      autosaveNow();
      if (C.docs.peek().some(t => t.dirty)) { e.preventDefault(); e.returnValue = ''; }
    });
  }
}
