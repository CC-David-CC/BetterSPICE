// Autosave and crash recovery. Every document with unsaved edits is copied to localStorage a moment after each change
// (browser and desktop WebView alike); on the next start, copies left behind (the window was closed, crashed or the
// tab reloaded without saving) are reopened in their own tabs, marked unsaved, with a toast saying so. A copy is
// dropped once its document is saved or closed. In a plain browser, leaving the page with unsaved edits asks first
// (the desktop app asks in its own close handler).
import * as C from './circuit';
import { showToast } from './ui';

export const AUTOSAVE_KEY = 'bspice.autosave.v1';
interface Saved { time: number; docs: { title: string; path: string | null; text: string }[] }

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
  for (const d of saved.docs) {
    if (typeof d?.text !== 'string') continue;
    const id = C.openTab(d.text, d.path ?? null, 'file');
    if (id === null) continue;
    // the recovered copy is not on disk yet
    C.markUnsaved();
    n++;
  }
  if (n) showToast(`Recovered ${n} unsaved circuit${n > 1 ? 's' : ''} from ${when}. Save to keep ${n > 1 ? 'them' : 'it'}.`, 9000);
  else showToast('An autosaved circuit could not be reopened (the copy is damaged); it was discarded.', 8000);
  autosaveNow();
  return n;
}

/** Start autosaving (and, unless `recover` is false, reopen what an earlier session left unsaved). */
export function installAutosave(opts: { recover?: boolean; desktop?: boolean } = {}) {
  const start = () => {
    if (opts.recover !== false) recoverAutosave();
    C.onChange(() => schedule());
    // saving, closing or switching documents changes `dirty` / `docs` without a document change
    C.docs.subscribe(() => schedule());
  };
  if (opts.desktop) {
    // desktop: after "Don't save" on close the Rust side leaves a marker; the copy is then dropped, not recovered
    import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke<boolean>('take_autosave_discarded'))
      .then(discarded => { if (discarded) { try { localStorage.removeItem(AUTOSAVE_KEY); } catch { /* storage unavailable */ } } })
      .catch(e => console.warn('take_autosave_discarded failed; recovering the autosave copy', e))
      .finally(start);
  } else start();
  if (!opts.desktop) {
    window.addEventListener('beforeunload', e => {
      autosaveNow();
      if (C.docs.peek().some(t => t.dirty)) { e.preventDefault(); e.returnValue = ''; }
    });
  }
}
