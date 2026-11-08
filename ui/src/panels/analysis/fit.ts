// Fit of a plot's vertical axis to the part of the data in view: one rule for the Analysis plot and the paused live scope.
import { rangeMinMax, lowerBound } from './decimate';

export type FitRange = [number, number];

/** Index range [i0, i1) of the samples that draw in the x window `vx` (one sample either side, for the lines to the edges). */
export function visibleIdx(x: ArrayLike<number>, vx: FitRange): [number, number] {
  return [Math.max(0, lowerBound(x, vx[0]) - 1), Math.min(x.length, lowerBound(x, vx[1]) + 1)];
}

/** The y range that shows every sample of `series` inside the x window (the whole record when `vx` is null): the extremes
 *  with 8 % of their span on both sides. A flat line gets 10 % of its value, or 1 when that is zero or numerical noise.
 *  [-1, 1] when nothing is finite. */
export function fitRange(series: { values: ArrayLike<number> }[], x: ArrayLike<number>, vx: FitRange | null): FitRange {
  const [i0, i1] = vx ? visibleIdx(x, vx) : [0, x.length];
  let lo = Infinity, hi = -Infinity;
  for (const s of series) { const [a, b] = rangeMinMax(s.values, i0, i1); if (a < lo) lo = a; if (b > hi) hi = b; }
  if (!isFinite(lo)) return [-1, 1];
  // a flat line: ±10 % of its value, or ±1 when it is zero or numerical noise (a phase of −3.5e-15° gave seven "0°" ticks)
  if (hi - lo < 1e-12) { const m = Math.abs(hi) >= 1e-13 ? Math.abs(hi) * 0.1 : 1; return [lo - m, hi + m]; }
  const pad = (hi - lo) * 0.08;
  return [lo - pad, hi + pad];
}
