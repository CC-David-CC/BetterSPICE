// Scope dock state: zoom / cursor commands shared by the header buttons and the viewer.
import { effect, signal } from '@preact/signals';
import { logActivity, showToast } from '@/state/ui';
import { activeScope, scopeCount } from './scope-options';

export const scopeCursors = signal(false);
export const scopeZoom = signal<{ n: number; dir: 1 | -1 }>({ n: 0, dir: 1 });
export const scopeReset = signal(0);
/** Link time axes: zooming / panning one scope pane moves all of them to the same time window */
export const scopeLink = signal(true);
/** the shared time window of linked panes (scope x coordinates; null = full range) */
export const scopeLinkedRange = signal<[number, number] | null>(null);
effect(() => { scopeReset.value; scopeLink.value; scopeLinkedRange.value = null; });
/** master scrub playhead (scope x coordinates, the newest sample at 0) shared by every pane; null = none */
export const scopePlayhead = signal<number | null>(null);
export const extraTraces = signal<string[]>([]);

export function addToScope(partId: string) {
  if (!extraTraces.value.includes(partId)) extraTraces.value = [...extraTraces.value, partId];
  const where = scopeCount.peek() > 1 || activeScope.peek() > 0 ? `scope ${activeScope.peek() + 1}` : 'the scope';
  logActivity('user', `Added ${partId} to ${where}`, [partId]);
  showToast(`${partId} added to ${where}`);
}
