// Engineering-notation formatting and parsing ("4.7k" -> 4700).
export const TS = ' '; // thin space between figure and unit

const PREFIX: [number, string][] = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];

export function eng(v: number, unit = '', digits = 3): string {
  if (typeof v !== 'number' || !isFinite(v)) return '–';
  const a = Math.abs(v);
  if (a < 1e-13) return '0' + TS + unit;
  for (const [m, p] of PREFIX) {
    if (a >= m * 0.9995) {
      let s = (v / m).toPrecision(digits);
      if (s.indexOf('e') >= 0) s = (v / m).toFixed(0);
      return s + TS + p + unit;
    }
  }
  return (v / 1e-12).toPrecision(digits) + TS + 'p' + unit;
}

/** Compact value for labels: trailing zeros stripped ("470 µF", "2.2 kΩ"). */
export function engv(v: number, unit = ''): string {
  return eng(v, unit, 3).replace(/\.0+(?= )/, '').replace(/(\.\d*?)0+(?= )/, '$1');
}

const SUFFIX: Record<string, number> = { T: 1e12, G: 1e9, M: 1e6, meg: 1e6, k: 1e3, K: 1e3, m: 1e-3, u: 1e-6, 'µ': 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };

/** Parse "4.7k", "10u", "2.2 MΩ", "1e-3". Returns NaN when not a number. */
export function parseEng(s: string): number {
  const t = String(s).trim().replace(/\s+/g, '');
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)(meg|[TGMkKmuµnpf])?/.exec(t);
  if (!m) return NaN;
  const v = parseFloat(m[1]);
  return m[2] ? v * SUFFIX[m[2]] : v;
}
