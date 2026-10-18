// Scope dock state: zoom / cursor commands shared by the header buttons and the viewer.
import { signal } from '@preact/signals';
import { logActivity, showToast } from '@/state/ui';

export const scopeCursors = signal(false);
export const scopeZoom = signal<{ n: number; dir: 1 | -1 }>({ n: 0, dir: 1 });
export const scopeReset = signal(0);
export const extraTraces = signal<string[]>([]);

export function addToScope(partId: string) {
  if (!extraTraces.value.includes(partId)) extraTraces.value = [...extraTraces.value, partId];
  logActivity('user', `Added ${partId} to the scope`, [partId]);
  showToast(`${partId} added to the scope`);
}
