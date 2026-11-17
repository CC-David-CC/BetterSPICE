// LED driver Advanced view: the circuit it places (resistor driver) and the engine's own law for the Verify tab.
import type { Op as EditOp } from '../../../editor/docops';
import type { CalcContext } from '../../types';
import { eng } from '../plot';
import { VT, ledEg, ledPart, degC, rangeA } from './model';
import type { VRow } from '../pcbui';

type Pt = [number, number];
const ENGINE_NOTE = 'Engine 0.8.1 or later sets this band gap by default for an LED. The placed LED carries eg anyway, so an older engine gives the same result.';

/** the placed resistor value of a corner (tolerance direction and tempco applied), the supply and the LED parameters */
export function cornerParts(r: any, c: any) {
  const L = r.L, R = r.d.R * (1 + r.K.tfOf(c.s).r) * (1 + L.rtc * 1e-6 * (c.ta - 25));
  return { R, vs: c.vs, led: ledPart(r, c), n: L.n };
}
/** source, resistor, n LEDs in series, ground, a probe on the LED current: the layout of the Simple "Place as circuit" */
export function ledOps(r: any, c: any, at: Pt): EditOp[] {
  const [ox, oy] = at, cp = cornerParts(r, c), cnt = cp.n as number, ops: EditOp[] = [];
  const yl = oy + 4 + 6 * (cnt - 1) + 2, yg = yl + 2;
  ops.push({ op: 'add', part: { id: 'V_LED', type: 'vdc', at: [ox, oy + 2], p: { v: cp.vs } } } as EditOp);
  ops.push({ op: 'add', part: { id: 'R_LED', type: 'res', at: [ox + 4, oy], p: { r: +cp.R.toPrecision(7) } } } as EditOp);
  for (let k = 0; k < cnt; k++) ops.push({ op: 'add', part: { id: `D_LED${k + 1}`, type: 'led', at: [ox + 6, oy + 4 + 6 * k], rot: 1, p: cp.led } } as EditOp);
  ops.push({ op: 'add', part: { id: 'GND_LED', type: 'gnd', at: [ox + 3, yg] } } as EditOp);
  const w = (a: Pt, b: Pt): EditOp => ({ op: 'wire', a, b });
  ops.push(w([ox, oy], [ox + 2, oy]), w([ox + 6, oy], [ox + 6, oy + 2]));
  for (let k = 0; k + 1 < cnt; k++) ops.push(w([ox + 6, oy + 6 + 6 * k], [ox + 6, oy + 8 + 6 * k]));
  ops.push(w([ox + 6, yl], [ox + 6, yg]), w([ox + 6, yg], [ox + 3, yg]), w([ox + 3, yg], [ox, yg]), w([ox, oy + 4], [ox, yg]));
  ops.push({ op: 'probe', probe: { label: 'I LED', kind: 'i', part: 'D_LED1' } } as EditOp);
  return ops;
}
export const ledCtx = (ctx: CalcContext): Pt => ctx.placeAt;

/** the engine's LED law (level-1 diode: IS(T) with EG, XTI, vf_dev, rth_ja self-heating), solved for the placed circuit of a
 *  corner. Independent of the calculator's linear tempco, so the Verify column is a real second opinion. */
export function ledEngine(r: any, c: any) {
  const L = r.L, { n, rs, is: is0 } = r.K.LM, eg = ledEg(r), xti = 3, tn = 300.15, cp = cornerParts(r, c);
  const is27 = is0 * Math.exp(-c.dev / (n * VT));
  const vf = (I: number, Tc: number) => {
    const T = Tc + 273.15, vt = 1.380649e-23 * T / 1.602176634e-19, is = is27 * Math.pow(T / tn, xti / n) * Math.exp((T / tn - 1) * eg / (n * vt));
    return n * vt * Math.log(Math.max(I, 0) / is + 1) + Math.max(I, 0) * rs;
  };
  let T = c.ta, I = 0;
  for (let k = 0; k < 30; k++) {
    let lo = 0, hi = cp.vs / cp.R + 1e-9;
    for (let q = 0; q < 60; q++) { const mid = (lo + hi) / 2; if (cp.n * vf(mid, T) + mid * cp.R > cp.vs) hi = mid; else lo = mid; }
    I = (lo + hi) / 2; const Tn = c.ta + L.rth * I * cp.n * vf(I, T) / cp.n;
    if (Math.abs(Tn - T) < 1e-4) { T = Tn; break; } T = Tn;
  }
  return { I, T, vf: vf(I, T), pR: I * I * cp.R, R: cp.R };
}
/** the Verify rows: the calculator against the engine's law for the chosen corner */
export function ledVerify(r: any, ci: number): VRow[] {
  const L = r.L, c = r.C[ci], e = L.driver === 'res' ? ledEngine(r, c) : null;
  const near = (a: number, b: number, tol: number) => (Math.abs(a / b - 1) < tol ? 'ok' : 'warn') as 'ok' | 'warn';
  if (!e) return [
    { check: 'LED current', calc: eng(c.I, 'A'), sim: 'not simulated', st: 'info', how: 'The placed circuit is the resistor driver. A sink or regulator needs a transistor and an op-amp stage the library has as parts, but the corner values here come from the ideal set current' },
    { check: 'Light output', calc: `${(c.flux / r.typ.flux * 100).toFixed(0)} %`, sim: 'not simulated', st: 'info', how: 'No photometric model in the engine' },
  ];
  const sw = [L.vsMin, L.vsMax].map(v => ledEngine(r, { ...r.cor[1], vs: v, s: 0, dev: 0 }).I), swc = [L.vsMin, L.vsMax].map(v => r.K.drv('res', v, 0, L.taNom, r.K.tfOf(0), r.d).I);
  return [
    { check: 'LED current (op)', calc: eng(c.I, 'A'), sim: eng(e.I, 'A'), st: near(c.I, e.I, 0.03), how: `Operating point of the placed circuit at the ${r.cor[ci].name.toLowerCase()} corner. ${ENGINE_NOTE}` },
    { check: 'Vf each', calc: eng(c.vf, 'V'), sim: eng(e.vf, 'V'), st: Math.abs(c.vf - e.vf) < 0.03 ? 'ok' : 'warn', how: 'LED part with vf, if_test, vf_dev for the bin, and eg for the tempco' },
    { check: 'LED junction (rth_ja)', calc: degC(c.T, 1), sim: degC(e.T, 1), st: Math.abs(c.T - e.T) < 3 ? 'ok' : 'warn', how: `rth_ja ${L.rth} K/W, tamb ${c.ta} °C` },
    { check: 'Resistor power', calc: eng(c.pR, 'W'), sim: eng(e.pR, 'W'), st: near(c.pR, e.pR, 0.06), how: 'Operating point, V × I of the resistor' },
    { check: 'Current from Vs min to max', calc: rangeA(swc[0], swc[1]), sim: rangeA(sw[0], sw[1]), st: near(swc[0], sw[0], 0.04) === 'ok' && near(swc[1], sw[1], 0.04) === 'ok' ? 'ok' : 'warn', how: 'DC sweep of the source, typical bin and ambient' },
    { check: 'Light output', calc: `${(c.flux / r.typ.flux * 100).toFixed(0)} %`, sim: 'not simulated', st: 'info', how: 'No photometric model in the engine' },
  ];
}
