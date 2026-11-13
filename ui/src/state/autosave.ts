// Autosave and crash recovery. Every document with unsaved edits is copied to localStorage a moment after each change
// (browser and desktop WebView alike); on the next start, copies left behind (the window was closed, crashed or the
// tab reloaded without saving) are reopened in their own tabs, marked unsaved, with a toast saying so. A copy is
// dropped once its document is saved or closed. In a plain browser, leaving the page with unsaved edits asks first
// (the desktop app asks in its own close handler).
import * as C from './circuit';
import { showToast } from './ui';
import { saveSession, startupDocs } from './session';

export const AUTOSAVE_KEY = 'bspice.autosave.v1';
/** Copies that did not reopen at the last start (kept for the user or support, never overwritten by autosave). */
export const AUTOSAVE_FAILED_KEY = 'bspice.autosave.failed';
interface Saved { time: number; docs: { title: string; path: string | null; text: string; sheetFiles?: string[] }[] }

let timer: ReturnType<typeof setTimeout> | null = null;
let warned = false;

/** Write the unsaved documents now (or clear the copy when nothing is unsaved). Returns how many were kept. */
export function autosaveNow(): number {
  if (timer) { clearTimeout(timer); timer = null; }
  const docs = C.dirtyDocs();
  try {
    if (!docs.length) localStorage.removeItem(AUTOSAVE_KEY);
    else localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ time: Date.now(), docs } satisfies Saved));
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

/** Reopen documents an earlier session left unsaved. Returns how many were recovered. */
export function recoverAutosave(): number {
  let saved: Saved | null = null;
  try { const s = localStorage.getItem(AUTOSAVE_KEY); saved = s ? JSON.parse(s) : null; } catch { saved = null; }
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
    n++;
  }
  if (failed.length) { try { localStorage.setItem(AUTOSAVE_FAILED_KEY, JSON.stringify({ time: saved.time, docs: failed } satisfies Saved)); } catch { /* storage unavailable */ } }
  const lost = failed.length ? ` ${failed.map(d => d.title).join(', ')} could not be reopened; the copy is kept in browser storage under "${AUTOSAVE_FAILED_KEY}".` : '';
  if (n) showToast(`Recovered ${n} unsaved circuit${n > 1 ? 's' : ''} from ${when}. Save to keep ${n > 1 ? 'them' : 'it'}.${lost}`, 9000);
  else if (lost) showToast(`An autosaved circuit from ${when} could not be reopened:${lost}`, 10000);
  autosaveNow();
  return n;
}

/** Start autosaving (and, unless `recover` is false, reopen what an earlier session left unsaved). */
export function installAutosave(opts: { recover?: boolean; desktop?: boolean; session?: boolean } = {}) {
  let discarded = false;
  const start = async () => {
    // session: reopen last time's tabs (or one blank sheet), see state/session.ts; otherwise only what a crash left unsaved
    if (opts.session) await startupDocs(discarded, () => (opts.recover !== false ? recoverAutosave() : 0));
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
      .then(d => { discarded = !!d; if (discarded) { try { localStorage.removeItem(AUTOSAVE_KEY); } catch { /* storage unavailable */ } } })
      .catch(e => console.warn('take_autosave_discarded failed; recovering the autosave copy', e))
      .finally(() => { void start(); });
  } else void start();
  if (!opts.desktop) {
    window.addEventListener('beforeunload', e => {
      autosaveNow();
      if (C.docs.peek().some(t => t.dirty)) { e.preventDefault(); e.returnValue = ''; }
    });
  }
}
