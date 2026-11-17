// Shared math of the analog Advanced views (op-amp gain stage, filter, voltage divider, attenuator pads), ported from
// the approved mockup the design mockup: complex numbers, a small complex nodal (MNA) solver for the
// actual circuit (resistors, capacitors, sources, controlled sources), the op-amp's open-loop gain with two poles, the
// standard series (IEC 60063, E6 to E96), seeded Monte Carlo draws and a step-shaped histogram. Pure: tested without a
// browser (ui/tests/calc-adv-analog.test.mjs).
import { E12, E24, E96 } from '../lib/num';

export type C = [number, number];
export const TWO_PI = 2 * Math.PI;
/** 4 k T at 25 °C (the mockup's thermal-noise constant) */
export const KT4 = 4 * 1.380649e-23 * 298.15;

export const cx = {
  add: (a: C, b: C): C => [a[0] + b[0], a[1] + b[1]],
  sub: (a: C, b: C): C => [a[0] - b[0], a[1] - b[1]],
  mul: (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]],
  div: (a: C, b: C): C => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; },
  abs: (z: C) => Math.hypot(z[0], z[1]),
  arg: (z: C) => Math.atan2(z[1], z[0]),
};
export const db = (x: number) => 20 * Math.log10(x);
export const par = (a: number, b: number) => (!isFinite(a) ? b : !isFinite(b) ? a : a * b / (a + b));
export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const logspace = (a: number, b: number, n: number) => Array.from({ length: n }, (_, i) => a * Math.pow(b / a, i / (n - 1)));
/** signed number with a real minus sign: +0.12 / −0.12 */
export const sgn = (x: number, d = 2, u = '') => (isFinite(x) ? `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)}${u}` : '–');

/* ---------------------------------------------------------------- complex linear solve and the nodal analysis */
/** Gaussian elimination with partial pivoting; M and b are changed. null when singular. */
export function csolve(M: C[][], b: C[]): C[] | null {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i, best = cx.abs(M[i][i]);
    for (let r = i + 1; r < n; r++) { const a = cx.abs(M[r][i]); if (a > best) { best = a; p = r; } }
    if (!(best > 0)) return null;
    if (p !== i) { [M[i], M[p]] = [M[p], M[i]]; [b[i], b[p]] = [b[p], b[i]]; }
    for (let r = i + 1; r < n; r++) {
      if (M[r][i][0] === 0 && M[r][i][1] === 0) continue;
      const f = cx.div(M[r][i], M[i][i]);
      for (let c = i; c < n; c++) M[r][c] = cx.sub(M[r][c], cx.mul(f, M[i][c]));
      b[r] = cx.sub(b[r], cx.mul(f, b[i]));
    }
  }
  const x: C[] = new Array(n);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s = cx.sub(s, cx.mul(M[i][c], x[c])); x[i] = cx.div(s, M[i][i]); }
  return x;
}

/** One element of the nodal analysis. Nodes 1..N, 0 is ground.
 *  Y: admittance between a and b. I: current I into a, out of b. V: voltage source, Va − Vb = V.
 *  E: voltage-controlled voltage source, Vo − Vr = A (Vp − Vn). G: g (Vp − Vn) into a, out of b. */
export type El =
  | ['Y', number, number, C]
  | ['I', number, number, C]
  | ['V', number, number, C]
  | ['E', number, number, number, number, C]
  | ['G', number, number, number, number, number];

/** Modified nodal analysis of N nodes: the node voltages [V0 = 0, V1 .. VN], or null when the circuit is singular.
 *  (Flat real and imaginary arrays and an in-place elimination: the op-amp view runs some ten thousand of these.) */
export function mna(N: number, els: El[]): C[] | null {
  let nv = 0;
  for (const e of els) if (e[0] === 'V' || e[0] === 'E') nv++;
  const n = N + nv, Mr = new Float64Array(n * n), Mi = new Float64Array(n * n), br = new Float64Array(n), bi = new Float64Array(n);
  const at = (r: number, c: number, re: number, im: number) => { if (r > 0 && c > 0) { const k = (r - 1) * n + c - 1; Mr[k] += re; Mi[k] += im; } };
  const put = (r: number, c: number, re: number, im: number) => { const k = r * n + c; Mr[k] += re; Mi[k] += im; };
  let k = N;
  for (const e of els) {
    if (e[0] === 'Y') { const [, a, q, Y] = e; at(a, a, Y[0], Y[1]); at(q, q, Y[0], Y[1]); at(a, q, -Y[0], -Y[1]); at(q, a, -Y[0], -Y[1]); }
    else if (e[0] === 'I') { const [, a, q, I] = e; if (a > 0) { br[a - 1] += I[0]; bi[a - 1] += I[1]; } if (q > 0) { br[q - 1] -= I[0]; bi[q - 1] -= I[1]; } }
    else if (e[0] === 'G') { const [, a, q, p, nn, g] = e; at(a, p, -g, 0); at(a, nn, g, 0); at(q, p, g, 0); at(q, nn, -g, 0); }
    else if (e[0] === 'V') {
      const [, a, q, V] = e;
      if (a > 0) { put(k, a - 1, 1, 0); put(a - 1, k, 1, 0); }
      if (q > 0) { put(k, q - 1, -1, 0); put(q - 1, k, -1, 0); }
      br[k] = V[0]; bi[k] = V[1]; k++;
    } else {
      const [, o, r, p, nn, A] = e;
      if (o > 0) { put(k, o - 1, 1, 0); put(o - 1, k, 1, 0); }
      if (r > 0) { put(k, r - 1, -1, 0); put(r - 1, k, -1, 0); }
      if (p > 0) put(k, p - 1, -A[0], -A[1]);
      if (nn > 0) put(k, nn - 1, A[0], A[1]);
      k++;
    }
  }
  // Gaussian elimination with partial pivoting
  for (let i = 0; i < n; i++) {
    let p = i, best = Mr[i * n + i] ** 2 + Mi[i * n + i] ** 2;
    for (let r = i + 1; r < n; r++) { const a = Mr[r * n + i] ** 2 + Mi[r * n + i] ** 2; if (a > best) { best = a; p = r; } }
    if (!(best > 0)) return null;
    if (p !== i) {
      for (let c = 0; c < n; c++) { const a = i * n + c, b = p * n + c; let t = Mr[a]; Mr[a] = Mr[b]; Mr[b] = t; t = Mi[a]; Mi[a] = Mi[b]; Mi[b] = t; }
      let t = br[i]; br[i] = br[p]; br[p] = t; t = bi[i]; bi[i] = bi[p]; bi[p] = t;
    }
    const dr = Mr[i * n + i], di = Mi[i * n + i], dd = dr * dr + di * di;
    for (let r = i + 1; r < n; r++) {
      const xr = Mr[r * n + i], xi = Mi[r * n + i];
      if (xr === 0 && xi === 0) continue;
      const fr = (xr * dr + xi * di) / dd, fi = (xi * dr - xr * di) / dd;
      for (let c = i; c < n; c++) { const a = i * n + c, b = r * n + c; Mr[b] -= fr * Mr[a] - fi * Mi[a]; Mi[b] -= fr * Mi[a] + fi * Mr[a]; }
      br[r] -= fr * br[i] - fi * bi[i]; bi[r] -= fr * bi[i] + fi * br[i];
    }
  }
  const xr = new Float64Array(n), xi = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let sr = br[i], si = bi[i];
    for (let c = i + 1; c < n; c++) { const a = i * n + c; sr -= Mr[a] * xr[c] - Mi[a] * xi[c]; si -= Mr[a] * xi[c] + Mi[a] * xr[c]; }
    const dr = Mr[i * n + i], di = Mi[i * n + i], dd = dr * dr + di * di;
    xr[i] = (sr * dr + si * di) / dd; xi[i] = (si * dr - sr * di) / dd;
  }
  const out: C[] = [[0, 0]];
  for (let i = 0; i < N; i++) out.push([xr[i], xi[i]]);
  return out;
}
/** admittance of a resistor (Infinity: open) and of a capacitor at f */
export const Gy = (r: number): C => [isFinite(r) ? 1 / r : 0, 0];
export const Cy = (c: number, f: number): C => [0, TWO_PI * f * c];

/** open-loop gain of the op-amp: dominant pole at GBW / A0, a second pole at GBW tan(PM) (the engine's `pm` key) */
export function aol(f: number, a0: number, gbw: number, pm = 90): C {
  let z = cx.div([a0, 0], [1, f / (gbw / a0)]);
  if (pm < 89.5) z = cx.div(z, [1, f / (gbw * Math.tan(pm * Math.PI / 180))]);
  return z;
}
/** first frequency where ys falls through level (log interpolation); NaN when it does not */
export function crossDown(F: number[], ys: number[], level: number): number {
  for (let i = 1; i < F.length; i++) if (ys[i - 1] >= level && ys[i] < level) { const u = (ys[i - 1] - level) / (ys[i - 1] - ys[i]); return F[i - 1] * Math.pow(F[i] / F[i - 1], u); }
  return NaN;
}

/* ---------------------------------------------------------------- random draws (Monte Carlo) */
/** seeded uniform source on [0, 1): the mockup's generator, so the pictures are the same */
export function rngM(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** a draw as a fraction of the tolerance: uniform over ±1, or normal with the tolerance as 3 sigma, cut at ±1 */
export function drawer(dist: string, seed: number): () => number {
  const R = rngM(seed);
  return () => {
    if (dist === 'uniform') return 2 * R() - 1;
    let g: number;
    do { g = Math.sqrt(-2 * Math.log(R() + 1e-300)) * Math.cos(TWO_PI * R()) / 3; } while (Math.abs(g) > 1);
    return g;
  };
}
/** a histogram as a step outline (for an `area` series) over [lo, hi] in nb bins */
export function histPts(vals: number[], lo: number, hi: number, nb: number): [number, number][] {
  const w = (hi - lo) / nb, c = new Array(nb).fill(0);
  for (const v of vals) { const i = Math.floor((v - lo) / w); if (i >= 0 && i < nb) c[i]++; }
  const pts: [number, number][] = [[lo, 0]];
  c.forEach((n, i) => { pts.push([lo + i * w, n], [lo + (i + 1) * w, n]); });
  pts.push([hi, 0]);
  return pts;
}

/* ---------------------------------------------------------------- standard series (IEC 60063) */
export const E6 = [1.0, 1.5, 2.2, 3.3, 4.7, 6.8];
const SER: Record<string, number[]> = { E6, E12, E24, E96 };
/** the values of a series from lo to hi, ascending */
export function serVals(name: string, lo: number, hi: number): number[] {
  if (!(lo > 0) || !isFinite(hi) || !(hi >= lo) || Math.log10(hi / lo) > 30) return [];
  const m = SER[name] || E24, out: number[] = [];
  for (let d = Math.floor(Math.log10(lo)) - 1; d <= Math.ceil(Math.log10(hi)); d++) for (const k of m) { const v = +(k * 10 ** d).toPrecision(6); if (v >= lo * (1 - 1e-9) && v <= hi * (1 + 1e-9)) out.push(v); }
  return out;
}
/** the standard values next to x (below and above, one when x is standard) */
export function aroundS(x: number, name: string): number[] {
  const l = serVals(name, x / 1.3, x * 1.3);
  const below = l.filter(v => v <= x * (1 + 1e-9)).pop(), above = l.find(v => v >= x * (1 - 1e-9));
  return [...new Set([below, above].filter((v): v is number => v !== undefined))];
}
/** nearest standard value on a log scale; 'exact' or no series: x itself */
export function nearestS(x: number, name: string): number {
  if (name === 'exact' || !SER[name] || !(x > 0) || !isFinite(x)) return x;
  const l = serVals(name, x / 1.5, x * 1.5);
  return l.length ? l.reduce((b, v) => (Math.abs(Math.log(v / x)) < Math.abs(Math.log(b / x)) ? v : b)) : x;
}
/** the smallest standard value at or above x */
export function upS(x: number, name: string): number { return serVals(name, x * (1 - 1e-9), x * 1.6)[0] ?? x; }

/* ---------------------------------------------------------------- text */
import { eng as eng0 } from '@/shell/format';
/** engineering format without the app's word joiners (the views and the tests compare plain text) */
export const eng = (v: number, u = '', d = 3) => (isFinite(v) ? eng0(v, u, d).replace(/\u2060/g, '') : '–');
export const pct = (x: number, d = 1) => (isFinite(x) ? `${(x * 100).toFixed(d)} %` : '–');
/** pass / warn / fail from a margin ratio (a ratio that is not a number is marginal) */
export const verdict = (ratio: number, okAt: number, warnAt: number): 'ok' | 'warn' | 'bad' => (!isFinite(ratio) ? (ratio === Infinity ? 'ok' : 'warn') : ratio >= okAt ? 'ok' : ratio >= warnAt ? 'warn' : 'bad');
export type St = 'ok' | 'warn' | 'bad';
/** a check row: label, value, limit, state, margin */
export interface Row { label: string; value: string; limit?: string; st: St; margin: string }
export const worstOf = (rows: { st: string }[]): St => (rows.some(x => x.st === 'bad') ? 'bad' : rows.some(x => x.st === 'warn') ? 'warn' : 'ok');
