// Closing several document tabs at once (right-click on a tab: Close other tabs / to the right / all).
// Pure planning and running, so the tab bar (DocTabs.tsx) and the tests share it.
export type BulkMode = 'others' | 'right' | 'all';
export interface TabLite { id: number; dirty?: boolean }

/** The tabs a bulk close takes, for a right-click on tab `id`. */
export function tabsToClose(list: TabLite[], id: number, mode: BulkMode): TabLite[] {
  const i = list.findIndex(t => t.id === id);
  if (i < 0) return [];
  if (mode === 'all') return list.slice();
  if (mode === 'right') return list.slice(i + 1);
  return list.filter(t => t.id !== id);
}

export interface BulkPlan { all: number[]; unsaved: number[]; /** true when the question has to be asked once */ ask: boolean }

/** What a bulk close does: with `silent` (Close tabs without asking to save) every tab goes; else unsaved tabs are asked about once. */
export function planBulkClose(list: TabLite[], id: number, mode: BulkMode, silent: boolean): BulkPlan {
  const take = tabsToClose(list, id, mode);
  const unsaved = take.filter(t => t.dirty).map(t => t.id);
  return { all: take.map(t => t.id), unsaved, ask: unsaved.length > 0 && !silent };
}

/** The label of each menu item is enabled when it would close at least one tab. */
export function bulkEnabled(list: TabLite[], id: number): Record<BulkMode, boolean> {
  return { others: tabsToClose(list, id, 'others').length > 0, right: tabsToClose(list, id, 'right').length > 0, all: list.length > 0 };
}

/**
 * Close the planned tabs. `close(id, force)` is the app's closeTab. Without a question to ask, every tab closes (unsaved
 * ones only when silent); returns the ids left open. `save` is run for the tabs the user chose Save for, in order; a
 * cancelled save keeps that tab and stops the rest.
 */
export async function runBulkClose(plan: BulkPlan, answer: 'save' | 'discard' | 'silent', deps: { close: (id: number, force?: boolean) => boolean; saveAndClose: (id: number) => Promise<boolean> }): Promise<number[]> {
  const left: number[] = [];
  let stopped = false;
  for (const id of plan.all) {
    if (stopped) { left.push(id); continue; }
    if (!plan.unsaved.includes(id)) { deps.close(id, true); continue; }
    if (answer === 'save') { if (!(await deps.saveAndClose(id))) { stopped = true; left.push(id); } }
    else deps.close(id, true);
  }
  return left;
}
