// Via current, heat and signal, Advanced view: the math (pure). Reference: the design mockup (via), report
// calc-deep-pcb.md section 2. Barrel: A = pi t (d + t). Current: the barrel unrolled as an outer trace of width pi (d + t)
// and thickness t in the IPC-2152 fit (Brooks and Adam show a via runs cooler than a trace of the same section, so this is on
// the safe side), and IPC-2221 on A. L and C: Johnson and Graham. Stub: quarter wave, f = c / (4 l sqrt(er)). Thermal: barrel
// and fill in parallel, h / (k A), the laminate between the vias in parallel with them. Fab: IPC-2221 land L = a + 2b + c,
// plating IPC-6012 (class 2: 20 um average, class 3: 25 um, microvia 12 um).
import { MIL, C0, KCU, rhoT, eng, n3, mm, um, verdict, type ChkRow } from '../pcbphys';

export type ViState = Record<string, any>;
export const viDefaults = (): ViState => ({ tab: 'current', type: 'through', cls: '2', fill: 'open', d: 0.3e-3, tp: 25e-6, h: 1.6e-3, pad: 0.6e-3, anti: 1.0e-3, er: 4.3, tand: 0.02, I: 4, dT: 20, Ta: 50, tw: 2.5e-3, tt: 47.9e-6, htol: 0.05e-3, ring: 0.05e-3, lvl: 'C', drillAdd: 0.1e-3, padL: 3.0e-3, padW: 3.0e-3, pitch: 1.0e-3, P: 1.5, kfr4: 0.3, rate: 25e9, depth: 0.2e-3, back: 'no', resid: 0.2e-3, z0: 50 });
export const FILL: Record<string, { k: number; name: string }> = { open: { k: 0, name: 'Open or tented' }, epoxy: { k: 0.5, name: 'Epoxy, plugged' }, cond: { k: 3.5, name: 'Conductive paste' }, cu: { k: 385, name: 'Copper filled' } };
export const VTYPE: Record<string, Record<string, number>> = { through: { d: 0.3e-3, tp: 25e-6, h: 1.6e-3, pad: 0.6e-3, anti: 1.0e-3, drillAdd: 0.1e-3 }, blind: { d: 0.2e-3, tp: 20e-6, h: 0.4e-3, pad: 0.45e-3, anti: 0.8e-3, drillAdd: 0.05e-3 }, micro: { d: 0.1e-3, tp: 15e-6, h: 0.08e-3, pad: 0.25e-3, anti: 0.5e-3, drillAdd: 0 } };
export const LVL: Record<string, number> = { A: 0.4e-3, B: 0.25e-3, C: 0.2e-3 };
/** IPC-6012 plating, average in the hole (um): class 2 20, class 3 25, microvia 12 */
export const platingReq = (type: string, cls: string) => (type === 'micro' ? 12e-6 : cls === '3' ? 25e-6 : 20e-6);

export function viaOne(V: ViState, d = V.d, tp = V.tp, h = V.h) {
  const A = Math.PI * tp * (d + tp), Wm = Math.PI * (d + tp);
  const Rv = (T: number) => rhoT(T) * h / A;
  const I2152 = (dT: number) => Math.sqrt(dT * Math.pow(Wm / MIL, 1.15) * (tp / MIL) / 215.3);
  const I2221 = (dT: number) => 0.048 * Math.pow(dT, 0.44) * Math.pow(A / (MIL * MIL), 0.725);
  const rise = (I: number) => 215.3 * I * I * Math.pow(Wm / MIL, -1.15) * Math.pow(tp / MIL, -1);
  const kf = FILL[V.fill].k, thB = h / (KCU * A), thF = kf > 0 ? h / (kf * Math.PI * d * d / 4) : Infinity, th1 = 1 / (1 / thB + 1 / thF);
  return { A, Wm, Rv, I2152, I2221, rise, thB, thF, th1 };
}
export function viSolve(V0: ViState) {
  const V = V0, o = viaOne(V), micro = V.type !== 'through';
  const I1 = o.I2152(V.dT), need = Math.max(1, Math.ceil(V.I / I1 - 1e-9));
  const riseN = (n: number) => o.rise(V.I / n);
  const n = need, Tv = V.Ta + riseN(n), R = o.Rv(Tv) / n;
  const trI = Math.sqrt(V.dT * Math.pow(V.tw / MIL, 1.15) * (V.tt / MIL) / 215.3);
  const trMatch = Math.ceil(trI / I1 - 1e-9);
  // parasitics, Johnson and Graham (inch units inside)
  const hin = V.h / 0.0254, din = V.d / 0.0254, L = 5.08 * hin * (Math.log(4 * hin / din) + 1) * 1e-9;
  const Cp = 1.41 * V.er * hin * (V.pad / 0.0254) / ((V.anti - V.pad) / 0.0254) * 1e-12;
  const Zbar = 60 / Math.sqrt(V.er) * Math.log(V.anti / (V.d + 2 * V.tp)); // barrel inside the antipad as a coax
  const stub = micro ? 0 : V.back === 'yes' ? V.resid : Math.max(0, V.h - V.depth);
  const fStub = stub > 0 ? C0 / (4 * stub * Math.sqrt(V.er)) : Infinity, fNyq = V.rate / 2;
  // fab
  const drill = V.d + V.drillAdd, aspect = V.h / drill, padMin = V.d + V.htol + 2 * V.ring + LVL[V.lvl];
  const ringReal = (V.pad - (V.d + V.htol) - LVL[V.lvl]) / 2;
  const platReq = platingReq(V.type, V.cls);
  const antiGap = (V.anti - V.pad) / 2;
  // thermal pad array
  const dd = V.d + 2 * V.tp, edge = 0.15e-3;
  // vias closer than one plated diameter centre to centre would merge: a pitch below dd (or 0) counts the vias that fit
  // at dd, so the count stays finite (pitch 0 made it Infinity and the pad drawing ran out of memory, HX3-3); the
  // Hole spacing check still fails such a pitch
  const pitchFit = (p: number) => (p >= dd ? p : dd);
  const nx = Math.max(1, Math.floor((V.padL - dd - 2 * edge) / pitchFit(V.pitch) + 1e-9) + 1), ny = Math.max(1, Math.floor((V.padW - dd - 2 * edge) / pitchFit(V.pitch) + 1e-9) + 1);
  const arr = (pitch: number, fill: string) => { const vv = { ...V, fill, pitch }; const oo = viaOne(vv); const pf = pitchFit(pitch); const ax = Math.max(1, Math.floor((V.padL - dd - 2 * edge) / pf + 1e-9) + 1), ay = Math.max(1, Math.floor((V.padW - dd - 2 * edge) / pf + 1e-9) + 1), nn = ax * ay; const Arem = Math.max(V.padL * V.padW - nn * Math.PI * dd * dd / 4, 0); const thFR = V.h / (V.kfr4 * Arem); return { n: nn, nx: ax, ny: ay, th: 1 / (nn / oo.th1 + 1 / thFR), thFR }; };
  const A0 = arr(V.pitch, V.fill), dTpad = V.P * A0.th;
  return { V, o, I1, I2221: o.I2221(V.dT), need, n, Tv, R, trI, trMatch, L, Cp, Zbar, stub, fStub, fNyq, drill, aspect, padMin, ringReal, platReq, antiGap, A0, arr, dTpad, nx, ny, dd, pitchFit, micro, riseN };
}
export type ViResult = ReturnType<typeof viSolve>;

export function viChecks(r: ViResult): ChkRow[] {
  const V = r.V, thr = V.type === 'through';
  const arLim = thr ? [8, 10] : [0.75, 1];
  const fill = V.fill === 'open';
  return [
    { label: `Current, ${r.n} via${r.n > 1 ? 's' : ''}`, value: eng(V.I, 'A'), limit: `${eng(r.I1, 'A')} each for +${V.dT} °C`, st: verdict(r.n * r.I1 / V.I, 1, 0.9), margin: `${(r.n * r.I1 / V.I).toFixed(2)}×` },
    { label: 'Vias vs trace', value: `${r.n} vias`, limit: `${r.trMatch} match the trace, ${eng(r.trI, 'A')}`, st: r.n >= r.trMatch ? 'ok' : 'warn', margin: r.n >= r.trMatch ? 'OK' : `use ${r.trMatch}` },
    { label: 'Aspect ratio (drill)', value: `${r.aspect.toFixed(1)} : 1`, limit: thr ? '≤ 8 standard, 10 advanced' : '≤ 0.75 : 1 microvia', st: r.aspect <= arLim[0] ? 'ok' : r.aspect <= arLim[1] ? 'warn' : 'bad', margin: r.aspect <= arLim[0] ? 'OK' : r.aspect <= arLim[1] ? 'advanced' : 'too deep' },
    { label: 'Plating thickness', value: um(V.tp), limit: `class ${V.cls}: ${um(r.platReq)} average`, st: verdict(V.tp / r.platReq, 1, 0.9), margin: V.tp >= r.platReq ? 'OK' : 'thin' },
    V.type === 'micro' ? { label: 'Capture pad (laser via)', value: mm(V.pad), limit: 'IPC-2226, fab rules', st: 'info', margin: 'fab rule' } : { label: 'Pad (IPC-2221 land)', value: mm(V.pad), limit: `min ${mm(r.padMin)}, level ${V.lvl}`, st: verdict(V.pad / r.padMin, 1, 0.95), margin: r.ringReal >= V.ring ? 'OK' : 'breakout' },
    { label: 'Antipad clearance', value: mm(r.antiGap), limit: 'to the plane, ≥ 0.15 mm', st: verdict(r.antiGap / 0.15e-3, 1, 0.8), margin: r.antiGap >= 0.15e-3 ? 'OK' : 'tight' },
    { label: 'Stub resonance', value: isFinite(r.fStub) ? eng(r.fStub, 'Hz') : 'no stub', limit: `Nyquist ${eng(r.fNyq, 'Hz')}`, st: verdict(r.fStub / r.fNyq, 3, 2), margin: isFinite(r.fStub) ? `${(r.fStub / r.fNyq).toFixed(1)}× Nyquist` : 'OK' },
    { label: 'Thermal pad rise', value: `${r.dTpad.toFixed(1)} °C`, limit: `${r.A0.n} vias, ${eng(V.P, 'W')}`, st: verdict(20 / r.dTpad, 1, 0.7), margin: `${n3(r.A0.th, 3)} K/W` },
    { label: 'Via fill in pad', value: FILL[V.fill].name, limit: fill ? 'solder wicking' : 'filled and capped', st: fill ? 'warn' : 'ok', margin: fill ? 'tent or fill' : 'OK' },
    { label: 'Hole spacing', value: mm(V.pitch - r.drill), limit: 'drill wall to wall ≥ 0.2 mm', st: verdict((V.pitch - r.drill) / 0.2e-3, 1, 0.9), margin: V.pitch - r.drill >= 0.2e-3 ? 'OK' : 'too close' },
  ];
}
export function viWarn(r: ViResult): string[] {
  const V = r.V, out: string[] = [];
  if (r.n * r.I1 < V.I) out.push(`${eng(V.I, 'A')} needs ${r.need} vias of this size for +${V.dT} °C.`);
  if (r.n < r.trMatch) out.push(`The ${mm(V.tw)} trace carries ${eng(r.trI, 'A')} at the same rise. Use ${r.trMatch} vias to match it.`);
  if (r.fStub < 3 * r.fNyq) out.push(`${mm(r.stub)} stub resonates at ${eng(r.fStub, 'Hz')}, ${(r.fStub / r.fNyq).toFixed(1)}× the ${eng(r.fNyq, 'Hz')} Nyquist frequency of ${eng(V.rate, 'b/s')}. Back-drill to ${mm(V.resid)} (${eng(C0 / (4 * V.resid * Math.sqrt(V.er)), 'Hz')}), route on a layer near the bottom, or use a blind via.`);
  if (r.aspect > (V.type === 'through' ? 8 : 0.75)) out.push(`Aspect ratio ${r.aspect.toFixed(1)} : 1 exceeds ${V.type === 'through' ? '8 : 1' : '0.75 : 1'}. Plating thins in the middle of the hole. Use a hole of ${mm(V.h / (V.type === 'through' ? 8 : 0.75) - V.drillAdd)} or larger.`);
  if (V.type !== 'micro' && V.pad < r.padMin) out.push(`Pad ${mm(V.pad)} is under the IPC-2221 minimum of ${mm(r.padMin)} (hole + tolerance + 2 × ring + level ${V.lvl} allowance). Drill wander can break out. Use a ${mm(r.padMin)} pad.`);
  if (V.tp < r.platReq) out.push(`IPC-6012 class ${V.cls} requires ${um(r.platReq)} average plating in the hole.`);
  if (V.fill === 'open') out.push('Open vias in a thermal pad wick solder from the joint. Tent, plug, or fill and cap them (IPC-4761 type VII), or place them at the pad edge.');
  return out;
}
/** |S21| in dB of a 50 ohm line with an open stub of length l, the barrel as a coax of impedance Zbar */
export function s21Stub(r: ViResult, f: number, l: number): number {
  const V = r.V;
  if (!(l > 0)) return 0;
  const b = 2 * Math.PI * f * Math.sqrt(V.er) / C0, a = Math.PI * f * Math.sqrt(V.er) * V.tand / C0;
  // tanh(gamma l) = (sinh 2al + j sin 2bl) / (cosh 2al + cos 2bl)
  const den = Math.cosh(2 * a * l) + Math.cos(2 * b * l), th = [Math.sinh(2 * a * l) / den, Math.sin(2 * b * l) / den];
  const y = [th[0] / r.Zbar, th[1] / r.Zbar], d = [2 + V.z0 * y[0], V.z0 * y[1]];
  return 20 * Math.log10(2 / Math.hypot(d[0], d[1]));
}
