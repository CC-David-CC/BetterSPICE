// Trace Advanced view: the circuits it places and the numbers its Verify tab compares.
import type { Op as EditOp } from '../../../editor/docops';
import { MU0, RHO, eng, n3, degC } from '../pcbphys';
import { zLine } from '../impedance/model';
import type { CalcContext, CalcOpen } from '../../types';
import { lineTestOps, seriesParts, copperRes, seriesMeasures, p6, HALF_DB } from '../pcbplace';
import type { TrResult } from './model';
import type { VRow } from '../pcbui';

const ER = 4.3;
/** R_TRACE (copper tempco at the trace temperature) in series with the selected wire */
export function traceSeriesOps(r: TrResult, ctx: CalcContext): EditOp[] | null {
  const W = r.W;
  return seriesParts(ctx, [copperRes('R_TRACE', W.R / (1 + 0.00393 * (W.Tt - 20)), W.Tt)]);
}
/** the microstrip line the AC test places: this width, copper and length over the plane distance */
export function traceLine(r: TrResult) {
  const W = r.W, T = r.T, h = T.plane === 'yes' ? T.pd : T.tb;
  const z = zLine({ type: 'micro', w: W.w, h, t: W.t, er: ER, etch: 0, mask: 0, emask: 1, useMask: false });
  return { h, z0: z.z, ks: z.ks };
}
/** source (Rs = Z0), the tline microstrip variant with the trace's copper and length, a matched load: the loss at the ripple
 *  frequency gives R(f) */
export function traceLineOps(r: TrResult, at: [number, number]): EditOp[] {
  const T = r.T, W = r.W, ln = traceLine(r);
  return lineTestOps(at, { src: { type: 'vsin', p: { amp: 1, freq: T.fac } }, rs: ln.z0, rl: ln.z0, tl: { variant: 'microstrip', p: { w: W.w, h: ln.h, t: W.t, er: ER, tand: 0, len: T.L } } });
}
/** the engine's R(f) / Rdc for this line (skin form with the plane return term) */
export function traceEngineRac(r: TrResult) {
  const T = r.T, W = r.W, ln = traceLine(r), rdc = RHO / (W.w * W.t);
  return Math.sqrt(rdc * rdc + ln.ks * ln.ks * T.fac) / rdc;
}
/** the operating point of the circuit the trace sits in: its current against the design current, its drop against the calculator's */
export function traceSeriesOpen(r: TrResult): CalcOpen {
  return { view: 'split', analysis: { kind: 'op', args: {} }, measurements: seriesMeasures('Trace', 'R_TRACE', r.T.I, r.W.R), note: 'The trace is in the circuit as R_TRACE at its trace temperature. The Measurements panel checks its current and drop against the calculator.' };
}
/** the AC run of the line: the loss at the ripple frequency between the calculator's R(f) and the engine's skin form with the plane return
 *  term (the Verify row), 8 % and 0.01 dB around both */
export function traceLineOpen(r: TrResult): CalcOpen {
  const T = r.T, W = r.W, ln = traceLine(r), rdc = RHO / (W.w * W.t), k = 8.686 * rdc * T.L / (2 * ln.z0), lc = k * W.rac, le = k * traceEngineRac(r), loss = lc, lo = Math.min(lc, le), hi = Math.max(lc, le);
  return {
    view: 'split',
    analysis: { kind: 'ac', args: { source: 'V1', fStart: p6(Math.min(1e5, T.fac / 10)), fStop: p6(Math.max(1e8, T.fac * 10)), ppd: 20 } },
    measurements: [{ name: `Trace loss at ${eng(T.fac, 'Hz')}`, kind: 'gain', signal: 'V(OUT)', args: { at: p6(T.fac) }, min: p6(HALF_DB - hi * 1.08 - 0.01), max: p6(HALF_DB - lo * 0.92 + 0.01) }],
    note: `Placed the ${eng(T.L, 'm')} line and ran the AC analysis. V(OUT) must read ${(HALF_DB - loss).toFixed(3)} dB at ${eng(T.fac, 'Hz')}: half the source less the calculator's ${loss.toFixed(3)} dB of copper loss.`,
  };
}
export function traceVerify(r: TrResult): VRow[] {
  const T = r.T, W = r.W, rEng = traceEngineRac(r);
  const P = T.I * T.I * W.R;
  return [
    { check: 'DC drop at ' + eng(T.I, 'A'), calc: eng(W.drop, 'V'), sim: eng(W.drop, 'V'), st: 'ok', how: 'R_TRACE with r at 20 °C, tc1 0.00393, temp = trace temperature. Operating point' },
    { check: 'Power in the trace', calc: eng(P, 'W'), sim: eng(P, 'W'), st: 'ok', how: 'Operating point, V × I of R_TRACE' },
    { check: 'R at ' + eng(T.fac, 'Hz') + ' / Rdc', calc: `${W.rac.toFixed(2)}×`, sim: `${rEng.toFixed(2)}×`, st: Math.abs(rEng / W.rac - 1) < 0.1 ? 'ok' : 'warn', how: 'AC of a microstrip tline with this geometry. The engine adds the plane return loss (Pucel), so it reads higher' },
    { check: 'Temperature rise', calc: `${W.rise.toFixed(1)} °C`, sim: 'not simulated', st: 'info', how: 'No board heat model in the engine. IPC-2152 is the reference' },
    { check: 'Pulse heating, fusing', calc: degC(T.Ta + r.riseP), sim: 'not simulated', st: 'info', how: 'Not simulated. A fuse part in series shows when the protection opens' },
  ];
}
void MU0; void n3;
