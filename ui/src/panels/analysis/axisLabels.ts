// Tick labels of the plot axes (Analysis, Split, pop-outs, the live scope, Bode and FFT): always enough digits that
// neighbouring ticks differ, and an offset when the span is tiny next to the value. Owner, 0.8.0: an OPA2990 output near
// 15 V zoomed to microvolts printed "79922634 V" on every Y tick (12 digits, cut off at the left edge).
import { eng, prefixFree, bareUnit, TS } from '@/shell/format';
import { pow10 } from './decimate';

/** Significant digits that tell two values `step` apart near `lo` .. `hi` (3 at least): zoomed into 65.5 ms the ticks
 *  read 65.501, 65.502 ms, not 65.5 ms five times. */
export function digitsFor(lo: number, hi: number, step: number): number {
  const m = Math.max(Math.abs(lo), Math.abs(hi));
  if (!(step > 0) || !(m > 0) || !isFinite(m / step)) return 3;
  return Math.min(12, Math.max(3, Math.ceil(Math.log10(m / step) - 1e-9) + 1));
}
export const tickDigits = (t: number[]) => (t.length > 1 ? digitsFor(t[0], t[t.length - 1], Math.abs(t[1] - t[0])) : 3);

/** Most significant digits a plain tick label has; past this the axis shows an offset ("15.0579 V +", ticks "+12 µV"). */
export const OFFSET_DIGITS = 6;

export interface AxisLabels {
  /** one label per tick, in the order given */
  labels: string[];
  /** the offset every label adds to ("15.0579 V"), or null for plain labels */
  base: string | null;
  baseValue: number;
}

const PREFIX: [number, string][] = [[1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f'], [1e-18, 'a']];
/** Units eng() writes with fixed decimals (dB, degrees, percent), not the bare units it writes with toPrecision. */
const NO_FIXED = (unit: string) => prefixFree(unit) && !bareUnit(unit);
const distinct = (l: string[]) => new Set(l).size === l.length;
const sep = (unit: string) => (unit === '°' || unit === '%' ? '' : TS);

/** Decimals that write a step `s` exactly: as many as it has (2.5 needs one), never more than resolve a tenth of it.
 *  (Up to 20: at 12 a dB or degree base below 1e-12 lost its last digits, and plain ticks 5e-13 apart repeated.) */
function decimals(s: number): number {
  const kmax = Math.min(20, Math.max(0, Math.ceil(1 - Math.log10(s) - 1e-9)));
  let k = 0;
  while (k < kmax && Math.abs(Math.round(s * pow10(k)) - s * pow10(k)) > 1e-6 * s * pow10(k)) k++;
  return k;
}
/** The decimals eng() writes a dB or degree value with (it ignores the digits asked for): 2 below 10, 1 below 100, else 0. */
const engDecimals = (v: number) => { const a = Math.abs(v); return a >= 100 ? 0 : a >= 10 ? 1 : 2; };

/** Values written with one prefix for all and the decimals the step needs ("0.39 ns", "0.40 ns"); `signed`: with a leading
 *  + or − (offsets from a base). Units without prefixes (dB, degrees) keep the plain number; `expo`: plain labels of such a
 *  unit on a step far below one take one exponent ("5.0e-13°"), as offsets do. */
function fixedLabels(vals: number[], step: number, unit: string, signed: boolean, expo = false): string[] {
  const top = Math.max(...vals.map(Math.abs));
  const [m, p] = prefixFree(unit) ? [1, ''] : PREFIX.find(([m]) => top >= m * 0.9995) ?? PREFIX[PREFIX.length - 1];
  const k = decimals(step / m);
  if (prefixFree(unit) && top > 0 && (signed ? k > 3 : expo && k > 6 && top < 1e-4)) {
    // an offset in dB or degrees far below one: one exponent for all ("+1.6e-9"), the unit is on the base
    const e = Math.floor(Math.log10(top) + 1e-9), q = pow10(e);
    const es = Math.floor(Math.log10(step) + 1e-9), ms = step / pow10(es);
    const kk = Math.max(0, Math.min(6, e - es + (Math.abs(Math.round(ms) - ms) > 1e-6 ? 1 : 0)));
    if (signed) return vals.map(v => { const t = (v / q).toFixed(kk); return (Number(t) < 0 ? '−' + t.slice(1) : '+' + t.replace(/^-/, '')) + 'e' + e; });
    return vals.map(v => { const t = (v / q).toFixed(kk); return (Number(t) === 0 ? '0' : t + 'e' + e) + sep(unit) + unit; });
  }
  return vals.map(v => {
    const t = (v / m).toFixed(k), zero = Number(t) === 0, neg = !zero && t.startsWith('-');
    const n = t.replace(/^-/, '');
    return (signed ? (neg ? '−' : '+') : neg ? '-' : '') + n + sep(unit) + p + unit;
  });
}

/**
 * Labels for linear `ticks` (ascending, evenly spaced, as niceTicks makes them) in `unit`. Plain engineering labels with
 * the digits the step needs while those are at most `maxDigits` significant digits and each passes `fits` (the label's
 * room at the axis); else an offset: `base` (the ticks' common leading digits, rounded down) and labels "+12 µV" that add
 * to it. Neighbouring labels always differ.
 */
export function tickLabels(ticks: number[], unit: string, opts: { maxDigits?: number; fits?: (label: string) => boolean } = {}): AxisLabels {
  if (ticks.length < 2) return { labels: ticks.map(t => eng(t, unit, 3)), base: null, baseValue: 0 };
  const step = Math.abs(ticks[1] - ticks[0]);
  const d = tickDigits(ticks);
  const fits = opts.fits ?? (() => true);
  const plain = () => {
    const l = ticks.map(t => eng(t, unit, d));
    // (eng writes dB and degrees with fixed decimals: a fine step needs more of them, also when its labels happen to
    // differ: ticks 35.80 and 35.85 dB read "35.8 dB" and "35.9 dB", phase ticks 688 and 688.5 read "688°" and "689°")
    const coarse = NO_FIXED(unit) && ticks.some(t => engDecimals(t) < decimals(step));
    return distinct(l) && !coarse ? l : fixedLabels(ticks, step, unit, false, true);
  };
  if (d <= (opts.maxDigits ?? OFFSET_DIGITS)) {
    const labels = plain();
    if (distinct(labels) && labels.every(fits)) return { labels, base: null, baseValue: 0 };
  }
  const lo = Math.min(...ticks), hi = Math.max(...ticks);
  // the base: the ticks rounded down at the power of ten above their span, so every label is a small positive offset
  // (an exact power of ten: Math.pow(10, -4) is 0.00009999999999999999 in some engines)
  const P = pow10(Math.ceil(Math.log10(hi - lo + step) - 1e-9));
  const base = Math.floor(lo / P) * P;
  // (ticks around zero that are only too wide for their room: the plain labels)
  if (!(step > 0) || !isFinite(P) || base === 0) return { labels: plain(), base: null, baseValue: 0 };
  // the base shows the digits down to P: 15.0579 for P = 1e-4
  const sig = Math.max(1, Math.floor(Math.log10(Math.abs(base)) + 1e-9) - Math.round(Math.log10(P)) + 1);
  const baseText = prefixFree(unit) ? fixedLabels([base], P, unit, false)[0] : eng(base, unit, Math.min(17, sig));
  return { labels: fixedLabels(ticks.map(t => t - base), step, unit, true), base: baseText, baseValue: base };
}
