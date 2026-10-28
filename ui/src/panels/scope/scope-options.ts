// Scope display options (the right-click menu): visibility, scale, trigger, stacking, stats, hold.
// For the shared live scope.
import { signal, effect } from '@preact/signals';
import { setProbeScopeDefault } from '@/editor/docops';
import { onChange } from '@/state/circuit';
import { rememberPref } from '@/state/ui';
import { lowerBound } from '@/panels/analysis/decimate';

export type ScaleMode = 'auto' | 'max' | 'fixed';
export type TriggerEdge = 'rise' | 'fall';

export interface ScopeOptions {
  /** trace labels hidden from the plot (still recorded) */
  hidden: string[];
  /** one pane per trace instead of all overlaid */
  stacked: boolean;
  /** auto: fit what is visible; max: grow only, never shrink; fixed: the range at the moment it was chosen */
  scale: ScaleMode;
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
  hidden: [], stacked: false, scale: 'auto', stats: false, hold: false,
  trigger: { on: false, trace: '', edge: 'rise', level: null }, currents: 'own',
};
/** Options per scope pane (index = probe.scope). */
export const scopeOptsAll = signal<Record<number, ScopeOptions>>({});
/** The display choices last made in any scope, remembered per viewer (bs.prefs "scope"): new panes and other circuits
 *  start with them. Trace-specific ones (hidden traces, trigger source and level, a fixed range) are not carried. */
export const scopePrefs = signal<{ stacked?: boolean; stats?: boolean; scale?: 'auto' | 'max'; trigger?: { on: boolean; edge: TriggerEdge }; currents?: 'own' | 'overlay' }>({});
rememberPref('scope', scopePrefs, v => !!v && typeof v === 'object' && !Array.isArray(v));
function withPrefs(o: ScopeOptions): ScopeOptions {
  const p = scopePrefs.value;
  return { ...o, ...(p.currents ? { currents: p.currents } : {}), ...(p.stacked !== undefined ? { stacked: p.stacked } : {}), ...(p.stats !== undefined ? { stats: p.stats } : {}), ...(p.scale ? { scale: p.scale } : {}), trigger: { ...o.trigger, ...(p.trigger ?? {}) } };
}
export function optsOf(i: number): ScopeOptions { return scopeOptsAll.value[i] ?? withPrefs(DEFAULT); }
export function setOpts(i: number, patch: Partial<ScopeOptions>) {
  const n = { ...optsOf(i), ...patch };
  scopeOptsAll.value = { ...scopeOptsAll.value, [i]: n };
  scopePrefs.value = { stacked: n.stacked, stats: n.stats, scale: n.scale === 'fixed' ? scopePrefs.peek().scale ?? 'auto' : n.scale, trigger: { on: n.trigger.on, edge: n.trigger.edge }, currents: n.currents };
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

/** Sample indexes [i0, i1) inside the window r (scope x coordinates; null = everything). */
export function windowIdx(x: ArrayLike<number>, r: [number, number] | null): [number, number] {
  if (!r) return [0, x.length];
  const i0 = lowerBound(x, r[0]);
  let i1 = lowerBound(x, r[1]);
  if (i1 < x.length && Number(x[i1]) <= r[1]) i1++;
  return [i0, i1];
}

export interface TraceStats { min: number; max: number; avg: number; rms: number; pp: number; freq: number; duty: number }

/** Statistics of v[i0..i1) sampled at times x. Average and RMS are time-weighted (trapezoids between samples: the
 *  engines take uneven steps, crowded at edges, and a plain sample mean then over-weights those stretches; a 30 %
 *  duty square read avg 4.05 V instead of 1.5 V). Frequency and duty use crossings of the mid level. */
export function traceStats(x: ArrayLike<number>, v: ArrayLike<number>, i0 = 0, i1 = v.length): TraceStats {
  let min = Infinity, max = -Infinity, sum = 0, sq = 0, n = 0, wsum = 0, wsq = 0, span = 0, py = NaN, pt = NaN;
  for (let k = i0; k < i1; k++) {
    const y = v[k]; if (!isFinite(y)) continue;
    if (y < min) min = y; if (y > max) max = y; sum += y; sq += y * y; n++;
    const t = Number(x[k]), dt = t - pt;
    if (isFinite(py) && dt > 0) { wsum += (y + py) / 2 * dt; wsq += (y * y + py * py) / 2 * dt; span += dt; }
    py = y; pt = t;
  }
  // a single sample (or no time span) falls back to the plain mean
  const avg = span > 0 ? wsum / span : n ? sum / n : NaN, rms = span > 0 ? Math.sqrt(wsq / span) : n ? Math.sqrt(sq / n) : NaN;
  const mid = (min + max) / 2, pp = max - min;
  const rises: number[] = [];
  let prev = NaN, prevT = NaN;
  // frequency / duty only for a real swing: ripple below 0.1 % of the level (a regulated rail) is not a waveform
  if (pp > 1e-12 && pp > 1e-3 * Math.max(Math.abs(min), Math.abs(max))) {
    // hysteresis: a rising edge counts only after the trace went 10 % of the swing below the middle, so ringing
    // or noise around the middle is not read as extra cycles
    const lo = mid - 0.1 * pp;
    let armed = false;
    for (let k = i0; k < i1; k++) {
      const y = v[k], t = Number(x[k]);
      if (!isFinite(y)) continue;
      if (y < lo) armed = true;
      if (armed && isFinite(prev) && prev < mid && y >= mid) { rises.push(prevT + (t - prevT) * (mid - prev) / (y - prev || 1)); armed = false; }
      prev = y; prevT = t;
    }
  }
  let freq = NaN, duty = NaN;
  if (rises.length >= 2) {
    const span = rises[rises.length - 1] - rises[0];
    freq = (rises.length - 1) / span;
    // duty over whole periods only
    let hi = 0, pv = NaN, pt = NaN;
    for (let k = i0; k < i1; k++) {
      const y = v[k], t = Number(x[k]);
      if (!isFinite(y)) continue;
      if (isFinite(pv) && t > rises[0] && pt < rises[rises.length - 1] && pv >= mid) hi += Math.min(t, rises[rises.length - 1]) - Math.max(pt, rises[0]);
      pv = y; pt = t;
    }
    duty = span > 0 ? hi / span : NaN;
  }
  return { min, max, avg, rms, pp, freq, duty };
}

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
