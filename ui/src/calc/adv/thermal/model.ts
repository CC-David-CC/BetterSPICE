// @ts-nocheck  (a function-by-function port of the mockup's math, which is untyped JS: the numbers are the reference)
// Heatsink and junction, Advanced view: the math (pure). Reference implementation: the design mockup section 2, report
// .claude/agent-reports/calc-deep-parts.md section 2. Junction to ambient through the die-attach Foster stack, the interface, a heatsink
// (natural convection scaled with the rise, or forced air) or the PCB copper (annular fin of copper plus vias), pulses and the other
// parts on the same heatsink. Constants and sources: annular fin (Incropera), spreading (Lee, Song, Au, Moran 1995), modified Bessel
// functions (Abramowitz and Stegun 9.8), Stefan-Boltzmann radiation, thick-film and TIM figures typical, labelled "enter yours".
import { eng, pct, clamp, verdict, worst } from '../plot';

export const degC = (x: number, d = 0) => (isFinite(x) ? `${x.toFixed(d)} °C` : '–');

export const thDefaults = () => ({
  tab: 'design', mount: 'sink', cool: 'nat', load: 'cont', orient: 'vert',
  p: 12, ppk: 60, tp: 5e-3, per: 50e-3, ta: 40, rise: 10, tjDes: 125, tjMax: 150, pkg: 'TO-220',
  fos: [{ r: 0.06, t: 3e-5 }, { r: 0.2, t: 6e-4 }, { r: 0.39, t: 6e-3 }, { r: 0.25, t: 4e-2 }],
  tim: 'typed', rcsT: 0.5, timT: 25e-6, timK: 0.8, timA: 1.1e-4,
  r75: 3.0, mass: 0.08, rv: 1.2, vref: 2, v: 2, bw: 0.05, bl: 0.06, bt: 0.004, spread: 'off',
  pcbA: 6.45e-4, board: 50e-4, around: 'off', oz: 2, layers: 2, pcbA2: 6.45e-4, vias: 9, drill: 0.3e-3, plate: 25e-6, thick: 1.6e-3, eps: 0.9,
  rja: 62, rjc: 0.9,
  others: [{ n: 'D2 rectifier', p: 4, rjc: 1.6, rcs: 0.42, tj: 175, on: 1 }, { n: 'Q2 low side', p: 3, rjc: 0.9, rcs: 0.42, tj: 150, on: 0 }, { n: '', p: 0, rjc: 1, rcs: 0.5, tj: 150, on: 0 }],
});
/** the package presets: contact area, junction-case and junction-ambient of a typical part */
export const PKGT = { 'TO-220': { a: 1.1e-4, rjc: 0.9, rja: 62 }, 'TO-247': { a: 2.4e-4, rjc: 0.45, rja: 40 }, 'D2PAK': { a: 0.9e-4, rjc: 0.9, rja: 62 }, 'DPAK': { a: 0.36e-4, rjc: 1.5, rja: 100 }, 'SON 5×6': { a: 0.2e-4, rjc: 1.2, rja: 125 } };
export const TIMS = { grease: { t: 25e-6, k: 0.8, rc: 0.15e-4, ins: 0, n: 'Grease' }, phase: { t: 25e-6, k: 0.7, rc: 0.05e-4, ins: 0, n: 'Phase change' }, pad: { t: 230e-6, k: 1.6, rc: 0.3e-4, ins: 1, n: 'Gap pad (insulating)' }, mica: { t: 50e-6, k: 0.7, rc: 0.3e-4, ins: 1, n: 'Mica + grease' }, dry: { t: 0, k: 1, rc: 1.6e-4, ins: 0, n: 'Dry metal' } };
const SIG = 5.670374e-8, KCU = 385, KFR4 = 0.3, KAL = 200, CPAL = 900;
/* modified Bessel functions (Abramowitz and Stegun 9.8.1 to 9.8.8) */
export function bI0(x) { const t = x / 3.75; if (x <= 3.75) { const y = t * t; return 1 + y * (3.5156229 + y * (3.0899424 + y * (1.2067492 + y * (0.2659732 + y * (0.0360768 + y * 0.0045813))))); } const y = 1 / t; return Math.exp(x) / Math.sqrt(x) * (0.39894228 + y * (0.01328592 + y * (0.00225319 + y * (-0.00157565 + y * (0.00916281 + y * (-0.02057706 + y * (0.02635537 + y * (-0.01647633 + y * 0.00392377)))))))); }
export function bI1(x) { const t = x / 3.75; if (x <= 3.75) { const y = t * t; return x * (0.5 + y * (0.87890594 + y * (0.51498869 + y * (0.15084934 + y * (0.02658733 + y * (0.00301532 + y * 0.00032411)))))); } const y = 1 / t; return Math.exp(x) / Math.sqrt(x) * (0.39894228 + y * (-0.03988024 + y * (-0.00362018 + y * (0.00163801 + y * (-0.01031555 + y * (0.02282967 + y * (-0.02895312 + y * (0.01787654 - y * 0.00420059)))))))); }
export function bK0(x) { if (x <= 2) { const y = x * x / 4; return -Math.log(x / 2) * bI0(x) + (-0.57721566 + y * (0.42278420 + y * (0.23069756 + y * (0.03488590 + y * (0.00262698 + y * (0.00010750 + y * 0.0000074)))))); } const y = 2 / x; return Math.exp(-x) / Math.sqrt(x) * (1.25331414 + y * (-0.07832358 + y * (0.02189568 + y * (-0.01062446 + y * (0.00587872 + y * (-0.00251540 + y * 0.00053208)))))); }
export function bK1(x) { if (x <= 2) { const y = x * x / 4; return Math.log(x / 2) * bI1(x) + (1 / x) * (1 + y * (0.15443144 + y * (-0.67278579 + y * (-0.18156897 + y * (-0.01919402 + y * (-0.00110404 - y * 0.00004686)))))); } const y = 2 / x; return Math.exp(-x) / Math.sqrt(x) * (1.25331414 + y * (0.23498619 + y * (-0.03655620 + y * (0.01504268 + y * (-0.00780353 + y * (0.00325614 - y * 0.00068245)))))); }
export function thKit(T) {
/** conductance (W/K) of an annular copper fin r0..r1 with sheet conductance kt (W/K), h over both faces (W/m²K), adiabatic edge (Incropera, annular fin) */
function finG(kt, h, r0, r1) {
  if (r1 <= r0 * 1.0001) return 0; const m = Math.sqrt(h / kt), a = m * r0, b = m * r1;
  if (b > 40) return 2 * Math.PI * kt * a * bK1(a) / bK0(a);
  return 2 * Math.PI * kt * a * (bK1(a) * bI1(b) - bI1(a) * bK1(b)) / (bK0(a) * bI1(b) + bI0(a) * bK1(b));
}
/** surface film coefficient: natural convection (simplified air correlations) or forced laminar flow, plus radiation */
function hFace(dT, Lc, up, ts, ta, eps) {
  const conv = T.cool === 'forced' ? 3.86 * Math.sqrt(Math.max(T.v, 0.05) / Lc) : (T.orient === 'vert' ? 1.42 : up ? 1.32 : 0.59) * Math.pow(Math.max(dT, 0.5) / Lc, 0.25);
  const a = ts + 273.15, b = ta + 273.15; return conv + eps * SIG * (a * a + b * b) * (a + b);
}
/** the same fin with a conductance go (W/K) at its outer edge: the bare board around the copper */
function finG2(kt, h, r0, r1, go) {
  if (r1 <= r0 * 1.0001) return go; const m = Math.sqrt(h / kt), a = m * r0, b = Math.min(m * r1, 60), c = 2 * Math.PI * r1 * kt * m;
  const rho = (c * bK1(b) - go * bK0(b)) / (c * bI1(b) + go * bI0(b)), B = 1 / (rho * bI0(a) + bK0(a));
  return 2 * Math.PI * r0 * kt * m * B * (bK1(a) - rho * bI1(a));
}
const viaR = () => T.thick / (KCU * Math.PI * (Math.pow(T.drill / 2, 2) - Math.pow(Math.max(T.drill / 2 - T.plate, 0), 2)));
/** PCB copper under the part: top copper fin, lower layers through vias and the FR-4 under and around the pad */
function boardTheta(P, ta, A = T.pcbA, oz = T.oz, layers = T.layers, vias = T.vias) {
  const a0 = PKGT[T.pkg].a, r0 = Math.sqrt(a0 / Math.PI), r1 = Math.sqrt(Math.max(A, a0 * 1.02) / Math.PI), r1b = Math.sqrt(Math.max(T.pcbA2, a0 * 1.02) / Math.PI);
  const ktTop = KCU * oz * 35e-6, ktLow = KCU * 35e-6 * (layers === 4 ? oz + 2 : oz), td = layers === 4 ? 0.2e-3 : T.thick;
  let th = 40, G = 0, tb = ta;
  for (let k = 0; k < 8; k++) {
    tb = ta + P * th; const dT = tb - ta, Lc = 2 * r1;
    const hTop = hFace(dT, Lc, true, tb, ta, T.eps), hBot = hFace(dT, Lc, false, tb, ta, T.eps);
    const ktB = KFR4 * T.thick, rB = Math.max(Math.sqrt(T.board / Math.PI), r1 * 1.001), gOut = T.around === 'on' ? finG(ktB, hTop + hBot, r1, rB) : 0;
    if (layers === 1) { const hb = 1 / (1 / hBot + T.thick / KFR4); G = finG2(ktTop + ktB, hTop + hb, r0, r1, gOut) + (hb + hTop) * a0; }
    else {
      const gTop = finG2(ktTop + ktB, hTop, r0, r1, gOut) + hTop * a0, gLow = finG(ktLow, hBot, r0, r1b) + hBot * a0;
      const del = Math.min(Math.sqrt(ktTop * td / KFR4), r1 - r0), gc = vias / viaR() + KFR4 * Math.PI * Math.pow(r0 + del, 2) / td;
      G = gTop + 1 / (1 / gc + 1 / gLow);
    }
    const thn = 1 / G; if (Math.abs(thn - th) < 1e-4) { th = thn; break; } th = 0.5 * th + 0.5 * thn;
  }
  return { th, tb };
}
/** spreading resistance of a source on a heatsink base (Lee, Song, Au, Moran 1995) */
function spreadR(As, Ap, t, k, Rsink) {
  const a = Math.sqrt(As / Math.PI), b = Math.sqrt(Ap / Math.PI), e = a / b, tau = t / b, Bi = 1 / (Math.PI * k * b * Rsink), lam = Math.PI + 1 / (Math.sqrt(Math.PI) * e);
  const phi = (Math.tanh(lam * tau) + lam / Bi) / (1 + lam / Bi * Math.tanh(lam * tau));
  return { avg: Math.pow(1 - e, 1.5) * phi / 2 / (Math.sqrt(Math.PI) * k * a), max: (1 - e) * phi / Math.sqrt(Math.PI) / (Math.sqrt(Math.PI) * k * a) };
}
function sinkTheta(ptot, cool = T.cool) { if (cool === 'forced') return T.rv * Math.pow(T.vref / Math.max(T.v, 0.05), 0.5); let th = T.r75; for (let k = 0; k < 40; k++) th = 0.5 * th + 0.5 * T.r75 * Math.pow(75 / Math.max(ptot * th, 0.5), 0.25); return th; }
const rjcOf = () => T.fos.reduce((a, f) => a + f.r, 0);
const rcsOf = (tim = T.tim, t = T.timT, k = T.timK) => tim === 'typed' ? T.rcsT : t / (k * T.timA) + TIMS[tim].rc / T.timA;
function othersOn() { return T.mount === 'sink' ? T.others.filter(o => o.on && o.p > 0) : []; }
/** the junction temperature of this part for a power P at an (inside) ambient ta */
function tjOf(P, ta) {
  const rjc = rjcOf();
  if (T.mount === 'air') return { tj: ta + P * T.rja, ts: NaN };
  if (T.mount === 'pcb') { const b = boardTheta(P, ta); return { tj: ta + P * (rjc + b.th), ts: b.tb, th: b.th }; }
  const po = othersOn().reduce((a, o) => a + o.p, 0), th = sinkTheta(P + po), rsp = T.spread === 'on' ? spreadR(T.timA, T.bw * T.bl, T.bt, KAL, th).avg : 0;
  const ts = ta + (P + po) * th; return { tj: ts + P * (rcsOf() + rsp + rjc), ts, th, rsp };
}
const zSum = (st, t) => st.reduce((a, s) => a + s.r * (1 - Math.exp(-t / s.t)), 0);
const zPer = (st, tp, per) => st.reduce((a, s) => a + s.r * (1 - Math.exp(-tp / s.t)) / (1 - Math.exp(-per / s.t)), 0);
const zMin = (st, tp, per) => st.reduce((a, s) => a + s.r * (1 - Math.exp(-tp / s.t)) * Math.exp(-(per - tp) / s.t) / (1 - Math.exp(-per / s.t)), 0);
function thSolve() {
  const rjc = rjcOf(), rcs = rcsOf(), tain = T.ta + T.rise, pulsed = T.load === 'pulse', D = clamp(T.tp / T.per, 1e-6, 1), pAvg = pulsed ? T.ppk * D : T.p;
  const oth = othersOn(), pOth = oth.reduce((a, o) => a + o.p, 0);
  const s = tjOf(pAvg, tain);
  let stages, mountR, mountName, tauMount;
  if (T.mount === 'sink') { mountR = s.th; mountName = 'θSA'; tauMount = s.th * T.mass * CPAL; stages = [...T.fos, { r: rcs + (s.rsp || 0), t: 0.2 }, { r: s.th, t: tauMount }]; }
  else if (T.mount === 'pcb') { mountR = s.th; mountName = 'θ board'; tauMount = s.th * T.pcbA * T.thick * 2.0e6 * 1.3; stages = [...T.fos, { r: s.th, t: tauMount }]; }
  else { mountR = Math.max(T.rja - rjc, 0); mountName = 'θ case-air'; tauMount = 60; stages = [...T.fos, { r: mountR, t: tauMount }]; }
  const base = T.mount === 'sink' ? tain + pOth * s.th : tain;
  const tjPk = pulsed ? base + T.ppk * zPer(stages, T.tp, T.per) : s.tj, tjLo = pulsed ? base + T.ppk * zMin(stages, T.tp, T.per) : s.tj;
  const tjSingle = tain + (T.mount === 'sink' ? pOth * s.th : 0) + T.ppk * zSum(stages, T.tp);
  const tc = T.mount === 'air' ? NaN : T.mount === 'pcb' ? tain + pAvg * s.th : s.ts + pAvg * (rcs + (s.rsp || 0));
  // what the mount must reach for the design limit
  const thNeedTot = (T.tjDes - tain) / pAvg;
  let need = {};
  if (T.mount === 'sink') { const above = pulsed ? tjPk - s.ts : pAvg * (rjc + rcs + (s.rsp || 0)), rs = (T.tjDes - tain - above) / (pAvg + pOth), dT = rs * (pAvg + pOth); need = { rsa: rs, dT, r75: rs * Math.pow(Math.max(dT, 0.5) / 75, 0.25), vFor: rs > 0 ? T.vref * Math.pow(T.rv / rs, 2) : NaN }; }
  if (T.mount === 'pcb') { const thb = thNeedTot - rjc; const areaFor = oz => { if (boardTheta(pAvg, tain, 0.01, oz).th > thb) return NaN; let lo = PKGT[T.pkg].a * 1.05, hi = 0.01; for (let q = 0; q < 40; q++) { const m = Math.sqrt(lo * hi); if (boardTheta(pAvg, tain, m, oz).th > thb) lo = m; else hi = m; } return hi; }; need = { thb, a1: areaFor(1), a2: areaFor(2) }; }
  let pLim = 0; { let lo = 0, hi = 2000; for (let q = 0; q < 50; q++) { const m = (lo + hi) / 2; if (tjOf(m, tain).tj > T.tjDes) hi = m; else lo = m; } pLim = lo; }
  const othT = oth.map(o => ({ ...o, tjv: s.ts + o.p * (o.rjc + o.rcs) }));
  return { rjc, rcs, tain, pulsed, D, pAvg, pOth, oth, othT, s, stages, mountR, mountName, tauMount, base, tjPk, tjLo, tjSingle, tc, need, pLim, tj: pulsed ? tjPk : s.tj };
}
  const TIMN = k => TIMS[k] || { t: 0, k: 1, rc: 0, ins: 0, n: 'Typed θCS' };
  return { finG, finG2, hFace, viaR, boardTheta, spreadR, sinkTheta, rjcOf, rcsOf, othersOn, tjOf, zSum, zPer, zMin, thSolve, TIMN };
}

export { KCU, KFR4, KAL, CPAL };

export interface Row { label: string; value: string; limit: string; st: 'ok' | 'warn' | 'bad'; margin: string }
export function thChecks(T, r): Row[] {
  const rows: Row[] = [], add = (label, value, limit, st, margin) => rows.push({ label, value, limit, st, margin });
  add(r.pulsed ? 'Peak junction vs design limit' : 'Junction vs design limit', degC(r.tj, 1), `limit ${T.tjDes} °C`, r.tj <= T.tjDes ? 'ok' : r.tj <= T.tjMax ? 'warn' : 'bad', `${(T.tjDes - r.tj).toFixed(0)} °C margin`);
  add('Junction vs absolute max', degC(r.tj, 1), `max ${T.tjMax} °C`, verdict((T.tjMax - r.tj) / 20, 1, 0), `${(T.tjMax - r.tj).toFixed(0)} °C`);
  if (r.pulsed) {
    const sw = r.tjPk - r.tjLo;
    add('Temperature swing per pulse', `${sw.toFixed(1)} °C`, 'power-cycling life', sw <= 40 ? 'ok' : sw <= 80 ? 'warn' : 'bad', sw <= 40 ? 'OK' : 'shortens life');
    add('Tj, single pulse', degC(r.tjSingle, 1), `Zth(tp) ${r.K.zSum(r.stages, T.tp).toFixed(3)} °C/W`, r.tjSingle <= T.tjMax ? 'ok' : 'bad', r.tjSingle <= T.tjMax ? 'OK' : 'over max');
  }
  for (const o of r.othT) add(`${o.n || 'Other part'} on the sink`, degC(o.tjv, 1), `max ${o.tj} °C`, o.tjv <= o.tj - 25 ? 'ok' : o.tjv <= o.tj ? 'warn' : 'bad', `${(o.tj - o.tjv).toFixed(0)} °C margin`);
  if (T.mount === 'sink') {
    add('Heatsink surface', degC(r.s.ts), 'if it can be touched', r.s.ts <= 60 ? 'ok' : 'warn', r.s.ts <= 60 ? 'OK' : 'guard it');
    add('Interface vs package', `${r.rcs.toFixed(2)} °C/W`, `θJC ${r.rjc.toFixed(2)}`, verdict(r.rjc / r.rcs, 1, 0.5), r.rcs <= r.rjc ? 'OK' : 'TIM dominates');
    if (T.cool === 'nat') { const dT = (r.pAvg + r.pOth) * r.s.th; add('Sink ΔT vs catalogue 75 °C', `${dT.toFixed(0)} °C`, `θSA ×${Math.pow(75 / Math.max(dT, .5), .25).toFixed(2)}`, dT >= 40 ? 'ok' : 'warn', dT >= 40 ? 'OK' : 'θ worse'); }
  }
  if (T.mount === 'pcb') add('Board next to the part', degC(r.s.ts), 'FR-4 long term ≤ 105 °C', r.s.ts <= 105 ? 'ok' : r.s.ts <= 130 ? 'warn' : 'bad', r.s.ts <= 105 ? 'OK' : 'hot board');
  return rows;
}
export function thWarn(T, r): { t: string; bad?: boolean }[] {
  const out: { t: string; bad?: boolean }[] = [];
  if (r.tj > T.tjMax) out.push({ t: `Tj ${r.tj.toFixed(0)} °C is above the ${T.tjMax} °C maximum. ${T.mount === 'sink' ? `Use θSA ≤ ${r.need.rsa > 0 ? r.need.rsa.toFixed(2) + ' °C/W' : 'a lower θJC + θCS'}, a better interface or forced air.` : T.mount === 'pcb' ? `Board limit ${eng(r.pLim, 'W')}. Add copper and vias or use a heatsink.` : 'Add a heatsink.'}`, bad: true });
  else if (r.tj > T.tjDes) out.push({ t: `Tj ${(r.tj - T.tjDes).toFixed(0)} °C above the ${T.tjDes} °C design limit.` });
  if (T.mount === 'sink' && r.rcs > r.rjc) out.push({ t: `θCS ${r.rcs.toFixed(2)} °C/W is above θJC ${r.rjc.toFixed(2)} °C/W. Use grease or phase change on a flat heatsink, or a thinner pad.` });
  if (T.mount === 'sink' && T.cool === 'nat' && (r.pAvg + r.pOth) * r.s.th < 40) out.push({ t: `Heatsink rise ${((r.pAvg + r.pOth) * r.s.th).toFixed(0)} °C. Catalogue natural-convection θSA is for ΔT 75 °C, so θSA is ${pct(Math.pow(75 / ((r.pAvg + r.pOth) * r.s.th), 0.25) - 1, 0)} higher here (included).` });
  if (r.pulsed && r.tjPk - r.tjLo > 40) out.push({ t: `ΔTj ${(r.tjPk - r.tjLo).toFixed(0)} °C per pulse. Repeated swings fatigue the die attach and bond wires. Lower the pulse power or add thermal mass near the die.` });
  for (const o of r.othT) if (o.tjv > o.tj) out.push({ t: `${o.n || 'Other part'}: Tj ${o.tjv.toFixed(0)} °C, above its ${o.tj} °C limit.`, bad: true });
  return out;
}
/** everything the view needs for one state */
export function thSolveAll(a) {
  const sum = a.fos.reduce((x, f) => x + f.r, 0), k = a.rjc > 0 && sum > 0 ? a.rjc / sum : 1;
  const T = { ...a, fos: a.fos.map(f => ({ ...f, r: f.r * k })) };
  const K = thKit(T), r: any = K.thSolve();
  r.K = K; r.T = T; r.checks = thChecks(T, r); r.lv = worst(r.checks.map(c => c.st)); r.warns = thWarn(T, r);
  return r;
}
/** the part's own preset applied to a state patch: contact area, θJA and the Foster stack scaled to the package's θJC */
export function pkgPatch(T, pkg) { const p = PKGT[pkg]; return { pkg, rjc: p.rjc, timA: p.a, rja: p.rja }; }
export function mountPatch(T, v) {
  const o: any = { mount: v };
  if (v === 'pcb' && (T.pkg === 'TO-220' || T.pkg === 'TO-247')) { Object.assign(o, pkgPatch(T, 'D2PAK')); if (T.p > 5) o.p = 2.5; if (T.ppk > 20) o.ppk = 12; }
  if (v === 'sink' && !(T.pkg === 'TO-220' || T.pkg === 'TO-247')) Object.assign(o, pkgPatch(T, 'TO-220'));
  return o;
}
/** an interface choice: its thickness and k, and the θCS it gives for this contact area (so the Simple θCS follows) */
export function timPatch(T, k) { return TIMS[k] ? { tim: k, timT: TIMS[k].t, timK: TIMS[k].k, rcsT: TIMS[k].t / (TIMS[k].k * T.timA) + TIMS[k].rc / T.timA } : { tim: k }; }
/** the thermal keys the Apply θ action writes on a selected part (docs/DEVICES.md "Junction self-heating"): junction-case, case-ambient
 *  (interface + heatsink or board), the inside ambient and one time constant, the mount's warm-up, as cth = τ / θJA */
export function thetaKeys(r) {
  const T = r.T, rjc = r.rjc, rja = r.pAvg > 0 ? (r.s.tj - r.tain) / r.pAvg : rjc, rca = Math.max(rja - rjc, 0);
  return { rth_jc: +rjc.toPrecision(4), rth_ca: +rca.toPrecision(4), tamb: +r.tain.toPrecision(4), cth: +(r.tauMount / Math.max(rja, 1e-9)).toPrecision(4), rja };
}
export const SELFHEAT_TYPE = /^(d|diode|zener|schottky|led|npn|pnp|nmos|pmos|njf|pjf|jfet|igbt|mosfet|bjt|reg|ldo|vref|opamp)$/;
