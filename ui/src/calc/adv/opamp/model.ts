// Op-amp gain stage, Advanced view (the design mockup, section 1): inverting, non-inverting and
// difference stages with resistor pairs for a target gain, checked as a whole circuit. The closed loop, the loop gain
// and the noise transfers come from a nodal analysis of the stage (op-amp with two poles: dominant at GBW/A0, second at
// GBW tan(PM), the engine's `pm` key; open-loop Ro, Cin, Cf, Riso, RL, CL); swing and input range against the rails
// (AoE ch. 4), slew and full-power bandwidth, phase margin with the load and the isolation resistor (TI SBOA418 start
// value, bisection on the circuit), the DC error budget worst case over temperature (ADI MT-037 / MT-038, MT-068 for the
// difference stage), noise (MT-049 / MT-050: each source through its own transfer, integrated), a large and small step
// (backward Euler with slew and swing limits), and a Monte Carlo of the gain. Pure.
import { cx, db, mna, Gy, Cy, aol, TWO_PI, KT4, logspace, crossDown, drawer, serVals, aroundS, nearestS, par, clamp, eng, pct, sgn, verdict, type C, type El, type Row } from '../analog-lib';
import type { OpampState } from './defaults';
export type { OpampState } from './defaults';
export { defaults } from './defaults';

export interface Pair { r1: number; rf: number; g: number; err: number }
/** resistor pairs from the series for the target gain, Rf near `rfAbout`; best |error| first, then Rf nearest */
export function oaPairs(o: OpampState): Pair[] {
  const m = o.mode, out: Pair[] = [], seen = new Set<string>(), want = o.gain;
  if (m === 'noninv' && !(want > 1)) return [];
  if (!(want > 0)) return [];
  for (const rf of serVals(o.series, o.rfAbout / 3.2, o.rfAbout * 3.2)) {
    const r1x = m === 'noninv' ? rf / (want - 1) : rf / want - o.rs;
    if (!(r1x > 0)) continue;
    for (const r1 of aroundS(r1x, o.series)) {
      const k = r1 + '/' + rf;
      if (seen.has(k)) continue;
      seen.add(k);
      const g = m === 'noninv' ? 1 + rf / r1 : rf / (r1 + o.rs);
      out.push({ r1, rf, g, err: g / want - 1 });
    }
  }
  out.sort((a, b) => (Math.abs(Math.abs(a.err) - Math.abs(b.err)) > 1e-9 ? Math.abs(a.err) - Math.abs(b.err) : Math.abs(Math.log(a.rf / o.rfAbout)) - Math.abs(Math.log(b.rf / o.rfAbout))));
  return out.slice(0, 6);
}

export interface Res { r1: number; rf: number; r1e: number }
export type NetMode = 'cl' | 'loop' | 'en' | 'iN' | 'iF' | 'iP';
/** The stage as a netlist. Nodes: 1 source, 2 + input, 3 − input, 4 op-amp internal source, 5 output pin, 6 load,
 *  7 the far side of the + input resistance (a 0 V source between 7 and 2 carries the en test source).
 *  'cl' gain from the source, 'loop' loop gain T, 'en' gain from a source in series with the + input,
 *  'iN' / 'iF' / 'iP' transimpedance of a current into the − input / across Rf / into the + input. */
export function oaNet(o: OpampState, R: Res, f: number, mode: NetMode, A0: number, ov: { cl?: number; riso?: number } = {}): C {
  const m = o.mode, cl = ov.cl ?? o.cl, riso = ov.riso ?? o.riso, els: El[] = [];
  els.push(['V', 1, 0, mode === 'cl' ? [1, 0] : [0, 0]]);
  if (m === 'noninv') els.push(['Y', 1, 7, Gy(Math.max(o.rs, 1e-3))], ['Y', 3, 0, Gy(R.r1)]);
  else if (m === 'inv') els.push(['Y', 1, 3, Gy(R.r1e)], ['Y', 7, 0, Gy(Math.max(o.rcomp, 1e-3))]);
  else els.push(['Y', 1, 7, Gy(R.r1e)], ['Y', 7, 0, Gy(R.rf)], ['Y', 3, 0, Gy(R.r1e)]);
  els.push(['V', 2, 7, mode === 'en' ? [1, 0] : [0, 0]]);
  els.push(['Y', 3, 5, cx.add(Gy(R.rf), Cy(o.cf, f))]);
  if (o.cin > 0) els.push(['Y', 2, 0, Cy(o.cin, f)], ['Y', 3, 0, Cy(o.cin, f)]);
  els.push(['Y', 4, 5, Gy(Math.max(o.ro, 1e-3))], ['Y', 5, 6, Gy(Math.max(riso, 1e-3))], ['Y', 6, 0, cx.add(Gy(o.rl), Cy(cl, f))]);
  const A = aol(f, A0, o.gbw, o.pm);
  if (mode === 'loop') els.push(['V', 4, 0, [1, 0]]); else els.push(['E', 4, 0, 2, 3, A]);
  if (mode === 'iN') els.push(['I', 3, 0, [1, 0]]);
  if (mode === 'iF') els.push(['I', 3, 5, [1, 0]]);
  if (mode === 'iP') els.push(['I', 2, 0, [1, 0]]);
  const v = mna(7, els);
  if (!v) return [NaN, NaN];
  return mode === 'loop' ? cx.mul(A, cx.sub(v[3], v[2])) : v[6];
}
/** the crossover and the phase margin of the loop gain (n points from 10 Hz to 30 GBW) */
export function loopPM(o: OpampState, R: Res, A0: number, ov: { cl?: number; riso?: number } = {}, n = 170): { fc: number; pm: number } {
  const F0 = logspace(10, o.gbw * 30, n);
  let prev: { f: number; m: number } | null = null;
  for (const f of F0) {
    const m = cx.abs(oaNet(o, R, f, 'loop', A0, ov));
    if (prev && prev.m >= 1 && m < 1) {
      const fc = prev.f * Math.pow(f / prev.f, Math.log(prev.m) / Math.log(prev.m / m));
      let ph = cx.arg(oaNet(o, R, fc, 'loop', A0, ov)) * 180 / Math.PI;
      if (ph > 0) ph -= 360;
      return { fc, pm: 180 + ph };
    }
    prev = { f, m };
  }
  return { fc: NaN, pm: NaN };
}
/** large- and small-signal step: the same circuit in time, backward Euler; the op-amp's two poles are nodes 8 and 9,
 *  the slew rate limits how fast node 8 moves and the output swing limits where node 9 goes */
export function oaStep(o: OpampState, R: Res, A0: number, amp: number, vodc: number, vlo: number, vhi: number, Tend: number): [number, number][] {
  const m = o.mode, wp1 = TWO_PI * o.gbw / A0, wp2 = TWO_PI * o.gbw * (o.pm < 89.5 ? Math.tan(o.pm * Math.PI / 180) : 100);
  const base = (vs: number): El[] => {
    const e: El[] = [['V', 1, 0, [vs, 0]]];
    if (m === 'noninv') e.push(['Y', 1, 7, Gy(Math.max(o.rs, 1e-3))], ['Y', 3, 0, Gy(R.r1)]);
    else if (m === 'inv') e.push(['Y', 1, 3, Gy(R.r1e)], ['Y', 7, 0, Gy(Math.max(o.rcomp, 1e-3))]);
    else e.push(['Y', 1, 7, Gy(R.r1e)], ['Y', 7, 0, Gy(R.rf)], ['Y', 3, 0, Gy(R.r1e)]);
    e.push(['V', 2, 7, [0, 0]], ['Y', 3, 5, Gy(R.rf)], ['Y', 4, 5, Gy(Math.max(o.ro, 1e-3))], ['Y', 5, 6, Gy(Math.max(o.riso, 1e-3))], ['Y', 6, 0, Gy(o.rl)], ['E', 4, 0, 9, 0, [1, 0]]);
    return e;
  };
  const caps: [number, number, number][] = [];
  if (o.cin > 0) caps.push([2, 0, o.cin], [3, 0, o.cin]);
  if (o.cf > 0) caps.push([3, 5, o.cf]);
  if (o.cl > 0) caps.push([6, 0, o.cl]);
  const lo = vlo - vodc, hi = vhi - vodc;
  const dc = mna(9, base(-amp).concat([['Y', 8, 0, [wp1, 0]], ['G', 8, 0, 2, 3, wp1 * A0], ['Y', 9, 0, [wp2, 0]], ['G', 9, 0, 8, 0, wp2]]));
  if (!dc) return [];
  let y1 = clamp(dc[8][0], lo - 1, hi + 1), y2 = clamp(dc[9][0], lo, hi);
  const vc = caps.map(([a, q]) => dc[a][0] - dc[q][0]);
  const n = 2400, dt = Tend / n, n0 = Math.round(n * 0.06), out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = (i - n0) * dt, vs = t < 0 ? -amp : amp, els = base(vs);
    caps.forEach(([a, q, Cc], j) => { const G = Cc / dt; els.push(['Y', a, q, [G, 0]], ['I', a, q, [G * vc[j], 0]]); });
    const n8: El[] = [['Y', 8, 0, [1 / dt + wp1, 0]], ['I', 8, 0, [y1 / dt, 0]], ['G', 8, 0, 2, 3, wp1 * A0]], n9: El[] = [['Y', 9, 0, [1 / dt + wp2, 0]], ['I', 9, 0, [y2 / dt, 0]], ['G', 9, 0, 8, 0, wp2]];
    let v = mna(9, els.concat(n8, n9));
    if (!v) break;
    const l1 = clamp(y1 + clamp(v[8][0] - y1, -o.sr * dt, o.sr * dt), lo - 0.3, hi + 0.3);
    let fix8: El[] | null = null;
    if (Math.abs(l1 - v[8][0]) > 1e-12) { fix8 = [['V', 8, 0, [l1, 0]]]; v = mna(9, els.concat(fix8, n9)); if (!v) break; }
    if (v[9][0] > hi || v[9][0] < lo) { v = mna(9, els.concat(fix8 || n8, [['V', 9, 0, [clamp(v[9][0], lo, hi), 0]]])); if (!v) break; }
    y1 = v[8][0]; y2 = v[9][0];
    caps.forEach(([a, q], j) => { vc[j] = v![a][0] - v![q][0]; });
    out.push([t, vodc + v[6][0]]);
  }
  return out;
}
export function stepStats(pts: [number, number][]) {
  if (!pts.length) return { os: NaN, ts: NaN, v0: NaN, vf: NaN };
  const v0 = pts[0][1], vf = pts[pts.length - 1][1], d = vf - v0, s = Math.sign(d) || 1;
  const os = Math.max(...pts.map(p => s * (p[1] - vf))) / Math.abs(d);
  let ts = 0;
  for (let i = pts.length - 1; i >= 0; i--) if (Math.abs(pts[i][1] - vf) > 0.01 * Math.abs(d)) { ts = pts[i][0]; break; }
  return { os: Math.max(os, 0), ts, v0, vf };
}

export const NOISE_KEYS = ['en', 'inn', 'inp', 'r1', 'rf', 'rp'] as const;
export type NoiseKey = typeof NOISE_KEYS[number];
export type NoiseDens = Record<NoiseKey, number>;
export type Budget = [string, number, 'off' | 'gain'][];

/** the level of work: 'full' (the view), 'light' (no step, no Riso search, fewer points: the picker's ranked rows),
 *  'quick' (closed forms only: the picker's first pass over the whole library) */
export type Level = 'full' | 'light' | 'quick';
export interface OpampResult {
  o: OpampState; m: OpampState['mode']; A0: number; R: Res; r1: number; rf: number; r1e: number; ng: number; g: number; ga: number; gerr: number; voPk: number; vodc: number;
  vhi: number; vlo: number; headHi: number; headLo: number; cm0: number; cm1: number; icm0: number; icm1: number; cmHead: number; srNeed: number; fpbw: number; ampAtFmax: number;
  FB: number[]; H: C[]; h0: number; f3: number; peak: number; atFmax: number; T: C[]; lp: { fc: number; pm: number }; lp0: { fc: number; pm: number }; riso0: number; risoNeed: number; pmTarget: number;
  tot: NoiseDens; vn: number; FP: number[]; NP: NoiseDens[]; fH: number; snr: number; budget: Budget; errWorst: number; errRss: number; offWorst: number; gains: number[]; gw: number; ipk: number;
  stepL: [number, number][]; stepS: [number, number][]; Tend: number; stL: ReturnType<typeof stepStats>; stS: ReturnType<typeof stepStats>; pairs: Pair[]; rn: number; rp: number; dT: number; ibT: number; level: Level;
}

export function oaSolve(o: OpampState, level: Level = 'full'): OpampResult {
  const light = level !== 'full', quick = level === 'quick', m = o.mode, A0 = 10 ** (o.a0db / 20);
  let pairs: Pair[] = [], r1 = o.r1, rf = o.rf;
  if (o.rsrc === 'target') { pairs = oaPairs(o); if (pairs.length) { r1 = pairs[0].r1; rf = pairs[0].rf; } }
  const r1e = m === 'noninv' ? r1 : r1 + o.rs, R: Res = { r1, rf, r1e };
  const ng = 1 + rf / r1e, g = m === 'noninv' ? ng : m === 'inv' ? -rf / r1e : rf / r1e, ga = Math.abs(g);
  const gerr = ga / o.gain - 1, voPk = ga * o.vinPk;
  const vodc = m === 'noninv' ? o.vdc * ng : m === 'inv' ? o.vref * ng - rf / r1e * o.vdc : o.vref;
  const vhi = o.vp - o.swHi, vlo = o.vn + o.swLo, headHi = vhi - (vodc + voPk), headLo = vodc - voPk - vlo;
  let cm0: number, cm1: number;
  if (m === 'noninv') { cm0 = o.vdc - o.vinPk; cm1 = o.vdc + o.vinPk; }
  else if (m === 'inv') { cm0 = cm1 = o.vref; }
  else { const a = rf / (r1e + rf), c = o.vdc * a + o.vref * (1 - a); cm0 = c - o.vinPk / 2 * a; cm1 = c + o.vinPk / 2 * a; }
  const icm0 = o.vn + o.icmLo, icm1 = o.vp - o.icmHi, cmHead = Math.min(cm0 - icm0, icm1 - cm1);
  const srNeed = TWO_PI * o.fmax * voPk, fpbw = o.sr / (TWO_PI * voPk), ampAtFmax = o.sr / (TWO_PI * o.fmax);
  // closed loop and loop gain, from the netlist
  const FB = quick ? [] : logspace(10, Math.max(o.gbw * 5, o.fmax * 20), level === 'full' ? 190 : 50);
  const H = FB.map(f => oaNet(o, R, f, 'cl', A0)), Hm = H.map(cx.abs), h0 = quick ? ga : cx.abs(oaNet(o, R, 1, 'cl', A0));
  const f3 = quick ? o.gbw / ng : crossDown(FB, Hm, h0 / Math.SQRT2), peak = quick ? 1 : Math.max(...Hm) / h0;
  const atFmax = quick ? 1 / Math.hypot(1, o.fmax * ng / o.gbw) : cx.abs(oaNet(o, R, o.fmax, 'cl', A0)) / h0;
  const T = level === 'full' ? FB.map(f => oaNet(o, R, f, 'loop', A0)) : [];
  const lp = quick ? { fc: NaN, pm: NaN } : loopPM(o, R, A0, {}, level === 'full' ? 170 : 70), lp0 = level === 'full' ? loopPM(o, R, A0, { cl: 0 }) : { fc: NaN, pm: NaN };
  // isolation resistor: TI SBOA418 start value, and the value found for 60 degrees (or 3 degrees under the unloaded margin)
  const riso0 = o.cl > 0 ? (Math.sqrt(1 + 8 * Math.PI * o.ro * o.cl * o.gbw) - 1) / (4 * Math.PI * o.cl * o.gbw) : 0;
  const pmTarget = Math.min(60, (isFinite(lp0.pm) ? lp0.pm : 90) - 3);
  let risoNeed = 0;
  if (!light && o.cl > 0 && !(lp.pm >= pmTarget)) {
    let a = Math.log(0.01), z = Math.log(1e4);
    if (loopPM(o, R, A0, { riso: 1e4 }).pm >= pmTarget) { for (let i = 0; i < 22; i++) { const c = (a + z) / 2; if (loopPM(o, R, A0, { riso: Math.exp(c) }).pm >= pmTarget) z = c; else a = c; } risoNeed = Math.exp(z); }
    else risoNeed = NaN;
  }
  // noise: each source through its own transfer of the network
  const gp = m === 'noninv' ? 1 / Math.max(o.rs, 1e-3) : m === 'inv' ? 1 / Math.max(o.rcomp, 1e-3) : 1 / r1e + 1 / rf;
  const nd = (f: number): NoiseDens => {
    const he = cx.abs(oaNet(o, R, f, 'en', A0)), zn = cx.abs(oaNet(o, R, f, 'iN', A0)), zf = cx.abs(oaNet(o, R, f, 'iF', A0)), zp = cx.abs(oaNet(o, R, f, 'iP', A0));
    return { en: o.en ** 2 * (1 + o.fce / f) * he * he, inn: o.inn ** 2 * zn * zn, inp: o.inn ** 2 * zp * zp, r1: KT4 / r1e * zn * zn, rf: KT4 / rf * zf * zf, rp: KT4 * gp * zp * zp };
  };
  const fH = o.band === 'signal' ? o.fmax : 50 * (isFinite(f3) ? f3 : o.gbw);
  const tot = { en: 0, inn: 0, inp: 0, r1: 0, rf: 0, rp: 0 } as NoiseDens;
  let vn = NaN;
  if (!quick) {
    const FN = logspace(Math.max(o.fL, 1e-3), Math.max(fH, o.fL * 1.01), level === 'full' ? 160 : 24), NS = FN.map(nd);
    for (const k of NOISE_KEYS) { let s = 0; for (let i = 1; i < FN.length; i++) s += (NS[i][k] + NS[i - 1][k]) / 2 * (FN[i] - FN[i - 1]); tot[k] = Math.sqrt(s); }
    vn = Math.sqrt(NOISE_KEYS.reduce((a, k) => a + tot[k] ** 2, 0));
  }
  const FP = light ? [] : logspace(Math.max(o.fL, 0.1), Math.max(o.gbw * 3, o.fmax * 10), 90), NP = FP.map(nd);
  const snr = db(voPk / Math.SQRT2 / vn);
  // DC error budget at the output, worst case over the temperature range
  const dT = Math.max(o.tmax - 25, 25 - o.tmin), hot = o.intype === 'cmos' ? 2 ** (Math.max(o.tmax - 25, 0) / 10) : 1;
  const ibT = o.ibHot > 0 ? o.ibHot : o.ib * hot, iosT = o.ios * (o.ibHot > 0 ? Math.max(1, o.ibHot / Math.max(o.ib, 1e-15)) : hot), rn = par(r1e, rf), rp = m === 'noninv' ? o.rs : m === 'inv' ? o.rcomp : par(r1e, rf);
  const t = o.rtol / 100, gfac = m === 'noninv' ? (rf / r1e) / ng : 1, trk = (o.trk === 'discrete' ? 2 * o.tcr : o.trkppm) * 1e-6 * dT;
  const budget: Budget = [
    ['Offset voltage', o.vos * ng, 'off'], ['Offset drift', o.tcvos * dT * ng, 'off'],
    ['Bias current', (Math.abs(ibT * (rp - rn)) + iosT / 2 * (rp + rn)) * ng, 'off'],
    ['Supply change (PSRR)', o.dvs * 10 ** (-o.psrr / 20) * ng, 'off'],
    ['Common mode (CMRR)', (m === 'noninv' ? o.vinPk : m === 'diff' ? Math.abs(o.vdc) : 0) * 10 ** (-o.cmrr / 20) * ng, 'off'],
    ...(m === 'diff' ? [['Resistor mismatch, common mode', Math.abs(o.vdc) * 4 * t * ga / (1 + ga), 'off']] as Budget : []),
    ['Resistor tolerance', voPk * 2 * t * gfac, 'gain'], ['Resistor tempco', voPk * trk * gfac, 'gain'],
    ['Open-loop gain', voPk * ng / A0, 'gain'], ...(o.riso > 0 ? [['Riso into the load', voPk * o.riso / (o.rl + o.riso), 'gain']] as Budget : []),
  ];
  const errWorst = budget.reduce((a, b) => a + b[1], 0), errRss = Math.sqrt(budget.reduce((a, b) => a + b[1] ** 2, 0));
  const offWorst = budget.filter(b => b[2] === 'off').reduce((a, b) => a + b[1], 0);
  // gain spread with the resistor tolerance (Monte Carlo), and its worst case
  const dr = drawer(o.dist, 7), gains: number[] = [];
  for (let i = 0; i < (light ? 0 : 3000); i++) { const a = r1 * (1 + t * dr()), b = rf * (1 + t * dr()), ae = m === 'noninv' ? a : a + o.rs; gains.push(((m === 'noninv' ? 1 + b / ae : b / ae) / ga - 1) * 100); }
  const gw = 2 * t * gfac * 100;
  // output current: load, feedback network and the load capacitor at fmax
  const ipk = voPk / (o.rl + o.riso) + voPk / (m === 'noninv' ? rf + r1 : rf) + TWO_PI * o.fmax * o.cl * voPk;
  // step responses (large: the full input swing; small: 1 % of it, scaled to the same height)
  const Tend = stepTend(o, ng, voPk, lp.fc);
  const stepL = light ? [] : oaStep(o, R, A0, o.vinPk, vodc, vlo, vhi, Tend), stepS = light ? [] : oaStep(o, R, A0, o.vinPk * 0.01, vodc, -1e9, 1e9, Tend);
  const stL = stepStats(stepL), stS = stepStats(stepS);
  return { o, m, A0, R, r1, rf, r1e, ng, g, ga, gerr, voPk, vodc, vhi, vlo, headHi, headLo, cm0, cm1, icm0, icm1, cmHead, srNeed, fpbw, ampAtFmax,
    FB, H, h0, f3, peak, atFmax, T, lp, lp0, riso0, risoNeed, pmTarget, tot, vn, FP, NP, fH, snr, budget, errWorst, errRss, offWorst, gains, gw, ipk,
    stepL, stepS, Tend, stL, stS, pairs, rn, rp, dT, ibT, level };
}

export const NOISE_COL: Record<NoiseKey, string> = { en: '#FF6B00', inn: '#FFE14D', inp: '#A783E3', r1: '#3B82F6', rf: '#22C55E', rp: '#888' };
export function noiseNames(r: OpampResult): Record<NoiseKey, string> {
  const m = r.m;
  return { en: 'Op-amp voltage noise (en)', inn: 'Current noise, − input', inp: 'Current noise, + input', r1: m === 'noninv' ? 'R1 thermal' : 'R1 + source thermal', rf: 'Rf thermal', rp: m === 'noninv' ? 'Source resistance thermal' : m === 'inv' ? 'Bias compensation R' : 'R3 and R4 thermal' };
}
/** the check rows; in the 'quick' level the rows that need the nodal analysis (flatness, phase margin, noise) are left out */
export function oaChecks(r: OpampResult): Row[] {
  const o = r.o, q = r.level === 'quick';
  const rows: (Row | null)[] = [
    { label: 'Output swing, top', value: eng(r.vodc + r.voPk, 'V'), limit: `limit ${eng(r.vhi, 'V')}`, st: r.headHi >= 0.1 ? 'ok' : r.headHi >= 0 ? 'warn' : 'bad', margin: r.headHi >= 0 ? eng(r.headHi, 'V') + ' spare' : 'clips' },
    { label: 'Output swing, bottom', value: eng(r.vodc - r.voPk, 'V'), limit: `limit ${eng(r.vlo, 'V')}`, st: r.headLo >= 0.1 ? 'ok' : r.headLo >= 0 ? 'warn' : 'bad', margin: r.headLo >= 0 ? eng(r.headLo, 'V') + ' spare' : 'clips' },
    { label: 'Input common-mode range', value: `${eng(r.cm0, 'V')} to ${eng(r.cm1, 'V')}`, limit: `allowed ${eng(r.icm0, 'V')} to ${eng(r.icm1, 'V')}`, st: r.cmHead >= 0.1 ? 'ok' : r.cmHead >= 0 ? 'warn' : 'bad', margin: r.cmHead >= 0 ? eng(r.cmHead, 'V') + ' spare' : 'outside' },
    { label: 'Slew rate at fmax', value: eng(o.sr, 'V/s'), limit: `needs ${eng(r.srNeed, 'V/s')}`, st: verdict(o.sr / r.srNeed, 1.5, 1), margin: `${(o.sr / r.srNeed).toFixed(1)}×` },
    q ? null : { label: 'Flatness to fmax', value: pct(r.atFmax - 1, 2), limit: `at ${eng(o.fmax, 'Hz')}`, st: Math.abs(r.atFmax - 1) <= 0.01 ? 'ok' : Math.abs(r.atFmax - 1) <= 0.1 ? 'warn' : 'bad', margin: `−3 dB at ${eng(r.f3, 'Hz')}` },
    q ? null : { label: 'Phase margin, with CL', value: isFinite(r.lp.pm) ? r.lp.pm.toFixed(0) + '°' : '–', limit: `CL ${eng(o.cl, 'F')}`, st: r.lp.pm >= 45 ? 'ok' : r.lp.pm >= 30 ? 'warn' : 'bad', margin: r.lp.pm >= 45 ? 'stable' : r.lp.pm >= 30 ? 'rings' : 'unstable' },
    { label: 'DC error, worst case', value: eng(r.errWorst, 'V'), limit: `allowed ${eng(o.errMax, 'V')}`, st: verdict(o.errMax / r.errWorst, 1, 0.7), margin: `RSS ${eng(r.errRss, 'V')}` },
    { label: 'Output current', value: eng(r.ipk, 'A'), limit: `Isc ${eng(o.isc, 'A')}`, st: verdict(o.isc / r.ipk, 2, 1), margin: `${(o.isc / r.ipk).toFixed(1)}×` },
    { label: 'Gain, standard parts', value: r.ga.toPrecision(5), limit: `target ${o.gain}`, st: Math.abs(r.gerr) <= o.rtol / 100 ? 'ok' : Math.abs(r.gerr) <= 0.01 ? 'warn' : 'bad', margin: sgn(r.gerr * 100, 3, ' %') },
    o.vmax > 0 ? { label: 'Supply rating', value: `${o.vmax} V`, limit: `rails ${eng(o.vp - o.vn, 'V')}`, st: o.vmax >= (o.vp - o.vn) * 1.05 ? 'ok' : o.vmax >= o.vp - o.vn ? 'warn' : 'bad', margin: o.vmax >= o.vp - o.vn ? 'OK' : 'over rating' } : null,
    q ? null : { label: 'Noise in band', value: eng(r.vn, 'V') + ' rms', limit: `SNR ${r.snr.toFixed(0)} dB`, st: r.snr >= 90 ? 'ok' : r.snr >= 70 ? 'warn' : 'bad', margin: `${eng(r.vn / r.ga, 'V')} input-referred` },
  ];
  return rows.filter((x): x is Row => !!x);
}
export function oaWarnings(r: OpampResult, partNotes: string[] = []): string[] {
  const o = r.o, w: string[] = [];
  if (r.headHi < 0 || r.headLo < 0) w.push(`Output range ${eng(r.vodc - r.voPk, 'V')} to ${eng(r.vodc + r.voPk, 'V')} exceeds the swing ${eng(r.vlo, 'V')} to ${eng(r.vhi, 'V')} at ${eng(o.rl, 'Ω')}. Lower the gain or the input, or use a rail-to-rail output.`);
  if (r.cmHead < 0) w.push(`Input common mode ${eng(r.cm0, 'V')} to ${eng(r.cm1, 'V')} is outside the input range ${eng(r.icm0, 'V')} to ${eng(r.icm1, 'V')}. The output distorts or phase-reverses. Move the bias point or use a part whose input range includes that rail.`);
  if (o.sr < r.srNeed) w.push(`A ${eng(r.voPk, 'V')} peak sine at ${eng(o.fmax, 'Hz')} needs ${eng(r.srNeed, 'V/s')}. The part slews ${eng(o.sr, 'V/s')}, so the output is slew-limited above ${eng(r.fpbw, 'Hz')}. Use a faster part or keep the swing under ${eng(r.ampAtFmax, 'V')} peak.`);
  if (r.lp.pm < 45) w.push(`Phase margin ${r.lp.pm.toFixed(0)}° with ${eng(o.cl, 'F')}${isFinite(r.lp0.pm) ? ` (${r.lp0.pm.toFixed(0)}° without)` : ''}.${isFinite(r.stS.os) ? ` Small-step overshoot ${pct(r.stS.os, 0)}.` : ''} ${isFinite(r.risoNeed) && r.risoNeed > 0 ? `Riso ${eng(nearestS(r.risoNeed, 'E24'), 'Ω')} between output and capacitor gives ${r.pmTarget.toFixed(0)}° (SBOA418 start value ${eng(r.riso0, 'Ω')}).` : 'Raise the noise gain or reduce CL.'}`);
  if (o.vmax > 0 && o.vmax < o.vp - o.vn) w.push(`The rails span ${eng(o.vp - o.vn, 'V')}, above the ${o.vmax} V rating of the part. Lower the rails or pick a part rated for them.`);
  w.push(...partNotes);
  if (o.rsrc === 'target' && !r.pairs.length) w.push(`No resistor pair for gain ${o.gain}. A non-inverting stage has a gain of at least 1. Typed values shown.`);
  if (o.mode === 'inv' && o.rs > 0 && r.r1 < o.rs) w.push(`R1 ${eng(r.r1, 'Ω')} is below the source resistance ${eng(o.rs, 'Ω')}, so the source sets most of the gain. Raise Rf about to ${eng(10 * o.gain * o.rs, 'Ω')} or more.`);
  else if (o.mode === 'inv' && o.rs > 0) w.push(`Rs ${eng(o.rs, 'Ω')} is in series with R1 and sets part of the gain. R1 ${eng(r.r1, 'Ω')} is chosen for R1 + Rs. A different source resistance changes the gain.`);
  if (o.intype === 'bipolar' && Math.abs(r.rp - r.rn) / r.rn > 0.2 && r.budget[2][1] > 0.2 * r.errWorst) w.push(`Bias current is a large share of the error. Add ${eng(nearestS(r.rn, 'E96'), 'Ω')} (R1 ∥ Rf) in series with the + input to cancel Ib. Ios remains.`);
  if (Math.max(r.r1, r.rf) > 1e6) w.push('A resistor above 1 MΩ adds noise, and with Cin it puts a pole near the crossover. Scale both resistors down.');
  return w;
}
/** GBW the stage needs to stay within 1 % to fmax with a single-pole op-amp: NG fmax / 0.1425 */
export const gbwFor1pct = (r: OpampResult) => r.ng * r.o.fmax / 0.1425;

/** the time the step plots and the placed step run span (each step of the placed run gets this long) */
export function stepTend(o: OpampState, ng: number, voPk: number, fc: number): number {
  const tauCl = ng / (TWO_PI * o.gbw), slewT = 2 * voPk / o.sr;
  return Math.max(45 * tauCl, 2.4 * slewT + 20 * tauCl, isFinite(fc) ? 30 / (TWO_PI * fc) : 0, 8 * (o.riso + 1) * o.cl);
}
/** 10 % to 90 % time of a step (from its first to its last value) */
export function riseTime(pts: [number, number][]): number {
  if (pts.length < 2) return NaN;
  const v0 = pts[0][1], v1 = pts[pts.length - 1][1], d = v1 - v0;
  const at = (frac: number) => {
    const lv = v0 + frac * d;
    for (let i = 1; i < pts.length; i++) { const a = (pts[i - 1][1] - lv) * Math.sign(d), b = (pts[i][1] - lv) * Math.sign(d); if (a < 0 && b >= 0) return pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * (-a) / (b - a); }
    return NaN;
  };
  return at(0.9) - at(0.1);
}
/** The DC output of the stage with a DC input of the input peak at its corners: R1 and Rf at ± their tolerance (in the
 *  difference stage also R3 and R4) and the offset at ± Vos, bias currents off: what the placed worst-case run gives.
 *  Op-amp DC with the finite open-loop gain: Vout = (V+ + vos) NG / (1 + NG / A0), the input through R1 + Rs in the
 *  inverting stage. */
export function oaWorstDC(r: OpampResult): { vin: number; nom: number; min: number; max: number } {
  const o = r.o, t = o.rtol / 100, vin = o.vinPk, A0 = r.A0, s = [-1, 1], kl = o.rl / (o.rl + o.riso);
  const out = (r1: number, rf: number, r3: number, r4: number, vos: number) => kl * pin(r1, rf, r3, r4, vos);
  const pin = (r1: number, rf: number, r3: number, r4: number, vos: number) => {
    if (r.m === 'noninv') { const ng = 1 + rf / r1; return (vin + vos) * ng / (1 + ng / A0); }
    if (r.m === 'inv') { const r1e = r1 + o.rs, ng = 1 + rf / r1e; return (-vin * rf / r1e + vos * ng) / (1 + ng / A0); }
    const ng = 1 + rf / r1, vp = vin * r4 / (r3 + o.rs + r4);
    return (vp + vos) * ng / (1 + ng / A0);
  };
  const r1n = r.m === 'diff' ? r.r1e : r.r1, nom = out(r1n, r.rf, r.r1, r.rf, 0);
  let min = Infinity, max = -Infinity;
  const ds = r.m === 'diff' ? s : [0];
  for (const a of s) for (const b of s) for (const c of ds) for (const d of ds) for (const e of s) {
    const v = out(r1n * (1 + a * t), r.rf * (1 + b * t), r.r1 * (1 + c * t), r.rf * (1 + d * t), e * o.vos);
    min = Math.min(min, v); max = Math.max(max, v);
  }
  return { vin, nom, min, max };
}
