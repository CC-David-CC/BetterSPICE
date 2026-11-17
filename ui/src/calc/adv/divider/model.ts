// Voltage divider, Advanced view (the design mockup, section 3): the best standard pairs, the worst case
// over tolerance, TCR and temperature (2⁴ corners for two discrete parts, ratio tolerance and tracking for a network),
// an ADC input as the load (pin leakage × Rth, the sampling capacitor settling through Rth + Rsw, Microchip ADC notes,
// and the charge-sharing steady state with Cf at the pin), ratings (thick-film power derated from 70 °C to 0 at 155 °C,
// working voltage, the clamp current at a surge) and a Monte Carlo at 25 °C and at T max. Pure.
import { par, clamp, drawer, rngM, serVals, aroundS, eng, pct, sgn, verdict, type Row } from '../analog-lib';
import type { DividerState } from './defaults';
export type { DividerState } from './defaults';
export { defaults } from './defaults';

/** typical thick-film chip resistors: power at 70 °C and working voltage */
export const PKG: Record<string, { p: number; v: number }> = { '0402': { p: 0.063, v: 50 }, '0603': { p: 0.1, v: 75 }, '0805': { p: 0.125, v: 150 }, '1206': { p: 0.25, v: 200 }, '2512': { p: 1, v: 500 } };
export const PKG_ORDER = ['0402', '0603', '0805', '1206', '2512'];
/** the power derating of thick-film chip resistors: full to 70 °C, zero at 155 °C */
export const derate = (T: number) => clamp((155 - T) / (155 - 70), 0, 1);

export interface DvPair { r1: number; r2: number; v: number; err: number; i: number }
/** the best pairs for vo from vin, R1 + R2 within half a decade of rtot, ranked by |error| then by closeness to rtot */
export function dvPairs(vin: number, vo: number, rtot: number, ser: string, rl: number): DvPair[] {
  if (!(vin > 0) || !(vo > 0) || vo >= vin || !(rtot > 0)) return [];
  const out: DvPair[] = [], seen = new Set<string>();
  for (const r2 of serVals(ser, rtot / 40, rtot * 1.2)) {
    const q = par(r2, rl), r1x = q * (vin / vo - 1);
    if (!(r1x > 0)) continue;
    for (const r1 of aroundS(r1x, ser)) {
      if (r1 + r2 < rtot / 3.16 || r1 + r2 > rtot * 3.16) continue;
      const k = r1 + '/' + r2;
      if (seen.has(k)) continue;
      seen.add(k);
      const v = vin * q / (r1 + q);
      out.push({ r1, r2, v, err: v / vo - 1, i: vin / (r1 + q) });
    }
  }
  out.sort((a, b) => (Math.abs(Math.abs(a.err) - Math.abs(b.err)) > 1e-9 ? Math.abs(a.err) - Math.abs(b.err) : Math.abs(Math.log((a.r1 + a.r2) / rtot)) - Math.abs(Math.log((b.r1 + b.r2) / rtot))));
  return out.slice(0, 8);
}
/** charge-sharing error of a sampling ADC behind the divider: Cf at the pin, Cs taken from 0 V each sample (multiplexed
 *  or reset). a = Cs/(Cs+Cf), e = exp(−1/(fs·Rth·Cf)), v_before = V(1−e)/(1 − (1−a)e), the sample is v_before(1 − a).
 *  Without Cf: what is left of V after the sampling time through Rth + Rsw. */
export function sampErr(o: DividerState, rth: number, V: number): number {
  if (o.load !== 'adc' || o.cstart === 'keep') return 0;
  if (!(o.cf > 0)) return V * Math.exp(-o.tacq / ((rth + o.rsw) * o.cs));
  const a = o.cs / (o.cs + o.cf), e = Math.exp(-1 / (o.fsamp * rth * o.cf)), vb = V * (1 - e) / (1 - (1 - a) * e);
  return V - vb * (1 - a);
}

export interface DividerResult {
  o: DividerState; rl: number; pairs: DvPair[]; r1: number; r2: number; k: number; rth: number; lsb: number; kLo: number; kHi: number; c25: [number, number];
  leak: number; se: number; corners: { lo: number; typ: number; hi: number }[]; vNom: number; errTol: number; errTc: number; budget: [string, number][]; errWorst: number;
  mc25: number[]; mcHot: number[]; pR1: number; pR2: number; vthAbs: number; clampI: number; pR1abs: number; pAllow: number; iq: number; fsMargin: number;
  rthMax: number; tSettleCs: number; tauIn: number; tStep: number; corner: (T: number) => [number, number];
}

export function dvSolve(o: DividerState): DividerResult {
  const rl = o.load === 'res' ? o.rl : Infinity;
  const pairs = dvPairs(o.vinNom, o.voutT, o.rtot, o.series, rl);
  let r1 = o.r1, r2 = o.r2;
  if (o.mode === 'pick' && pairs.length) { const p = pairs[clamp(o.pick, 0, pairs.length - 1)]; r1 = p.r1; r2 = p.r2; }
  const ratio = (a: number, b: number) => par(b, rl) / (a + par(b, rl)), k = ratio(r1, r2), rth = par(par(r1, r2), rl);
  const lsb = o.vfs / 2 ** o.bits, t = o.tol / 100, tc = o.tcr * 1e-6;
  // the worst-case ratio at temperature T: each R at its tolerance limit and its TCR in either direction
  const corner = (T: number): [number, number] => {
    const dT = T - 25, s = [-1, 1];
    let lo = Infinity, hi = -Infinity;
    if (o.trk === 'discrete') { for (const a of s) for (const b of s) for (const c of s) for (const d of s) { const x = ratio(r1 * (1 + a * t) * (1 + c * tc * dT), r2 * (1 + b * t) * (1 + d * tc * dT)); lo = Math.min(lo, x); hi = Math.max(hi, x); } }
    else { for (const a of s) for (const c of s) { const x = ratio(r1, r2 * (1 + a * t) * (1 + c * o.trkppm * 1e-6 * dT)); lo = Math.min(lo, x); hi = Math.max(hi, x); } }
    return [lo, hi];
  };
  const c25 = corner(25), cLo = corner(o.tmin), cHi = corner(o.tmax), kLo = Math.min(c25[0], cLo[0], cHi[0]), kHi = Math.max(c25[1], cLo[1], cHi[1]);
  const leak = o.load === 'adc' ? o.ileak * rth : 0;
  const se = sampErr(o, rth, o.vinNom * k);
  const voutAt = (vin: number) => ({ lo: vin * kLo - leak - sampErr(o, rth, vin * kLo), typ: vin * k, hi: vin * kHi + leak });
  const corners = [o.vinMin, o.vinNom, o.vinMax].map(voutAt);
  const vNom = o.vinNom * k;
  const errTol = (c25[1] - k) / k, errTc = (kHi - k) / k - errTol;
  const budget: [string, number][] = [['Resistor tolerance', errTol * vNom], [`Tempco over ${o.tmin} to ${o.tmax} °C`, errTc * vNom], ...(o.load === 'adc' ? [['Pin leakage × Rth', leak], ['Sampling (charge sharing)', se]] as [string, number][] : [])];
  const errWorst = budget.reduce((a, b) => a + Math.abs(b[1]), 0);
  // Monte Carlo at 25 °C and at T max
  const dr = drawer(o.dist, 5), mc25: number[] = [], mcHot: number[] = [], R = rngM(9);
  for (let i = 0; i < 3000; i++) {
    const a = r1 * (1 + t * dr()), b = o.trk === 'discrete' ? r2 * (1 + t * dr()) : r1 * (r2 / r1) * (1 + t * dr()), x = ratio(a, b);
    mc25.push((x / k - 1) * vNom / lsb);
    const dT = o.tmax - 25, tA = o.trk === 'discrete' ? (2 * R() - 1) * tc : 0, tB = o.trk === 'discrete' ? (2 * R() - 1) * tc : (2 * R() - 1) * o.trkppm * 1e-6;
    mcHot.push((ratio(a * (1 + tA * dT), b * (1 + tB * dT)) / k - 1) * vNom / lsb);
  }
  // power, voltage, overvoltage
  const pR1 = (o.vinMax * (1 - k)) ** 2 / r1, pR2 = (o.vinMax * k) ** 2 / r2;
  const vthAbs = o.vabs * kHi, clampI = vthAbs > o.vclamp && o.load === 'adc' ? (vthAbs - o.vclamp) / rth : 0, voAbs = o.load === 'adc' ? Math.min(vthAbs, o.vclamp) : vthAbs;
  const pR1abs = (o.vabs - voAbs) ** 2 / r1, pkg = PKG[o.pkg] ?? PKG['0603'], pAllow = pkg.p * derate(o.tmax);
  const iq = o.vinNom / (r1 + par(r2, rl)), fsMargin = o.vfs - corners[2].hi;
  const rthMax = o.tacq / (o.cs * (o.bits + 1) * Math.LN2) - o.rsw, tSettleCs = o.rsw * o.cs * (o.bits + 1) * Math.LN2;
  const tauIn = rth * o.cf, tStep = tauIn * (o.bits + 1) * Math.LN2;
  return { o, rl, pairs, r1, r2, k, rth, lsb, kLo, kHi, c25, leak, se, corners, vNom, errTol, errTc, budget, errWorst, mc25, mcHot, pR1, pR2, vthAbs, clampI, pR1abs, pAllow, iq, fsMargin, rthMax, tSettleCs, tauIn, tStep, corner };
}

const L = (r: DividerResult, v: number) => `${(v / r.lsb).toFixed(1)} LSB`;
export function dvChecks(r: DividerResult): Row[] {
  const o = r.o, wv = o.vabs - (o.load === 'adc' ? Math.min(r.vthAbs, o.vclamp) : r.vthAbs), pk = PKG[o.pkg] ?? PKG['0603'];
  const rows: Row[] = [
    { label: 'Output at Vin max, worst', value: eng(r.corners[2].hi, 'V'), limit: `ADC full scale ${eng(o.vfs, 'V')}`, st: r.fsMargin >= 0.02 * o.vfs ? 'ok' : r.fsMargin >= 0 ? 'warn' : 'bad', margin: r.fsMargin >= 0 ? eng(r.fsMargin, 'V') + ' spare' : 'clips' },
    { label: 'Error at Vin nominal, worst', value: pct(r.errWorst / r.vNom, 2), limit: `allowed ${o.errMax} %`, st: verdict(o.errMax / 100 / (r.errWorst / r.vNom), 1, 0.8), margin: L(r, r.errWorst) },
    { label: 'Divider current', value: eng(r.iq, 'A'), limit: `budget ${eng(o.iqMax, 'A')}`, st: verdict(o.iqMax / r.iq, 1, 0.9), margin: eng(r.iq * o.vinNom, 'W') },
    { label: 'R1 power at Vin max', value: eng(r.pR1, 'W'), limit: `${o.pkg}: ${eng(r.pAllow, 'W')} at ${o.tmax} °C`, st: verdict(r.pAllow / r.pR1, 2, 1), margin: `${(r.pAllow / r.pR1).toFixed(1)}×` },
    { label: `R1 power at ${eng(o.vabs, 'V')} surge`, value: eng(r.pR1abs, 'W'), limit: `${eng(r.pAllow, 'W')} rated`, st: verdict(r.pAllow / r.pR1abs, 1, 0.5), margin: `${(r.pAllow / r.pR1abs).toFixed(1)}×` },
    { label: 'R1 voltage, surge', value: eng(wv, 'V'), limit: `${o.pkg} working ${eng(pk.v, 'V')}`, st: verdict(pk.v / wv, 1.25, 1), margin: pk.v >= wv ? 'OK' : 'over' },
  ];
  if (o.load === 'adc') rows.push(
    { label: 'Clamp current, surge', value: eng(r.clampI, 'A'), limit: `pin limit ${eng(o.iinj, 'A')}`, st: r.clampI === 0 ? 'ok' : verdict(o.iinj / r.clampI, 2, 1), margin: r.clampI === 0 ? 'none' : `${(o.iinj / r.clampI).toFixed(1)}×` },
    { label: 'Sampling error', value: L(r, r.se), limit: o.cf > 0 ? `Cf ${eng(o.cf, 'F')}, ${eng(o.fsamp, 'Hz')}` : `tacq ${eng(o.tacq, 's')}`, st: r.se <= r.lsb / 2 ? 'ok' : r.se <= 2 * r.lsb ? 'warn' : 'bad', margin: r.se <= r.lsb / 2 ? '≤ ½ LSB' : 'reads low' },
    { label: 'Leakage error', value: L(r, r.leak), limit: `${eng(o.ileak, 'A')} × ${eng(r.rth, 'Ω')}`, st: r.leak <= r.lsb / 2 ? 'ok' : r.leak <= 2 * r.lsb ? 'warn' : 'bad', margin: eng(r.leak, 'V') },
    o.cf > 0 ? { label: 'Cs settling through Rsw', value: eng(r.tSettleCs, 's'), limit: `tacq ${eng(o.tacq, 's')}`, st: verdict(o.tacq / r.tSettleCs, 1.2, 1), margin: `${(o.tacq / r.tSettleCs).toFixed(1)}×` }
      : { label: 'Rth, direct sampling', value: eng(r.rth, 'Ω'), limit: `max ${eng(r.rthMax, 'Ω')}`, st: verdict(r.rthMax / r.rth, 1, 0.5), margin: r.rth <= r.rthMax ? 'OK' : 'add Cf' });
  if (o.load === 'res') rows.push({ label: 'Load vs divider', value: eng(o.rl, 'Ω'), limit: `Rth ${eng(r.rth, 'Ω')}`, st: verdict(o.rl / par(r.r1, r.r2), 10, 3), margin: 'in the ratio' });
  return rows;
}
export function dvWarnings(r: DividerResult): string[] {
  const o = r.o, w: string[] = [];
  if (r.fsMargin < 0) w.push(`Worst-case output at Vin max is ${eng(r.corners[2].hi, 'V')}, above the ${eng(o.vfs, 'V')} full scale. Lower the target to ${eng(o.voutT * (o.vfs * 0.98) / r.corners[2].hi, 'V')}.`);
  if (r.se > r.lsb / 2) w.push(o.cf > 0
    ? `Sampling error ${(r.se / r.lsb).toFixed(1)} LSB. Each sample takes Cs·V from Cf, and the divider replaces it at an average ${eng(o.cs * r.vNom * o.fsamp, 'A')}. ${o.fsamp * r.rth * o.cf > 3 ? 'With Rth·Cf ≫ 1/fs the error is Rth·Cs·fs·V and a larger Cf does not reduce it. ' : ''}Use Rth ≤ ${eng((r.lsb / 2) / (o.cs * o.fsamp * r.vNom), 'Ω')}, a lower sample rate or a buffer.`
    : `Without Cf, Rth ${eng(r.rth, 'Ω')} does not settle Cs ${eng(o.cs, 'F')} within ${eng(o.tacq, 's')}. Rth ≤ ${eng(Math.max(r.rthMax, 0), 'Ω')} is required. Add Cf (10 nF to 100 nF) or lengthen the sampling time.`);
  if (r.leak > r.lsb / 2) w.push(`Pin leakage ${eng(o.ileak, 'A')} through ${eng(r.rth, 'Ω')} shifts the reading by ${(r.leak / r.lsb).toFixed(1)} LSB. Lower the divider resistance or add a buffer.`);
  if (r.clampI > o.iinj) w.push(`A ${eng(o.vabs, 'V')} surge drives ${eng(r.clampI, 'A')} into the pin clamp diode, limit ${eng(o.iinj, 'A')}. Raise R1, or add a series resistor and an external clamp.`);
  if (r.pR1abs > r.pAllow) w.push(`R1 dissipates ${eng(r.pR1abs, 'W')} at ${eng(o.vabs, 'V')}, above the ${o.pkg} rating of ${eng(r.pAllow, 'W')} at ${o.tmax} °C. Use a larger package or check the pulse rating.`);
  if (r.iq > o.iqMax) w.push(`Divider current ${eng(r.iq, 'A')} exceeds the ${eng(o.iqMax, 'A')} budget. Use R1 + R2 ≥ ${eng(o.vinNom / o.iqMax, 'Ω')}. Leakage and sampling error rise with it.`);
  if (o.mode === 'pick' && !r.pairs.length) w.push(`No pair for ${eng(o.voutT, 'V')} from ${eng(o.vinNom, 'V')}. The output must be below the input. Typed values shown.`);
  return w;
}
/** the smallest package that takes R1's power (normal and surge) and the surge voltage */
export const pkgNeed = (r: DividerResult) => PKG_ORDER.find(p => PKG[p].p * derate(r.o.tmax) >= Math.max(r.pR1abs, r.pR1) && PKG[p].v >= r.o.vabs) || '2512';
/** the output an operating point of the placed divider shows: the ratio less the leakage drop through Rth */
export const vOutPlaced = (r: DividerResult) => r.vNom - r.leak;
export const errFromTarget = (r: DividerResult) => sgn((r.vNom / r.o.voutT - 1) * 100, 2, ' %');
