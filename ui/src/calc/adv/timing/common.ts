// Shared pure helpers of the timing and resonance Advanced views (555, time constant, LC, crystal, reactance), ported
// from the approved mockup the design mockup: standard series, capacitor dielectrics and DC bias,
// complex numbers, number formats. No DOM, no Preact.
import { eng, pct, clamp } from '../plot';

export { eng, pct, clamp };
export const TWO_PI = 2 * Math.PI;
export const range = (a: number, b: number, n: number, log = false): number[] => Array.from({ length: n + 1 }, (_, i) => (log ? a * Math.pow(b / a, i / n) : a + (b - a) * i / n));

/* ---------------------------------------------------------------- number formats */
/** a signed percentage from a fraction: +1.2 %, −0.3 %, 0.00 % when it rounds to zero */
export const sp = (x: number, d = 2) => (!isFinite(x) ? '–' : Math.abs(x * 100) < 0.5 * 10 ** -d ? `${(0).toFixed(d)} %` : `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(d)} %`);
export const ppm = (x: number, d = 1) => (isFinite(x) ? `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)} ppm` : '–');
export const rto = (x: number, d = 1) => (!isFinite(x) ? '–' : x >= 1000 ? '> 1000×' : `${x.toFixed(d)}×`);
/** the value of a number field for display: at most 5 significant digits */
export const fin = (v: number) => (isFinite(v) ? +(+v).toPrecision(5) : NaN);

/* ---------------------------------------------------------------- standard series */
export const E: Record<string, number[]> = {
  E6: [1, 1.5, 2.2, 3.3, 4.7, 6.8],
  E12: [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2],
  E24: [1, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2, 2.2, 2.4, 2.7, 3, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1],
  E96: [100, 102, 105, 107, 110, 113, 115, 118, 121, 124, 127, 130, 133, 137, 140, 143, 147, 150, 154, 158, 162, 165, 169, 174, 178, 182, 187, 191, 196, 200, 205, 210, 215, 221, 226, 232, 237, 243, 249, 255, 261, 267, 274, 280, 287, 294, 301, 309, 316, 324, 332, 340, 348, 357, 365, 374, 383, 392, 402, 412, 422, 432, 442, 453, 464, 475, 487, 499, 511, 523, 536, 549, 562, 576, 590, 604, 619, 634, 649, 665, 681, 698, 715, 732, 750, 768, 787, 806, 825, 845, 866, 887, 909, 931, 953, 976].map(x => x / 100),
};
/** the nearest value of a series (ratio distance) */
export function nearest(x: number, ser = 'E24'): number {
  if (!(x > 0) || !isFinite(x)) return x;
  const d = Math.floor(Math.log10(x));
  let best = x, e = Infinity;
  for (let k = d - 1; k <= d + 1; k++) for (const m of E[ser]) { const v = +(m * 10 ** k).toPrecision(3), q = Math.abs(Math.log(v / x)); if (q < e) { e = q; best = v; } }
  return best;
}
/** the standard values around x: n below and n above */
export function neighbours(x: number, ser = 'E24', n = 2): number[] {
  const d = Math.floor(Math.log10(x)), all: number[] = [];
  for (let k = d - 1; k <= d + 1; k++) for (const m of E[ser]) all.push(+(m * 10 ** k).toPrecision(3));
  all.sort((a, b) => a - b);
  const i = all.findIndex(v => v >= x * 0.9999);
  return all.slice(Math.max(0, i - n), i + n);
}
export const STDV = [6.3, 10, 16, 25, 35, 50, 63, 100, 200, 250, 500, 630, 1000];
export const stdVolt = (v: number) => STDV.find(x => x >= v) ?? v;

/* ---------------------------------------------------------------- capacitor dielectrics */
export interface Diel { name: string; drift: (T: number) => number; spread: number; bias: boolean; df: number; tc: string }
/** drift(T): typical fractional change of C from its 25 °C value; spread: the ± class limit per °C (C0G 30 ppm/°C) */
export const DIEL: Record<string, Diel> = {
  c0g: { name: 'C0G / NP0', drift: () => 0, spread: 30e-6, bias: false, df: 0.001, tc: '0 ± 30 ppm/°C' },
  film: { name: 'Film (PP)', drift: T => -200e-6 * (T - 25), spread: 50e-6, bias: false, df: 0.0005, tc: '−200 ppm/°C' },
  x7r: { name: 'X7R', drift: T => -1.2e-5 * (T - 25) ** 2, spread: 0, bias: true, df: 0.025, tc: '±15 % (−55 to 125 °C)' },
  elec: { name: 'Aluminium electrolytic', drift: T => (T < 25 ? 0.0025 * (T - 25) : 0.0012 * (T - 25)), spread: 0, bias: false, df: 0.1, tc: '−20 % / +10 %' },
};
export const cDrift = (d: string, T: number, side = 0) => DIEL[d].drift(T) + side * DIEL[d].spread * Math.abs(T - 25);
/** MLCC DC bias: the fraction of C left at Vdc. A smooth stand-in for vendor curves (case factor, 1.25 power of V / Vr). */
export const PKG: Record<string, number> = { '0402': 0.95, '0603': 0.9, '0805': 0.8, '1206': 0.65, '1210': 0.5, Radial: 0 };
export const biasLeft = (vdc: number, vr: number, pkg: string) => 1 - clamp((PKG[pkg] ?? 0.8) * Math.pow(Math.abs(vdc) / vr, 1.25), 0, 0.92);

/* ---------------------------------------------------------------- complex numbers [re, im] */
export type Cx = [number, number];
export const cx = {
  add: (a: Cx, b: Cx): Cx => [a[0] + b[0], a[1] + b[1]],
  mul: (a: Cx, b: Cx): Cx => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]],
  div: (a: Cx, b: Cx): Cx => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; },
  par: (a: Cx, b: Cx): Cx => cx.div(cx.mul(a, b), cx.add(a, b)),
  abs: (a: Cx) => Math.hypot(a[0], a[1]),
  arg: (a: Cx) => Math.atan2(a[1], a[0]) * 180 / Math.PI,
};

/* ---------------------------------------------------------------- check rows */
export type St = 'ok' | 'warn' | 'bad';
/** a check row in the mockup's order: [label, value, limit, state, margin text] */
export type Chk = [label: string, value: string, limit: string, st: St, margin: string];
export const worstOf = (rows: Chk[]): St => (rows.some(r => r[3] === 'bad') ? 'bad' : rows.some(r => r[3] === 'warn') ? 'warn' : 'ok');
