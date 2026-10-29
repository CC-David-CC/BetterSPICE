// Scope dock state: zoom / cursor commands shared by the header buttons and the viewer.
import { batch, computed, effect, signal } from '@preact/signals';
import { logActivity, showToast, rememberPref } from '@/state/ui';
import { activeScope, scopeCount, scopeOptsAll, optsOf } from './scope-options';
import { running, traces, history, setZoomSpan, scrubTime } from '@/state/sim';
import { scope } from '@/shell/adapters';

export const scopeCursors = signal(false);
export const scopeZoom = signal<{ n: number; dir: 1 | -1 }>({ n: 0, dir: 1 });
export const scopeReset = signal(0);
/** Link time axes: zooming / panning one scope pane moves all of them to the same time window */
export const scopeLink = signal(true);
rememberPref('scopeLink', scopeLink, v => typeof v === 'boolean');
/** the shared time window of linked panes (scope x coordinates; null = full range) */
export const scopeLinkedRange = signal<[number, number] | null>(null);
/** each pane's own time window while the axes are not linked (null = full range; absent = not set) */
export const scopePaneRange = signal<Record<number, [number, number] | null>>({});
/** paused, not linked: the window panes without one of their own keep showing (the screen they showed at the pause) */
export const scopePauseRange = signal<[number, number] | null>(null);
effect(() => { scopeReset.value; scopeLink.value; scopeLinkedRange.value = null; scopePaneRange.value = {}; });
// Zoomed-in views set the live sample rate (state/sim setZoomSpan), like a scope's time/div: the ring keeps as much of
// the run as the shown panes reach back from the newest sample. A zoomed view needs two of its widths or back to its
// left edge, whichever is more (a view zoomed on an older part of the window went blank); a pane that is not zoomed, or
// is triggered (it shows the whole window), needs the whole window; a held pane draws its snapshot and needs nothing.
// The panes are those of the probes the scope shows: the engine's list, the whole design with its sub-sheets (the probes
// of the sheet on screen left a zoomed pane sampling at the whole window's rate while a sheet without probes was open).
// A computed: traces itself changes at 30 Hz while running, its probe list only when probes change.
const scopeProbes = computed(() => traces.value.probes);
effect(() => {
  const link = scopeLink.value, lr = scopeLinkedRange.value, pr = scopePaneRange.value;
  scopeOptsAll.value;
  const panes = new Set(scopeProbes.value.map(p => Math.max(0, Math.floor(Number(p.scope) || 0))));
  const reach = (r: [number, number] | null | undefined) => (r ? Math.max(2 * (r[1] - r[0]), -r[0]) : Infinity);
  let need = 0;
  for (const i of panes) {
    const o = optsOf(i);
    if (o.hold) continue;
    need = Math.max(need, o.trigger.on ? Infinity : reach(link ? lr : pr[i]));
  }
  setZoomSpan(need > 0 && isFinite(need) ? need : null);
});
// On pause the scope data grows to the whole run (state/sim history): linked panes keep showing the window they were
// showing, and zooming out or scrubbing reaches t = 0. On play, a window set here goes back to following the run.
let wasRunning = running.peek();
let pauseRange: [number, number] | null = null;
effect(() => {
  const on = running.value;
  if (wasRunning && !on) {
    const st = traces.peek().store;
    if (st.count > 1 && history.n > st.count) {
      const tEnd = st.t[(st.head - 1 + st.H) % st.H], t0 = st.t[(st.head - st.count + st.H) % st.H];
      if (!scopeLink.peek()) scopePauseRange.value = [t0 - tEnd, 0];
      else if (!scopeLinkedRange.peek()) scopeLinkedRange.value = pauseRange = [t0 - tEnd, 0];
    }
    // the playhead starts where the run stopped (the newest sample, at the right of the plots)
    if (scopePlayhead.peek() === null) scopePlayhead.value = 0;
  }
  if (on && !wasRunning) {
    // back to following the run: the window set on pause goes; a zoom made while paused keeps its width at the end
    const w = traces.peek().window;
    const follow = (r: [number, number] | null): [number, number] | null => (!r || r[1] - r[0] >= w ? null : r[1] < 0 ? [r[0] - r[1], 0] : r);
    const r = scopeLinkedRange.peek();
    if (r) scopeLinkedRange.value = r === pauseRange ? null : follow(r);
    const pr = scopePaneRange.peek(), next: Record<number, [number, number] | null> = {};
    for (const [k, v] of Object.entries(pr)) { const f = follow(v); if (f) next[+k] = f; }
    if (Object.keys(pr).length) scopePaneRange.value = next;
    scopePauseRange.value = null;
    pauseRange = null;
  }
  wasRunning = on;
});
/** master scrub playhead (scope x coordinates, the newest sample at 0) shared by every pane; null = none */
export const scopePlayhead = signal<number | null>(null);
// Paused, a Step adds samples and moves the newest one (x = 0): the playhead and a zoomed window keep their run time
// (a playhead or window at the newest sample keeps following it).
let lastStoreT: Float64Array | null = null, lastEnd = 0;
effect(() => {
  const end = scope.value.tEnd, st = traces.peek().store;
  const d = end - lastEnd;
  if (!running.peek() && st.t === lastStoreT && d) {
    const move = (r: [number, number] | null): [number, number] | null => (r && r[1] < 0 ? [r[0] - d, r[1] - d] : r);
    batch(() => {
      const ph = scopePlayhead.peek();
      if (ph !== null && ph < 0) scopePlayhead.value = ph - d; // at the newest sample it keeps following it
      scopeLinkedRange.value = move(scopeLinkedRange.peek());
      const pr = scopePaneRange.peek();
      if (Object.keys(pr).length) scopePaneRange.value = Object.fromEntries(Object.entries(pr).map(([k, r]) => [k, move(r)]));
    });
  } else if (lastStoreT && st.t !== lastStoreT) {
    // Restart, Clear history or another circuit: the old windows and playhead belong to the old run; the view
    // follows the new one (paused, the playhead waits at its newest sample)
    batch(() => {
      scopeReset.value++; // the plots' own zoom too
      scopeLinkedRange.value = null; scopePaneRange.value = {}; scopePauseRange.value = null;
      scopePlayhead.value = running.peek() ? null : 0;
    });
  }
  lastStoreT = st.t; lastEnd = end;
});
export const extraTraces = signal<string[]>([]);

/** `added`: whether a probe was placed (false: the part was already probed or has no pins, and the toast says so). */
export function addToScope(partId: string, added = true) {
  const where = scopeCount.peek() > 1 || activeScope.peek() > 0 ? `scope ${activeScope.peek() + 1}` : 'the scope';
  if (!added) { showToast(`${partId} is already in the scope (or has nothing to probe)`); return; }
  if (!extraTraces.value.includes(partId)) extraTraces.value = [...extraTraces.value, partId];
  logActivity('user', `Added ${partId} to ${where}`, [partId]);
  showToast(`${partId} added to ${where}`);
}
// paused, the readouts (Measurements, inspector, the values on the canvas's probe tags) show the moment under the
// playhead; running, the live values
effect(() => {
  const ph = scopePlayhead.value, on = running.value, end = scope.value.tEnd;
  scrubTime.value = !on && ph !== null ? end + ph : null;
});
