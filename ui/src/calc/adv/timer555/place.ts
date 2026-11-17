// The circuit the 555 Advanced view places: the def's drawn astable / monostable with the chip's keys on the timer555
// (pin current, discharge Ron, output level), and with `tol` on R and C for the tolerance run.
// Engine facts (DEVICES.md): `tpd` is the output edge time, not a propagation delay, so the delay part of the model's
// error is not simulated. The `family` key (bipolar / CMOS) is not read yet: the CMOS presets are plain keys.
import type { Op } from '../../../editor/docops';
import type { CalcContext, CalcOpen } from '../../types';
import { placeOps } from '../../defs/timer555';
import { CHIPS, type Solved555 } from './model';

/** the keys the placed timer555 gets for the chip: the numbers the model uses at the nominal corner */
export function chipKeys(r: Solved555): Record<string, number> {
  const ch = CHIPS[r.H.chip], s = r.s, cmos = ch.tech !== 'bipolar';
  const k: Record<string, number> = { rdis: s.chip.ron, iq: r.iq };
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
