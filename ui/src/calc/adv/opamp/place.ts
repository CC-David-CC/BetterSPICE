// Placing the Advanced op-amp stage: a 5-pin op-amp carrying every datasheet key of the calculator (gbw, gain, pm, slew,
// vos, vos_tc, ib, ios, cmrr_db, psrr_db with vs_nom at the rails, rail_hi / rail_lo, icmr_hi / icmr_lo, rout, isc, cin,
// en, en_fc, inoise; DEVICES.md, op-amp datasheet parameters), the rails as power flags, the source behind Rs, R1, Rf
// with Cf across it (tol and tc1 on both), and the load RL with CL behind Riso. Or, with a library part in use, the part
// with its catalog model (p.modelId) and the same network. Drawn with library symbols and wires. The AC check: the gain
// in the passband and the −3 dB point of V(OUT) against the calculator's nodal model.
import type { Op } from '../../../editor/docops';
import type { CalcOpen } from '../../types';
import { eng, db } from '../analog-lib';
import { Draw } from '../analog-draw';
import type { OpampResult } from './model';

type Pt = [number, number];
const p6 = (x: number) => +x.toPrecision(6);

/** the op-amp's keys in the engine's units (vos_tc in µV/°C, en in nV/√Hz, inoise in pA/√Hz) */
export function opampKeys(r: OpampResult): Record<string, number> {
  const o = r.o;
  return {
    gbw: p6(o.gbw), gain: p6(r.A0), ...(o.pm < 89.5 ? { pm: p6(o.pm) } : {}), slew: p6(o.sr), vos: p6(o.vos), vos_tc: p6(o.tcvos * 1e6), ib: p6(o.ib), ios: p6(o.ios),
    cmrr_db: p6(o.cmrr), psrr_db: p6(o.psrr), vs_nom: p6(o.vp - o.vn), rail_hi: p6(o.swHi), rail_lo: p6(o.swLo), icmr_hi: p6(o.icmHi), icmr_lo: p6(o.icmLo),
    rout: p6(Math.max(o.ro, 1e-3)), isc: p6(o.isc), ...(o.cin > 0 ? { cin: p6(o.cin) } : {}), en: p6(o.en * 1e9), en_fc: p6(o.fce), inoise: p6(o.inn * 1e12),
  };
}

/** the placed stage; `model`: the library part's catalog id (the vendor model replaces the generic keys) */
export function placeOps(r: OpampResult, o0: Pt, model?: string | null): Op[] {
  const o = r.o, d = new Draw('OA'), c: Pt = [o0[0] + 26, o0[1] + 12], u = (dx: number, dy: number): Pt => [c[0] + dx, c[1] + dy];
  const rx = (x: number) => ({ tol: p6(o.rtol), tc1: p6(o.tcr * 1e-6) });
  d.part('U_OA', 'opamp', c, 0, model ? { modelId: model } : opampKeys(r), [u(-3, 1), u(-3, -1), u(3, 0), u(0, -2), u(0, 2)], '5pin');
  // rails
  d.w(u(0, -2), u(0, -4)); d.raw({ op: 'power', net: 'VPOS_OA', at: u(0, -4), v: p6(o.vp) } as Op, u(0, -4));
  d.w(u(0, 2), u(0, 4)); d.raw({ op: 'power', net: 'VNEG_OA', at: u(0, 4), rot: 2, v: p6(o.vn) } as Op, u(0, 4));
  // output, Riso, load
  d.w(u(3, 0), u(6, 0));
  let L = u(6, 0);
  if (o.riso > 0) { d.rc('R', 'RISO_OA', u(8, 0), false, o.riso); L = u(10, 0); }
  const xl = L[0] + 3;
  d.w(L, [xl, L[1]]);
  d.rc('R', 'RL_OA', [xl, L[1] + 3], true, o.rl); d.w([xl, L[1]], [xl, L[1] + 1]); d.gnd([xl, L[1] + 5]);
  if (o.cl > 0) { d.rc('C', 'CL_OA', [xl + 4, L[1] + 3], true, o.cl); d.w([xl, L[1]], [xl + 4, L[1]], [xl + 4, L[1] + 1]); d.gnd([xl + 4, L[1] + 5]); }
  const out: Pt = [xl, L[1]];
  // feedback over the top: Rf, and Cf across it
  d.rc('R', 'RF_OA', u(0, -8), false, r.rf, rx(r.rf)); d.w(u(6, 0), u(6, -8), u(2, -8)); d.w(u(-2, -8), u(-6, -8), u(-6, -1), u(-3, -1));
  if (o.cf > 0) { d.rc('C', 'CF_OA', u(0, -11), false, o.cf); d.w(u(-6, -8), u(-6, -11), u(-2, -11)); d.w(u(2, -11), u(6, -11), u(6, -8)); }
  const src = (at: Pt) => { d.part('V_IN_OA', 'vsin', at, 0, { amp: p6(o.vinPk), freq: 1000 }, [[at[0], at[1] - 2], [at[0], at[1] + 2]]); d.gnd([at[0], at[1] + 2]); return [at[0], at[1] - 2] as Pt; };
  let vin: Pt;
  if (r.m === 'noninv') {
    d.w(u(-6, -1), u(-6, 0)); d.rc('R', 'R1_OA', u(-6, 2), true, r.r1, rx(r.r1)); d.gnd(u(-6, 4));
    d.w(u(-3, 1), u(-4, 1), u(-4, 9), u(-8, 9));
    if (o.rs > 0) { d.rc('R', 'RS_OA', u(-10, 9), false, o.rs); vin = src(u(-16, 11)); d.w(vin, u(-12, 9)); }
    else { vin = src(u(-10, 11)); d.w(vin, u(-10, 9), u(-8, 9)); }
  } else if (r.m === 'inv') {
    d.rc('R', 'R1_OA', u(-12, -3), false, r.r1, rx(r.r1)); d.w(u(-10, -3), u(-6, -3));
    if (o.rs > 0) { d.rc('R', 'RS_OA', u(-18, -3), false, o.rs); d.w(u(-16, -3), u(-14, -3)); vin = src(u(-24, -1)); d.w(vin, u(-20, -3)); }
    else { vin = src(u(-18, -1)); d.w(vin, u(-14, -3)); }
    d.w(u(-3, 1), u(-4, 1));
    if (o.rcomp > 0) { d.rc('R', 'RP_OA', u(-4, 3), true, o.rcomp); d.gnd(u(-4, 5)); } else d.gnd(u(-4, 1));
  } else {
    // difference: the − input through R1 + Rs to ground (its source at 0 V), the + input from the source through Rs and
    // R3 = R1, with R4 = Rf to ground
    d.w(u(-6, -1), u(-6, 0)); d.rc('R', 'R1_OA', u(-6, 2), true, r.r1e, rx(r.r1e)); d.gnd(u(-6, 4));
    d.w(u(-3, 1), u(-4, 1), u(-4, 9));
    d.rc('R', 'R4_OA', u(-4, 11), true, r.rf, rx(r.rf)); d.gnd(u(-4, 13));
    d.rc('R', 'R3_OA', u(-8, 9), false, r.r1, rx(r.r1)); d.w(u(-6, 9), u(-4, 9));
    if (o.rs > 0) { d.rc('R', 'RS_OA', u(-14, 9), false, o.rs); d.w(u(-12, 9), u(-10, 9)); vin = src(u(-20, 11)); d.w(vin, u(-16, 9)); }
    else { vin = src(u(-14, 11)); d.w(vin, u(-14, 9), u(-10, 9)); }
  }
  return [...d.ops, ...d.wires(),
    { op: 'label', name: 'OUT', at: out }, { op: 'probe', probe: { label: 'V out', kind: 'v', at: out } },
    { op: 'probe', probe: { label: 'V in', kind: 'v', at: vin } }];
}

/** the frequency the passband gain is checked at: well below the −3 dB point */
export const fLow = (r: OpampResult) => +Math.min(1000, r.f3 / 100).toPrecision(3);
export function placeOpen(r: OpampResult): CalcOpen {
  const gdb = db(Math.abs(r.h0)), fl = fLow(r);
  return {
    view: 'split',
    analysis: { kind: 'ac', args: { source: 'V_IN_OA', fStart: fl, fStop: p6(Math.max(r.o.gbw * 3, r.f3 * 30)), ppd: 40 } },
    measurements: [
      { name: 'Gain', kind: 'gain', signal: 'V(OUT)', min: +(gdb - 0.1).toFixed(3), max: +(gdb + 0.1).toFixed(3), args: { at: fl } },
      { name: 'Bandwidth', kind: 'bw3db', signal: 'V(OUT)', min: p6(r.f3 * 0.97), max: p6(r.f3 * 1.03) },
    ],
    note: `Placed the stage with the op-amp's datasheet values and ran the AC analysis. The gain must read ${gdb.toFixed(2)} dB and the −3 dB point ${eng(r.f3, 'Hz')}.`,
  };
}
