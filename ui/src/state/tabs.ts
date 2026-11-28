// Which browser tabs of this origin are open right now. The hosted web app keeps unsaved work in localStorage (autosave.ts,
// session.ts); without this every tab shared one copy, so a second tab "recovered" the first one's open work and its next
// autosave could delete the first one's crash copy. Each tab has an id (kept for its reloads in sessionStorage) and
// refreshes a heartbeat; a copy whose tab is alive belongs to that tab, a copy of a tab that stopped is free to recover.
const ALIVE = 'bspice.alive.';
/** The desktop app is one window: no other tab can be open, so it neither beats nor reads heartbeats (oneWindow()). It
 *  beat through autosaveNow, and a start within 20 s of a crash took the crashed run for an open window: it never wrote its
 *  session and left that run's copy behind to come back later (T1, found by edge-f07 and restore-exe). */
let shared = true;
export function oneWindow() { shared = false; }
const rand = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
/** This tab's id. Kept in sessionStorage so a reload of the tab finds its own copy again. A duplicated tab (the browser's
 *  Duplicate, or a page opened with an opener) starts with a copy of that sessionStorage, so the same id: `claimTabId`
 *  gives it its own before autosave starts. */
export let tabId: string = (() => {
  try { let v = sessionStorage.getItem('bspice.tabid'); if (!v) { v = rand(); sessionStorage.setItem('bspice.tabid', v); } return v; } catch { return rand(); }
})();
const CHANNEL = 'bspice.tabs';
let answering: BroadcastChannel | null = null;
/** Answer another page that asks whether this tab's id is in use (its sessionStorage is a copy of this one's). */
export function answerTabIdQuestions() {
  if (answering || typeof BroadcastChannel === 'undefined') return;
  try {
    answering = new BroadcastChannel(CHANNEL);
    answering.onmessage = e => { if (e.data?.ask && e.data.ask === tabId) answering?.postMessage({ here: tabId }); };
  } catch { answering = null; }
}
/** A live heartbeat under this tab's id before this page beat once: another open tab has the same id (a duplicate), or
 *  this tab's previous page stopped without saying so (a crash; a reload removes it). The tab that answers is open: this
 *  page then takes a new id, so the two tabs never share (and overwrite) one autosave copy. Resolves true when it did. */
export async function claimTabId(waitMs = 400): Promise<boolean> {
  let v: string | null = null;
  try { v = localStorage.getItem(ALIVE + tabId); } catch { return false; }
  if (!v || typeof BroadcastChannel === 'undefined') return false;
  const asked = tabId;
  const taken = await new Promise<boolean>(res => {
    let ch: BroadcastChannel;
    try { ch = new BroadcastChannel(CHANNEL); } catch { res(false); return; }
    const done = (x: boolean) => { clearTimeout(t); try { ch.close(); } catch { /* closed */ } res(x); };
    const t = setTimeout(() => done(false), waitMs);
    ch.onmessage = e => { if (e.data?.here === asked) done(true); };
    ch.postMessage({ ask: asked });
  });
  if (!taken) return false;
  tabId = rand();
  try { sessionStorage.setItem('bspice.tabid', tabId); } catch { /* storage unavailable */ }
  return true;
}
/** A visible tab beats every 5 s; a hidden one is throttled by the browser (down to once a minute), so it is given longer. */
const STALE_VISIBLE_MS = 20_000;
const STALE_HIDDEN_MS = 4 * 60_000;

let closed = false;
/** Say now that this tab is alive. */
export function beat() {
  if (!shared) return;
  // a page that is going away (pagehide fired) never beats again: the browser fires visibilitychange after pagehide when
  // a tab closes, and that beat left the closed tab "alive" for minutes, so the app opened again started blank
  if (closed) return;
  try { localStorage.setItem(ALIVE + tabId, `${Date.now()}:${typeof document !== 'undefined' && document.visibilityState === 'hidden' ? 'h' : 'v'}`); } catch { /* storage unavailable */ }
}
/** Is the tab with this id open (and not this one)? */
export function tabAlive(id: string, now = Date.now()): boolean {
  if (id === tabId || !shared) return false;
  let v: string | null = null;
  try { v = localStorage.getItem(ALIVE + id); } catch { return false; }
  if (!v) return false;
  const [t, mode] = v.split(':');
  const age = now - Number(t);
  return Number.isFinite(age) && age < (mode === 'h' ? STALE_HIDDEN_MS : STALE_VISIBLE_MS);
}
/** Is any other tab of this origin open? */
export function otherTabAlive(now = Date.now()): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(ALIVE) && tabAlive(k.slice(ALIVE.length), now)) return true;
    }
  } catch { /* storage unavailable */ }
  return false;
}
/** Heartbeats of tabs that stopped without saying so: a closed or reloaded page removes its own (pagehide), so one left
 *  behind means that page crashed, or the browser or the computer stopped. This tab's own counts too (it is the reload
 *  of a page that crashed). Ask before this page beats for the first time. */
export function leftBehind(now = Date.now()): string[] {
  const out: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(ALIVE) && !tabAlive(k.slice(ALIVE.length), now)) out.push(k.slice(ALIVE.length));
    }
  } catch { /* storage unavailable */ }
  return out;
}
/** Drop the heartbeat of a tab that stopped (its copy is being recovered). */
export function forgetTab(id: string) { try { localStorage.removeItem(ALIVE + id); } catch { /* storage unavailable */ } }
/** Keep beating while the page lives; a closed or reloaded page says so at once. */
export function startHeartbeat() {
  answerTabIdQuestions();
  beat();
  setInterval(beat, 5000);
  if (typeof window === 'undefined') return;
  window.addEventListener('pagehide', () => { closed = true; forgetTab(tabId); });
  // back from the back-forward cache: alive again
  window.addEventListener('pageshow', () => { closed = false; beat(); });
  document.addEventListener('visibilitychange', beat);
}
