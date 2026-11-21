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
      // beyond the largest prefix (a runaway current of 9e57 A): an exponent, not toFixed's 58-digit string that
      // overflowed the Measurements table; below 1000 of the prefix toPrecision only uses an exponent for 1000 itself
      if (s.indexOf('e') >= 0) {
        if (a >= m * 1e3) return v.toExponential(Math.max(0, digits - 1)).replace('e+', 'e') + TS + unit;
        s = (v / m).toFixed(0);
      }
      return s + TS + p + unit;
    }
  }
  return (v / 1e-12).toPrecision(digits) + TS + 'p' + unit;
}

/** Compact value for labels: trailing zeros stripped ("470 µF", "2.2 kΩ"). */
export function engv(v: number | string, unit = ''): string {
  // a value written as text ("10n", "100k": an agent's edit or a hand-written file) is read as the engine reads it, so the
  // schematic shows it instead of "–"; text that is not a number is shown as it is
  if (typeof v === 'string') { const x = engineValue(v); if (!isFinite(x)) return v.trim() || '–'; v = x; }
  // a part value below 0.1 pF is femto (a 50 fF parasitic or MEMS capacitor): eng() reads anything under 1e-13 as zero,
  // right for a measured current or voltage but not for a value somebody typed
  const a = Math.abs(v);
  const out = a < 1e-13 && a >= 1e-16 ? (v / 1e-15).toPrecision(3) + TS + 'f' + unit : eng(v, unit, 3);
  return out.replace(/\.0+(?= )/, '').replace(/(\.\d*?)0+(?= )/, '$1');
}

/** SI prefix letter -> power of ten. Case matters only for M (mega) vs m (milli); "meg" is mega in any case (SPICE style). */
const EXP10: Record<string, number> = { T: 12, t: 12, G: 9, g: 9, M: 6, k: 3, K: 3, m: -3, u: -6, U: -6, 'µ': -6, 'μ': -6, n: -9, N: -9, p: -12, P: -12, f: -15 };
/** "4k7", "2u2", "1R5": the prefix letter doubles as the decimal point (resistor / capacitor code). */
const CODE = /^([-+]?\d+)([mM][eE][gG]|[TtGgMkKmuUnNpPfµμRr])(\d+)([^\d.,]*)$/;
const PLAIN = /^([-+]?(?:\d+\.?\d*|\.\d+))(?:[eE]([-+]?\d+))?([mM][eE][gG]|[mM][iI][lL]|[TtGgMkKmuUnNpPfµμ])?([^\d.,]*)$/;

/**
 * Parse "4.7k", "10u", "2.2 MΩ", "1e-3", "1meg", "4k7" (= 4.7 k), "10mil". M is mega, m is milli ("1M" = 1e6, "1m" = 1e-3),
 * "meg" is mega in any case, u / U / µ / μ are micro; a trailing unit ("F", "Hz", "V", "Ω") is ignored.
 * Returns NaN for anything that is not a number ("abc", "1,5", "1.2.3", "12/3").
 */
export function parseEng(s: string): number {
  const t = String(s ?? '').trim().replace(/\s+/g, '');
  const c = CODE.exec(t);
  if (c) {
    const e = /^[rR]$/.test(c[2]) ? 0 : EXP10[/^[mM][eE][gG]$/.test(c[2]) ? 'M' : c[2]];
    if (e !== undefined) return parseFloat(`${c[1]}.${c[3]}e${e}`);
  }
  const m = PLAIN.exec(t);
  if (!m) return NaN;
  // "mil" is a thousandth of an inch, as in SPICE (it read as milli: "10mil" was 10 m)
  if (m[3] && /^mil$/i.test(m[3])) return parseFloat(`${m[1]}e${m[2] ? Number(m[2]) : 0}`) * 25.4e-6;
  const p = m[3] ? EXP10[/^[mM][eE][gG]$/.test(m[3]) ? 'M' : m[3]] : 0;
  // scaling by the decimal exponent (not by multiplying) keeps "4.7u" exactly 4.7e-6
  return parseFloat(`${m[1]}e${(m[2] ? Number(m[2]) : 0) + p}`);
}

const F64 = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/;
const ENGINE_SCALE: Record<string, number> = { t: 1e12, g: 1e9, k: 1e3, m: 1e-3, u: 1e-6, 'µ': 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };
/**
 * A part value stored as text in the circuit ("10n", "100k": a hand-written file or an agent's set_param), read exactly as
 * the engine reads it (bs-engine params.rs parse_value, Part::num), so what the schematic, the Inspector and the
 * Measurements table show is what is simulated. This is SPICE style, unlike parseEng (typed values): the letter after the
 * number is the scale in either case ("1M" is 1 milli, "1meg" is mega, "1F" is femto) and the rest is ignored ("4k7" is
 * 4 k, "2.2 k" is 2.2), as ngspice reads a parameter. The value of a resistor, capacitor or inductor (`kind` res / cap /
 * ind with `key` r / c / l) reads RKM text as ngspice's R, C and L lines do ("4k7" is 4.7 k: params.rs part_value).
 * NaN where the engine uses the part's default instead (empty text, not a number, inf, nan).
 */
export function engineValue(s: string, kind?: string, key?: string): number {
  if (kind && key && RKM_KEYS[kind] === key) return rkmValue(s, kind === 'res');
  const t = String(s ?? '').trim();
  if (F64.test(t)) return Number(t);
  const lower = t.replace(/[A-Z]/g, c => c.toLowerCase());
  let end = 0;
  while (end < lower.length && /[0-9.+\-e]/.test(lower[end])) end++;
  const num = lower.slice(0, end), suf = lower.slice(end);
  if (!F64.test(num)) return NaN;
  const x = Number(num) * (suf.startsWith('meg') ? 1e6 : suf.startsWith('mil') ? 25.4e-6 : ENGINE_SCALE[suf[0]] ?? 1);
  return isFinite(x) ? x : NaN;
}

/** The value of a resistor, capacitor or inductor: ngspice reads RKM text there (and only there). */
const RKM_KEYS: Record<string, string> = { res: 'r', cap: 'c', ind: 'l' };
const RKM_SCALE: Record<string, number> = { ...ENGINE_SCALE, r: 1 };
/**
 * The value of a resistor, capacitor or inductor as ngspice reads it on an R, C or L line (bs-engine params.rs parse_rkm):
 * the scale letter may also be the decimal point, "4k7" is 4.7 k, "1.5k7" 1.57 k, "2R2" and "R5" 2.2 and 0.5, "1meg5"
 * 1.5 meg; `mil` takes no digits after it; in a resistor value `f` is no scale ("4F7" is 4). Junk after the number that is
 * not a letter ("1.2.3", "2..2") is no value. ui/tests/value-text-table.json holds ngspice-47's readings.
 */
function rkmValue(s: string, resistor: boolean): number {
  const t = String(s ?? '').trim();
  if (F64.test(t)) return Number(t);
  const low = t.toLowerCase();
  const lead = /^([-+]?)r(\d+)/.exec(low);
  if (lead) return Number(`${lead[1]}0.${lead[2]}`);
  const m = /^([-+]?(?:\d+\.?\d*|\.\d+))(e[-+]?\d+)?(.*)$/.exec(low);
  if (!m) return NaN;
  const [, mant, exp, rest] = m;
  if (rest && !/^\p{L}/u.test(rest)) return NaN;
  const sc = rest.startsWith('meg') ? ['meg', 1e6] as const : rest.startsWith('mil') ? ['mil', 25.4e-6] as const
    : rest[0] && rest[0] in RKM_SCALE && !(resistor && rest[0] === 'f') ? [rest[0], RKM_SCALE[rest[0]]] as const : null;
  const x = Number(mant + (exp ?? ''));
  if (!sc) return isFinite(x) ? x : NaN;
  const digits = /^\d+/.exec(rest.slice(sc[0].length))?.[0];
  const v = exp || !digits || sc[0] === 'mil' ? x * sc[1] : Number(mant + (mant.includes('.') ? '' : '.') + digits) * sc[1];
  return isFinite(v) ? v : NaN;
}

/** A part parameter as the engine reads it (Part::num): a number, true / false as 1 / 0, text as engineValue (the RKM rules
 *  for the value of a resistor, capacitor or inductor when `kind` and `key` say it is one), else `d`. */
export function partNum(v: unknown, d: number, kind?: string, key?: string): number {
  if (typeof v === 'number') return isFinite(v) ? v : d;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') { const x = engineValue(v, kind, key); return isFinite(x) ? x : d; }
  return d;
}
