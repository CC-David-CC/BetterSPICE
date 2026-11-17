// Attenuator pads, Advanced view: Pi, T, bridged T and the minimum-loss L, equal or unequal port impedances (ported from
// the design mockup, section 4). Exact values from the two-port Z-parameters (Pi and T with unequal
// ports), the bridged-T formulas (ITT, Reference Data for Radio Engineers) and the minimum-loss L (Wikipedia,
// Attenuator (electronics)); the rounded pad is then worked out by nodal analysis: attenuation (transducer loss), return
// loss at both ports, the power in each resistor for a matched, open, shorted and reversed load (V²/R), the response with
// the package ESL and Cp, a Monte Carlo of the tolerance and the match with a mismatched load. Pure.
import { cx, db, mna, Gy, TWO_PI, logspace, drawer, nearestS, eng, sgn, verdict, type C, type El, type Row } from '../analog-lib';

import type { Topo, AttenState } from './defaults';
export type { Topo, AttenState } from './defaults';
export { defaults } from './defaults';

/** typical thick-film chip resistors: rated power at 70 °C, ESL and Cp of the package */
export const PADPKG: Record<string, { p: number; l: number; c: number }> = { '0402': { p: 0.063, l: 0.4e-9, c: 0.03e-12 }, '0603': { p: 0.1, l: 0.5e-9, c: 0.05e-12 }, '0805': { p: 0.125, l: 0.7e-9, c: 0.07e-12 }, '1206': { p: 0.25, l: 1.0e-9, c: 0.1e-12 }, '2010': { p: 0.75, l: 1.3e-9, c: 0.15e-12 }, '2512': { p: 1, l: 1.5e-9, c: 0.2e-12 } };
export const PADPKG_ORDER = ['0402', '0603', '0805', '1206', '2010', '2512'];
export const TOPO_NAME: Record<Topo, string> = { pi: 'Pi', t: 'T', bt: 'bridged T', L: 'minimum-loss L' };

export interface Exact { vals: number[]; names: string[]; lmin: number; db: number; ok: boolean }
/** the exact pad for dB between z1 (port 1) and z2 (port 2) */
export function atExact(topo: Topo, dB: number, z1: number, z2: number): Exact {
  const K = 10 ** (dB / 20), A = 1 / K, hiZ = Math.max(z1, z2), loZ = Math.min(z1, z2), rho = hiZ / loZ;
  const lmin = rho > 1 ? db(Math.sqrt(rho) + Math.sqrt(rho - 1)) : 0;
  if (topo === 'L') {
    const rs = Math.sqrt(hiZ * (hiZ - loZ)), rp = loZ * Math.sqrt(hiZ / (hiZ - loZ));
    return { vals: [rs, rp], names: z1 >= z2 ? ['R1 series (in)', 'R2 shunt (out)'] : ['R1 shunt (in)', 'R2 series (out)'], lmin, db: lmin, ok: rho > 1 };
  }
  if (topo === 'bt') return { vals: [z1, z1, z1 / (K - 1), z1 * (K - 1)], names: ['R1 series', 'R2 series', 'R3 shunt', 'R4 bridge'], lmin: 0, db: dB, ok: K > 1 };
  const z11 = z1 * (1 + A * A) / (1 - A * A), z22 = z2 * (1 + A * A) / (1 - A * A), z21 = 2 * A * Math.sqrt(z1 * z2) / (1 - A * A);
  if (topo === 't') { const v = [z11 - z21, z21, z22 - z21]; return { vals: v, names: ['R1 series (in)', 'R2 shunt', 'R3 series (out)'], lmin, db: dB, ok: v.every(x => x >= 0) && K > 1 }; }
  const D = z11 * z22 - z21 * z21, v = [D / (z22 - z21), D / z21, D / (z11 - z21)];
  return { vals: v, names: ['R1 shunt (in)', 'R2 series', 'R3 shunt (out)'], lmin, db: dB, ok: v.every(x => x >= 0) && K > 1 };
}
/** the pad between its ports: [node a, node b, value index]. 2 = port 1, 3 = port 2, 4 = middle node */
export function atTopo(topo: Topo, z1: number, z2: number): [number, number, number][] {
  if (topo === 'pi') return [[2, 0, 0], [2, 3, 1], [3, 0, 2]];
  if (topo === 't') return [[2, 4, 0], [4, 0, 1], [4, 3, 2]];
  if (topo === 'bt') return [[2, 4, 0], [4, 3, 1], [4, 0, 2], [2, 3, 3]];
  return z1 >= z2 ? [[2, 3, 0], [3, 0, 1]] : [[2, 0, 0], [2, 3, 1]];
}
/** a resistor with its series ESL and parallel Cp, as an admittance */
const resY = (R: number, f: number, L: number, Cp: number): C => cx.add(cx.div([1, 0], [R, TWO_PI * f * L]), [0, TWO_PI * f * Cp]);
export interface Eval { att: number; rl: number; zin: C; pw: number[] }
/** fed from port 1 (fwd) or port 2 (rev) by a source of its port impedance; the far port matched, open, shorted or a
 *  given resistance. att: transducer loss (dB), rl: return loss at the fed port, pw: power in each resistor (W, for a
 *  source of vs volts rms) */
export function atEval(topo: Topo, vals: number[], z1: number, z2: number, f: number, load: 'match' | 'open' | 'short' | number = 'match', dir: 'fwd' | 'rev' = 'fwd', parL = 0, parC = 0, vs = 1): Eval | null {
  const net = atTopo(topo, z1, z2), els: El[] = net.map(([a, b, i]) => ['Y', a, b, resY(vals[i], f, parL, parC)] as El);
  const [pin, pout, zs, zl] = dir === 'fwd' ? [2, 3, z1, z2] : [3, 2, z2, z1];
  els.push(['V', 1, 0, [vs, 0]], ['Y', 1, pin, Gy(zs)]);
  if (typeof load === 'number') els.push(['Y', pout, 0, Gy(load)]); else if (load === 'match') els.push(['Y', pout, 0, Gy(zl)]); else if (load === 'short') els.push(['Y', pout, 0, Gy(1e-6)]);
  const v = mna(topo === 't' || topo === 'bt' ? 4 : 3, els);
  if (!v) return null;
  const vin = v[pin], iin = cx.div(cx.sub([vs, 0], vin), [zs, 0]), zin = cx.div(vin, iin);
  const gam = cx.div(cx.sub(zin, [zs, 0]), cx.add(zin, [zs, 0])), s21 = cx.mul(cx.div(v[pout], [vs / 2, 0]), [Math.sqrt(zs / zl), 0]);
  const pw = net.map(([a, b, i]) => { const d = cx.sub(v[a], v[b]); return cx.abs(d) ** 2 / vals[i]; });
  return { att: -db(cx.abs(s21)), rl: -db(cx.abs(gam)), zin, pw };
}

export interface AttenResult {
  o: AttenState; topo: Topo; z1: number; z2: number; ex: Exact; bad?: boolean;
  vals: number[]; fw: Eval; rv: Eval; pW: number; cases: [string, Eval][]; worstP: number[]; need: number[];
  att: number[]; rls: number[]; FF: number[]; fr: Eval[]; fBad?: number; across: { sn: string; pts: [number, number][] }[];
  bySeries: { sn: string; v: number[]; att: number; rl1: number; rl2: number }[]; LR: number[]; isoHi: [number, number][]; isoLo: [number, number][];
}
export const pkgFor = (p: number) => PADPKG_ORDER.find(k => PADPKG[k].p >= p) || '> 2512';

export function atSolve(o: AttenState): AttenResult {
  const topo = o.topo, z1 = o.z1, z2 = topo === 'bt' ? o.z1 : o.z2;
  const ex = atExact(topo, o.db, z1, z2);
  if (!ex.ok || ex.vals.some(v => !(v > 0) || !isFinite(v))) return { o, topo, z1, z2, ex, bad: true } as AttenResult;
  const vals = ex.vals.map(v => nearestS(v, o.series));
  const fw = atEval(topo, vals, z1, z2, 1e3)!, rv = atEval(topo, vals, z1, z2, 1e3, 'match', 'rev')!;
  // power: the source delivers its available power Pin (dBm) into a matched pad; Vs rms = sqrt(4 Z P)
  const pW = 1e-3 * 10 ** (o.pin / 10), vs1 = Math.sqrt(4 * z1 * pW), vs2 = Math.sqrt(4 * z2 * pW);
  const cases: [string, Eval][] = [['Load matched', atEval(topo, vals, z1, z2, 1e3, 'match', 'fwd', 0, 0, vs1)!], ['Load open', atEval(topo, vals, z1, z2, 1e3, 'open', 'fwd', 0, 0, vs1)!], ['Load shorted', atEval(topo, vals, z1, z2, 1e3, 'short', 'fwd', 0, 0, vs1)!], ['Fed from port 2', atEval(topo, vals, z1, z2, 1e3, 'match', 'rev', 0, 0, vs2)!]];
  const worstP = vals.map((_, i) => Math.max(...cases.map(c => c[1].pw[i])));
  const need = worstP.map(p => p * o.margin);
  // Monte Carlo
  const dr = drawer(o.dist, 3), att: number[] = [], rls: number[] = [];
  for (let i = 0; i < 2000; i++) { const v2 = vals.map(v => v * (1 + o.tol / 100 * dr())), e = atEval(topo, v2, z1, z2, 1e3); if (e) { att.push(e.att); rls.push(e.rl); } }
  if (!att.length) { att.push(fw.att); rls.push(fw.rl); }
  // frequency with the package parasitics
  const FF = logspace(1e6, isFinite(o.fmax) ? Math.max(o.fmax, 1.1e6) : 1e9, 110), fr = FF.map(f => atEval(topo, vals, z1, z2, f, 'match', 'fwd', o.esl, o.cp) ?? fw);
  const fBad = FF.find((_, i) => Math.abs(fr[i].att - fw.att) > 0.5 || fr[i].rl < 20);
  // error across settings, by series
  const settings = Array.from({ length: 79 }, (_, i) => 1 + i * 0.5);
  const across = topo === 'L' ? [] : ['E12', 'E24', 'E96'].map(sn => ({ sn, pts: settings.map(d => { const e = atExact(topo, d, z1, z2); if (!e.ok) return [d, NaN] as [number, number]; const v = e.vals.map(x => nearestS(x, sn)); return [d, atEval(topo, v, z1, z2, 1e3)!.att - d] as [number, number]; }) }));
  const bySeries = ['exact', 'E12', 'E24', 'E96'].map(sn => { const v = ex.vals.map(x => nearestS(x, sn)), e = atEval(topo, v, z1, z2, 1e3)!, e2 = atEval(topo, v, z1, z2, 1e3, 'match', 'rev')!; return { sn, v, att: e.att, rl1: e.rl, rl2: e2.rl }; });
  // what the source sees when the load is mismatched: input return loss against the load's return loss (real loads above and below Z2)
  const LR = Array.from({ length: 60 }, (_, i) => 0.5 + i * 0.5), iso = (sg: number) => LR.map(rl => { const g = 10 ** (-rl / 20), zl = z2 * (1 + sg * g) / (1 - sg * g); return [rl, atEval(topo, vals, z1, z2, 1e3, zl)!.rl] as [number, number]; });
  return { o, topo, z1, z2, ex, vals, fw, rv, pW, cases, worstP, need, att, rls, FF, fr, fBad, across, bySeries, LR, isoHi: iso(1), isoLo: iso(-1) };
}

/** the attenuation spread (largest deviation of the Monte Carlo from the nominal) */
export const attSpread = (r: AttenResult) => Math.max(...r.att.map(a => Math.abs(a - r.fw.att)));
const short = (n: string) => n.split(' ')[0];

export function atChecks(r: AttenResult): Row[] {
  const o = r.o, dErr = r.fw.att - r.ex.db, attSp = attSpread(r), rlMin = Math.min(...r.rls), p = PADPKG[o.pkg].p;
  const vswr = (rl: number) => (1 + 10 ** (-rl / 20)) / (1 - 10 ** (-rl / 20));
  return [
    { label: 'Realisable', value: r.ex.ok ? 'yes' : 'no', limit: r.ex.lmin > 0 ? `min loss ${r.ex.lmin.toFixed(2)} dB` : 'equal ports', st: r.ex.ok ? 'ok' : 'bad', margin: r.ex.ok ? 'OK' : 'negative R' },
    { label: 'Attenuation, standard parts', value: `${r.fw.att.toFixed(3)} dB`, limit: `asked ${r.ex.db.toFixed(2)} dB`, st: Math.abs(dErr) < 0.1 ? 'ok' : Math.abs(dErr) < 0.5 ? 'warn' : 'bad', margin: sgn(dErr, 3, ' dB') },
    { label: 'Return loss, port 1', value: `${Math.min(r.fw.rl, 99).toFixed(1)} dB`, limit: `Zin ${eng(cx.abs(r.fw.zin), 'Ω', 4)}`, st: r.fw.rl >= 30 ? 'ok' : r.fw.rl >= 20 ? 'warn' : 'bad', margin: `VSWR ${vswr(r.fw.rl).toFixed(3)}` },
    { label: 'Return loss, port 2', value: `${Math.min(r.rv.rl, 99).toFixed(1)} dB`, limit: `Zout ${eng(cx.abs(r.rv.zin), 'Ω', 4)}`, st: r.rv.rl >= 30 ? 'ok' : r.rv.rl >= 20 ? 'warn' : 'bad', margin: '' },
    { label: 'Return loss, tolerance', value: `${Math.min(rlMin, 99).toFixed(1)} dB`, limit: `worst of ${r.rls.length} runs`, st: rlMin >= 26 ? 'ok' : rlMin >= 20 ? 'warn' : 'bad', margin: `±${o.tol} %` },
    { label: 'Attenuation spread', value: `±${attSp.toFixed(3)} dB`, limit: `±${o.tol} % parts`, st: attSp < 0.1 ? 'ok' : attSp < 0.3 ? 'warn' : 'bad', margin: '' },
    ...r.vals.map((_, i): Row => ({ label: `${r.ex.names[i]} power`, value: eng(r.worstP[i], 'W'), limit: `${o.pkg} ${eng(p, 'W')}, × ${o.margin} margin`, st: verdict(p / r.need[i], 1, 1 / o.margin), margin: r.need[i] <= p ? 'OK' : `needs ${pkgFor(r.need[i])}` })),
    { label: 'Flat to', value: r.fBad ? eng(r.fBad, 'Hz') : `> ${eng(o.fmax, 'Hz')}`, limit: `ESL ${eng(o.esl, 'H')}, Cp ${eng(o.cp, 'F')}`, st: r.fBad ? (r.fBad > o.fmax / 3 ? 'warn' : 'bad') : 'ok', margin: '0.5 dB / 20 dB RL' },
  ];
}
export function atWarnings(r: AttenResult): string[] {
  const o = r.o, w: string[] = [];
  const hot = r.need.map((n, i) => (n > PADPKG[o.pkg].p ? i : -1)).filter(i => i >= 0);
  if (hot.length) {
    const ci = r.cases.map(c => c[1].pw[hot[0]]), worst = r.cases[ci.indexOf(Math.max(...ci))][0].toLowerCase();
    w.push(`${hot.map(i => short(r.ex.names[i])).join(', ')} exceed${hot.length > 1 ? '' : 's'} the ${o.pkg} rating: ${hot.map(i => `${eng(r.worstP[i], 'W')} (${pkgFor(r.need[i])} with ×${o.margin} margin)`).join(', ')}. Worst case: ${worst}.`);
  }
  if (r.fBad && r.fBad < o.fmax) w.push(`Above ${eng(r.fBad, 'Hz')} the ${o.pkg} ESL and Cp shift the attenuation and the match. Use a smaller package or thin-film RF resistors.`);
  if (o.topo === 'bt' && o.z1 !== o.z2) w.push('Bridged T is symmetric. Both ports use the port 1 impedance.');
  return w;
}
/** why a pad cannot be built */
export function atWhyBad(r: AttenResult): string {
  return r.ex.lmin > 0 ? `Minimum loss between ${eng(r.z1, 'Ω')} and ${eng(r.z2, 'Ω')} is ${r.ex.lmin.toFixed(2)} dB. ${r.o.db} dB needs negative resistors. Set ${r.ex.lmin.toFixed(2)} dB or more, or use the minimum-loss L pad.`
    : r.topo === 'L' ? 'A minimum-loss L pad needs unequal port impedances. Use Pi, T or bridged T.' : 'Attenuation must be above 0 dB.';
}
/** the formula line under the drawing */
export function atFormula(r: AttenResult): string {
  return { pi: r.z1 === r.z2 ? 'R1 = R3 = Z (K + 1) / (K − 1), R2 = Z (K² − 1) / 2K' : 'R1, R2, R3 from the Z-parameters Z11, Z22, Z21 of the pad (unequal ports)', t: r.z1 === r.z2 ? 'R1 = R3 = Z (K − 1) / (K + 1), R2 = 2ZK / (K² − 1)' : 'R1 = Z11 − Z21, R2 = Z21, R3 = Z22 − Z21', bt: 'R1 = R2 = Z, R3 = Z / (K − 1), R4 = Z (K − 1)', L: 'Rseries = √(Zh (Zh − Zl)), Rshunt = Zl √(Zh / (Zh − Zl)), series arm on the high-Z side' }[r.topo];
}
/** the gain of V(OUT) in the placed AC check: a source of Z1 into the pad, loaded with Z2 */
export const voutGainDb = (r: AttenResult) => -(r.fw.att + db(2) + 10 * Math.log10(r.z1 / r.z2));
/** the gain of V(IN) (the pad's input node) in the same check: 20 log |Zin / (Z1 + Zin)| */
export const vinGainDb = (r: AttenResult) => db(cx.abs(cx.div(r.fw.zin, cx.add(r.fw.zin, [r.z1, 0]))));
