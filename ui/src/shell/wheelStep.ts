// The mouse wheel over a number (fields, sliders, a part's value on the schematic): one scheme everywhere.
//   Wheel        one step: 1, 2, 5, 10, 20, 50 ... (10 ms/s -> 20 ms/s)
//   Shift+Wheel  fine: one in the second digit (10 -> 11, 10 -> 9.9)
//   Alt+Wheel    x10 / ÷10 (10 -> 100)
// A part on the schematic: Alt+Wheel over it steps its main value through standard values (E12, E24 or E96 as its
// tolerance suggests). Pure: tested without a page (ui/tests/wheel-step.test.mjs).
import { E12, E24, E96 } from '../calc/lib/num';

export type WheelMode = 'step' | 'fine' | 'x10';
export type Series = 'E12' | 'E24' | 'E96';

/** Shift = fine, Alt = x10, else one step. */
export function wheelMode(e: { shiftKey: boolean; altKey: boolean }): WheelMode {
  return e.shiftKey ? 'fine' : e.altKey ? 'x10' : 'step';
}
/** Wheel up = larger. Shift turns a mouse wheel into deltaX on some systems: either axis counts. */
export function wheelDir(e: { deltaY: number; deltaX?: number }): 1 | -1 | 0 {
  const d = e.deltaY || e.deltaX || 0;
  return d < 0 ? 1 : d > 0 ? -1 : 0;
}

/** float noise off: 0.30000000000000004 -> 0.3 */
const tidy = (v: number) => Number(v.toPrecision(12));

/** The next value of the 1-2-5 sequence above (dir 1) or below (-1) |v|; 0 steps to 1 or -1. */
export function step125(v: number, dir: 1 | -1): number {
  if (v === 0) return dir;
  if (v < 0) return -step125(-v, (-dir) as 1 | -1);
  const e = Math.floor(Math.log10(v) + 1e-12), seq = [1, 2, 5, 10, 20];
  const m = v / Math.pow(10, e);
  if (dir > 0) { const n = seq.find(s => s > m * (1 + 1e-9))!; return tidy(n * Math.pow(10, e)); }
  const lower = [0.5, 1, 2, 5, 10].filter(s => s < m * (1 - 1e-9));
  return tidy(lower[lower.length - 1] * Math.pow(10, e));
}

/** One in the second significant digit: 10 -> 11 / 9.9, 4.7 -> 4.8 / 4.6. Going down from a decade's first value steps in
 *  the decade below (1 -> 0.99), so the step never jumps past zero. */
export function stepFine(v: number, dir: 1 | -1): number {
  if (v === 0) return dir * 0.1;
  const a = Math.abs(v), towardZero = Math.sign(v) !== dir;
  const s = Math.pow(10, Math.floor(Math.log10(towardZero ? a * (1 - 1e-9) : a) + 1e-12) - 1);
  return tidy(Math.round((v + dir * s) / s) * s);
}

/** The value after one wheel notch. With `step` (a slider or a counted field) the step is that: Shift a tenth, Alt ten. */
export function wheelValue(v: number, dir: 1 | -1, mode: WheelMode, step?: number): number {
  if (step && step > 0) {
    const s = mode === 'fine' ? step / 10 : mode === 'x10' ? step * 10 : step, q = mode === 'fine' ? s : step;
    return tidy(Math.round((v + dir * s) / q) * q);
  }
  if (mode === 'x10') return v === 0 ? dir : tidy(dir > 0 ? v * 10 : v / 10);
  return mode === 'fine' ? stepFine(v, dir) : step125(v, dir);
}

/** The series a part's tolerance suggests: 1 % or better E96, up to 5 % E24, else (or unknown) E12. Tolerance in %. */
export function seriesFor(tolPct?: number): Series {
  if (tolPct === undefined || !isFinite(tolPct) || tolPct <= 0) return 'E12';
  return tolPct <= 1 ? 'E96' : tolPct <= 5 ? 'E24' : 'E12';
}
const TABLE: Record<Series, number[]> = { E12, E24, E96 };

/** The next standard value of `series` above (dir 1) or below (-1) v > 0. A value off the series goes to the nearest
 *  one in that direction (4.8k up -> 5.6k in E12). */
export function eSeriesStep(v: number, dir: 1 | -1, series: Series): number {
  if (!(v > 0)) return v;
  const t = TABLE[series], e = Math.floor(Math.log10(v) + 1e-12), eps = 1e-6;
  const cand: number[] = [];
  for (const d of [e - 1, e, e + 1]) for (const m of t) cand.push(Number((m * Math.pow(10, d)).toPrecision(6)));
  if (dir > 0) return cand.find(c => c > v * (1 + eps)) ?? v;
  for (let i = cand.length - 1; i >= 0; i--) if (cand[i] < v * (1 - eps)) return cand[i];
  return v;
}

/** One Alt+Wheel notch on a part's main value: a resistor, capacitor, inductor or pot steps through its standard series
 *  (E12 without a tolerance set; tolerance in %, as the Inspector stores it), any other part 1-2-5 with no series. */
export function partWheelStep(type: string, v: number, dir: 1 | -1, tol?: unknown): { value: number; series: Series | '' } {
  if (!/^(res|cap|ind|pot)$/.test(type)) return { value: wheelValue(v, dir, 'step'), series: '' };
  const t = Number(tol), series = seriesFor(isFinite(t) && t > 0 ? t : undefined);
  return { value: v > 0 ? eSeriesStep(v, dir, series) : v, series };
}
