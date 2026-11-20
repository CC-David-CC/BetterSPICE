// Which browser tabs of this origin are open right now. The hosted web app keeps unsaved work in localStorage (autosave.ts,
// session.ts); without this every tab shared one copy, so a second tab "recovered" the first one's open work and its next
// autosave could delete the first one's crash copy. Each tab has an id (kept for its reloads in sessionStorage) and
// refreshes a heartbeat; a copy whose tab is alive belongs to that tab, a copy of a tab that stopped is free to recover.
const ALIVE = 'bspice.alive.';
const rand = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
/** This tab's id. Kept in sessionStorage so a reload of the tab finds its own copy again. */
export const tabId: string = (() => {
  try { let v = sessionStorage.getItem('bspice.tabid'); if (!v) { v = rand(); sessionStorage.setItem('bspice.tabid', v); } return v; } catch { return rand(); }
})();
/** A visible tab beats every 5 s; a hidden one is throttled by the browser (down to once a minute), so it is given longer. */
const STALE_VISIBLE_MS = 20_000;
const STALE_HIDDEN_MS = 4 * 60_000;

/** Say now that this tab is alive. */
export function beat() {
  try { localStorage.setItem(ALIVE + tabId, `${Date.now()}:${typeof document !== 'undefined' && document.visibilityState === 'hidden' ? 'h' : 'v'}`); } catch { /* storage unavailable */ }
}
/** Is the tab with this id open (and not this one)? */
export function tabAlive(id: string, now = Date.now()): boolean {
  if (id === tabId) return false;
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
/** Drop the heartbeat of a tab that stopped (its copy is being recovered). */
export function forgetTab(id: string) { try { localStorage.removeItem(ALIVE + id); } catch { /* storage unavailable */ } }
/** Keep beating while the page lives; a closed or reloaded page says so at once. */
export function startHeartbeat() {
  beat();
  setInterval(beat, 5000);
  if (typeof window === 'undefined') return;
  window.addEventListener('pagehide', () => forgetTab(tabId));
  window.addEventListener('pageshow', beat);
  document.addEventListener('visibilitychange', beat);
}
