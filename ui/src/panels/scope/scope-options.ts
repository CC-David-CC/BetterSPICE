// Scope display options (the right-click menu): visibility, scale, trigger, stacking, stats, hold.
// For the shared live scope.
import { signal } from '@preact/signals';
import { onChange } from '@/state/circuit';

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
  /** trace shown in the FFT tab */
  fftTrace: string | null;
}

export const scopeOpts = signal<ScopeOptions>({
  hidden: [], stacked: false, scale: 'auto', stats: false, hold: false,
  trigger: { on: false, trace: '', edge: 'rise', level: null }, fftTrace: null,
});

export function setOpts(patch: Partial<ScopeOptions>) { scopeOpts.value = { ...scopeOpts.value, ...patch }; }

/** Per-pane y ranges remembered for "max" (grow only) and "fixed" (frozen) scale modes. */
export const heldRanges = new Map<string, [number, number]>();
export function clearHeldRanges() { heldRanges.clear(); }
// another document (open, tab switch): the remembered ranges belong to the old traces
onChange(e => { if (e.kind === 'load') heldRanges.clear(); });

export interface TraceStats { min: number; max: number; avg: number; rms: number; pp: number; freq: number; duty: number }

/** Statistics of v[i0..i1) sampled at times x. Frequency and duty use crossings of the mid level. */
export function traceStats(x: ArrayLike<number>, v: ArrayLike<number>, i0 = 0, i1 = v.length): TraceStats {
  let min = Infinity, max = -Infinity, sum = 0, sq = 0, n = 0;
  for (let k = i0; k < i1; k++) { const y = v[k]; if (!isFinite(y)) continue; if (y < min) min = y; if (y > max) max = y; sum += y; sq += y * y; n++; }
  const avg = n ? sum / n : NaN, rms = n ? Math.sqrt(sq / n) : NaN;
  const mid = (min + max) / 2, pp = max - min;
  let rises: number[] = [], highTime = 0, prev = NaN, prevT = NaN;
  if (pp > 1e-12) {
    for (let k = i0; k < i1; k++) {
      const y = v[k], t = Number(x[k]);
      if (!isFinite(y)) continue;
      if (isFinite(prev)) {
        if (prev < mid && y >= mid) rises.push(prevT + (t - prevT) * (mid - prev) / (y - prev || 1));
        if (prev >= mid) highTime += t - prevT;
      }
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
  void highTime;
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
