// Active filter, Advanced view (the design mockup, section 2): unity-gain Sallen-Key and multiple-
// feedback sections, low and high pass, Butterworth, Bessel (normalised to −3 dB) and Chebyshev (any ripple, cutoff at
// the ripple edge or at −3 dB), orders 1 to 8. Prototype poles (Williams and Taylor; Bessel from the reverse Bessel
// polynomial), sections in rising Q, parts from standard series (capacitors first), the section equations of TI
// SLOA024 / SLOA049, the response of the rounded parts, with a real op-amp by nodal analysis (GBW, A0, open-loop Ro),
// the GBW each section needs, the step (RK4 on the sections), group delay, sensitivities, a Monte Carlo and the order
// each family needs for the stopband. Pure.
import { cx, db, mna, Gy, Cy, aol, TWO_PI, logspace, drawer, nearestS, upS, clamp, eng, pct, sgn, verdict, type C, type El, type Row } from '../analog-lib';
import type { FilterState } from './defaults';
export type { FilterState } from './defaults';
export { defaults } from './defaults';

/* ---------------------------------------------------------------- prototypes */
/** roots of c[0] + c[1] x + ... + c[n] x^n (Durand-Kerner) */
export function polyRoots(c: number[]): C[] {
  const n = c.length - 1, a = c.map(v => v / c[n]);
  let z: C[] = Array.from({ length: n }, (_, i) => { const r = Math.pow(0.4, i), th = 0.9 * i; return [r * Math.cos(th) + 0.1 * i, r * Math.sin(th) + 0.3] as C; });
  const ev = (x: C) => { let s: C = [1, 0]; for (let k = n - 1; k >= 0; k--) s = cx.add(cx.mul(s, x), [a[k], 0]); return s; };
  for (let it = 0; it < 800; it++) z = z.map((zi, i) => { let d: C = [1, 0]; z.forEach((zj, j) => { if (j !== i) d = cx.mul(d, cx.sub(zi, zj)); }); return cx.sub(zi, cx.div(ev(zi), d)); });
  return z;
}
const fact = (n: number) => { let f = 1; for (let i = 2; i <= n; i++) f *= i; return f; };
/** the normalised low-pass prototype poles (Butterworth at 1 rad/s, Chebyshev with the ripple edge at 1 rad/s, Bessel
 *  with the delay normalised to 1 s) */
export function protoPoles(apx: string, n: number, rip: number): C[] {
  const p: C[] = [];
  if (apx === 'butter') for (let k = 1; k <= n; k++) { const th = (2 * k - 1) * Math.PI / (2 * n); p.push([-Math.sin(th), Math.cos(th)]); }
  else if (apx === 'cheb') { const e = Math.sqrt(10 ** (rip / 10) - 1), a = Math.asinh(1 / e) / n; for (let k = 1; k <= n; k++) { const th = (2 * k - 1) * Math.PI / (2 * n); p.push([-Math.sinh(a) * Math.sin(th), Math.cosh(a) * Math.cos(th)]); } }
  else { const c: number[] = []; for (let k = 0; k <= n; k++) c.push(fact(2 * n - k) / (2 ** (n - k) * fact(k) * fact(n - k))); p.push(...polyRoots(c)); }
  return p;
}
export const protoH = (p: C[], w: number): C => p.reduce((h, q) => cx.mul(h, cx.div([-q[0], -q[1]], [-q[0], w - q[1]])), [1, 0] as C);
/** the poles with the cutoff where the calculator puts it: Bessel and a −3 dB Chebyshev scaled so −3 dB is at 1 rad/s */
export function normPoles(o: Pick<FilterState, 'apx' | 'ripple' | 'cnorm'>, n: number): C[] {
  let p = protoPoles(o.apx, n, o.ripple);
  if (o.apx === 'bessel' || (o.apx === 'cheb' && o.cnorm === '3db')) {
    let a = o.apx === 'cheb' ? 1 : 0.05, z = 20;
    for (let i = 0; i < 80; i++) { const m = Math.sqrt(a * z); if (cx.abs(protoH(p, m)) ** 2 > 0.5) a = m; else z = m; }
    const w3 = Math.sqrt(a * z); p = p.map(q => [q[0] / w3, q[1] / w3] as C);
  }
  return p;
}
export interface Sec { ord: 1 | 2; w: number; q: number }
/** the poles as sections (pole frequency w, Q), first order first, then rising Q */
export function sections(p: C[]): Sec[] {
  const s: Sec[] = [];
  for (const q of p) { const w = Math.hypot(q[0], q[1]); if (q[1] > 1e-7) s.push({ ord: 2, w, q: w / (2 * Math.abs(q[0])) }); else if (Math.abs(q[1]) <= 1e-7) s.push({ ord: 1, w: Math.abs(q[0]), q: 0.5 }); }
  return s.sort((a, b) => a.ord - b.ord || a.q - b.q);
}

/* ---------------------------------------------------------------- sections */
export type SType = 'sk-lp2' | 'mfb-lp2' | 'sk-hp2' | 'mfb-hp2' | 'sk-lp1' | 'sk-hp1' | 'mfb-lp1' | 'mfb-hp1';
export type Comps = Partial<Record<'R1' | 'R2' | 'R3' | 'C1' | 'C2' | 'C3', number>>;
export interface FQK { f0: number; q: number; k: number }
/** f0 (Hz), Q and gain K of a section from its parts, with an ideal op-amp (SLOA024 / SLOA049 section equations) */
export function stageFQK(type: SType, c: Comps): FQK {
  const { R1 = NaN, R2 = NaN, R3 = NaN, C1 = NaN, C2 = NaN, C3 = NaN } = c;
  switch (type) {
    case 'sk-lp2': { const p = R1 * R2 * C1 * C2; return { f0: 1 / (TWO_PI * Math.sqrt(p)), q: Math.sqrt(p) / (C2 * (R1 + R2)), k: 1 }; }
    case 'mfb-lp2': { const p = R2 * R3 * C1 * C2; return { f0: 1 / (TWO_PI * Math.sqrt(p)), q: Math.sqrt(p) / (C2 * (R2 + R3 + R2 * R3 / R1)), k: -R2 / R1 }; }
    case 'sk-hp2': { const p = R1 * R2 * C1 * C2; return { f0: 1 / (TWO_PI * Math.sqrt(p)), q: Math.sqrt(p) / (R1 * (C1 + C2)), k: 1 }; }
    case 'mfb-hp2': { const w0 = 1 / Math.sqrt(R1 * R2 * C2 * C3); return { f0: w0 / TWO_PI, q: R2 * C2 * C3 * w0 / (C1 + C2 + C3), k: -C1 / C3 }; }
    case 'sk-lp1': case 'sk-hp1': return { f0: 1 / (TWO_PI * R1 * C1), q: NaN, k: 1 };
    case 'mfb-lp1': return { f0: 1 / (TWO_PI * R2 * C1), q: NaN, k: -R2 / R1 };
    case 'mfb-hp1': return { f0: 1 / (TWO_PI * R1 * C1), q: NaN, k: -R2 / R1 };
  }
}
/** the ideal transfer of a section */
export function sectionH(type: SType, s: FQK, f: number): C {
  const x = f / s.f0, lp = type.includes('lp'), o2 = type.endsWith('2');
  if (o2) { const d: C = [1 - x * x, x / s.q]; return cx.div(lp ? [s.k, 0] : [-s.k * x * x, 0], d); }
  return cx.div(lp ? [s.k, 0] : [0, s.k * x], [1, x]);
}
/** the elements of a section with a real op-amp (open-loop gain A, open-loop output resistance ro): local node 1 is the
 *  input (node `nin` of the whole circuit), the section's other nodes are numbered from `base`. Returns the elements, the
 *  output node and the next free node. */
function stageEls(type: SType, c: Comps, f: number, A: C, ro: number, nin: number, base: number): { els: El[]; out: number; next: number } {
  const y = (r?: number) => Gy(r ?? NaN), cc = (C0?: number) => Cy(C0 ?? NaN, f), E: El[] = [];
  let N = 4;
  switch (type) {
    case 'sk-lp2': E.push(['Y', 1, 2, y(c.R1)], ['Y', 2, 3, y(c.R2)], ['Y', 2, 4, cc(c.C1)], ['Y', 3, 0, cc(c.C2)], ['E', 4, 0, 3, 4, A]); break;
    case 'mfb-lp2': E.push(['Y', 1, 2, y(c.R1)], ['Y', 2, 4, y(c.R2)], ['Y', 2, 3, y(c.R3)], ['Y', 2, 0, cc(c.C1)], ['Y', 3, 4, cc(c.C2)], ['E', 4, 0, 0, 3, A]); break;
    case 'sk-hp2': E.push(['Y', 1, 2, cc(c.C1)], ['Y', 2, 3, cc(c.C2)], ['Y', 2, 4, y(c.R1)], ['Y', 3, 0, y(c.R2)], ['E', 4, 0, 3, 4, A]); break;
    case 'mfb-hp2': E.push(['Y', 1, 2, cc(c.C1)], ['Y', 2, 4, cc(c.C3)], ['Y', 2, 0, y(c.R1)], ['Y', 2, 3, cc(c.C2)], ['Y', 3, 4, y(c.R2)], ['E', 4, 0, 0, 3, A]); break;
    case 'sk-lp1': N = 3; E.push(['Y', 1, 2, y(c.R1)], ['Y', 2, 0, cc(c.C1)], ['E', 3, 0, 2, 3, A]); break;
    case 'sk-hp1': N = 3; E.push(['Y', 1, 2, cc(c.C1)], ['Y', 2, 0, y(c.R1)], ['E', 3, 0, 2, 3, A]); break;
    case 'mfb-lp1': N = 3; E.push(['Y', 1, 2, y(c.R1)], ['Y', 2, 3, cx.add(y(c.R2), cc(c.C1))], ['E', 3, 0, 0, 2, A]); break;
    case 'mfb-hp1': E.push(['Y', 1, 2, cc(c.C1)], ['Y', 2, 3, y(c.R1)], ['Y', 3, 4, y(c.R2)], ['E', 4, 0, 0, 3, A]); break;
  }
  if (ro > 0) {
    // the op-amp drives its output pin through ro: the controlled source moves to a node of its own behind it
    const k = E.findIndex(x => x[0] === 'E'), e = E[k] as ['E', number, number, number, number, C];
    E[k] = ['E', N + 1, e[2], e[3], e[4], e[5]];
    E.push(['Y', N + 1, e[1], Gy(ro)]);
  }
  const used = ro > 0 ? N + 1 : N, m = (j: number) => (j === 0 ? 0 : j === 1 ? nin : base + j - 2);
  const els = E.map(e => (e[0] === 'Y' || e[0] === 'I' || e[0] === 'V' ? [e[0], m(e[1]), m(e[2]), e[3]] : [e[0], m(e[1]), m(e[2]), m(e[3]), m(e[4]), e[5]]) as El);
  return { els, out: m(N), next: base + used - 1 };
}
/** a section with a real op-amp driven by an ideal source, by nodal analysis: V(out) / V(in) */
export function stageNet(type: SType, c: Comps, f: number, A: C, ro = 0): C { return chainNet([{ type, comps: c }], f, A, ro); }
/** the whole chain with real op-amps by one nodal analysis: each section loads the one before it (its input current
 *  flows through that op-amp's ro), which a product of the section transfers leaves out. V(out) / V(in). */
export function chainNet(st: { type: SType; comps: Comps }[], f: number, A: C, ro = 0): C {
  const els: El[] = [['V', 1, 0, [1, 0]]];
  let nin = 1, base = 2;
  for (const s of st) { const x = stageEls(s.type, s.comps, f, A, ro, nin, base); els.push(...x.els); nin = x.out; base = x.next; }
  const v = mna(base - 1, els);
  return v ? v[nin] : [NaN, NaN];
}
/** the parts of one section: capacitors from their series first (fewer values exist), then the resistors */
export function designStage(type: SType, f0: number, q: number, k: number, o: FilterState): { exact: Comps; std: Comps } {
  const w0 = TWO_PI * f0, R0 = o.rlevel, cs = o.cser, rs = o.rser, c: Comps = {};
  if (type === 'sk-lp2') {
    const m = 4 * q * q * 1.1; c.C2 = nearestS(1 / (w0 * R0 * Math.sqrt(m)), cs); c.C1 = upS(4 * q * q * c.C2 * 1.02, cs);
    const Sx = 1 / (w0 * q * c.C2), Px = 1 / (w0 * w0 * c.C1 * c.C2), d = Math.sqrt(Math.max(Sx * Sx - 4 * Px, 0));
    c.R1 = (Sx + d) / 2; c.R2 = (Sx - d) / 2;
  } else if (type === 'mfb-lp2') {
    const K = Math.abs(k), m = 4 * q * q * (1 + K) * 1.1; c.C2 = nearestS(1 / (w0 * R0 * Math.sqrt(m)), cs); c.C1 = upS(4 * q * q * (1 + K) * c.C2 * 1.02, cs);
    const a = 1 / (q * w0), disc = Math.sqrt(Math.max(a * a - 4 * c.C2 * (1 + K) / (w0 * w0 * c.C1), 0));
    const opts = [(a + disc) / (2 * c.C2), (a - disc) / (2 * c.C2)].map(R2 => ({ R2, R1: R2 / K, R3: 1 / (w0 * w0 * R2 * c.C1! * c.C2!) }));
    const spread = (x: { R1: number; R2: number; R3: number }) => Math.max(x.R1, x.R2, x.R3) / Math.min(x.R1, x.R2, x.R3);
    Object.assign(c, spread(opts[0]) < spread(opts[1]) ? opts[0] : opts[1]);
  } else if (type === 'sk-hp2') {
    c.C1 = c.C2 = nearestS(1 / (w0 * R0), cs); c.R1 = 1 / (2 * q * w0 * c.C1); c.R2 = 2 * q / (w0 * c.C1);
  } else if (type === 'mfb-hp2') {
    const K = Math.abs(k); c.C1 = c.C2 = nearestS(1 / (w0 * R0), cs); c.C3 = nearestS(c.C1 / K, cs);
    c.R2 = q * (c.C1 + c.C2 + c.C3) / (w0 * c.C2 * c.C3); c.R1 = 1 / (w0 * w0 * c.R2 * c.C2 * c.C3);
  } else if (type === 'sk-lp1' || type === 'sk-hp1') { c.C1 = nearestS(1 / (w0 * R0), cs); c.R1 = 1 / (w0 * c.C1); }
  else if (type === 'mfb-lp1') { const K = Math.abs(k); c.C1 = nearestS(1 / (w0 * R0), cs); c.R2 = 1 / (w0 * c.C1); c.R1 = c.R2 / K; }
  else { const K = Math.abs(k); c.C1 = nearestS(1 / (w0 * R0), cs); c.R1 = 1 / (w0 * c.C1); c.R2 = K * c.R1; }
  const exact = { ...c }, std: Comps = {};
  for (const key of Object.keys(c) as (keyof Comps)[]) std[key] = key[0] === 'R' ? nearestS(c[key]!, rs) : c[key];
  return { exact, std };
}
export const STAGE_NAME: Record<SType, string> = { 'sk-lp2': 'Sallen-Key LP', 'mfb-lp2': 'MFB LP', 'sk-hp2': 'Sallen-Key HP', 'mfb-hp2': 'MFB HP', 'sk-lp1': 'RC + buffer', 'sk-hp1': 'CR + buffer', 'mfb-lp1': 'Inverting RC', 'mfb-hp1': 'Inverting CR' };
export const COMP_ORDER = ['R1', 'R2', 'R3', 'C1', 'C2', 'C3'] as const;

export interface Stage { i: number; type: SType; ord: 1 | 2; f0: number; q: number; k: number; comps: Comps; exact: Comps; act: FQK }
export interface FilterResult {
  o: FilterState; low: boolean; mfb: boolean; n: number; st: Stage[]; Kt: number; FG: number[]; gd: number[]; gc: number[]; gr: number[];
  f3c: number; f3d: number; f3r: number; aStop: number; aStopR: number; passMax: number; gbwNeed: number[]; cumPeak: number[]; gdel: [number, number][];
  step: [number, number][]; os: number; ts: number; sens: { key: string; sq: number; sf: number }[][]; FM: number[]; env: [number, number][]; f3s: number[];
  spread: { f0: [number, number]; q: [number, number] }[]; orders: { k: string; t: string; n: number | string; a: number; aNow: number }[]; srNeed: number; final: number;
  /** the response with the real op-amp, complex (V(out) / V(in), the gain signs included) */
  Hr: (f: number) => C;
  fA: number; fB: number;
}

export function flSolve(o: FilterState, light = false): FilterResult {
  const low = o.pass === 'low', mfb = o.topo === 'mfb', n = clamp(Math.round(o.n), 1, 8);
  const secs = sections(normPoles(o, n));
  let gainSet = false;
  const gainLeft = mfb ? Math.max(o.gain, 0.01) : 1, A0 = 10 ** (o.a0db / 20);
  const st: Stage[] = secs.map((s, i) => {
    const type = `${mfb ? 'mfb' : 'sk'}-${low ? 'lp' : 'hp'}${s.ord}` as SType;
    const f0 = low ? o.fc * s.w : o.fc / s.w;
    let k = 1;
    if (mfb && !gainSet && (s.ord === 2 || secs.length === 1)) { k = gainLeft; gainSet = true; }
    const d = designStage(type, f0, s.q, k, o), act = stageFQK(type, d.std);
    return { i, type, ord: s.ord, f0, q: s.q, k: mfb ? -k : 1, comps: d.std, exact: d.exact, act };
  });
  const Kt = st.reduce((a, s) => a * Math.abs(s.k), 1);
  const fA = low ? Math.min(o.fc, o.fstop) / 20 : Math.min(o.fc / 100, o.fstop / 20), fB = low ? Math.max(o.fc * 100, o.fstop * 20) : Math.max(o.fc, o.fstop) * 20, FG = logspace(fA, fB, light ? 80 : 190);
  const Hd = (f: number) => st.reduce((h, s) => cx.mul(h, sectionH(s.type, { f0: s.f0, q: s.q, k: s.k }, f)), [1, 0] as C);
  const Hc = (f: number) => st.reduce((h, s) => cx.mul(h, sectionH(s.type, s.act, f)), [1, 0] as C);
  const Hr = (f: number) => chainNet(st, f, aol(f, A0, o.gbw), o.ro);
  const ref = Kt, gd = FG.map(f => db(cx.abs(Hd(f)) / ref)), gc = FG.map(f => db(cx.abs(Hc(f)) / ref)), gr = FG.map(f => db(cx.abs(Hr(f)) / ref));
  // the -3 dB point (scan from the passband side, then bisection)
  const f3of = (H: (f: number) => C) => {
    const g = (f: number) => db(cx.abs(H(f)) / ref) + 3.0103, kk = low ? 1.01 : 1 / 1.01;
    let f = low ? o.fc / 4 : o.fc * 4, it = 0;
    while (it++ < 300 && g(f) > 0) f *= kk;
    let a = f / kk, z = f;
    for (let i = 0; i < 30; i++) { const m = Math.sqrt(a * z); if (g(m) > 0) a = m; else z = m; }
    return Math.sqrt(a * z);
  };
  const f3c = f3of(Hc), f3d = f3of(Hd), f3r = f3of(Hr);
  const aStop = -db(cx.abs(Hc(o.fstop)) / ref), aStopR = -db(cx.abs(Hr(o.fstop)) / ref);
  const passMax = Math.max(...FG.filter(f => (low ? f < o.fc : f > o.fc)).map(f => db(cx.abs(Hc(f)) / ref)));
  // GBW each section needs: the smallest that keeps it within 0.2 dB of its ideal response from f0/10 (f0/2 HP) to 2 f0
  const gbwNeed = st.map(s => {
    const band = logspace(s.f0 / (low ? 10 : 2), s.f0 * 2, light ? 12 : 24), ideal = band.map(f => cx.abs(sectionH(s.type, s.act, f)));
    const dev = (gbw: number) => Math.max(...band.map((f, j) => Math.abs(db(cx.abs(stageNet(s.type, s.comps, f, aol(f, A0, gbw), o.ro)) / ideal[j]))));
    let a = Math.log10(s.f0), z = Math.log10(s.f0) + 7;
    if (dev(10 ** z) > 0.2) return Infinity;
    for (let i = 0; i < (light ? 18 : 28); i++) { const c = (a + z) / 2; if (dev(10 ** c) <= 0.2) z = c; else a = c; }
    return 10 ** z;
  });
  // the peak gain at each section's output (clipping inside the chain)
  const FP = logspace(fA, fB, 120);
  const cumPeak = st.map((_, i) => Math.max(...FP.map(f => cx.abs(st.slice(0, i + 1).reduce((h, s) => cx.mul(h, sectionH(s.type, s.act, f)), [1, 0] as C)))));
  // group delay
  const GDF = logspace(fA, fB, 140);
  const gdel = GDF.map(f => { const a = Hc(f / 1.0005), b = Hc(f * 1.0005); return [f, -cx.arg(cx.div(b, a)) / (TWO_PI * f * (1.0005 - 1 / 1.0005))] as [number, number]; });
  // step response of the cascade (rounded parts, ideal op-amps), RK4
  const fmaxS = Math.max(...st.map(s => s.act.f0)), dt = 1 / (TWO_PI * fmaxS * 60), Tend = (low ? 3 + n * 0.9 : 3) / o.fc;
  const step: [number, number][] = [], nS = Math.min(Math.ceil(Tend / dt), 60000), h = Tend / nS;
  const deriv = (x: number[]) => {
    let u = 1, j = 0;
    const d = new Array(x.length).fill(0);
    for (const s of st) {
      const w = TWO_PI * s.act.f0;
      if (s.ord === 2) { const z = x[j], zp = x[j + 1]; d[j] = zp; d[j + 1] = w * w * (u - z) - w / s.act.q * zp; u = s.type.includes('lp') ? s.act.k * z : s.act.k * (u - z - zp / (w * s.act.q)); j += 2; }
      else { const z = x[j]; d[j] = w * (u - z); u = s.type.includes('lp') ? s.act.k * z : s.act.k * (u - z); j += 1; }
    }
    return { d, y: u };
  };
  let x: number[] = new Array(st.reduce((a, s) => a + s.ord, 0)).fill(0);
  for (let i = 0; i <= nS; i++) {
    const y = deriv(x).y;
    if (i % Math.max(1, Math.floor(nS / 500)) === 0) step.push([i * h, y]);
    const k1 = deriv(x).d, k2 = deriv(x.map((v, j) => v + h / 2 * k1[j])).d, k3 = deriv(x.map((v, j) => v + h / 2 * k2[j])).d, k4 = deriv(x.map((v, j) => v + h * k3[j])).d;
    x = x.map((v, j) => v + h / 6 * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
  }
  const final = low ? st.reduce((a, s) => a * s.act.k, 1) : 0;
  let os = NaN, ts = NaN;
  if (low) { const mx = Math.max(...step.map(p => p[1] * Math.sign(final))); os = Math.max(0, mx / Math.abs(final) - 1); ts = 0; for (let i = step.length - 1; i >= 0; i--) if (Math.abs(step[i][1] - final) > 0.01 * Math.abs(final)) { ts = step[i][0]; break; } }
  else { const kp = st.reduce((a, s) => a * s.act.k, 1); os = Math.max(0, -Math.min(...step.map(p => p[1] * Math.sign(kp)))) / Math.abs(kp); ts = 0; for (let i = step.length - 1; i >= 0; i--) if (Math.abs(step[i][1]) > 0.01 * Kt) { ts = step[i][0]; break; } }
  // sensitivities S(Q, x) and S(f0, x) of each section, numerically
  const sens = st.map(s => { const out: { key: string; sq: number; sf: number }[] = []; for (const key of COMP_ORDER.filter(k => k in s.comps)) { const c2 = { ...s.comps, [key]: s.comps[key]! * 1.001 }, a = stageFQK(s.type, c2); out.push({ key, sq: s.ord === 2 ? (a.q / s.act.q - 1) / 0.001 : 0, sf: (a.f0 / s.act.f0 - 1) / 0.001 }); } return out; });
  // Monte Carlo: every R and C drawn within its tolerance
  const drR = drawer(o.dist, 11), drC = drawer(o.dist, 23), FM = logspace(fA, fB, 70), env: [number, number][] = FM.map(() => [Infinity, -Infinity]), f3s: number[] = [];
  const spread = st.map(() => ({ f0: [Infinity, -Infinity] as [number, number], q: [Infinity, -Infinity] as [number, number] }));
  for (let it = 0; it < (light ? 40 : 160); it++) {
    const acts = st.map((s, j) => {
      const c2: Comps = {};
      for (const key of Object.keys(s.comps) as (keyof Comps)[]) c2[key] = s.comps[key]! * (1 + (key[0] === 'R' ? o.rtol * drR() : o.ctol * drC()) / 100);
      const a = stageFQK(s.type, c2), sp = spread[j];
      sp.f0 = [Math.min(sp.f0[0], a.f0 / s.act.f0 - 1), Math.max(sp.f0[1], a.f0 / s.act.f0 - 1)];
      if (s.ord === 2) sp.q = [Math.min(sp.q[0], a.q / s.act.q - 1), Math.max(sp.q[1], a.q / s.act.q - 1)];
      return a;
    });
    const Hm = (f: number) => cx.abs(st.reduce((hh, s, j) => cx.mul(hh, sectionH(s.type, acts[j], f)), [1, 0] as C)) / ref;
    FM.forEach((f, j) => { const v = db(Hm(f)); env[j] = [Math.min(env[j][0], v), Math.max(env[j][1], v)]; });
    f3s.push(f3of(f => [Hm(f) * ref, 0]) / f3c - 1);
  }
  // order needed for the stopband, each response family
  const ws = low ? o.fstop / o.fc : o.fc / o.fstop;
  const orderFor = (apx: string) => { for (let k = 1; k <= 10; k++) { const p = normPoles({ ...o, apx: apx as any }, k), a = -db(cx.abs(protoH(p, ws))); if (a >= o.astop) return { n: k as number | string, a }; } return { n: '> 10' as number | string, a: NaN }; };
  const orders = ([['butter', 'Butterworth'], ['bessel', 'Bessel'], ['cheb', `Chebyshev ${o.ripple} dB`]] as [string, string][]).map(([k, t]) => ({ k, t, ...orderFor(k), aNow: -db(cx.abs(protoH(normPoles({ ...o, apx: k as any }, n), ws))) }));
  const srNeed = TWO_PI * Math.max(o.fc, ...st.map(s => s.act.f0)) * o.vpk * Math.max(...cumPeak);
  return { o, low, mfb, n, st, Kt, FG, gd, gc, gr, f3c, f3d, f3r, aStop, aStopR, passMax, gbwNeed, cumPeak, gdel, step, os, ts, sens, FM, env, f3s, spread, orders, srNeed, final, Hr, fA, fB };
}

export const f3spread = (r: FilterResult) => Math.max(...r.f3s.map(Math.abs));
export const stK = (r: FilterResult, i: number) => r.st.slice(0, i + 1).reduce((a, s) => a * s.act.k, 1);
export function flChecks(r: FilterResult): Row[] {
  const o = r.o, gmax = Math.max(...r.gbwNeed);
  const allR = r.st.flatMap(s => Object.entries(s.comps).filter(([k]) => k[0] === 'R').map(e => e[1]!)), allC = r.st.flatMap(s => Object.entries(s.comps).filter(([k]) => k[0] === 'C').map(e => e[1]!));
  const qmax = Math.max(0, ...r.st.filter(s => s.ord === 2).map(s => s.q)), f3sp = f3spread(r), pk = db(Math.max(...r.cumPeak) / r.Kt);
  return [
    { label: 'Stopband at ' + eng(o.fstop, 'Hz'), value: `${r.aStop.toFixed(1)} dB`, limit: `need ${o.astop} dB`, st: verdict(r.aStop / o.astop, 1, 0.9), margin: r.aStop >= o.astop ? 'met' : `order ${r.orders.find(x => x.k === o.apx)!.n} needed` },
    { label: '−3 dB, standard parts', value: eng(r.f3c, 'Hz'), limit: `design ${eng(r.f3d, 'Hz')}`, st: Math.abs(r.f3c / r.f3d - 1) < 0.02 ? 'ok' : Math.abs(r.f3c / r.f3d - 1) < 0.05 ? 'warn' : 'bad', margin: sgn((r.f3c / r.f3d - 1) * 100, 1, ' %') },
    { label: 'Op-amp GBW, worst section', value: eng(o.gbw, 'Hz'), limit: `needs ${eng(gmax, 'Hz')}`, st: verdict(o.gbw / gmax, 1, 0.5), margin: `${(o.gbw / gmax).toFixed(1)}×` },
    { label: '−3 dB, real op-amp', value: eng(r.f3r, 'Hz'), limit: 'nodal, real GBW', st: Math.abs(r.f3r / r.f3c - 1) < 0.02 ? 'ok' : Math.abs(r.f3r / r.f3c - 1) < 0.05 ? 'warn' : 'bad', margin: sgn((r.f3r / r.f3c - 1) * 100, 1, ' %') },
    { label: 'Slew rate', value: eng(o.sr, 'V/s'), limit: `needs ${eng(r.srNeed, 'V/s')}`, st: verdict(o.sr / r.srNeed, 1.5, 1), margin: `${(o.sr / r.srNeed).toFixed(1)}×` },
    { label: 'Internal peak', value: `${Math.max(0, pk).toFixed(1)} dB`, limit: 'above the passband', st: pk < 3 ? 'ok' : pk < 6 ? 'warn' : 'bad', margin: `${eng(o.vpk * Math.max(...r.cumPeak), 'V')} peak` },
    { label: 'Resistor range', value: `${eng(Math.min(...allR), 'Ω')} … ${eng(Math.max(...allR), 'Ω')}`, limit: '1 kΩ to 1 MΩ', st: Math.min(...allR) >= 1e3 && Math.max(...allR) <= 1e6 ? 'ok' : 'warn', margin: Math.min(...allR) < 1e3 ? 'loads the op-amp' : Math.max(...allR) > 1e6 ? 'noise, bias' : 'OK' },
    { label: 'Capacitor range', value: `${eng(Math.min(...allC), 'F')} … ${eng(Math.max(...allC), 'F')}`, limit: 'C0G up to ~100 nF', st: Math.max(...allC) <= 100e-9 && Math.min(...allC) >= 100e-12 ? 'ok' : 'warn', margin: Math.max(...allC) > 100e-9 ? 'film needed' : Math.min(...allC) < 100e-12 ? 'board C matters' : 'OK' },
    { label: '−3 dB spread', value: `±${(f3sp * 100).toFixed(1)} %`, limit: `R ${o.rtol} %, C ${o.ctol} %`, st: f3sp < 0.03 ? 'ok' : f3sp < 0.08 ? 'warn' : 'bad', margin: `${r.f3s.length} runs` },
    { label: 'Highest section Q', value: qmax.toFixed(2), limit: 'sensitivity rises with Q', st: qmax < 3 ? 'ok' : qmax < 8 ? 'warn' : 'bad', margin: qmax < 3 ? 'OK' : 'tight parts' },
  ];
}
export function flWarnings(r: FilterResult): string[] {
  const o = r.o, w: string[] = [], gmax = Math.max(...r.gbwNeed), pk = db(Math.max(...r.cumPeak) / r.Kt);
  if (r.aStop < o.astop) { const need = r.orders.find(x => x.k === o.apx)!; w.push(`${r.aStop.toFixed(1)} dB at ${eng(o.fstop, 'Hz')}, ${o.astop} dB required. Order needed: ${[need, ...r.orders.filter(x => x.k !== o.apx)].map(x => `${x.t} ${x.n}`).join(', ')}.`); }
  if (o.gbw < gmax) { const i = r.gbwNeed.indexOf(gmax); w.push(`Section ${i + 1} (f0 ${eng(r.st[i].f0, 'Hz')}${r.st[i].ord === 2 ? `, Q ${r.st[i].q.toFixed(2)}` : ''}) needs GBW ≥ ${eng(gmax, 'Hz')} to stay within 0.2 dB. With ${eng(o.gbw, 'Hz')} its response shifts. Use a faster op-amp.`); }
  if (o.topo === 'sk' && !r.low && o.gbw / o.fc < 100) w.push(`Above about ${eng(o.gbw / 2, 'Hz')} the op-amp roll-off cuts the high pass. The response is a band pass.`);
  if (o.topo === 'sk' && o.gain !== 1) w.push('Sallen-Key sections are unity gain (lowest sensitivity). For gain, add a stage or use MFB.');
  if (o.apx === 'cheb' && r.n % 2 === 0) w.push(`Even-order Chebyshev with unity DC gain: the passband rises to +${o.ripple} dB.`);
  if (pk > 3) w.push(`A section output peaks ${pk.toFixed(1)} dB above the passband. A ${eng(o.vpk, 'V')} input reaches ${eng(o.vpk * Math.max(...r.cumPeak), 'V')} inside the chain. Check it against the op-amp swing.`);
  return w;
}
/** the passband reference of the placed AC check (fc/100 low pass, fc·100 high pass) and the gains there, at the −3 dB
 *  point and at the stopband frequency, all with the real op-amp (dB of V(OUT) for a 1 V source) */
export function flVerifyPoints(r: FilterResult) {
  const fRef = r.low ? r.o.fc / 100 : r.o.fc * 100, g = (f: number) => db(cx.abs(r.Hr(f)));
  return { fRef, gRef: g(fRef), f3: r.f3r, g3: g(r.f3r), fStop: r.o.fstop, gStop: g(r.o.fstop) };
}
export { pct };
