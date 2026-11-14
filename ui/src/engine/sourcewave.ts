// The time function of every independent source, for inspector previews and symbols. Mirrors
// crates/bs-engine/src/devices/sources.rs Wave::from_part (same defaults and clamps), so a preview shows exactly
// what the engines simulate. Function generators delegate to engine/funcgen.ts.
import { funcShape, shapePoints, shapeValue, type FuncShape } from './funcgen';
import { partNum } from './format';

// (text as the engine reads it, Part::num: a file's "1k" was the default here, so the preview was not what is simulated)
const num = (v: unknown, d: number) => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' ? partNum(v, d) : d);

export type SourceWave =
  | { kind: 'dc'; v: number; unit: string }
  | { kind: 'shape'; sh: FuncShape; unit: string }
  | { kind: 'pwl'; pts: [number, number][]; unit: string; td: number; r?: number };

/** PWL repeat time `r` when it repeats: a time inside the list, before its last point (else no repeat). */
export function pwlRepeat(pts: [number, number][], r: unknown): number | undefined {
  const x = typeof r === 'number' ? r : typeof r === 'string' && r.trim() !== '' ? Number(r) : NaN;
  return isFinite(x) && pts.length > 1 && x >= pts[0][0] && x < pts[pts.length - 1][0] ? x : undefined;
}
/** PWL time mapping (bs-engine sources.rs Wave::Pwl): the list starts `td` later; with `r` the section r .. last
 *  point repeats forever after the last point (SPICE PWL r= td=). Returns the time to look up in the list. */
export function pwlLocal(t: number, pts: [number, number][], td = 0, r?: number): number {
  const u = t - td, last = pts[pts.length - 1][0];
  if (r === undefined || u <= last) return u;
  // the exact end of every pass is the last point (before the jump back to r), as at the first end and in ngspice
  const m = (u - last) % (last - r);
  return m <= 1e-12 * (last - r) ? last : r + m;
}

export const PREVIEW_TYPES = new Set(['vdc', 'battery', 'idc', 'vsin', 'isin', 'vpulse', 'vsquare', 'vpwl', 'vfunc', 'ifunc']);

/** Simple square (vsquare): low / high levels, frequency, duty, start delay, optional rise / fall (default 1 ns edges) inside the period (Rust: same). */
export function squareShape(p: Record<string, any> = {}): FuncShape {
  const lo = num(p.vlo, 0), hi = num(p.vhi, 5);
  const period = 1 / Math.max(1e-12, num(p.freq, 1e3));
  const duty = Math.min(1, Math.max(0, num(p.duty, 0.5)));
  const edge = Math.min(1e-9, period * 1e-3);
  // rise / fall are optional: unset they are the 1 ns edge, set they are at most 45 % of the period each
  const lim = (x: unknown) => (x === undefined || x === null || x === '' ? edge : Math.min(period * 0.45, Math.max(1e-12, num(x, edge))));
  const rise = lim(p.rise), fall = lim(p.fall);
  const width = Math.min(Math.max(0, duty * period - (rise + fall) / 2), Math.max(0, period - rise - fall));
  return { kind: 'pulse', v1: lo, v2: hi, delay: Math.max(0, num(p.delay, 0)), rise, fall, width, period };
}

/** Open-circuit voltage per cell at state of charge 0, 0.1 … 1 for each chemistry (variant): the table of
 *  crates/bs-engine/src/devices/ext/board.rs `ocv_table` (Li-ion is the default). */
export const BAT_OCV: Record<string, number[]> = {
  liion: [3.0, 3.45, 3.6, 3.68, 3.74, 3.79, 3.84, 3.9, 3.97, 4.07, 4.2],
  lifepo4: [2.5, 3.0, 3.2, 3.25, 3.28, 3.3, 3.31, 3.32, 3.33, 3.35, 3.6],
  nimh: [1.0, 1.15, 1.2, 1.22, 1.24, 1.25, 1.26, 1.28, 1.3, 1.33, 1.4],
  alkaline: [0.9, 1.1, 1.2, 1.25, 1.3, 1.35, 1.4, 1.45, 1.5, 1.55, 1.6],
  coin: [2.0, 2.6, 2.8, 2.85, 2.9, 2.92, 2.95, 2.97, 3.0, 3.05, 3.2],
  leadacid: [1.75, 1.9, 1.95, 1.98, 2.0, 2.03, 2.06, 2.08, 2.1, 2.12, 2.15],
};
/** Battery defaults per chemistry that differ from the generic ones (Rust Battery::build). */
export const batCells = (variant?: string) => (variant === 'lipo_pack' ? 3 : 1);
export const batR = (variant?: string) => (variant === 'coin' ? 15 : 0.05);

/** Open-circuit voltage of a battery as the engines build it: a battery without a chemistry (variant) is a fixed
 *  `v` (default 3.7 V); with one, `v` (when set) pins it, else cells x the chemistry curve at `soc`. */
export function batteryVoc(variant: string | undefined, p: Record<string, any> = {}): { v: number; curve: boolean } {
  if (variant === undefined || p.v !== undefined && p.v !== null && p.v !== '') return { v: num(p.v, 3.7), curve: false };
  // the part's own open-circuit curve [[soc, volts per cell]] replaces the chemistry table (board.rs Battery `ocv`)
  const own: [number, number][] = Array.isArray(p.ocv) ? p.ocv.filter((q: any) => Array.isArray(q) && isFinite(Number(q[0])) && isFinite(Number(q[1]))).map((q: any) => [Number(q[0]), Number(q[1])] as [number, number]).sort((a: [number, number], b: [number, number]) => a[0] - b[0]) : [];
  if (own.length) {
    const s = Math.min(1, Math.max(0, num(p.soc, 0.8)));
    let y = own[0][1];
    if (s >= own[own.length - 1][0]) y = own[own.length - 1][1];
    else if (s > own[0][0]) { let k = 1; while (own[k][0] < s) k++; y = own[k - 1][1] + (s - own[k - 1][0]) / (own[k][0] - own[k - 1][0]) * (own[k][1] - own[k - 1][1]); }
    return { v: num(p.cells, batCells(variant)) * y, curve: true };
  }
  const t = BAT_OCV[variant] ?? BAT_OCV.liion;
  const x = Math.min(1, Math.max(0, num(p.soc, 0.8))) * 10, k = Math.min(9, Math.floor(x)), f = x - k;
  return { v: num(p.cells, batCells(variant)) * (t[k] + f * (t[k + 1] - t[k])), curve: true };
}

/** SPICE EXP / SFFM / AM of a sine source (`wave` key; crates/bs-engine/src/devices/sources.rs Wave::Exp, Sffm, Am) */
export function otherWaveAt(wave: string, p: Record<string, any>, t: number, current = false): number {
  if (wave === 'exp') {
    const v1 = num(p.v1, 0), v2 = num(p.v2, current ? 1e-3 : 5), td1 = Math.max(0, num(p.td1, 0)), tau1 = Math.max(1e-15, num(p.tau1, 1e-3));
    const td2 = Math.max(td1, num(p.td2, td1 + 1e-3)), tau2 = Math.max(1e-15, num(p.tau2, 1e-3));
    if (t <= td1) return v1;
    const up = (v2 - v1) * (1 - Math.exp(-(t - td1) / tau1));
    return t <= td2 ? v1 + up : v1 + up + (v1 - v2) * (1 - Math.exp(-(t - td2) / tau2));
  }
  if (wave === 'sffm') {
    return num(p.offset, 0) + num(p.amp, current ? 1e-3 : 5) * Math.sin(2 * Math.PI * num(p.freq, 1e3) * t + num(p.mdi, 5) * Math.sin(2 * Math.PI * num(p.fs, 100) * t));
  }
  const td = Math.max(0, num(p.delay, 0));
  if (t <= td) return 0;
  const u = t - td;
  return num(p.amp, current ? 1e-3 : 5) * (num(p.oc, 0) + Math.sin(2 * Math.PI * num(p.fm, 100) * u)) * Math.sin(2 * Math.PI * num(p.freq, 1e3) * u);
}
function otherWave(wave: string, unit: string, p: Record<string, any>): SourceWave {
  const cur = unit === 'A';
  const fmax = Math.max(num(p.freq, 1e3), num(wave === 'sffm' ? p.fs : p.fm, 100));
  const span = wave === 'exp' ? Math.max(num(p.td2, num(p.td1, 0) + 1e-3), 0) + 4 * Math.max(num(p.tau2, 1e-3), num(p.tau1, 1e-3)) : 2 / Math.max(wave === 'sffm' ? num(p.fs, 100) : num(p.fm, 100), 1e-9);
  const n = Math.min(4000, Math.max(400, Math.ceil(span * fmax * 20)));
  const pts: [number, number][] = [];
  for (let k = 0; k <= n; k++) { const t = (span * k) / n; pts.push([t, otherWaveAt(wave, p, t, cur)]); }
  return { kind: 'pwl', unit, pts, td: 0 };
}

export function sourceWave(type: string, variant: string | undefined, p: Record<string, any> = {}): SourceWave | null {
  if ((type === 'vsin' || type === 'isin') && (p.wave === 'exp' || p.wave === 'sffm' || p.wave === 'am')) return otherWave(p.wave, type === 'vsin' ? 'V' : 'A', p);
  switch (type) {
    case 'vdc': return { kind: 'dc', v: num(p.v, 5), unit: 'V' };
    case 'battery': return { kind: 'dc', v: batteryVoc(variant, p).v, unit: 'V' };
    case 'idc': return { kind: 'dc', v: num(p.i, 1e-3), unit: 'A' };
    case 'vsin': return { kind: 'shape', unit: 'V', sh: { kind: 'sin', amp: num(p.amp, 5), freq: num(p.freq, 50), offset: num(p.offset, 0), phase: num(p.phase, 0), delay: Math.max(0, num(p.delay, 0)), theta: num(p.theta, 0) } };
    case 'isin': return { kind: 'shape', unit: 'A', sh: { kind: 'sin', amp: num(p.amp, 1e-3), freq: num(p.freq, 50), offset: num(p.offset, 0), phase: num(p.phase, 0), delay: Math.max(0, num(p.delay, 0)), theta: num(p.theta, 0) } };
    case 'vpulse': {
      const period = Math.max(1e-15, num(p.period, 1e-5));
      return { kind: 'shape', unit: 'V', sh: { kind: 'pulse', v1: num(p.v1, 0), v2: num(p.v2, 5), delay: Math.max(0, num(p.delay, 0)), rise: Math.max(1e-12, num(p.rise, 1e-9)), fall: Math.max(1e-12, num(p.fall, 1e-9)), width: Math.max(0, num(p.width, 5e-6)), period } };
    }
    case 'vsquare': return { kind: 'shape', unit: 'V', sh: squareShape(p) };
    case 'vfunc': return { kind: 'shape', unit: 'V', sh: funcShape(p, variant) };
    case 'ifunc': return { kind: 'shape', unit: 'A', sh: funcShape(p, variant, true) };
    case 'vpwl': {
      const pts: [number, number][] = Array.isArray(p.points) ? p.points.filter((q: any) => Array.isArray(q) && q.length >= 2).map((q: any) => [num(q[0], 0), num(q[1], 0)] as [number, number]) : [];
      const list: [number, number][] = pts.length ? [...pts].sort((a, b) => a[0] - b[0]) : [[0, 0]];
      return { kind: 'pwl', unit: 'V', pts: list, td: num(p.td, 0), r: pwlRepeat(list, p.r) };
    }
  }
  return null;
}

/** Points to draw (corners included) and the time span shown. */
export function wavePoints(w: SourceWave, n = 400): { pts: [number, number][]; span: number } {
  if (w.kind === 'dc') return { pts: [[0, w.v], [1, w.v]], span: 1 };
  if (w.kind === 'pwl') {
    // the list shifted by td; a repeating list shows two more passes of its repeated section
    const td = w.td || 0, last = w.pts[w.pts.length - 1][0];
    const list: [number, number][] = w.pts.map(q => [q[0] + td, q[1]]);
    if (w.r !== undefined) {
      const sec = w.pts.filter(q => q[0] >= w.r!), per = last - w.r;
      for (let k = 0; k < 2; k++) for (const q of sec) list.push([td + last + k * per + (q[0] - w.r) + (q[0] === w.r ? 1e-12 * per : 0), q[1]]);
    }
    const tEnd = Math.max(list[list.length - 1][0], 0);
    const span = tEnd > 0 ? tEnd * 1.15 : 1;
    const pts: [number, number][] = [];
    if (list[0][0] > 0) pts.push([0, list[0][1]]);
    pts.push(...list, [span, list[list.length - 1][1]]);
    return { pts, span };
  }
  const sh = w.sh;
  const T = sh.kind === 'sin' ? 1 / Math.max(sh.freq, 1e-12) : sh.period;
  // a start delay shows the delay plus two periods
  const t0 = 0, periods = sh.delay > 0 ? 2 + sh.delay / T : 2;
  const pts = shapePoints(sh, t0, periods, n);
  return { pts, span: periods * T };
}

export { shapeValue };
