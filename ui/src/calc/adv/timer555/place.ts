// The circuit the 555 Advanced view places: the def's drawn astable / monostable with the chip's keys on the timer555
// (pin current, discharge Ron, output level), and with `tol` on R and C for the tolerance run.
// Engine facts: `tpd` is the output edge time; the propagation delay is `tdelay` (0.8.1 engine, ignored by older ones) and
// `family` (bipolar / cmos) loads the CMOS defaults.
import type { Op } from '../../../editor/docops';
import type { CalcContext, CalcOpen } from '../../types';
import { placeOps } from '../../defs/timer555';
import { CHIPS, type Solved555 } from './model';
import { baseSetup, tolOpen } from '../timing/tolrun';

/** the keys the placed timer555 gets for the chip: the numbers the model uses at the nominal corner */
export function chipKeys(r: Solved555): Record<string, any> {
  const ch = CHIPS[r.H.chip], s = r.s, cmos = ch.tech !== 'bipolar';
  const k: Record<string, any> = { rdis: s.chip.ron, iq: r.iq };
  // 0.8.1 engine: `family` sets the CMOS defaults and `tdelay` is the propagation delay the model uses. Every key is also written
  // out, so an engine without them (0.8.0) gives the same circuit apart from the delay.
  if (cmos) k.family = 'cmos';
  if (s.chip.td > 0) k.tdelay = s.chip.td;
  if (s.chip.ith > 0) k.ithr = s.chip.ith * ch.ithT / ch.ith;
  if (cmos) { k.voh_drop = 0; k.rout = Math.max(s.chip.roh, 1); } else { k.voh_drop = r.drop; }
  return k;
}
export function place555(r: Solved555, ctx: CalcContext, tol: boolean): Op[] {
  const s = r.s, N = r.N, P = r.P;
  const st: any = { v: { vcc: s.sup.vnom }, c: {} };
  const extra: any = r.mono ? { mono: true, r: P.r, c: P.c, t: N.tw } : { mono: false, diode: r.diode, ra: P.ra, rb: P.rb, c: P.c, f: N.f, T: N.T, duty: N.duty };
  const ops = placeOps(st, { v: {}, outputs: [], extra } as any, ctx);
  const keys = chipKeys(r);
  return ops.map(o => {
    if (o.op !== 'add') return o;
    const id = o.part.id ?? '', p: any = { ...(o.part.p ?? {}) };
    if (id === 'U_555') Object.assign(p, keys);
    if (tol && /^(RA|RB|R)_555$/.test(id)) p.tol = s.p.rtol;
    if (tol && id === 'CT_555') { p.tol = s.p.ctol; }
    // the diode drops the model's Vd at its mean charging current: is = I exp(-Vd / Vt)
    if (id === 'D_555') { const vd = s.p.vd + s.p.vdtc * (s.sup.tnom - 25), I = Math.max((s.sup.vnom / 2 - vd) / P.ra, 1e-9); Object.assign(p, { is: +(I * Math.exp(-vd / 0.025852)).toPrecision(4), n: 1, rs: 0 }); }
    if (id === 'CT_555' && s.p.diel === 'elec' && s.p.leak > 0) p.rleak = Math.max(1e3, (s.sup.vnom / 2) / (s.p.leak * 1e-7));
    return { ...o, part: { ...o.part, p } } as Op;
  });
}
/** what the run measures: freq and duty of V(OUT) against the model (limits as given) */
export function open555(r: Solved555, tol = 0.015): CalcOpen {
  const N = r.N;
  if (r.mono) {
    const Tp = N.tw * 5;
    return { view: 'split', analysis: { kind: 'tran', args: { stop: Tp * 4.5, maxStep: N.tw / 400 } }, measurements: [
      { name: 'Output frequency', kind: 'freq', signal: 'V(OUT)', min: 0.99 / Tp, max: 1.01 / Tp, args: { from: Tp * 0.5 } },
      { name: 'Pulse width (duty of the 5 widths period)', kind: 'duty', signal: 'V(OUT)', min: 20 * (1 - tol), max: 20 * (1 + tol), args: { from: Tp * 0.5 } },
    ] };
  }
  return { view: 'split', analysis: { kind: 'tran', args: { stop: N.T * 12, maxStep: N.T / 300 } }, measurements: [
    { name: 'Output frequency', kind: 'freq', signal: 'V(OUT)', min: N.f * (1 - tol), max: N.f * (1 + tol), args: { from: N.T * 3 } },
    { name: 'Output duty', kind: 'duty', signal: 'V(OUT)', min: N.duty * 100 - 1, max: N.duty * 100 + 1, args: { from: N.T * 3 } },
  ] };
}

/** the tolerance run: R and C with their tolerances, the transient setup saved, Monte Carlo of the output frequency (duty
 *  share for the monostable) against the accuracy target. The chip's own error and drift are not parts, so they stay in the
 *  calculator's budget only. */
export function tolOps555(r: Solved555, ctx: CalcContext): Op[] {
  const o = open555(r).analysis!.args as Record<string, any>;
  return [...place555(r, ctx, true), baseSetup('tran', { stop: o.stop, maxStep: o.maxStep })];
}
export function tolOpen555(r: Solved555, runs = 100): CalcOpen {
  const N = r.N, acc = r.s.t.acc / 100, o = open555(r);
  const m = r.mono
    ? [{ name: 'Pulse width (duty of the 5 widths period)', kind: 'duty', signal: 'V(OUT)', min: 20 * (1 - acc), max: 20 * (1 + acc), args: o.measurements![1].args }]
    : [{ name: 'Output frequency', kind: 'freq', signal: 'V(OUT)', min: N.f * (1 - acc), max: N.f * (1 + acc), args: o.measurements![0].args }];
  return tolOpen('tran', runs, m, `Monte Carlo of R and C tolerances, ${runs} runs. The yield is the share of boards within ±${r.s.t.acc} % of the target.`);
}
