// Panes of the transient plot that the user arranges: add and remove a pane, move a trace to another. The live scope does
// the same with separate scopes (scope/scopes.ts, one probe per pane in the document); a finished run has one plot, so
// the panes are chart rows of that plot (they share its time axis, zoom, playhead and cursors) and the choice is kept
// by trace name in view-state.ts. Pure functions, no app state, so they run under plain node for the tests
// (ui/tests/analysis-panes.test.mjs).
import type { Series } from './types';
import { planPanes, type PanePlan } from './view-options';

/** The user's arrangement: `panes` charts (0 = not arranged, the automatic layout), `pane` the chart of each trace by name. */
export interface PaneChoice { panes: number; pane: Record<string, number> }

/** Where every trace is: the user's choice, `of` complete (traces without a choice have been placed by `placeTraces`), the
 *  number of panes, and `fresh` the placements made now (to be kept, so a later change cannot shift them). */
export interface Placement { n: number; of: Record<string, number>; fresh: Record<string, number> }

/** The arrangement that looks like the automatic plan: each of its panes one chart of the user's (a trace on the right
 *  axis stays with its pane). */
export function seedFromPlans(plans: PanePlan[]): PaneChoice {
  const pane: Record<string, number> = {};
  plans.forEach((p, i) => { for (const s of [...p.series, ...(p.series2 ?? [])]) pane[s.name] = i; });
  return { panes: Math.max(1, plans.length), pane };
}

/** Place every trace (hidden ones too: they keep their pane). A trace the user has not placed (added by a run, the "+" list or
 *  a probe) goes where its kind is: the first pane that holds a trace of the same unit, else the first empty pane, else a
 *  new pane at the end. */
export function placeTraces(series: Series[], ch: PaneChoice): Placement {
  const of: Record<string, number> = {}, fresh: Record<string, number> = {};
  let n = Math.max(1, ch.panes);
  for (const s of series) { const k = ch.pane[s.name]; if (k !== undefined) { of[s.name] = k; if (k + 1 > n) n = k + 1; } }
  for (const s of series) {
    if (of[s.name] !== undefined) continue;
    let k = -1;
    for (const o of series) if (o !== s && of[o.name] !== undefined && o.unit === s.unit && (k < 0 || of[o.name] < k)) k = of[o.name];
    if (k < 0) {
      const used = new Set(Object.values(of));
      for (let j = 0; j < n; j++) if (!used.has(j)) { k = j; break; }
      if (k < 0) k = n++;
    }
    of[s.name] = fresh[s.name] = k;
  }
  return { n, of, fresh };
}

/** Charts of the arrangement, one group per pane: `plans` for the plot and `paneOf[plan]` the user's pane it belongs to.
 *  A pane that holds several kinds of unit is laid out as the automatic plan would (one chart per unit, or the currents on
 *  a right axis); an empty pane is a chart with a hint. `series` are the plotted (not hidden) traces. */
export function planCustom(series: Series[], place: Placement, o: { split: boolean; overlay: boolean }): { plans: PanePlan[]; paneOf: number[] } {
  const plans: PanePlan[] = [], paneOf: number[] = [];
  for (let k = 0; k < place.n; k++) {
    const sub = planPanes(series.filter(s => place.of[s.name] === k), { split: o.split, stacked: false, overlay: o.overlay });
    // (a range held by the scale modes is the pane's: the same unit in two panes has two ranges)
    if (!sub.length) sub.push({ series: [], key: '', empty: true });
    for (const p of sub) { plans.push({ ...p, key: `p${k}|${p.key}`, ...(p.key2 ? { key2: `p${k}|${p.key2}` } : {}) }); paneOf.push(k); }
  }
  // the hint only where there is something else to see (an all-hidden plot has its own message)
  if (!plans.some(p => p.series.length || p.series2?.length)) for (const p of plans) delete p.empty;
  return { plans, paneOf };
}

/** `name` goes to pane `to` (a new pane when `to` is past the last). */
export function moveToPane(ch: PaneChoice, name: string, to: number): PaneChoice {
  return { panes: Math.max(ch.panes, to + 1), pane: { ...ch.pane, [name]: to } };
}

/** Pane `k` goes: its traces join the pane above (the first pane's the one below), later panes move up one. */
export function removePaneAt(ch: PaneChoice, k: number): PaneChoice {
  if (ch.panes <= 1) return ch;
  const pane: Record<string, number> = {};
  for (const [name, p] of Object.entries(ch.pane)) pane[name] = p === k ? Math.max(0, k - 1) : p > k ? p - 1 : p;
  return { panes: ch.panes - 1, pane };
}
