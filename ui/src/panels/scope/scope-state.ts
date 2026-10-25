// Scope dock state: zoom / cursor commands shared by the header buttons and the viewer.
import { effect, signal } from '@preact/signals';
import { logActivity, showToast } from '@/state/ui';
import { activeScope, scopeCount } from './scope-options';
import { running, traces, history } from '@/state/sim';

export const scopeCursors = signal(false);
export const scopeZoom = signal<{ n: number; dir: 1 | -1 }>({ n: 0, dir: 1 });
export const scopeReset = signal(0);
/** Link time axes: zooming / panning one scope pane moves all of them to the same time window */
export const scopeLink = signal(true);
/** the shared time window of linked panes (scope x coordinates; null = full range) */
export const scopeLinkedRange = signal<[number, number] | null>(null);
effect(() => { scopeReset.value; scopeLink.value; scopeLinkedRange.value = null; });
// On pause the scope data grows to the whole run (state/sim history): linked panes keep showing the window they were
// showing, and zooming out or scrubbing reaches t = 0. On play, a window set here goes back to following the run.
let wasRunning = running.peek();
let pauseRange: [number, number] | null = null;
effect(() => {
  const on = running.value;
  if (wasRunning && !on && scopeLink.peek() && !scopeLinkedRange.peek()) {
    const st = traces.peek().store;
    if (st.count > 1 && history.n > st.count) {
      const tEnd = st.t[(st.head - 1 + st.H) % st.H], t0 = st.t[(st.head - st.count + st.H) % st.H];
      scopeLinkedRange.value = pauseRange = [t0 - tEnd, 0];
    }
  }
  if (on && !wasRunning) {
    // back to following the run: the window set on pause goes; a zoom made while paused keeps its width at the end
    const r = scopeLinkedRange.peek();
    if (r && (r === pauseRange || r[1] - r[0] >= traces.peek().window)) scopeLinkedRange.value = null;
    else if (r && r[1] < 0) scopeLinkedRange.value = [r[0] - r[1], 0];
    pauseRange = null;
  }
  wasRunning = on;
});
/** master scrub playhead (scope x coordinates, the newest sample at 0) shared by every pane; null = none */
export const scopePlayhead = signal<number | null>(null);
export const extraTraces = signal<string[]>([]);

export function addToScope(partId: string) {
  if (!extraTraces.value.includes(partId)) extraTraces.value = [...extraTraces.value, partId];
  const where = scopeCount.peek() > 1 || activeScope.peek() > 0 ? `scope ${activeScope.peek() + 1}` : 'the scope';
  logActivity('user', `Added ${partId} to ${where}`, [partId]);
  showToast(`${partId} added to ${where}`);
}
