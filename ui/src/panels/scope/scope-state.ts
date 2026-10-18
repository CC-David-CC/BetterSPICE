// Scope dock state: zoom / cursor commands shared by the header buttons and the viewer.
import { signal } from '@preact/signals';
import { logActivity, showToast } from '@/state/ui';
import { activeScope, scopeCount } from './scope-options';

export const scopeCursors = signal(false);
export const scopeZoom = signal<{ n: number; dir: 1 | -1 }>({ n: 0, dir: 1 });
export const scopeReset = signal(0);
export const extraTraces = signal<string[]>([]);

export function addToScope(partId: string) {
  if (!extraTraces.value.includes(partId)) extraTraces.value = [...extraTraces.value, partId];
  const where = scopeCount.peek() > 1 || activeScope.peek() > 0 ? `scope ${activeScope.peek() + 1}` : 'the scope';
  logActivity('user', `Added ${partId} to ${where}`, [partId]);
  showToast(`${partId} added to ${where}`);
}
