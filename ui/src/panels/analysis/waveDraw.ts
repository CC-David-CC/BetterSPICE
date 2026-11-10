// Pixel-column bands for a plot with many traces. The traces of a plot share one x axis, so the sample index at every
// column edge is found once (edgeIndex) and each trace then costs one pass over the columns (bands): no binary search per
// trace and column, and the min/max pyramid (decimate.ts) answers the columns that hold many samples.
import { pyramid } from './decimate';
type Arr = ArrayLike<number>;

/** idx[e] = first sample with x >= xe[e], for ascending xe (a merge walk, not a search per edge). */
export function edgeIndex(x: Arr, xe: ArrayLike<number>, out?: Int32Array): Int32Array {
  const idx = out && out.length === xe.length ? out : new Int32Array(xe.length);
  const n = x.length;
  let i = 0;
  for (let e = 0; e < xe.length; e++) {
    const t = xe[e];
    // (galloping keeps a column edge that is far from the last one cheap)
    if (i < n && x[i] < t) {
      let step = 1, hi = i + 1;
      while (hi < n && x[hi] < t) { i = hi; hi += step; step *= 2; }
      hi = Math.min(hi, n);
      let lo = i + 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (x[m] < t) lo = m + 1; else hi = m; }
      i = lo;
    }
    idx[e] = i;
  }
  return idx;
}

/** For each column c between edges c and c+1: the lowest and highest value the line through (x, v) reaches in it (the
 *  same extent as columnRange in decimate.ts). A column the line does not reach gets lo > hi. `edge` is scratch space of
 *  xe.length values. */
export function bands(x: Arr, v: Arr, xe: ArrayLike<number>, idx: Int32Array, lo: Float64Array, hi: Float64Array, edge: Float64Array): void {
  const n = x.length, W = xe.length - 1;
  if (n === 0) { lo.fill(Infinity, 0, W); hi.fill(-Infinity, 0, W); return; }
  const x0 = Number(x[0]), xn = Number(x[n - 1]);
  for (let e = 0; e <= W; e++) {
    const t = xe[e], i = idx[e];
    if (t < x0 || t > xn) edge[e] = NaN;
    else if (i <= 0) edge[e] = v[0];
    else if (i >= n) edge[e] = v[n - 1];
    else { const a = x[i - 1], b = x[i]; edge[e] = v[i - 1] + (v[i] - v[i - 1]) * (b === a ? 0 : (t - a) / (b - a)); }
  }
  const levels = n >= 256 ? pyramid(v).levels : [];
  const top = levels.length - 1;
  const mins = levels.map(q => q.min), maxs = levels.map(q => q.max);
  for (let c = 0; c < W; c++) {
    let l = Infinity, h = -Infinity;
    if (xe[c + 1] > xe[c] && !(xe[c + 1] < x0) && !(xe[c] > xn)) {
      const e0 = edge[c], e1 = edge[c + 1];
      if (e0 === e0 && e0 !== Infinity && e0 !== -Infinity) { if (e0 < l) l = e0; if (e0 > h) h = e0; }
      if (e1 === e1 && e1 !== Infinity && e1 !== -Infinity) { if (e1 < l) l = e1; if (e1 > h) h = e1; }
      const a = idx[c], b = idx[c + 1], len = b - a;
      if (len > 0) {
        if (len < 64 || !levels.length) {
          for (let i = a; i < b; i++) { const y = v[i]; if (y < l && y !== -Infinity) l = y; if (y > h && y !== Infinity) h = y; }
        } else {
          // bottom-up through the pyramid: the ragged ends of the range at each level, then one level up (about 20 reads
          // for a column of a few hundred samples)
          let i = a, j = b, lv = -1;
          for (;;) {
            if (lv < 0) {
              for (; i < j && (i & 7); i++) { const y = v[i]; if (y < l && y !== -Infinity) l = y; if (y > h && y !== Infinity) h = y; }
              for (; i < j && (j & 7); ) { j--; const y = v[j]; if (y < l && y !== -Infinity) l = y; if (y > h && y !== Infinity) h = y; }
            } else {
              const min = mins[lv], max = maxs[lv];
              if (lv === top) { for (let k = i; k < j; k++) { if (min[k] < l) l = min[k]; if (max[k] > h) h = max[k]; } break; }
              for (; i < j && (i & 7); i++) { if (min[i] < l) l = min[i]; if (max[i] > h) h = max[i]; }
              for (; i < j && (j & 7); ) { j--; if (min[j] < l) l = min[j]; if (max[j] > h) h = max[j]; }
            }
            if (i >= j) break;
            i >>= 3; j >>= 3; lv++;
          }
        }
      }
    }
    lo[c] = l; hi[c] = h;
  }
}
