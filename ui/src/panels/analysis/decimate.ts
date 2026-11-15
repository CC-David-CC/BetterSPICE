// Min/max pyramid decimation: draw millions of points at one min/max pair per pixel column. Infinite values are
// skipped (they cannot be drawn), NaN fails every comparison and is skipped too.
type Arr = ArrayLike<number>;

interface Pyramid { levels: { block: number; min: Float32Array; max: Float32Array }[]; n: number; sig: number; /** a finite value float32 cannot hold (|x| > 3.4e38) */ wide: boolean }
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
  let wide = false;
  for (let i = 0; i < v.length; i++) { const a = v[i]; if ((a > F32_MAX || a < -F32_MAX) && a !== Infinity && a !== -Infinity) { wide = true; break; } }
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
  return { levels, n: v.length, sig: signature(v), wide };
}

export function pyramid(v: Arr): Pyramid {
  if (typeof v !== 'object') return { levels: [], n: 0, sig: 0, wide: false };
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
  // The ragged ends hold up to a block of samples each. Their extremes are found exactly with the finer levels passing
  // over blocks that cannot hold one (exactInto); a scan of every sample stays for values float32 cannot hold (the
  // pyramid does not see them) and for an extreme of zero (of 0 and -0 the first one in the record wins).
  const ends = (exact: boolean): [number, number] => {
    const acc = { lo, hi };
    if (exact) exactInto(v, p.levels, L - 1, i0, b0 * block, acc);
    else for (let i = i0; i < b0 * block; i++) { const a = v[i]; if (a < acc.lo && a !== -Infinity) acc.lo = a; if (a > acc.hi && a !== Infinity) acc.hi = a; }
    for (let b = b0; b < b1; b++) { if (min[b] < acc.lo) acc.lo = min[b]; if (max[b] > acc.hi) acc.hi = max[b]; }
    if (exact) exactInto(v, p.levels, L - 1, b1 * block, i1, acc);
    else for (let i = b1 * block; i < i1; i++) { const a = v[i]; if (a < acc.lo && a !== -Infinity) acc.lo = a; if (a > acc.hi && a !== Infinity) acc.hi = a; }
    return [acc.lo, acc.hi];
  };
  if (p.wide) return ends(false);
  const r = ends(true);
  return r[0] === 0 || r[1] === 0 ? ends(false) : r;
}

const F32_MAX = 3.4028234663852886e38;
/** Bound of |x - f32(x)| for a pyramid entry f32(x) (round to nearest: half an ulp; float32 has 24 bits). */
const f32Slack = (f: number) => Math.abs(f) * 2 ** -23 + 1e-45;
/** The finite extremes of v[a, b) into acc, as a scan of every sample finds them, using pyramid levels 0 .. k: the
 *  blocks whose stored min or max is the best are looked into first, then every block whose stored min and max
 *  (float32, within f32Slack of its samples' true ones) leave room for a better sample. The extremes are the same
 *  numbers; only which of two equal zeros (0 and -0) comes first could differ, and rangeMinMax scans every sample when
 *  an extreme is zero. */
function exactInto(v: Arr, levels: Pyramid['levels'], k: number, a: number, b: number, acc: { lo: number; hi: number }): void {
  if (k < 0 || b - a < 64) {
    for (let i = a; i < b; i++) { const x = v[i]; if (x < acc.lo && x !== -Infinity) acc.lo = x; if (x > acc.hi && x !== Infinity) acc.hi = x; }
    return;
  }
  const { block, min, max } = levels[k];
  const c0 = Math.ceil(a / block), c1 = Math.floor(b / block);
  if (c1 <= c0) { exactInto(v, levels, k - 1, a, b, acc); return; }
  let cl = c0, ch = c0;
  for (let c = c0 + 1; c < c1; c++) { if (min[c] < min[cl]) cl = c; if (max[c] > max[ch]) ch = c; }
  exactInto(v, levels, k - 1, cl * block, (cl + 1) * block, acc);
  if (ch !== cl) exactInto(v, levels, k - 1, ch * block, (ch + 1) * block, acc);
  exactInto(v, levels, k - 1, a, c0 * block, acc);
  for (let c = c0; c < c1; c++) {
    if (c === cl || c === ch) continue;
    const mn = min[c], mx = max[c];
    // (an empty or non-finite entry proves nothing: look inside)
    const lowerIn = !(mn - f32Slack(mn) >= acc.lo) || mn === Infinity;
    const higherIn = !(mx + f32Slack(mx) <= acc.hi) || mx === -Infinity;
    if (lowerIn || higherIn) exactInto(v, levels, k - 1, c * block, (c + 1) * block, acc);
  }
  exactInto(v, levels, k - 1, c1 * block, b, acc);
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

/** Pixel columns tied to the signal's own time, for a plot that scrolls. Columns tied to the screen each cover another
 *  slice of a fast signal after every scroll, so a dense band's fine detail changes all over the plot from frame to frame
 *  and seems to slide left and right. Here a moment always falls in the same column and the picture moves as one piece.
 *  x + off is the absolute time; column c covers [(first + c) * step - off, + step) and is drawn at `origin + c * width`
 *  pixels from the plot's left edge. Exact: one pixel per column, moved by whole pixels. `ladder`, for a span that changes
 *  every frame (a scope still filling its window): the step is the next power of two, so the columns keep their contents
 *  while the plot stretches, and are up to 2 px wide. */
export function timeColumns(lo: number, hi: number, off: number, plotW: number, ladder = false): { first: number; step: number; count: number; origin: number; width: number } {
  const perPx = (hi - lo) / plotW;
  const step = ladder ? Math.pow(2, Math.ceil(Math.log2(perPx))) : perPx;
  const first = Math.floor((lo + off) / step);
  const at = (first * step - off - lo) / perPx;
  const width = step / perPx;
  return { first, step, count: Math.ceil(plotW / width) + 2, origin: ladder ? at : Math.round(at), width };
}

export function niceTicks(lo: number, hi: number, maxTicks: number): number[] {
  if (!(hi > lo)) return [lo];
  const span = hi - lo, raw = span / Math.max(1, maxTicks);
  // (exact decades and steps: Math.pow(10, -5) is 0.000009999999999999999 in some engines, where 2.5 of it fell short
  // of a raw step of 25 µs and the axis ticked every 50 µs on Linux, every 25 µs on Windows)
  const e = decade(raw);
  const step = [1, 2, 2.5, 5].map(m => nice(m, e)).find(s => s >= raw) ?? pow10(e + 1);
  const out: number[] = [];
  // each tick is its index times the step (no running sum, which drifted and stopped moving once the step was below the
  // value's last bit: 15 V zoomed to a few femtovolts), at most a few more than asked for
  // (a counted loop: past 2^53 steps from zero k0 + 1 is k0 again)
  const k0 = Math.ceil(lo / step);
  for (let i = 0; i <= maxTicks * 3 + 2; i++) {
    const v = (k0 + i) * step;
    if (v > hi + step * 1e-9) break;
    if (out.length && v <= out[out.length - 1]) continue;
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return out.length ? out : [lo];
}

export function logTicks(lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let e = decade(lo) - 1; e <= decade(hi) + 1; e++) { const v = pow10(e); if (v >= lo && v <= hi) out.push(v); }
  return out;
}

// ---------- exact powers of ten for the plot axes (here so this file stays free of imports: tests run it with node's
// own type stripping, which needs written extensions) ----------
// Math.pow(10, -5) is 0.000009999999999999999 in some JavaScript engines (node 22,
// V8 12.4, in the Linux test lane) and 0.00001 in others (node 24, V8 13.6), and Math.log10 may land an ulp either side
// of an integer. Tick steps and decades built from them came out different on Windows, Linux and macOS (ticks every
// 50 µs instead of 25 µs, a log axis at 9.999999999999999e-6). Parsing a decimal is correctly rounded in every engine,
// so these give the same doubles on every platform.

const TABLE = new Map<number, number>();

/** The double nearest 10^e for an integer e (0 below 1e-323, Infinity above 1e308), Math.pow for any other e. */
export function pow10(e: number): number {
  if (!Number.isInteger(e)) return Math.pow(10, e);
  if (e < -400) return 0;
  if (e > 400) return Infinity;
  let v = TABLE.get(e);
  if (v === undefined) { v = Number(`1e${e}`); TABLE.set(e, v); }
  return v;
}

/** The double nearest m * 10^e, for a short decimal m (2.5, 5) and an integer e. */
export const nice = (m: number, e: number) => (Number.isInteger(e) ? Number(`${m}e${e}`) : m * Math.pow(10, e));

/** The integer e with 10^e <= x < 10^(e+1), exact (pow10's doubles decide, not log10's rounding); NaN for x <= 0 or NaN. */
export function decade(x: number): number {
  if (!(x > 0)) return NaN;
  if (x === Infinity) return Infinity;
  let e = Math.floor(Math.log10(x));
  if (pow10(e) > x) e--;
  else if (pow10(e + 1) <= x) e++;
  return e;
}
