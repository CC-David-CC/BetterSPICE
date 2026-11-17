// Trace Advanced view: the circuits it places and the numbers its Verify tab compares.
import type { Op as EditOp } from '../../../editor/docops';
import { MU0, RHO, eng, n3, degC } from '../pcbphys';
import { zLine } from '../impedance/model';
import type { CalcContext } from '../../types';
import { lineTestOps, seriesParts, copperRes } from '../pcbplace';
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
