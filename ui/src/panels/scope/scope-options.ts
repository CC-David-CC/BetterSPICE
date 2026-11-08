// Scope display options (the right-click menu): visibility, scale, trigger, stacking, stats, hold.
// For the shared live scope.
import { signal, effect } from '@preact/signals';
import { setProbeScopeDefault } from '@/editor/docops';
import { onChange } from '@/state/circuit';
import { rememberPref } from '@/state/ui';

/** Trace colours offered in the menus: the theme's six trace colours (light and dark), and the default ('' = by order). */
export const SWATCHES = ['', 'var(--tr1)', 'var(--tr2)', 'var(--tr3)', 'var(--tr4)', 'var(--tr5)', 'var(--tr6)'];

import type { Limits } from './scale-limits';

export type ScaleMode = 'auto' | 'max' | 'fixed' | 'manual';
export type TriggerEdge = 'rise' | 'fall';

export interface ScopeOptions {
  /** trace labels hidden from the plot (still recorded) */
  hidden: string[];
  /** one pane per trace instead of all overlaid */
  stacked: boolean;
  /** auto: fit what is visible; max: grow only, never shrink; fixed: the range at the moment it was chosen; manual: `limits` */
  scale: ScaleMode;
  /** min and max typed by hand, per unit */
  limits: Limits;
  /** min / max / avg / RMS / p-p / frequency / duty per trace over the visible window */
  stats: boolean;
  /** freeze the picture while the simulation keeps running */
  hold: boolean;
  /** align the window on an edge of one trace so periodic signals stand still */
  trigger: { on: boolean; trace: string; edge: TriggerEdge; level: number | null };
  /** currents next to voltages: in their own chart below, or over the voltages on a second axis at the right */
  currents: 'own' | 'overlay';
}

const DEFAULT: ScopeOptions = {
  hidden: [], stacked: false, scale: 'auto', limits: {}, stats: false, hold: false,
  trigger: { on: false, trace: '', edge: 'rise', level: null }, currents: 'own',
};
/** Paused with a zoomed time window: fit the vertical axis to what is in view, as the Analysis plot does (default on). Kept with the scope prefs. */
export const fitViewOn = () => scopePrefs.value.fitView !== false;
export const setFitView = (on: boolean) => { scopePrefs.value = { ...scopePrefs.peek(), fitView: on }; };
/** Options per scope pane (index = probe.scope). */
export const scopeOptsAll = signal<Record<number, ScopeOptions>>({});
/** The display choices last made in any scope, remembered per viewer (bs.prefs "scope"): new panes and other circuits
 *  start with them. Trace-specific ones (hidden traces, trigger source and level, a fixed range) are not carried. */
export const scopePrefs = signal<{ fitView?: boolean; stacked?: boolean; stats?: boolean; scale?: 'auto' | 'max'; trigger?: { on: boolean; edge: TriggerEdge }; currents?: 'own' | 'overlay' }>({});
rememberPref('scope', scopePrefs, v => !!v && typeof v === 'object' && !Array.isArray(v));
function withPrefs(o: ScopeOptions): ScopeOptions {
  const p = scopePrefs.value;
  return { ...o, ...(p.currents ? { currents: p.currents } : {}), ...(p.stacked !== undefined ? { stacked: p.stacked } : {}), ...(p.stats !== undefined ? { stats: p.stats } : {}), ...(p.scale ? { scale: p.scale } : {}), trigger: { ...o.trigger, ...(p.trigger ?? {}) } };
}
export function optsOf(i: number): ScopeOptions { return scopeOptsAll.value[i] ?? withPrefs(DEFAULT); }
export function setOpts(i: number, patch: Partial<ScopeOptions>) {
  const n = { ...optsOf(i), ...patch };
  scopeOptsAll.value = { ...scopeOptsAll.value, [i]: n };
  scopePrefs.value = { fitView: scopePrefs.peek().fitView, stacked: n.stacked, stats: n.stats, scale: n.scale === 'fixed' || n.scale === 'manual' ? scopePrefs.peek().scale ?? 'auto' : n.scale, trigger: { on: n.trigger.on, edge: n.trigger.edge }, currents: n.currents };
}
/** Trace shown in the FFT tab (any scope). */
export const fftTrace = signal<string | null>(null);

/** Scope panes shown (at least 1; at least one more than the highest probe.scope in use). */
export const scopeCount = signal(1);
/** The pane new probes go to (inspector "Add to scope", the probe tool): the one the user last clicked. */
export const activeScope = signal(0);
effect(() => setProbeScopeDefault(activeScope.value));

/** Per-pane y ranges remembered for "max" (grow only) and "fixed" (frozen) scale modes; keys are "<scope>|<pane>". */
export const heldRanges = new Map<string, [number, number]>();
export function clearHeldRanges(scope?: number) {
  if (scope === undefined) { heldRanges.clear(); return; }
  for (const k of [...heldRanges.keys()]) if (k.startsWith(scope + '|')) heldRanges.delete(k);
}
// another document (open, tab switch): the remembered ranges belong to the old traces
let lastRoot: unknown = null;
onChange(e => {
  if (e.kind !== 'load') return;
  heldRanges.clear();
  // another circuit (open, example, tab switch; not sheet navigation inside one): its scopes start fresh, so no
  // extra empty panes, hidden names, held pictures or triggers from the previous circuit carry over
  if (e.root === lastRoot) return;
  lastRoot = e.root;
  scopeOptsAll.value = {};
  scopeCount.value = 1;
  activeScope.value = 0;
  fftTrace.value = null;
});

// pure window / statistics helpers live in trace-stats.ts (shared with the Analysis view, testable without the app)
export { windowIdx, traceStats, type TraceStats } from './trace-stats';

/** Index of the newest crossing of `level` with the given edge that still leaves `after` seconds of data after it. */
export function findTrigger(x: ArrayLike<number>, v: ArrayLike<number>, level: number, edge: TriggerEdge, after: number): number {
  const n = v.length; if (n < 3) return -1;
  const tEnd = Number(x[n - 1]);
  for (let k = n - 1; k > 0; k--) {
    if (Number(x[k]) > tEnd - after) continue;
    const a = v[k - 1], b = v[k];
    if (!isFinite(a) || !isFinite(b)) continue;
    if (edge === 'rise' ? (a < level && b >= level) : (a > level && b <= level)) return k;
  }
  return -1;
}
