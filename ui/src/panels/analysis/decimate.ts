// Min/max pyramid decimation: draw millions of points at one min/max pair per pixel column. Infinite values are
// skipped (they cannot be drawn), NaN fails every comparison and is skipped too.
type Arr = ArrayLike<number>;

interface Pyramid { levels: { block: number; min: Float32Array; max: Float32Array }[]; n: number; sig: number }
const cache = new WeakMap<object, Pyramid>();
const FACTOR = 8;

/** Cheap fingerprint of an array's contents: length plus 32 evenly spaced samples. Live buffers are rewritten in place
 *  (the scope scrolls every frame), so a cache keyed only by the array object would serve stale min/max envelopes. */
function signature(v: Arr): number {
  const n = v.length;
  let h = n;
  if (!n) return h;
  for (let k = 0; k < 32; k++) { const x = v[Math.min(n - 1, Math.floor((k * (n - 1)) / 31))]; h = (h * 31 + (isFinite(x) ? Math.round(x * 1e6) : 7)) | 0; }
  return h;
}

function build(v: Arr): Pyramid {
  const levels: Pyramid['levels'] = [];
  let srcMin: Arr = v, srcMax: Arr = v, block = 1;
  while (srcMin.length > 64) {
    const n = Math.ceil(srcMin.length / FACTOR);
    const mn = new Float32Array(n), mx = new Float32Array(n);
    for (let b = 0; b < n; b++) {
      let lo = Infinity, hi = -Infinity;
      const e = Math.min(srcMin.length, (b + 1) * FACTOR);
      for (let i = b * FACTOR; i < e; i++) { const a = srcMin[i], c = srcMax[i]; if (a < lo && a !== -Infinity) lo = a; if (c > hi && c !== Infinity) hi = c; }
      mn[b] = lo; mx[b] = hi;
    }
    block *= FACTOR;
    levels.push({ block, min: mn, max: mx });
    srcMin = mn; srcMax = mx;
  }
  return { levels, n: v.length, sig: signature(v) };
}

export function pyramid(v: Arr): Pyramid {
  if (typeof v !== 'object') return { levels: [], n: 0, sig: 0 };
  let p = cache.get(v as object);
  if (!p || p.n !== v.length || p.sig !== signature(v)) { p = build(v); cache.set(v as object, p); }
  return p;
}

/** Min and max of v over [i0, i1), finite values only (a dead AC node at -Infinity dB or a NaN gap must not blow up
 *  the axis of the traces beside it). */
export function rangeMinMax(v: Arr, i0: number, i1: number): [number, number] {
  let lo = Infinity, hi = -Infinity;
  if (i1 - i0 < 64) {
    for (let i = i0; i < i1; i++) { const a = v[i]; if (a < lo && a !== -Infinity) lo = a; if (a > hi && a !== Infinity) hi = a; }
    return [lo, hi];
  }
  const p = pyramid(v);
  let L = -1;
  for (let k = p.levels.length - 1; k >= 0; k--) if (p.levels[k].block * 4 <= i1 - i0) { L = k; break; }
  if (L < 0) { for (let i = i0; i < i1; i++) { const a = v[i]; if (a < lo && a !== -Infinity) lo = a; if (a > hi && a !== Infinity) hi = a; } return [lo, hi]; }
  const { block, min, max } = p.levels[L];
  const b0 = Math.ceil(i0 / block), b1 = Math.floor(i1 / block);
  for (let i = i0; i < b0 * block; i++) { const a = v[i]; if (a < lo && a !== -Infinity) lo = a; if (a > hi && a !== Infinity) hi = a; }
  for (let b = b0; b < b1; b++) { if (min[b] < lo) lo = min[b]; if (max[b] > hi) hi = max[b]; }
  for (let i = b1 * block; i < i1; i++) { const a = v[i]; if (a < lo && a !== -Infinity) lo = a; if (a > hi && a !== Infinity) hi = a; }
  return [lo, hi];
}

/** First index with x[i] >= target (x ascending). */
export function lowerBound(x: Arr, target: number): number {
  let lo = 0, hi = x.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (x[m] < target) lo = m + 1; else hi = m; }
  return lo;
}

export function interpAt(x: Arr, v: Arr, xv: number): number {
  const i = lowerBound(x, xv);
  if (i <= 0) return v[0];
  if (i >= x.length) return v[x.length - 1];
  const x0 = x[i - 1], x1 = x[i];
  const f = x1 === x0 ? 0 : (xv - x0) / (x1 - x0);
  return v[i - 1] + (v[i] - v[i - 1]) * f;
}

/** The vertical extent the line through (x, v) covers over the pixel column [xa, xb): its value at both column edges
 *  and every sample inside. That is exactly what the full-resolution line paints in the column, so a zoomed-out view
 *  never shows a spike the data does not have. Borrowing the samples just outside the column (as this used to) pulled
 *  in values from far away where columns are sparser than samples (the low end of a log axis: the DC bin of a spectrum
 *  drew a bar to +8 dBV). Non-finite samples are skipped; [NaN, NaN] where the line does not reach the column. */
export function columnRange(x: Arr, v: Arr, xa: number, xb: number): [number, number] {
  const n = x.length;
  if (n === 0 || !(xb > xa) || xb < Number(x[0]) || xa > Number(x[n - 1])) return [NaN, NaN];
  let lo = Infinity, hi = -Infinity;
  const take = (y: number) => { if (isFinite(y)) { if (y < lo) lo = y; if (y > hi) hi = y; } };
  if (xa >= Number(x[0])) take(interpAt(x, v, xa));
  if (xb <= Number(x[n - 1])) take(interpAt(x, v, xb));
  const a = lowerBound(x, xa), b = lowerBound(x, xb);
  if (b > a) { const [l, h] = rangeMinMax(v, a, b); take(l); take(h); }
  return lo <= hi ? [lo, hi] : [NaN, NaN];
}

export function niceTicks(lo: number, hi: number, maxTicks: number): number[] {
  if (!(hi > lo)) return [lo];
  const span = hi - lo, raw = span / Math.max(1, maxTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

export function logTicks(lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) { const v = Math.pow(10, e); if (v >= lo && v <= hi) out.push(v); }
  return out;
}
