// Engineering number formatting and parsing ("4.7k", "10 µ", "1e-6").
const PREFIX: [number, string][] = [[1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']];
export const TS = '⁠ ⁠'; // thin space held by word joiners: figure and unit never split across lines

// (and the units of physical quantities where a prefix reads badly: "3000 rpm", not "3 krpm"; "250 lx"; "2.5 mm")
const NO_PREFIX = new Set(['dB', 'dBV', 'dBA', 'dBm', '°', 'deg', '%', '°C', '°C/W', 'rpm', 'lx', 'mm', 'h', 'min', 'W/m²']);

/** Units an SI prefix makes unreadable: "10 m1/V", "10000 T1/cm³", "500 mmT". Their values are written as plain numbers. */
export const bareUnit = (unit: string) => unit.startsWith('1/') || unit === 'cm²/Vs' || unit === 'mT';
/** Units eng() writes without an SI prefix (dB, degrees, percent, and the bare units above). */
export const prefixFree = (unit: string) => NO_PREFIX.has(unit) || bareUnit(unit);

/** `keep`: keep trailing zeros, so a value shows exactly `digits` significant digits ("15.0580 V" at 6, where the default
 *  writes "15.058 V"): a readout the user set to a number of digits keeps its width while the value changes. */
export function eng(v: number, unit = '', digits = 3, keep = false): string {
  if (v === undefined || v === null || !isFinite(v)) return '–';
  if (bareUnit(unit)) { const x = Number(v.toPrecision(digits)); return (x !== 0 && (Math.abs(x) >= 1e6 || Math.abs(x) < 1e-3) ? x.toExponential() : String(x)) + TS + unit; }
  if (NO_PREFIX.has(unit)) {
    // logarithmic and angular units never take SI prefixes: -6000 dB, not -6 kdB
    // (digits the user set: that many significant digits, "-3.01030 dB" at 6)
    if (keep) { let t = v.toPrecision(digits); if (t.includes('e')) t = v.toFixed(Math.abs(v) >= 1 ? 0 : digits); return t.replace(/^-(0\.?0*)$/, '$1') + (unit === '°' || unit === '%' ? '' : TS) + unit; }
    const a = Math.abs(v), d = a >= 100 ? 0 : a >= 10 ? 1 : 2;
    // (a value that rounds to zero is "0", never "-0")
    return v.toFixed(d).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1').replace(/^-0$/, '0') + (unit === '°' || unit === '%' ? '' : TS) + unit;
  }
  const a = Math.abs(v);
  if (a < 1e-15) return '0' + TS + unit;
  // a value that rounds up to 1000 of a prefix at `digits` takes the next prefix ("1.00000 kV", not "1000.00 V")
  const up = 1 - 0.5 * Math.pow(10, -digits);
  for (const [m, p] of PREFIX) {
    if (a >= m * up) {
      let s = (v / m).toPrecision(digits);
      // beyond the largest prefix (a runaway 9e57 A): an exponent, not toFixed's 58-digit string that ran over the
      // Measurements table's columns
      if (s.includes('e')) {
        if (a >= m * 1e3) return v.toExponential(Math.max(0, digits - 1)).replace('e+', 'e') + TS + unit;
        s = (v / m).toFixed(0);
      }
      if (!keep) s = s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
      return s + TS + p + unit;
    }
  }
  return (v / 1e-15).toPrecision(digits) + TS + 'f' + unit;
}

// one parser for the whole app (the editor, dialogs and panels must accept the same text)
export { parseEng } from '../engine/format';

/** eng() for parameter fields and readouts: a value with no unit between 0.001 and 1000 is written plainly ("0.75",
 *  "12.5"), not with a prefix ("750 m"); larger and smaller ones, and every value with a unit, as eng() writes them. */
export function engNum(v: number, unit = '', digits = 3): string {
  // a field shows the stored number: 2e-18 A is not "0 A" (eng() floors below 1e-15 for readouts)
  if (typeof v === 'number' && isFinite(v) && v !== 0 && Math.abs(v) < 1e-15) return Number(v.toPrecision(digits)).toExponential() + (unit ? TS + unit : '');
  if (!unit && typeof v === 'number' && (v === 0 || (Math.abs(v) >= 1e-3 && Math.abs(v) < 1e3))) return String(Number(v.toPrecision(digits)));
  return eng(v, unit, digits);
}

export function fmtTime(t: number): string { return eng(t, 's', 4); }
