// Wire gauge, heat and faults, Advanced view: the math (pure). Reference: the design mockup (wire), report
// calc-deep-pcb.md section 4. Heat balance of one insulated wire in still air: I² R'(Tc) = (Tc − Ts) / R'ins = h pi D (Ts − Ta),
// R'ins = ln(D/d) / 2 pi k, h = Churchill-Chu natural convection (horizontal cylinder) + radiation. Bundles: the NEC
// 310.15(C)(1) adjustment factors on the ampacity. Skin effect: the exact Bessel solution for a round wire. Faults: the IEC
// 60949 adiabatic equation to the insulation's short-circuit temperature, and with 1083 C (Onderdonk) to melting.
import { RHO, rhoT, skinDepth, kAdi, bisect, clamp, verdict, eng, pct, n3, mm, um, degC, type ChkRow } from '../pcbphys';

export type WState = Record<string, any>;
export const wDefaults = (): WState => ({ tab: 'design', size: 'awg', cond: 'str', run: 'rt', awg: 18, mm2: 1.0, ns: 16, sawg: 30, ins: 'pvc105', wall: 0.4e-3, I: 8, Ta: 40, nb: 4, L: 1.0, Vs: 12, dropMax: 5, f: 100e3, If: 150, tclear: 0.1, emis: 0.9 });
export const INS: Record<string, { name: string; T: number; k: number; sc: number }> = {
  pvc70: { name: 'PVC 70 °C', T: 70, k: 0.17, sc: 160 }, pvc105: { name: 'PVC 105 °C', T: 105, k: 0.17, sc: 160 }, xlpe: { name: 'XLPE 125 °C', T: 125, k: 0.29, sc: 250 },
  sil: { name: 'Silicone 180 °C', T: 180, k: 0.22, sc: 350 }, ptfe: { name: 'PTFE 200 °C', T: 200, k: 0.25, sc: 300 },
};
export const awgD = (n: number) => 0.127e-3 * Math.pow(92, (36 - n) / 39);
export const awgOfA = (A: number) => 36 - 39 * Math.log(Math.sqrt(4 * A / Math.PI) / 0.127e-3) / Math.log(92);
export const awgName = (n: number) => (n < 1 ? ['0', '00', '000', '0000'][-n] ?? String(n) : String(n));
/** IEC 60228 metric sizes (mm²) */
export const IEC = [0.5, 0.75, 1, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240];
/** NEC 310.15(C)(1): adjustment for more than three current-carrying conductors */
export const necF = (n: number) => (n <= 3 ? 1 : n <= 6 ? 0.8 : n <= 9 ? 0.7 : n <= 20 ? 0.5 : n <= 30 ? 0.45 : n <= 40 ? 0.4 : 0.35);

export interface Geom { A: number; Dc: number; ds: number; lay: number; solid: boolean }
export function wGeom(W: WState, awgOverride?: number): Geom {
  if (awgOverride !== undefined) { const d = awgD(awgOverride); return { A: Math.PI * d * d / 4, Dc: d, ds: d, lay: 1, solid: true }; }
  if (W.cond === 'str') { const ds = awgD(W.sawg), n = Math.max(1, Math.round(W.ns)); return { A: n * Math.PI * ds * ds / 4, Dc: ds * Math.sqrt(n / 0.8), ds, lay: 1.02, solid: false }; }
  const d = W.size === 'awg' ? awgD(W.awg) : 2 * Math.sqrt(W.mm2 * 1e-6 / Math.PI);
  return { A: Math.PI * d * d / 4, Dc: d, ds: d, lay: 1, solid: true };
}
/** heat transfer coefficient of a horizontal cylinder in still air (Churchill and Chu natural convection) plus radiation */
export function hAir(D: number, Ts: number, Ta: number, emis: number) {
  const Tf = (Ts + Ta) / 2 + 273.15, dT = Math.max(Ts - Ta, 1e-3);
  const mu = 1.716e-5 * Math.pow(Tf / 273.15, 1.5) * (273.15 + 110.4) / (Tf + 110.4), rho = 101325 / (287.05 * Tf), nu = mu / rho, k = 0.0241 * Math.pow(Tf / 273.15, 0.9), Pr = 0.71;
  const Ra = 9.81 / Tf * dT * D ** 3 / (nu * nu / Pr);
  const Nu = Math.pow(0.60 + 0.387 * Math.pow(Ra, 1 / 6) / Math.pow(1 + Math.pow(0.559 / Pr, 9 / 16), 8 / 27), 2);
  return Nu * k / D + emis * 5.670374e-8 * ((Ts + 273.15) ** 4 - (Ta + 273.15) ** 4) / dT;
}
/** power per metre the wire sheds with its conductor at Tc, and the surface temperature */
export function wPout(g: Geom, Tc: number, W: WState) {
  const ins = INS[W.ins], D = g.Dc + 2 * W.wall, Rins = W.wall > 0 ? Math.log(D / g.Dc) / (2 * Math.PI * ins.k) : 0;
  const Ts = bisect(t => (Tc - t) / Math.max(Rins, 1e-9) - hAir(D, t, W.Ta, W.emis) * Math.PI * D * (t - W.Ta), W.Ta, Tc, 50);
  return { P: hAir(D, Ts, W.Ta, W.emis) * Math.PI * D * (Ts - W.Ta), Ts };
}
/** resistance per metre at conductor temperature T */
export const wRp = (g: Geom, T: number) => rhoT(T) * g.lay / g.A;
/** conductor temperature at current I */
export function wTemp(g: Geom, I: number, W: WState) { const f = (Tc: number) => I * I * wRp(g, Tc) - wPout(g, Tc, W).P; if (f(1100) > 0) return 1100; return bisect(f, W.Ta, 1100, 50); }
/** ampacity: the current at which the conductor reaches the insulation rating */
export function wAmp(g: Geom, W: WState, Trate: number) { if (Trate <= W.Ta) return 0; return Math.sqrt(wPout(g, Trate, W).P / wRp(g, Trate)); }
/** R_ac / R_dc of a round wire, x = radius / skin depth: Re[(ka/2) J0(ka) / J1(ka)], ka = (1 − j) x. Series to x = 9, asymptote beyond. */
export function skinRatio(x: number): number {
  if (x < 1e-3) return 1;
  if (x > 9) return x / 2 + 0.25 + 3 / (32 * x);
  const z = [x, -x], z2 = [z[0] * z[0] - z[1] * z[1], 2 * z[0] * z[1]], q = [-z2[0] / 4, -z2[1] / 4];
  let t0 = [1, 0], t1 = [1, 0], J0 = [1, 0], S1 = [1, 0];
  for (let k = 1; k < 80; k++) {
    const m0 = 1 / (k * k), m1 = 1 / (k * (k + 1));
    t0 = [(t0[0] * q[0] - t0[1] * q[1]) * m0, (t0[0] * q[1] + t0[1] * q[0]) * m0]; t1 = [(t1[0] * q[0] - t1[1] * q[1]) * m1, (t1[0] * q[1] + t1[1] * q[0]) * m1];
    J0 = [J0[0] + t0[0], J0[1] + t0[1]]; S1 = [S1[0] + t1[0], S1[1] + t1[1]];
    if (Math.hypot(t0[0], t0[1]) < 1e-17 && Math.hypot(t1[0], t1[1]) < 1e-17) break;
  }
  // (ka/2) J0 / J1 with J1 = (ka/2) S1, so J0 / S1
  const den = S1[0] ** 2 + S1[1] ** 2;
  return (J0[0] * S1[0] + J0[1] * S1[1]) / den;
}
const FUSES = [1, 1.6, 2, 2.5, 3.15, 4, 5, 6.3, 8, 10, 12.5, 15, 16, 20, 25, 30, 32, 35, 40, 50, 63, 80, 100];

export function wSolve(W: WState) {
  const g = wGeom(W), ins = INS[W.ins], fb = necF(Math.round(W.nb));
  const Ieq = W.I / fb;
  const Tc = wTemp(g, Ieq, W), Tc1 = wTemp(g, W.I, W);
  const amp1 = wAmp(g, W, ins.T), amp = amp1 * fb;
  const Lw = W.run === 'rt' ? 2 * W.L : W.L, R = wRp(g, Tc) * Lw, drop = W.I * R;
  const awgEq = awgOfA(g.A), S = g.A * 1e6;
  const x = (g.ds / 2) / skinDepth(W.f), rac = skinRatio(x), xs = (g.Dc / 2) / skinDepth(W.f), racSolid = skinRatio(Math.sqrt(g.A / Math.PI) / skinDepth(W.f));
  const kMelt = kAdi(Tc, 1083), kIns = kAdi(Tc, ins.sc), tMelt = (kMelt * S / W.If) ** 2, tIns = (kIns * S / W.If) ** 2;
  const dIn = Math.sqrt(4 * g.A / Math.PI) / 0.0254, preece = 10244 * Math.pow(dIn, 1.5);
  // the smallest size that meets the ampacity and the drop
  const okSize = (n: number) => { const gg = wGeom(W, n), a = wAmp(gg, W, ins.T) * fb, T2 = wTemp(gg, Ieq, W), d = W.I * wRp(gg, T2) * Lw / W.Vs; return { a, d, T2, ok: a >= W.I && d <= W.dropMax / 100, okA: a >= W.I, okD: d <= W.dropMax / 100 }; };
  let best: number | null = null; for (let n = 40; n >= -3; n--) { if (okSize(n).ok) { best = n; break; } }
  const bestA = best !== null ? Math.PI * awgD(best) ** 2 / 4 * 1e6 : NaN;
  let need: number | null = null;
  for (const a of IEC) { const d = 2 * Math.sqrt(a * 1e-6 / Math.PI); const gg: Geom = { A: a * 1e-6, Dc: d, ds: d, lay: 1, solid: true }; const am = wAmp(gg, W, ins.T) * fb, T2 = wTemp(gg, Ieq, W), dd = W.I * wRp(gg, T2) * Lw / W.Vs; if (am >= W.I && dd <= W.dropMax / 100) { need = a; break; } }
  const fuse = FUSES.find(v => v >= W.I / 0.75) || 100;
  const tFuse = 0.7 * fuse * fuse / (W.If * W.If);
  return { W, g, ins, fb, Ieq, Tc, Tc1, amp1, amp, Lw, R, drop, awgEq, S, x, rac, racSolid, xs, tMelt, tIns, preece, best, bestA, need, okSize, fuse, tFuse, kIns, kMelt };
}
export type WResult = ReturnType<typeof wSolve>;

export function wChecks(r: WResult): ChkRow[] {
  const W = r.W, ins = r.ins;
  return [
    { label: 'Conductor temperature', value: degC(r.Tc), limit: `${ins.name}, bundle ×${r.fb}`, st: verdict((ins.T - W.Ta) / Math.max(r.Tc - W.Ta, 1e-6), 1.1, 1), margin: r.Tc <= ins.T ? 'OK' : 'too hot' },
    { label: 'Current vs ampacity', value: eng(W.I, 'A'), limit: `${eng(r.amp, 'A')} here`, st: verdict(r.amp / W.I, 1.25, 1), margin: `${(r.amp / W.I).toFixed(2)}×` },
    { label: 'Voltage drop', value: pct(r.drop / W.Vs, 2), limit: `${eng(r.drop, 'V')}, ${W.run === 'rt' ? 'there and back' : 'one way'}`, st: verdict(W.dropMax / 100 / (r.drop / W.Vs), 1, 0.85), margin: `max ${W.dropMax} %` },
    { label: 'Fault: insulation limit', value: eng(r.tIns, 's'), limit: `${ins.sc} °C at ${eng(W.If, 'A')}`, st: verdict(r.tIns / W.tclear, 2, 1), margin: `${n3(r.tIns / W.tclear, 2)}× clearing` },
    { label: 'Fault: melting', value: eng(r.tMelt, 's'), limit: 'Onderdonk', st: verdict(r.tMelt / W.tclear, 5, 1), margin: `${n3(r.tMelt / W.tclear, 2)}×` },
    { label: `Skin effect at ${eng(W.f, 'Hz')}`, value: `${r.rac.toFixed(2)}× Rdc`, limit: r.g.solid ? 'solid wire' : `per strand, ${n3(r.g.ds * 1e3, 2)} mm`, st: r.rac > 1.2 ? 'warn' : 'ok', margin: r.rac > 1.2 ? 'use litz' : 'OK' },
    { label: 'Ambient vs rating', value: `${W.Ta} °C`, limit: `rating ${ins.T} °C`, st: verdict((ins.T - W.Ta) / 20, 1, 0.5), margin: ins.T - W.Ta >= 20 ? 'OK' : 'little room' },
  ];
}
export function wWarn(r: WResult): string[] {
  const W = r.W, out: string[] = [];
  if (r.Tc > r.ins.T) out.push(`Conductor at ${degC(r.Tc)} at ${eng(W.I, 'A')}, rating ${r.ins.T} °C (${r.ins.name}${r.fb < 1 ? `, bundle ×${r.fb}` : ''}). Use ${r.best !== null ? awgName(r.best) + ' AWG' : 'a larger size'} or a higher insulation class.`);
  if (r.drop / W.Vs > W.dropMax / 100) out.push(`Drop ${pct(r.drop / W.Vs, 2)} over ${eng(r.Lw, 'm')} of wire, limit ${W.dropMax} %. ${r.best !== null ? `${awgName(r.best)} AWG (${n3(r.bestA, 3)} mm²)${r.need ? ` or ${r.need} mm²` : ''} meets it.` : 'No AWG size in the table meets it.'}`);
  if (r.tIns < W.tclear) out.push(`At ${eng(W.If, 'A')} the insulation reaches its ${r.ins.sc} °C limit after ${eng(r.tIns, 's')}, before the ${eng(W.tclear, 's')} clearing time. The suggested ${r.fuse} A fast fuse opens in about ${eng(r.tFuse, 's')}.`);
  if (r.rac > 1.2) out.push(`Skin depth ${um(skinDepth(W.f))} at ${eng(W.f, 'Hz')}: Rac is ${r.rac.toFixed(2)}× Rdc. Use litz with strands under ${um(2 * skinDepth(W.f))}.`);
  if (!r.g.solid) out.push('Skin effect counted per strand only. The proximity effect between plain strands adds AC loss. Litz wire avoids it.');
  if (W.nb > 3) out.push(`Bundle of ${W.nb} loaded wires: NEC adjustment ×${r.fb}. Temperature shown for one wire at ${eng(r.Ieq, 'A')} in free air.`);
  return out;
}
/** the engine's R(f) / Rdc for a wire tline variant of this gauge far above its plane (the skin form R = sqrt(Rdc² + (ks sqrt f)²)) */
export function engineRacWire(r: WResult) {
  const W = r.W, d = Math.sqrt(4 * r.g.A / Math.PI), rdc = 4 * RHO / (Math.PI * d * d), ks = Math.sqrt(Math.PI * 4e-7 * Math.PI * RHO) / (Math.PI * d);
  return Math.sqrt(rdc * rdc + ks * ks * W.f) / rdc;
}
export { clamp, mm };
