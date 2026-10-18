// Engineering number formatting and parsing ("4.7k", "10 µ", "1e-6").
const PREFIX: [number, string][] = [[1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']];
export const TS = '⁠ ⁠'; // thin space held by word joiners: figure and unit never split across lines

const NO_PREFIX = new Set(['dB', 'dBV', 'dBm', '°', 'deg', '%', '°C']);

export function eng(v: number, unit = '', digits = 3): string {
  if (v === undefined || v === null || !isFinite(v)) return '–';
  if (NO_PREFIX.has(unit)) {
    // logarithmic and angular units never take SI prefixes: -6000 dB, not -6 kdB
    const a = Math.abs(v), d = a >= 100 ? 0 : a >= 10 ? 1 : 2;
    return v.toFixed(d).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1') + (unit === '°' || unit === '%' ? '' : TS) + unit;
  }
  const a = Math.abs(v);
  if (a < 1e-15) return '0' + TS + unit;
  for (const [m, p] of PREFIX) {
    if (a >= m * 0.9995) {
      let s = (v / m).toPrecision(digits);
      if (s.includes('e')) s = (v / m).toFixed(0);
      s = s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
      return s + TS + p + unit;
    }
  }
  return (v / 1e-15).toPrecision(digits) + TS + 'f' + unit;
}

const SUFFIX: Record<string, number> = { T: 1e12, G: 1e9, M: 1e6, meg: 1e6, k: 1e3, K: 1e3, m: 1e-3, u: 1e-6, 'µ': 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };

/** Parse "4.7k", "10µ", "2.2 uF", "1e-3", "100m". Returns NaN when not a number. */
export function parseEng(s: string): number {
  const t = s.trim().replace(/\s+/g, '');
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(meg|[TGMkKmuµnpf])?/i.exec(t);
  if (!m) return NaN;
  const n = parseFloat(m[1]);
  if (!m[2]) return n;
  const key = m[2].toLowerCase() === 'meg' ? 'meg' : m[2];
  return n * (SUFFIX[key] ?? 1);
}

export function fmtTime(t: number): string { return eng(t, 's', 4); }
