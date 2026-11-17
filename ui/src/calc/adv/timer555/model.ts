// 555 timer, Advanced model (0.8.1). Exact charge / discharge: thresholds at k 2/3 Vcc and half of it (both from CONT),
// the charge heads for Vcc (or Vcc - Vd with the diode) less the current drawn from the timing node times the charging
// resistance, the discharge heads for the Thevenin voltage of RA against the discharge switch Ron, and the propagation
// delay lets the capacitor overshoot both thresholds before the output turns (TI TLC555 SLFS043K eq. 8 makes the same
// corrections). With Ron, delay and node current at zero this is exactly the datasheet 0.693 R C (TI NE555 SLFS022K).
import { eng, pct, clamp, range, sp, rto, nearest, DIEL, cDrift, stdVolt, type Chk, worstOf } from '../timing/common';
import { rng, gauss, verdict } from '../plot';

import { CHIPS, chipLoad, type Chip } from './data';
export { CHIPS, chipLoad, defaults555, type Chip } from './data';
import { defaults555 } from './data';

export function m555(P: any, Ev: any): any {
  const vcc = Ev.vcc, Vth = 2 / 3 * vcc, Vtl = Vth / 2, td = Ev.td, C = P.c;
  if (P.mono) {
    const R = P.r, Vinf = vcc - Ev.inode * R;
    if (Vinf <= Vth) return { stuck: 'high', Vth, Vtl, Vinf };
    const tw = R * C * Math.log(Vinf / (Vinf - Vth)) + td, vH = Vinf - (Vinf - Vth) * Math.exp(-td / (R * C));
    return { tw, T: tw, q: tw, Vth, Vtl, vH, vL: 0, Vinf, Rc: R };
  }
  const Rc = P.diode ? P.ra : P.ra + P.rb, Vinf = (P.diode ? vcc - Ev.vd : vcc) - Ev.inode * Rc;
  const Rd = P.rb + P.ra * Ev.ron / (P.ra + Ev.ron), Vfl = vcc * Ev.ron / (P.ra + Ev.ron) - Ev.inode * Rd;
  if (Vinf <= Vth) return { stuck: 'high', Vth, Vtl, Vinf, Vfl };
  if (Vfl >= Vtl) return { stuck: 'low', Vth, Vtl, Vinf, Vfl };
  const vH = Vinf - (Vinf - Vth) * Math.exp(-td / (Rc * C)), vL = Vfl + (Vtl - Vfl) * Math.exp(-td / (Rd * C));
  const tH = Rc * C * Math.log((Vinf - vL) / (Vinf - Vth)) + td, tL = Rd * C * Math.log((vH - Vfl) / (Vtl - Vfl)) + td, T = tH + tL;
  return { tH, tL, T, f: 1 / T, q: 1 / T, duty: tH / T, Vth, Vtl, vH, vL, Vinf, Vfl, Rc, Rd };
}
/** the textbook form: 0.693 R C, ln((2/3 Vcc - Vd) / (1/3 Vcc - Vd)) with the diode, 1.1 R C */
export function simple555(P: any, vcc: number, vd: number): any {
  if (P.mono) return { q: 1.1 * P.r * P.c };
  const lnC = P.diode ? Math.log((vcc * 2 / 3 - vd) / (vcc / 3 - vd)) : Math.LN2;
  const tH = (P.diode ? lnC * P.ra : Math.LN2 * (P.ra + P.rb)) * P.c, tL = Math.LN2 * P.rb * P.c;
  return { q: 1 / (tH + tL), tH, tL, duty: tH / (tH + tL) };
}
export function env555(s: any, o: any = {}) {
  const T = o.T ?? s.sup.tnom, c = CHIPS[s.head.chip];
  const leak = s.p.diel === 'elec' ? s.p.leak * 1e-6 * Math.pow(2, (T - 25) / 10) * (o.leakMax ? 1 : 0.1) : 0;
  return { vcc: o.vcc ?? s.sup.vnom, ron: s.chip.ron, td: s.chip.td, inode: s.chip.ith * (o.ithMax ? 1 : c.ithT / c.ith) + leak, vd: s.p.vd + s.p.vdtc * (T - 25) };
}
export function at555(s: any, P0: any, o: any = {}): any {
  const T = o.T ?? s.sup.tnom, kR = 1 + s.p.rtc * 1e-6 * (T - 25), kC = 1 + cDrift(s.p.diel, T, o.cs || 0);
  const P = { ...P0, ra: P0.ra * kR * (o.kA ?? o.kR ?? 1), rb: P0.rb * kR * (o.kB ?? o.kR ?? 1), r: P0.r * kR * (o.kR ?? 1), c: P0.c * kC * (o.kC ?? 1) };
  const m = m555(P, env555(s, o));
  if (m.stuck) return m;
  const chipF = 1 + (o.ce || 0) * (s.chip.err / 100 + s.chip.tc * 1e-6 * Math.abs(T - 25) + s.chip.sv / 100 * Math.abs((o.vcc ?? s.sup.vnom) - s.sup.vnom));
  return { ...m, q: P.mono ? m.tw * chipF : m.f / chipF, chipF };
}
/** the E6 capacitor that puts the main resistor near 10 kΩ (bipolar) or 100 kΩ (CMOS) */
export function autoC(s: any): number {
  const R0 = CHIPS[s.head.chip].tech === 'bipolar' ? 10e3 : 100e3, mono = s.head.mode === 'mono';
  const t = mono ? s.t.width / 1.1 : (1 - clamp(s.t.duty, 1, 99) / 100) / s.t.f / Math.LN2;
  return clamp(nearest(t / R0, 'E6'), 100e-12, 1000e-6);
}
export const cOf = (s: any) => (s.head.how === 'target' && s.t.cm === 'auto' ? autoC(s) : s.p.c);
/** invert the exact model for a target (fixed point on Rc and Rd) */
export function design555(s: any): any {
  const mono = s.head.mode === 'mono', diode = s.head.net === 'diode' && !mono, c = cOf(s), Ev = env555(s), td = s.chip.td;
  if (mono) {
    let r = s.t.width / (Math.log(3) * c);
    for (let k = 0; k < 30; k++) { const m = m555({ mono: true, r, c }, Ev); if (m.stuck) break; r *= (s.t.width - td) / (m.tw - td); }
    return { r, ok: s.t.width > td * 2 };
  }
  const T = 1 / s.t.f, d = clamp(s.t.duty, 1, 99) / 100, th = d * T, tl = T - th;
  if (th <= td * 1.5 || tl <= td * 1.5) return { ok: false, why: 'phase' };
  const lnD = diode ? Math.log((Ev.vcc * 2 / 3 - Ev.vd) / (Ev.vcc / 3 - Ev.vd)) : Math.LN2;
  let rb = tl / (Math.LN2 * c), ra = diode ? th / (lnD * c) : th / (Math.LN2 * c) - rb;
  if (!(ra > 0)) return { ok: false, why: 'duty', ra: NaN, rb };
  for (let k = 0; k < 40; k++) {
    const m = m555({ ra, rb, c, diode }, Ev);
    if (m.stuck) return { ok: false, why: 'stuck', ra, rb };
    const Rc = m.Rc * (th - td) / (m.tH - td), Rd = m.Rd * (tl - td) / (m.tL - td);
    rb = Rd - ra * Ev.ron / (ra + Ev.ron); ra = diode ? Rc : Rc - rb;
    if (!(ra > 0) || !(rb > 0)) return { ok: false, why: 'duty', ra, rb };
  }
  return { ok: true, ra, rb };
}

export interface Solved555 { s: any; H: any; mono: boolean; diode: boolean; ch: Chip; P: any; des: any; N: any; S0: any; W: string[]; dead?: boolean; checks: Chk[]; verdict: 'ok' | 'warn' | 'bad'; [k: string]: any }
/** every number of the calculator. The state is not changed; `cUsed` is the capacitor the design picked (Auto). */
export function solve555(s0: any): Solved555 {
  const s = { ...s0, p: { ...s0.p } };
  const H = s.head, mono = H.mode === 'mono', diode = H.net === 'diode' && !mono, ch = CHIPS[H.chip] ?? CHIPS.ne555, sup = s.sup, p = s.p;
  const W: string[] = [];
  const des = design555(s0);
  const cU = cOf(s0);
  if (H.how === 'target' && s.t.cm === 'auto') p.c = cU;
  let P: any;
  if (H.how === 'target' && des.ok !== false) P = mono ? { mono, r: nearest(des.r, p.ser), c: cU } : { diode, ra: nearest(des.ra, p.ser), rb: nearest(des.rb, p.ser), c: cU };
  else P = mono ? { mono, r: p.r, c: p.c } : { diode, ra: p.ra, rb: p.rb, c: p.c };
  if (H.how === 'target' && des.ok === false) W.push(des.why === 'duty' ? `Duty ${s.t.duty} % is below the 50 % minimum of RA + RB: C charges through both resistors while the output is high. Select Diode across RB, or design for ${100 - s.t.duty} % and invert the output. The parts below are the typed RA and RB.` : `The target needs phases shorter than a few propagation delays (${eng(s.chip.td, 's')}). Lower the frequency or use a faster CMOS part. The parts below are the typed values.`);
  const N = at555(s, P);
  const vdN = p.vd + p.vdtc * (sup.tnom - 25);
  const S0 = simple555(P, sup.vnom, vdN);
  const r: any = { s, H, mono, diode, ch, P, des, N, S0, W, cUsed: cU };
  if (N.stuck) {
    W.push(N.stuck === 'high' ? `C settles at ${eng(N.Vinf, 'V')} and never reaches the ${eng(N.Vth, 'V')} threshold: threshold-pin current plus capacitor leakage drop too much across the timing resistor. Use a smaller resistor with a larger capacitor, a CMOS 555 or a film capacitor.` : 'C never falls to the trigger level: RA is too small against the discharge switch resistance. Raise RA.');
    r.dead = true; r.checks = []; r.verdict = 'bad'; return r;
  }
  r.q = N.q; r.qS = S0.q; r.simpleErr = S0.q / N.q - 1;
  /* worst-case corners: R and C at their limits, temperature, supply, the chip's own spread, leakage at its maximum */
  const rt = p.rtol / 100, ct = p.ctol / 100, Ts = [sup.tmin, sup.tnom, sup.tmax], Vs = [sup.vmin, sup.vnom, sup.vmax];
  let qmin = Infinity, qmax = -Infinity, dmin = 1, dmax = 0;
  for (const kA of [1 - rt, 1 + rt]) for (const kB of [1 - rt, 1 + rt]) for (const kC of [1 - ct, 1 + ct]) for (const T of Ts) for (const vcc of Vs) for (const ce of [-1, 1]) for (const cs of [-1, 1]) {
    const m = at555(s, P, { kA, kB, kR: kA, kC, T, vcc, ce, cs, ithMax: true, leakMax: true });
    if (m.stuck) { qmin = 0; continue; }
    qmin = Math.min(qmin, m.q); qmax = Math.max(qmax, m.q);
    if (!mono) { dmin = Math.min(dmin, m.duty); dmax = Math.max(dmax, m.duty); }
  }
  Object.assign(r, { qmin, qmax, dmin, dmax });
  /* one-at-a-time budget (fraction of the nominal result) */
  const dev = (o: any) => { const m = at555(s, P, o); return m.stuck ? NaN : m.q / N.q - 1; };
  const big = (a: number, b: number) => (Math.abs(a) > Math.abs(b) ? a : b);
  r.bud = [
    ['Resistor tolerance ±' + p.rtol + ' %', big(dev({ kA: 1 + rt, kB: 1 + rt, kR: 1 + rt }), dev({ kA: 1 - rt, kB: 1 - rt, kR: 1 - rt }))],
    ['Capacitor tolerance ±' + p.ctol + ' %', big(dev({ kC: 1 + ct }), dev({ kC: 1 - ct }))],
    [`Chip initial error (${ch.errKind} ${s.chip.err} %)`, s.chip.err / 100],
    [`Parts over ${sup.tmin} to ${sup.tmax} °C`, big(dev({ T: sup.tmin, cs: 1 }), dev({ T: sup.tmax, cs: -1 }))],
    [`Chip drift ${s.chip.tc} ppm/°C`, s.chip.tc * 1e-6 * Math.max(Math.abs(sup.tmin - 25), Math.abs(sup.tmax - 25))],
    [`Chip supply ${s.chip.sv} %/V`, s.chip.sv / 100 * Math.max(sup.vmax - sup.vnom, sup.vnom - sup.vmin)],
    ['Supply via the circuit' + (diode ? ' (diode drop)' : ''), big(dev({ vcc: sup.vmin }), dev({ vcc: sup.vmax }))],
    [p.diel === 'elec' ? 'Leakage and pin current (max)' : 'Threshold pin current (max)', dev({ ithMax: true, leakMax: true })],
  ] as [string, number][];
  r.sum = r.bud.reduce((a: number, b: any) => a + (isFinite(b[1]) ? Math.abs(b[1]) : 0), 0);
  r.rss = Math.sqrt(r.bud.reduce((a: number, b: any) => a + (isFinite(b[1]) ? b[1] ** 2 : 0), 0));
  /* Monte Carlo at nominal supply and temperature: each resistor, the capacitor and the chip drawn on their own */
  const rand = rng(555), mc: number[] = [];
  const sig = ch.errKind === 'max' ? s.chip.err / 300 : s.chip.err / 100;
  for (let i = 0; i < 2500; i++) {
    const kA = 1 + rt / 3 * gauss(rand), kB = 1 + rt / 3 * gauss(rand), kC = 1 + ct / 3 * gauss(rand), ce = sig * gauss(rand);
    const P1 = { ...P, ra: P.ra * kA, rb: P.rb * kB, r: P.r * kA, c: P.c * kC }, m = m555(P1, env555(s));
    if (!m.stuck) mc.push((mono ? m.tw * (1 + ce) : m.f / (1 + ce)) / N.q - 1);
  }
  mc.sort((a, b) => a - b);
  r.mc = mc; r.mcSig = Math.sqrt(mc.reduce((a, b) => a + b * b, 0) / mc.length);
  /* chip-level numbers */
  const vcc = sup.vnom;
  r.rmax = (sup.vmin / 3) / (2 * s.chip.ith);              // TI SLFS022K note: R <= 3.4 Mohm at 5 V, 10 Mohm at 15 V for 250 nA
  r.rsum = mono ? P.r : P.ra + P.rb;
  r.idis = mono ? sup.vmax / P.r : sup.vmax / P.ra;
  r.raMin = sup.vmax / ch.idis;
  r.iq = ch.tech === 'bipolar' ? s.chip.iq * (1 + (vcc - 5) * 0.233) : s.chip.iq * Math.sqrt(vcc / 5);
  const fq = mono ? 1 / s.out.trigP : N.f;
  r.idyn = ch.cpd * vcc * fq;
  const I = s.out.iload, drop = ch.tech === 'bipolar' ? 1.4 + 1 * I + 20 * I * I : I * s.chip.roh;
  r.drop = drop;
  r.voh = vcc - drop;
  const dutyH = mono ? N.tw / s.out.trigP : N.duty;
  r.pchip = vcc * (r.iq + r.idyn) + I * drop * dutyH;
  r.tj = sup.tmax + r.pchip * s.chip.theta;
  r.isup = r.iq + r.idyn + I * dutyH + (mono ? 0 : sup.vnom / P.ra * (1 - N.duty));
  r.recovery = mono ? 4.6 * s.chip.ron * P.c : 0;
  r.leakErr = dev({ ithMax: true, leakMax: true });
  r.maxPhase = mono ? N.tw : Math.min(N.tH, N.tL);
  /* checks */
  const C: Chk[] = [];
  const supOk = sup.vmin >= ch.vmin && sup.vmax <= ch.vmax;
  C.push(['Supply vs chip range', `${eng(sup.vmin, 'V')} to ${eng(sup.vmax, 'V')}`, `${ch.name} ${ch.vmin} to ${ch.vmax} V`, supOk ? 'ok' : 'bad', supOk ? 'OK' : 'outside']);
  C.push([mono ? 'R vs the threshold current' : 'RA + RB vs the threshold current', eng(r.rsum, 'Ω'), `max ${eng(r.rmax, 'Ω')} at Vcc min`, verdict(r.rmax / r.rsum, 2, 1), rto(r.rmax / r.rsum)]);
  if (!mono) C.push(['Discharge current, RA', eng(r.idis, 'A'), `≤ ${eng(ch.idis, 'A')} (RA ≥ ${eng(r.raMin, 'Ω')})`, verdict(ch.idis / r.idis, 1, 0.8), rto(ch.idis / r.idis)]);
  if (!mono) C.push(['Frequency vs chip limit', eng(N.f, 'Hz'), `${ch.name} ${ch.tech === 'bipolar' ? 'keep ≤' : 'max'} ${eng(s.chip.fmax, 'Hz')}`, verdict(s.chip.fmax / N.f, 2, 1), rto(s.chip.fmax / N.f)]);
  C.push(['Shortest phase vs delay', eng(r.maxPhase, 's'), `delay ${eng(s.chip.td, 's')}`, verdict(r.maxPhase / s.chip.td, 100, 20), rto(r.maxPhase / s.chip.td, 0)]);
  C.push(['Textbook formula error', mono ? eng(S0.q, 's') : eng(S0.q, 'Hz'), `exact ${mono ? eng(N.q, 's') : eng(N.q, 'Hz')}`, verdict(1 / Math.max(Math.abs(r.simpleErr), 1e-9), 100, 20), sp(r.simpleErr, 1)]);
  C.push([p.diel === 'elec' ? 'Leakage and pin current' : 'Threshold pin current', eng(env555(s, { ithMax: true, leakMax: true }).inode, 'A'), 'timing shift', verdict(1 / Math.max(Math.abs(r.leakErr), 1e-9), 200, 50), sp(r.leakErr, 2)]);
  const dOk = p.diel === 'c0g' || p.diel === 'film';
  C.push(['Timing capacitor dielectric', DIEL[p.diel].name, DIEL[p.diel].tc, dOk ? 'ok' : 'warn', dOk ? 'OK' : 'drifts']);
  const wcAbs = Math.max(Math.abs(r.qmin / N.q - 1), Math.abs(r.qmax / N.q - 1));
  C.push(['Worst case vs accuracy', `${sp(r.qmin / N.q - 1, 1)} / ${sp(r.qmax / N.q - 1, 1)}`, `accuracy ±${s.t.acc} %`, verdict(s.t.acc / 100 / Math.max(wcAbs, 1e-12), 1, 0.7), wcAbs <= s.t.acc / 100 ? 'OK' : 'too wide']);
  C.push(['Output high at load', eng(r.voh, 'V'), `${eng(I, 'A')} out, min ${eng(s.out.vohMin, 'V')}`, verdict(r.voh / s.out.vohMin, 1.05, 1), r.voh >= s.out.vohMin ? 'OK' : 'low']);
  C.push(['Chip temperature', `${r.tj.toFixed(0)} °C`, `${eng(r.pchip, 'W')} at ${sup.tmax} °C`, verdict(125 / r.tj, 1.2, 1), r.tj < 105 ? 'OK' : 'hot']);
  if (mono) {
    C.push(['Trigger width vs pulse', eng(s.out.trigW, 's'), `pulse ${eng(N.tw, 's')}`, verdict(N.tw / s.out.trigW, 2, 1), s.out.trigW < N.tw ? 'OK' : 'stretches']);
    C.push(['Trigger period vs pulse + recovery', eng(s.out.trigP, 's'), `≥ ${eng(N.tw + r.recovery, 's')}`, verdict(s.out.trigP / (N.tw + r.recovery), 1.2, 1), s.out.trigP > N.tw + r.recovery ? 'OK' : 'missed']);
  }
  r.checks = C; r.verdict = worstOf(C);
  /* warnings: the fact, the number, the fix */
  if (!mono && !diode && N.duty < 0.55) W.push(`Duty ${pct(N.duty)} with RA + RB. It approaches 50 % only as RA shrinks, and RA has a minimum of ${eng(r.raMin, 'Ω')}. For a square wave use the diode across RB with RA ≈ RB, or a CMOS 555 with one resistor from the output to C.`);
  if (r.rsum > r.rmax) W.push(`${mono ? 'R' : 'RA + RB'} = ${eng(r.rsum, 'Ω')} is above the ${eng(r.rmax, 'Ω')} limit set by the ${ch.name} threshold current (up to ${eng(s.chip.ith, 'A')}). Use a larger C with smaller resistors, or a CMOS 555 (pA pin currents).`);
  if (!mono && N.f > s.chip.fmax) W.push(`${eng(N.f, 'Hz')} is above the ${ch.name} limit of ${eng(s.chip.fmax, 'Hz')}. The delays add to every phase. Use the ${N.f > 1e6 ? 'LMC555 (3 MHz)' : 'TLC555 (2.1 MHz typ)'}.`);
  if (Math.abs(r.simpleErr) > 0.02) W.push(`0.693 R C is ${sp(r.simpleErr, 1)} off here (delays ${eng(s.chip.td, 's')}, discharge switch ${eng(s.chip.ron, 'Ω')}${diode ? ', diode drop' : ''}). The results above include these.`);
  if (diode && Math.abs(r.bud[6][1]) > 0.005) W.push(`With the diode across RB, f moves ${sp(r.bud[6][1], 1)} over the supply range and drifts with the diode drop (−2 mV/°C), because C charges toward Vcc − Vd. Use a Schottky diode, a higher supply, or a second diode in series with RB so both phases see the same drop.`);
  if (P.c < 1e-9) W.push(`C = ${eng(P.c, 'F')} is close to the pin and board capacitance (about 5 pF${ch.name === 'TLC555' ? ', TLC555 2 pF per pin' : ''}), which adds about ${pct(5e-12 / P.c, 0)} to C. Use 1 nF or more with larger resistors.`);
  if (p.diel === 'x7r') W.push('X7R drifts up to ±15 % over temperature and loses capacitance with DC bias, and the timing follows it. Use C0G up to about 100 nF and PP film above.');
  if (p.diel === 'elec') W.push(`Aluminium electrolytics leak (spec ${eng(p.leak * 1e-6, 'A')}, doubling every 10 °C) and age. For long times use a film capacitor and a large R with a CMOS 555, or a counter (CD4060) dividing a shorter time.`);
  if (r.verdict !== 'bad' && r.tj > 105) W.push(`Tj ${r.tj.toFixed(0)} °C with this load. Drive the load through a transistor.`);
  return r as Solved555;
}

/** the plotted waveform points of two periods (astable) or one trigger (monostable); times in seconds */
export function wave555(r: Solved555) {
  const N = r.N, P = r.P, vcc = r.s.sup.vnom, vol = 0.1, cap: [number, number][] = [], out: [number, number][] = [], trg: [number, number][] = [];
  if (r.mono) {
    const tw = N.tw, span = tw * 1.8, t0 = tw * 0.12, C = P.c, tau = P.r * C;
    for (let i = 0; i <= 400; i++) {
      const x = span * i / 400; let v = 0;
      if (x >= t0 && x < t0 + tw) v = N.Vinf - N.Vinf * Math.exp(-(x - t0) / tau);
      else if (x >= t0 + tw) v = N.vH * Math.exp(-(x - t0 - tw) / Math.max(r.s.chip.ron * C, span / 1e5));
      cap.push([x, v]); out.push([x, x >= t0 && x < t0 + tw ? r.voh : vol]); trg.push([x, x >= t0 && x < t0 + r.s.out.trigW ? 0.05 : vcc]);
    }
    return { cap, out, trg, span, marks: { pulse: t0 + tw } };
  }
  const T = N.T, span = 2.15 * T, tc = N.Rc * P.c, tdc = N.Rd * P.c;
  for (let i = 0; i <= 500; i++) {
    const x = span * i / 500, ph = x % T, hi = ph < N.tH;
    cap.push([x, hi ? N.Vinf - (N.Vinf - N.vL) * Math.exp(-ph / tc) : N.Vfl + (N.vH - N.Vfl) * Math.exp(-(ph - N.tH) / tdc)]);
    out.push([x, hi ? r.voh : vol]);
  }
  return { cap, out, trg, span, marks: { pulse: 0 } };
}
export const stdCapV = (r: Solved555) => stdVolt(2 * r.s.sup.vmax);
export { range };
