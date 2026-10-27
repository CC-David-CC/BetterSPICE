// Multiple live scopes: which pane each probe is shown in (probe.scope in the document), adding / removing panes.
import { computed } from '@preact/signals';
import * as C from '@/state/circuit';
import { scopeCount, activeScope, scopeOptsAll, clearHeldRanges } from './scope-options';
import { shiftHomesAfterRemove } from './popout';
import { scopePaneRange } from './scope-state';

/** Panes to show: the user's count, or more when a probe names a higher scope (e.g. an opened file). */
export const scopesShown = computed(() => {
  let max = 0;
  for (const p of C.doc.value.probes) max = Math.max(max, Math.floor(Number(p.scope) || 0));
  return Math.max(1, scopeCount.value, max + 1);
});

/** Add an empty scope pane; returns its index. */
export function addScope(): number {
  const n = scopesShown.peek();
  scopeCount.value = n + 1;
  return n;
}

/** Show a trace in another scope pane (undoable document edit). */
export function moveTrace(label: string, to: number) {
  C.applyOps({ op: 'set', id: `p:${label}`, key: 'scope', value: to } as any, 'user');
}

/** Remove a pane: its traces move to the pane above (or below for the first), later panes move up one. One undo step. */
export function removeScope(i: number) {
  const n = scopesShown.peek();
  if (n <= 1) return;
  const ops: any[] = [];
  for (const p of C.doc.peek().probes) {
    const s = Math.floor(Number(p.scope) || 0);
    const to = s === i ? Math.max(0, i - 1) : s > i ? s - 1 : s;
    if (to !== s) ops.push({ op: 'set', id: `p:${p.label}`, key: 'scope', value: to });
  }
  if (ops.length) C.applyOps(ops, 'user');
  // per-scope options shift with their panes
  const all = scopeOptsAll.peek(), next: typeof all = {};
  for (const [k, v] of Object.entries(all)) { const s = +k; if (s < i) next[s] = v; else if (s > i) next[s - 1] = v; }
  scopeOptsAll.value = next;
  shiftHomesAfterRemove(i);
  clearHeldRanges();
  scopePaneRange.value = {};
  scopeCount.value = Math.max(1, n - 1);
  if (activeScope.peek() >= n - 1) activeScope.value = Math.max(0, n - 2);
}
