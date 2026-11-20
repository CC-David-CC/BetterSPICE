// Shared math of the Circuit calculators: complex numbers, standard (E) series, the ladder response worked out the way
// an AC analysis does it (ABCD matrices of series and shunt elements between a source resistance and a load), the
// Butterworth and Chebyshev prototype values (g values), and the -3 dB point found on a response.
// Pure: the node tests load it without a browser.

export type Cx = [number, number];
export const cx = (re: number, im = 0): Cx => [re, im];
export const cadd = (a: Cx, b: Cx): Cx => [a[0] + b[0], a[1] + b[1]];
export const cmul = (a: Cx, b: Cx): Cx => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
export const cdiv = (a: Cx, b: Cx): Cx => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; };
export const cabs = (a: Cx) => Math.hypot(a[0], a[1]);
export const cdb = (a: Cx) => 20 * Math.log10(cabs(a));
export const cdeg = (a: Cx) => Math.atan2(a[1], a[0]) * 180 / Math.PI;

/* ------------------------------------------------------------ standard values (IEC 60063) */
export const E12 = [1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];
export const E24 = [1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1];
export const E96 = '1.00 1.02 1.05 1.07 1.10 1.13 1.15 1.18 1.21 1.24 1.27 1.30 1.33 1.37 1.40 1.43 1.47 1.50 1.54 1.58 1.62 1.65 1.69 1.74 1.78 1.82 1.87 1.91 1.96 2.00 2.05 2.10 2.15 2.21 2.26 2.32 2.37 2.43 2.49 2.55 2.61 2.67 2.74 2.80 2.87 2.94 3.01 3.09 3.16 3.24 3.32 3.40 3.48 3.57 3.65 3.74 3.83 3.92 4.02 4.12 4.22 4.32 4.42 4.53 4.64 4.75 4.87 4.99 5.11 5.23 5.36 5.49 5.62 5.76 5.90 6.04 6.19 6.34 6.49 6.65 6.81 6.98 7.15 7.32 7.50 7.68 7.87 8.06 8.25 8.45 8.66 8.87 9.09 9.31 9.53 9.76'.split(' ').map(Number);
export const SERIES: Record<string, number[]> = { E12, E24, E96 };
const clean = (v: number) => +v.toPrecision(6);
/** The values of a series from `lo` to `hi` (inclusive), ascending. */
export function seriesValues(name: string, lo: number, hi: number): number[] {
  if (!(lo > 0) || !isFinite(hi) || !(hi >= lo) || Math.log10(hi) - Math.log10(lo) > 40) return []; // wild range: no list (a loop over every decade would not end)
  const m = SERIES[name] ?? E24, out: number[] = [];
  for (let d = Math.floor(Math.log10(lo)) - 1; d <= Math.ceil(Math.log10(hi)); d++) for (const k of m) { const v = clean(k * 10 ** d); if (v >= lo * (1 - 1e-9) && v <= hi * (1 + 1e-9)) out.push(v); }
  return out;
}
/** The standard values next to x: [largest <= x, smallest >= x]. */
export function around(x: number, name: string): [number, number] {
  if (!(x > 0) || !isFinite(x * 20)) return [x, x];
  const vals = seriesValues(name, x / 20, x * 20);
  let lo = vals[0], hi = vals[vals.length - 1];
  for (const v of vals) if (v <= x * (1 + 1e-9)) lo = v;
  for (let i = vals.length - 1; i >= 0; i--) if (vals[i] >= x * (1 - 1e-9)) hi = vals[i];
  return [lo, hi];
}
/** The nearest standard value (nearest on a log scale, as the series are spaced). 'exact' or an unknown name: x itself. */
export function nearest(x: number, name: string): number {
  if (!SERIES[name] || !(x > 0) || !isFinite(x)) return x;
  const [lo, hi] = around(x, name);
  return Math.abs(Math.log(x / lo)) <= Math.abs(Math.log(hi / x)) ? lo : hi;
}

/* ------------------------------------------------------------ ladders */
export type Kind = 'R' | 'L' | 'C';
/** One element of a ladder from the source to the load: in series with the signal path, or across it to ground. */
export interface El { at: 'series' | 'shunt'; t: Kind; v: number; id?: string }

export function zOf(e: { t: Kind; v: number }, w: number): Cx {
  return e.t === 'R' ? [e.v, 0] : e.t === 'L' ? [0, w * e.v] : [0, -1 / (w * e.v)];
}
/** Vout / Vs of the ladder at f: source Vs with resistance rs (0 = ideal), load rl (Infinity = open). Not normalised. */
export function ladderH(els: El[], rs: number, rl: number, f: number): Cx {
  const w = 2 * Math.PI * f;
  let A: Cx = [1, 0], B: Cx = [0, 0], C: Cx = [0, 0], D: Cx = [1, 0];
  for (const e of els) {
    const z = zOf(e, w);
    if (e.at === 'series') { B = cadd(cmul(A, z), B); D = cadd(cmul(C, z), D); }
    else { const y = cdiv([1, 0], z); A = cadd(A, cmul(B, y)); C = cadd(C, cmul(D, y)); }
  }
  if (!isFinite(rl)) return cdiv([1, 0], cadd(A, cmul([rs, 0], C)));
  const den = cadd(cadd(cmul(A, [rl, 0]), B), cmul([rs, 0], cadd(cmul(C, [rl, 0]), D)));
  return cdiv([rl, 0], den);
}
/** Input impedance of the ladder loaded with rl. */
export function ladderZin(els: El[], rl: number, f: number): Cx {
  const w = 2 * Math.PI * f;
  let z: Cx = isFinite(rl) ? [rl, 0] : [1e300, 0];
  for (let i = els.length - 1; i >= 0; i--) {
    const ze = zOf(els[i], w);
    z = els[i].at === 'series' ? cadd(z, ze) : cdiv(cmul(z, ze), cadd(z, ze));
  }
  return z;
}

/** Frequency where the gain is 3.0103 dB below its value at fRef, searched from f0 towards fRef's far side.
 *  falling: the gain falls with frequency there (a low pass). Bisection on a log scale. */
export function find3db(h: (f: number) => Cx, fRef: number, lo: number, hi: number, falling: boolean): number {
  const g0 = cdb(h(fRef));
  const d = (f: number) => cdb(h(f)) - g0 + 3.0103;
  for (let i = 0; i < 80; i++) { const m = Math.sqrt(lo * hi); if ((d(m) > 0) === falling) lo = m; else hi = m; }
  return Math.sqrt(lo * hi);
}

/* ------------------------------------------------------------ filter prototypes (Matthaei, Young, Jones 1964; Pozar) */
/** g0 ... g(n+1) of the low-pass prototype: Butterworth, or Chebyshev with `ripple` dB. g0 = 1. */
export function gValues(n: number, kind: 'butter' | 'cheb', ripple = 0.5): number[] {
  const g = [1];
  if (kind === 'butter') { for (let k = 1; k <= n; k++) g.push(2 * Math.sin((2 * k - 1) * Math.PI / (2 * n))); g.push(1); return g; }
  const beta = Math.log(1 / Math.tanh(ripple * Math.LN10 / 40)), gam = Math.sinh(beta / (2 * n));
  const a = (k: number) => Math.sin((2 * k - 1) * Math.PI / (2 * n)), b = (k: number) => gam * gam + Math.sin(k * Math.PI / n) ** 2;
  g.push(2 * a(1) / gam);
  for (let k = 2; k <= n; k++) g.push(4 * a(k - 1) * a(k) / (b(k - 1) * g[k - 1]));
  g.push(n % 2 ? 1 : 1 / Math.tanh(beta / 4) ** 2);
  return g;
}

/** A doubly terminated LC ladder from the prototype: Pi starts with a shunt element, T with a series one.
 *  Low pass: shunt C = g / (w Z), series L = g Z / w. High pass (the low-pass to high-pass transform): shunt L = Z / (w g),
 *  series C = 1 / (w Z g). The load is Z g(n+1) after a shunt element, Z / g(n+1) after a series one. */
export function lcLadder(n: number, kind: 'butter' | 'cheb', pi: boolean, low: boolean, fc: number, z: number, series = 'exact') {
  const g = gValues(n, kind), w = 2 * Math.PI * fc, els: El[] = [];
  let nl = 0, nc = 0;
  for (let k = 1; k <= n; k++) {
    const shunt = pi ? k % 2 === 1 : k % 2 === 0;
    let t: Kind, v: number;
    if (low) { if (shunt) { t = 'C'; v = g[k] / (w * z); } else { t = 'L'; v = g[k] * z / w; } }
    else { if (shunt) { t = 'L'; v = z / (w * g[k]); } else { t = 'C'; v = 1 / (w * z * g[k]); } }
    v = nearest(v, series);
    els.push({ at: shunt ? 'shunt' : 'series', t, v, id: t === 'L' ? `L${++nl}` : `C${++nc}` });
  }
  const lastShunt = els[els.length - 1].at === 'shunt';
  const rl = z * (lastShunt ? g[n + 1] : 1 / g[n + 1]);
  return { els, rs: z, rl, g };
}

/** Name the elements R1, C1, L1 ... in order (ids already given are kept). */
export function nameEls(els: El[]): El[] {
  const cnt: Record<string, number> = {};
  return els.map(e => { cnt[e.t] = (cnt[e.t] ?? 0) + 1; return { ...e, id: e.id ?? `${e.t}${cnt[e.t]}` }; });
}

/** SI unit of an element's value. */
export const unitOf = (t: Kind) => (t === 'R' ? 'Ω' : t === 'L' ? 'H' : 'F');

/** Text typed into a calculator field, in engineering notation: "4.7k", "4k7", "1.5M", "2u2", and for a field with a
 *  unit symbol the symbol can stand in for the decimal point as well ("3V3" is 3.3 V, "4R7" is 4.7 ohm, "1A5" is 1.5 A).
 *  Returns NaN for anything that is not a number. `parse` is the plain parser (parseEng). */
export function parseFieldText(text: string, unit: string, parse: (s: string) => number): number {
  const t = String(text ?? '').trim().replace(/\s+/g, '');
  const sym = unit && /^[A-Za-zΩ]$/.test(unit) && unit !== 'Ω' ? unit : '';
  if (sym) {
    const m = new RegExp(`^([-+]?\\d+)${sym}(\\d+)$`, sym === 'F' ? '' : 'i').exec(t);
    if (m) return parse(`${m[1]}.${m[2]}`);
  }
  return parse(t);
}

/** True when typed text carries its own prefix ("4.7k", "1meg", "4k7", "2u2", "4R7"): it is then the value in the base unit
 *  whatever the unit menu of the field says. */
export function ownPrefix(body: string): boolean {
  return (/([kKMGTmuµnpf]|meg)$/i.test(body) && !/e$/i.test(body)) || /^[-+]?\d+([TGMkKmuUnNpPfµμRr]|meg)\d+$/i.test(body);
}

/** A field's value in its base unit from the text typed in it, while it shows `mult` (its unit menu's multiplier, 1 for a
 *  field without a menu; `units` the menu, [label, multiplier]). A number written with one of the menu's units ("10mil",
 *  "1in", "1oz", "0.25mm", "4.7kΩ", "470Ω") is in that unit (`menu`: its multiplier, for the menu to show it). Text with its
 *  own prefix ("4.7k", "4k7") or with the base unit itself ("4.7 ohm", "50Hz") is the value in the base unit whatever the
 *  menu says; a plain number ("470") is in the menu's unit. `own`: the text set its own unit (the menu then follows).
 *  si is NaN for anything that is not a number.
 *  (Hunt HN2: "470Ω" typed in a field shown in kΩ was 470 kΩ, while "4.7kΩ" was typed the results showed 4.7 MΩ; HN7:
 *  "10mil" in a mil field was 0.01 mil, "1in" was 1 m, "1oz" was 1 mil.)
 *  A unit that is itself a prefix letter (m for metres) does not count as written out: "2m" stays 2 milli. */
/** A value a calculator can work with: 0, or between 1e-21 and 1e15 in size. Past that the formulas overflow (1e308 squared) and the
 *  drawings and the text fill with NaN and Infinity, so such text is refused like text that is not a number (the field keeps its value). */
export const usableValue = (x: number) => Number.isFinite(x) && (x === 0 || (Math.abs(x) <= 1e15 && Math.abs(x) >= 1e-21));
export function fieldValue(text: string, unit: string, units: [string, number][] | undefined, mult: number, parse: (s: string) => number): { si: number; own: boolean; menu?: number } {
  const b0 = String(text ?? '').trim().replace(/\s+/g, ''), b1 = b0.replace(/ohms?$/i, '');
  const hasMenu = !!units?.length;
  for (const [label, m] of [...(units ?? [])].sort((a, b) => b[0].length - a[0].length)) {
    const l = label.replace(/\s+/g, '');
    const num = l && b0.endsWith(l) ? b0.slice(0, -l.length) : '';
    if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(num)) { const v = Number(num) * m; return { si: usableValue(v) ? v : NaN, own: true, menu: m }; }
  }
  const body = unit && b1.endsWith(unit) ? b1.slice(0, -unit.length) : b1;
  const named = /[\d.]$/.test(body) && (b1 !== b0 || (body !== b1 && !/^([TGMkKmuUnNpPfµμ]|meg)$/.test(unit)));
  const own = hasMenu && (ownPrefix(body) || named);
  const x = parseFieldText(body, unit, parse);
  const si = own ? x : x * mult;
  return { si: usableValue(si) ? si : NaN, own };
}

/** An error figure with its sign and `d` decimals ("+0.37", "-0.06"). A value that rounds to zero is "+0.00", never "-0.00". */
export function signedFixed(v: number, d: number): string {
  const a = Math.abs(v).toFixed(d);
  return (v < 0 && Number(a) !== 0 ? '-' : '+') + a;
}
