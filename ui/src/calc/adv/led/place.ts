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
/** which driver's circuit: the resistor, the sink (op-amp holding an NMOS source on Vref across a sense resistor: I = Vref / Rs) or the CC
 *  regulator (an ideal current source: the library has no regulator part, so its headroom is not modelled and a drop-out shows in the
 *  calculator only). `mc` puts the tolerances of the Monte Carlo on the parts (tol in %, 3 sigma). */
export interface LedPlaceOpts { sfx?: string; mc?: boolean; hdr?: boolean }
export function ledOps(r: any, c: any, at: Pt, o: LedPlaceOpts = {}): EditOp[] {
  const L = r.L, sfx = o.sfx ?? '', cp = cornerParts(r, c), tf = r.K.tfOf(c.s), cnt = cp.n as number, ops: EditOp[] = [];
  const w = (a: Pt, b: Pt): EditOp => ({ op: 'wire', a, b });
  const A = (type: string, id: string, p: any, atp: Pt, rot?: number, extra?: any): EditOp => ({ op: 'add', part: { id: id + sfx, type, at: atp, ...(rot !== undefined ? { rot } : {}), ...extra, p } } as any);
  const supTol = o.mc ? { tol: +(((L.vsMax - L.vsMin) / 2 / L.vsNom) * 100).toFixed(4) } : {};
  const led = (k: number, atp: Pt) => A('led', `D_LED${k + 1}`, { ...cp.led, ...(o.mc ? {} : {}) }, atp, 1);
  const probe = (): EditOp => ({ op: 'probe', probe: { label: 'I LED' + sfx.replace('_', ' '), kind: 'i', part: 'D_LED1' + sfx } } as any);
  const [X0, Y] = at;
  if (L.driver === 'res') {
    const ox = X0;
    const yl = Y + 4 + 6 * (cnt - 1) + 2, yg = yl + 2;
    ops.push(A('vdc', 'V_LED', { v: cp.vs, ...supTol }, [ox, Y + 2]), A('res', 'R_LED', { r: +cp.R.toPrecision(7), ...(o.mc ? { tol: L.rtol } : {}) }, [ox + 4, Y]));
    for (let k = 0; k < cnt; k++) ops.push(led(k, [ox + 6, Y + 4 + 6 * k]));
    ops.push(A('gnd', 'GND_LED', {}, [ox + 3, yg]));
    ops.push(w([ox, Y], [ox + 2, Y]), w([ox + 6, Y], [ox + 6, Y + 2]));
    for (let k = 0; k + 1 < cnt; k++) ops.push(w([ox + 6, Y + 6 + 6 * k], [ox + 6, Y + 8 + 6 * k]));
    ops.push(w([ox + 6, yl], [ox + 6, yg]), w([ox + 6, yg], [ox + 3, yg]), w([ox + 3, yg], [ox, yg]), w([ox, Y + 4], [ox, yg]));
    ops.push(probe());
    return ops;
  }
  const X = X0, bx = X + 4, cx = bx + 14, yl = Y + 4 + 6 * (cnt - 1) + 2;
  ops.push(A('vdc', 'V_LED', { v: cp.vs, ...supTol }, [X, Y + 4]), w([X, Y + 2], [cx, Y + 2]));
  for (let k = 0; k < cnt; k++) ops.push(led(k, [cx, Y + 4 + 6 * k]));
  for (let k = 0; k + 1 < cnt; k++) ops.push(w([cx, Y + 6 + 6 * k], [cx, Y + 8 + 6 * k]));
  if (L.driver === 'ccr') {
    const Iset = L.iT * (1 + tf.c), yg = yl + 8;
    ops.push(A('idc', 'I_CCR', { i: +Iset.toPrecision(7), ...(o.mc ? { tol: L.ccrTol } : {}) }, [cx, yl + 4], 2), w([cx, yl], [cx, yl + 2]), w([cx, yl + 6], [cx, yg]));
    ops.push(w([X, Y + 6], [X, yg]), w([X, yg], [cx, yg]), A('gnd', 'GND_LED', {}, [X, yg]));
    ops.push(probe());
    return ops;
  }
  const yn = yl + 4, yg = yn + 8, vref = L.vref * (1 + tf.v), rs = r.d.rs * (1 + tf.s);
  ops.push(A('nmos', 'Q_LED', {}, [cx - 1, yn]), w([cx, yl], [cx, yl + 2]));
  ops.push(A('res', 'R_SENSE', { r: +rs.toPrecision(7), ...(o.mc ? { tol: L.stol } : {}) }, [cx, yn + 6], 1), w([cx, yn + 2], [cx, yn + 3]), w([cx, yn + 3], [cx, yn + 4]));
  ops.push(A('opamp', 'U_LED', {}, [bx + 6, yn], 2, { mirror: true }), w([bx + 9, yn], [bx + 11, yn]));
  ops.push(A('vdc', 'V_REF', { v: +vref.toPrecision(7), ...(o.mc ? { tol: L.vtol } : {}) }, [bx, yn + 1]), w([bx, yn - 1], [bx + 3, yn - 1]));
  ops.push(w([cx, yn + 3], [bx + 2, yn + 3]), w([bx + 2, yn + 3], [bx + 2, yn + 1]), w([bx + 2, yn + 1], [bx + 3, yn + 1]));
  ops.push(w([X, Y + 6], [X, yg]), w([X, yg], [bx, yg]), w([bx, yn + 3], [bx, yg]), w([bx, yg], [cx, yg]), A('gnd', 'GND_LED', {}, [bx, yg]));
  ops.push(probe());
  return ops;
}
/** three corner circuits side by side (ids carry _MIN, _TYP, _MAX) */
export function cornerOps(r: any, at: Pt): EditOp[] {
  const step = r.L.driver === 'res' ? 14 : 30;
  return (['_MIN', '_TYP', '_MAX'] as const).flatMap((sfx, i) => ledOps(r, r.C[i], [at[0] + i * step, at[1]], { sfx }));
}
export const ledCtx = (ctx: CalcContext): Pt => ctx.placeAt;

/** the engine's LED law (level-1 diode: IS(T) with EG, XTI, vf_dev, rth_ja self-heating), solved for the placed circuit of a
 *  corner. Independent of the calculator's linear tempco, so the Verify column is a real second opinion. */
export function ledEngine(r: any, c: any) {
  const L = r.L, { n, rs, is: is0 } = r.K.LM, eg = ledEg(r), xti = 3, tn = 300.15, cp = cornerParts(r, c), kind = L.driver;
  const is27 = is0 * Math.exp(-c.dev / (n * VT));
  const vf = (I: number, Tc: number) => {
    const T = Tc + 273.15, vt = 1.380649e-23 * T / 1.602176634e-19, is = is27 * Math.pow(T / tn, xti / n) * Math.exp((T / tn - 1) * eg / (n * vt));
    return n * vt * Math.log(Math.max(I, 0) / is + 1) + Math.max(I, 0) * rs;
  };
  if (kind !== 'res') {
    // the driver fixes the current (Vref / Rs, or the source), the LED law gives Vf and Tj at it
    const tf = r.K.tfOf(c.s), Iset = c.drop && kind === 'sink' ? c.I : kind === 'sink' ? L.vref * (1 + tf.v) / (r.d.rs * (1 + tf.s)) : L.iT * (1 + tf.c);
    let T = c.ta; for (let k = 0; k < 40; k++) T = c.ta + L.rth * Iset * vf(Iset, T);
    const v1 = vf(Iset, T), rsn = kind === 'sink' ? r.d.rs * (1 + tf.s) : 0;
    return { I: Iset, T, vf: v1, pR: Iset * Iset * rsn, R: rsn, pD: Math.max(cp.vs - cp.n * v1 - Iset * rsn, 0) * Iset };
  }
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
  const L = r.L, c = r.C[ci], e: any = ledEngine(r, c), res = L.driver === "res";
  const near = (a: number, b: number, tol: number) => (Math.abs(a / b - 1) < tol ? 'ok' : 'warn') as 'ok' | 'warn';
  const t1 = { ...r.cor[1], s: 0, dev: 0 }, sw = [L.vsMin, L.vsMax].map(v => ledEngine(r, { ...t1, vs: v }).I), swc = [L.vsMin, L.vsMax].map(v => r.K.drv(L.driver, v, 0, L.taNom, r.K.tfOf(0), r.d).I);
  const what = res ? 'the resistor' : L.driver === 'sink' ? 'the sense resistor' : 'the source';
  const how = res ? `Operating point of the placed circuit at the ${r.cor[ci].name.toLowerCase()} corner. ${ENGINE_NOTE}` : L.driver === 'sink' ? 'Operating point of the placed sink: an op-amp holds the NMOS source at Vref across the sense resistor, I = Vref / Rs' : 'Operating point of the placed circuit with an ideal current source as the regulator. Its headroom is not modelled, a drop-out shows in the calculator only';
  const rows: VRow[] = [
    { check: 'LED current (op)', calc: eng(c.I, 'A'), sim: eng(e.I, 'A'), st: near(c.I, e.I, 0.03), how },
    { check: 'Vf each', calc: eng(c.vf, 'V'), sim: eng(e.vf, 'V'), st: Math.abs(c.vf - e.vf) < 0.03 ? 'ok' : 'warn', how: 'LED part with vf, if_test, vf_dev for the bin, and eg for the tempco' },
    { check: 'LED junction (rth_ja)', calc: degC(c.T, 1), sim: degC(e.T, 1), st: Math.abs(c.T - e.T) < 3 ? 'ok' : 'warn', how: `rth_ja ${L.rth} K/W, tamb ${c.ta} °C` },
    { check: res ? 'Resistor power' : 'Driver power', calc: eng(res ? c.pR : c.pD, 'W'), sim: eng(res ? e.pR : e.pD, 'W'), st: near(res ? c.pR : c.pD, res ? e.pR : e.pD, 0.06), how: `Operating point, V × I of ${what}${res ? '' : ' and of the pass element'}` },
    { check: 'Current from Vs min to max', calc: rangeA(swc[0], swc[1]), sim: rangeA(sw[0], sw[1]), st: near(swc[0], sw[0], 0.04) === 'ok' && near(swc[1], sw[1], 0.04) === 'ok' ? 'ok' : 'warn', how: 'DC sweep of the source, typical bin and ambient (Sweep supply)' },
    { check: 'Light output', calc: `${(c.flux / r.typ.flux * 100).toFixed(0)} %`, sim: 'not simulated', st: 'info', how: 'No photometric model in the engine' },
  ];
  if (!res && c.drop) rows[0].how += `. At this corner the ${L.driver === 'sink' ? 'sink' : 'regulator'} drops out in the calculator (${eng(c.I, 'A')}), the placed circuit does not`;
  return rows;
}
