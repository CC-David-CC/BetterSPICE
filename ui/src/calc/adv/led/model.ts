// LED driver, Advanced view: the math (pure). Reference implementation: the design mockup section 1, report
// .claude/agent-reports/calc-deep-parts.md section 1. The LED is the engine's own model (IS from Vf at the test current, N and RS by
// colour, docs/DEVICES.md) with the datasheet Vf tempco added as dev + TC (T - 25), and Tj = Ta + Rth P (self-heating).
// A driver is a resistor, a current sink (Vref / Rs) or a CC regulator; three corners (supply, Vf bin, ambient, tolerance
// all in one direction) and a seeded Monte Carlo give the spread.
import { eng, pct, verdict, worst, rng, gauss } from '../plot';
import { aroundS, nearestS } from '../analog-lib';

type A = any;
export const VT = 1.380649e-23 * 300.15 / 1.602176634e-19;
/** the engine's colour defaults [N, RS] */
export const LCOL: Record<string, [number, number]> = { red: [1.9, 2], orange: [1.9, 2], yellow: [1.9, 2], green: [2.0, 2], blue: [2.6, 2], white: [2.6, 2], uv: [2.6, 2], ir: [1.6, 1] };
/** typical datasheet values by colour: Vf bin, tempco, flux exponent and flux tempco (%/K). A start, marked "enter yours". */
export const LDEF: Record<string, A> = {
  red: { vfTyp: 2.0, vfMin: 1.8, vfMax: 2.4, tc: -2.0e-3, gamma: 1.0, ftc: -0.6 }, orange: { vfTyp: 2.0, vfMin: 1.8, vfMax: 2.4, tc: -2.0e-3, gamma: 1.0, ftc: -0.8 },
  yellow: { vfTyp: 2.0, vfMin: 1.8, vfMax: 2.4, tc: -2.0e-3, gamma: 1.0, ftc: -0.9 }, green: { vfTyp: 3.1, vfMin: 2.8, vfMax: 3.5, tc: -3.0e-3, gamma: 0.8, ftc: -0.25 },
  blue: { vfTyp: 3.0, vfMin: 2.8, vfMax: 3.4, tc: -2.5e-3, gamma: 0.85, ftc: -0.1 }, white: { vfTyp: 3.0, vfMin: 2.8, vfMax: 3.3, tc: -2.5e-3, gamma: 0.85, ftc: -0.2 },
};
export const RPKO = ['0402', '0603', '0805', '1206', '1210', '2010', '2512'];
/** thick film chip resistors: [rating at 70 °C (W), working voltage (V)]: Vishay CRCW, Panasonic ERJ */
export const RPKG: Record<string, [number, number]> = { '0402': [0.0625, 50], '0603': [0.1, 75], '0805': [0.125, 150], '1206': [0.25, 200], '1210': [0.5, 200], '2010': [0.75, 400], '2512': [1, 500] };
/** full rating to 70 °C, zero at 155 °C */
export const derF = (ta: number) => (ta <= 70 ? 1 : ta >= 155 ? 0 : (155 - ta) / 85);

/** the worked example of the research report (white LEDs, three in a string, two strings, 12 V): the tests and screenshots use it */
export const ledExample = (): A => ({
  tab: 'design', corner: 1, vsAuto: false,
  driver: 'res', color: 'white', vfTyp: 3.0, vfMin: 2.8, vfMax: 3.3, ift: 0.02, tc: -2.5e-3, ifMax: 0.03, tjMax: 115, rth: 250,
  flux: 7, gamma: 0.85, ftc: -0.2,
  vsMin: 10.8, vsNom: 12, vsMax: 13.2, iT: 0.018, taMin: 0, taNom: 25, taMax: 60, sizeFor: 'typ',
  n: 3, m: 2, ballast: 'each',
  series: 'E24', rtol: 1, rtc: 100, pkg: '0805', marg: 50,
  vref: 0.5, vtol: 1, stol: 1, vsat: 0.2, qth: 250, ccrTol: 10, ccrVdo: 1.8, ccrTh: 200,
  pwm: 'on', duty: 50, fpwm: 1000, solve: 'r', rUser: 180,
});
/** what the view opens with: the Simple view's defaults (5 V, one red LED, 10 mA), supply range 10 % around the nominal until typed */
export const ledDefaults = (): A => ({
  ...ledExample(), vsAuto: true, ...LDEF.red, color: 'red', vsMin: 4.5, vsNom: 5, vsMax: 5.5, iT: 0.01, n: 1, m: 1, pwm: 'off', rUser: 330, ift: 0.02,
});
/** the colour's datasheet defaults as a state patch */
export const colourPatch = (c: string): A => (LDEF[c] ? { color: c, ...LDEF[c] } : { color: c });

const around = (x: number, s: string): [number, number] => { const a = aroundS(x, s); return [a[0], a[a.length - 1]]; };
export const nearest = (x: number, s: string) => nearestS(x, s);
export const rangeA = (a: number, b: number) => (Math.max(a, b) < 1 ? `${+(a * 1e3).toPrecision(2)}–${+(b * 1e3).toPrecision(2)} mA` : `${+a.toPrecision(2)}–${+b.toPrecision(2)} A`);
export const degC = (x: number, d = 0) => (isFinite(x) ? `${x.toFixed(d)} °C` : '–');
function gauss3(r: () => number): number { let g: number; do { g = gauss(r); } while (Math.abs(g) > 3); return g; }

/** the LED and driver functions of one state (the mockup's globals as closures) */
export function ledKit(L: A) {
  const [n0, rs0] = LCOL[L.color] ?? LCOL.red;
  const is = L.ift / (Math.exp((L.vfTyp - L.ift * rs0) / (n0 * VT)) - 1);
  const LM = { n: n0, rs: rs0, is };
  const vfL = (I: number, dev: number, T: number) => LM.n * VT * Math.log(Math.max(I, 0) / LM.is + 1) + Math.max(I, 0) * LM.rs + dev + L.tc * (T - 25);
  const fluxL = (I: number, T: number) => L.flux * Math.pow(Math.max(I, 0) / L.ift, L.gamma) * Math.max(0, 1 + L.ftc / 100 * (T - 25));
  const tjAt = (I: number, dev: number, ta: number) => { let T = ta; for (let k = 0; k < 20; k++) T = ta + L.rth * I * Math.max(vfL(I, dev, T), 0); return T; };
  /** a string of n LEDs with series resistance R across vs: the current, with the LED heating itself (Tj = Ta + Rth P) */
  const strL = (vs: number, R: number, dev: number, ta: number, n: number = L.n) => {
    let T = ta, I = 0;
    for (let k = 0; k < 12; k++) {
      let lo = 0, hi = Math.min(Math.max(vs, 0) / Math.max(R, 1e-3), 5) + 1e-9;
      for (let q = 0; q < 48; q++) { const mid = (lo + hi) / 2; if (n * vfL(mid, dev, T) + mid * R > vs) hi = mid; else lo = mid; }
      I = (lo + hi) / 2; const Tn = ta + L.rth * I * Math.max(vfL(I, dev, T), 0);
      if (Math.abs(Tn - T) < 0.01) { T = Tn; break; } T = Tn;
    }
    return { I, T, vf: vfL(I, dev, T) };
  };
  /** the driver: tf holds the tolerance fractions (r: resistor, v: reference, s: sense resistor, c: CC regulator) */
  const drv = (kind: string, vs: number, dev: number, ta: number, tf: A, d: A): A => {
    const n = L.n;
    if (kind === 'res') { const R = d.R * (1 + tf.r) * (1 + L.rtc * 1e-6 * (ta - 25)); const o = strL(vs, R, dev, ta); return { ...o, R, pR: o.I * o.I * R, vR: o.I * R, pD: o.I * o.I * R, vq: o.I * R, drop: false }; }
    if (kind === 'sink') {
      const Iset = L.vref * (1 + tf.v) / (d.rs * (1 + tf.s)), T = tjAt(Iset, dev, ta), vq = vs - n * vfL(Iset, dev, T) - Iset * d.rs;
      if (vq >= L.vsat) return { I: Iset, T, vf: vfL(Iset, dev, T), pD: vq * Iset, vq, drop: false, pR: Iset * Iset * d.rs, vR: Iset * d.rs };
      const o = strL(vs - L.vsat, d.rs, dev, ta); return { ...o, pD: L.vsat * o.I, vq: L.vsat, drop: true, pR: o.I * o.I * d.rs, vR: o.I * d.rs };
    }
    const Iset = L.iT * (1 + tf.c); let I = Iset;
    for (let k = 0; k < 40; k++) { const T = tjAt(I, dev, ta), vh = vs - n * vfL(I, dev, T), In = vh >= L.ccrVdo ? Iset : Iset * Math.max(vh, 0) / L.ccrVdo; if (Math.abs(In - I) < 1e-8) { I = In; break; } I = 0.5 * I + 0.5 * In; }
    const T = tjAt(I, dev, ta), vh = vs - n * vfL(I, dev, T);
    return { I, T, vf: vfL(I, dev, T), pD: Math.max(vh, 0) * I, vq: vh, drop: vh < L.ccrVdo, pR: 0, vR: 0 };
  };
  const tfOf = (s: number) => ({ r: -s * L.rtol / 100, v: s * L.vtol / 100, s: -s * L.stol / 100, c: s * L.ccrTol / 100 });
  const cor = (): A[] => [
    { k: 'min', name: 'Lowest current', vs: L.vsMin, dev: L.vfMax - L.vfTyp, ta: L.taMin, s: -1, why: 'Vs min, Vf max bin, cold, R +tol' },
    { k: 'typ', name: 'Typical', vs: L.vsNom, dev: 0, ta: L.taNom, s: 0, why: 'nominal' },
    { k: 'max', name: 'Highest current', vs: L.vsMax, dev: L.vfMin - L.vfTyp, ta: L.taMax, s: 1, why: 'Vs max, Vf min bin, hot, R −tol' }];
  return { LM, vfL, fluxL, tjAt, strL, drv, tfOf, cor };
}
export type LedKit = ReturnType<typeof ledKit>;

function sharedL(L: A, K: LedKit, vs: number, R: number, devs: number[], ta: number): number[] {
  const T = devs.map(() => ta); let I = devs.map(() => 0);
  const inv = (V: number, dv: number, t: number) => { let lo = 0, hi = 5; for (let q = 0; q < 44; q++) { const mid = (lo + hi) / 2; if (L.n * K.vfL(mid, dv, t) > V) hi = mid; else lo = mid; } return (lo + hi) / 2; };
  for (let it = 0; it < 6; it++) {
    let lo = 0, hi = vs; for (let q = 0; q < 44; q++) { const V = (lo + hi) / 2, s = devs.reduce((a, dv, k) => a + inv(V, dv, T[k]), 0); if (s > (vs - V) / R) hi = V; else lo = V; }
    const V = (lo + hi) / 2; I = devs.map((dv, k) => inv(V, dv, T[k])); I.forEach((i, k) => { T[k] = ta + L.rth * i * Math.max(K.vfL(i, devs[k], T[k]), 0); });
  }
  return I;
}
function stringsL(L: A, K: LedKit, d: A) {
  const m = Math.min(8, Math.max(1, Math.round(L.m))), dMin = L.vfMin - L.vfTyp, dMax = L.vfMax - L.vfTyp, devs: number[] = [];
  for (let k = 0; k < m; k++) devs.push(m === 1 ? 0 : dMin + (dMax - dMin) * k / (m - 1));
  const rsh = nearest(Math.max(d.rEx, 0.02) / m, L.series);
  const each = devs.map(dv => K.strL(L.vsNom, d.R, dv, L.taNom).I);
  const eachHot = devs.map(dv => K.strL(L.vsMax, d.R * (1 - L.rtol / 100), dv, L.taMax).I);
  const shared = sharedL(L, K, L.vsNom, rsh, devs, L.taNom);
  const sharedHot = sharedL(L, K, L.vsMax, rsh * (1 - L.rtol / 100), devs, L.taMax);
  const sig = (dMax - dMin) / 6, c0 = (dMin + dMax) / 2, ds = 3 * sig / Math.sqrt(L.n);
  const st = [K.strL(L.vsNom, d.R, c0 - ds, L.taNom).I, K.strL(L.vsNom, d.R, c0 + ds, L.taNom).I];
  const stSh = m > 1 ? sharedL(L, K, L.vsNom, rsh, [c0 - ds, c0 + ds], L.taNom) : st;
  const imb = (a: number[]) => (a.length < 2 ? 0 : (Math.max(...a) - Math.min(...a)) / (a.reduce((x, y) => x + y, 0) / a.length));
  return { m, devs, rsh, each, eachHot, shared, sharedHot, imbEach: imb(each), imbShared: imb(shared), imbStat: imb(st), imbStatSh: imb(stSh) };
}
function mcL(L: A, K: LedKit, d: A, N = 700) {
  const r = rng(11), out: number[] = [], dMin = L.vfMin - L.vfTyp, dMax = L.vfMax - L.vfTyp, c0 = (dMin + dMax) / 2, sg = (dMax - dMin) / 6;
  for (let k = 0; k < N; k++) {
    const vs = L.vsMin + (L.vsMax - L.vsMin) * r(), ta = L.taMin + (L.taMax - L.taMin) * r(), dev = c0 + gauss3(r) * sg;
    const tf = { r: gauss3(r) * L.rtol / 300, v: gauss3(r) * L.vtol / 300, s: gauss3(r) * L.stol / 300, c: gauss3(r) * L.ccrTol / 300 };
    out.push(K.drv(L.driver, vs, dev, ta, tf, d).I);
  }
  out.sort((a, b) => a - b);
  return { s: out, lo: out[Math.floor(N * 0.00135)], hi: out[Math.ceil(N * 0.99865) - 1], med: out[N >> 1] };
}

/** LEDs in one string: a whole number from 1 to 50, as in the Simple view (1e9 typed hung the window: the Monte Carlo
 *  draws a Vf for every LED of the string, HX3-6) */
export const LED_MAX_STRING = 50;
const ledCount = (n: number) => Math.min(LED_MAX_STRING, Math.max(1, Math.round(Number.isFinite(n) ? n : 1)));
export function ledSolve(a: A) {
  const L: A = { ...(a.vsAuto ? { ...a, vsMin: a.vsNom * 0.9, vsMax: a.vsNom * 1.1 } : a), n: ledCount(a.n), nAsked: a.n };
  const K = ledKit(L);
  const Tt = K.tjAt(L.iT, 0, L.taNom);
  let rEx = (L.vsNom - L.n * K.vfL(L.iT, 0, Tt)) / L.iT;
  const cor = K.cor();
  if (L.sizeFor === 'max') { let lo = 1e-2, hi = 1e6; for (let q = 0; q < 70; q++) { const mid = Math.sqrt(lo * hi); if (K.drv('res', cor[2].vs, cor[2].dev, cor[2].ta, K.tfOf(1), { R: mid }).I > L.iT) lo = mid; else hi = mid; } rEx = hi; }
  const ok = rEx > 0.01;
  const [lo, hi] = ok ? around(rEx, L.series) : [0.01, 0.01];
  const R = !ok ? 0.01 : L.sizeFor === 'max' ? hi : nearest(rEx, L.series);
  const rs = nearest(L.vref / L.iT, 'E96');
  const d = { R, rs, rEx, lo, hi, ok };
  const all: Record<string, A[]> = {};
  for (const kind of ['res', 'sink', 'ccr']) all[kind] = cor.map(c => ({ ...c, ...K.drv(kind, c.vs, c.dev, c.ta, K.tfOf(c.s), d) }));
  const C = all[L.driver];
  C.forEach(c => { c.flux = K.fluxL(c.I, c.T); });
  const typ = C[1], mx = C[2], mn = C[0];
  const D = L.pwm === 'on' ? L.duty / 100 : 1;
  const pRavg = (mx.pR || 0) * D, pRpk = mx.pR || 0;
  const pk = RPKG[L.pkg], allowed = pk[0] * derF(L.taMax) * L.marg / 100;
  const needRating = pRavg / Math.max(derF(L.taMax) * L.marg / 100, 1e-9);
  const pkgNeed = RPKO.find(k => RPKG[k][0] >= needRating && RPKG[k][1] >= (mx.vR || 0)) || '2512 ×2';
  const eff = L.n * typ.vf / L.vsNom;
  const spread = (mx.I - mn.I) / typ.I;
  // the Vf bin that keeps the lowest corner at 70 % of the target (resistor drive)
  let devNeed = NaN;
  if (L.driver === 'res') { let a = -1, b = 1.5; for (let q = 0; q < 50; q++) { const m = (a + b) / 2; if (K.drv('res', L.vsMin, m, L.taMin, K.tfOf(-1), d).I > 0.7 * L.iT) a = m; else b = m; } devNeed = a; }
  const str = stringsL(L, K, d);
  const mc = mcL(L, K, d);
  const r: A = { L, K, d, cor, all, C, typ, mx, mn, D, pRavg, pRpk, allowed, needRating, pkgNeed, eff, spread, str, mc, devNeed, Tt };
  r.checks = ledChecks(r);
  r.lv = worst(r.checks.map((c: A) => c.st));
  r.warns = ledWarn(r);
  return r;
}
export type LedResult = ReturnType<typeof ledSolve>;

export const sharingL = (r: A): number => {
  const L = r.L;
  if (L.driver === 'res') return L.ballast === 'each' ? r.str.imbEach : r.str.imbShared;
  if (L.ballast !== 'each') return Infinity;
  return L.driver === 'sink' ? 2 * (L.vtol + L.stol) / 100 : 2 * L.ccrTol / 100;
};

export interface Row { label: string; value: string; limit: string; st: 'ok' | 'warn' | 'bad'; margin: string }
export function ledChecks(r: A): Row[] {
  const L = r.L, res = L.driver === 'res', mx = r.mx, mn = r.mn, rows: Row[] = [];
  const add = (label: string, value: string, limit: string, st: 'ok' | 'warn' | 'bad', margin: string) => rows.push({ label, value, limit, st, margin });
  add('Highest current vs LED rating', eng(mx.I, 'A'), `max ${eng(L.ifMax, 'A')}`, verdict(L.ifMax / mx.I, 1.1, 1.0), `${(L.ifMax / mx.I).toFixed(2)}×`);
  add('Lowest current vs target', eng(mn.I, 'A'), `target ${eng(L.iT, 'A')}`, verdict(mn.I / L.iT, 0.8, 0.6), pct(mn.I / L.iT, 0));
  add('Current spread', pct(r.spread, 0), 'min to max', verdict(1 / Math.max(r.spread, 1e-9), 1 / 0.3, 1 / 0.5), r.spread <= 0.3 ? 'OK' : 'wide');
  if (res) {
    const hr = (L.vsMin - L.n * mn.vf) / L.vsMin;
    add('Headroom across the resistor', pct(hr, 0), 'of Vs min', verdict(hr, 0.2, 0.1), hr >= 0.2 ? 'OK' : 'small');
    add('Resistor power vs derated rating', eng(r.pRavg, 'W'), `${L.pkg}: ${eng(r.allowed, 'W')} usable`, verdict(r.allowed / Math.max(r.pRavg, 1e-12), 1, 0.8), `${(r.allowed / Math.max(r.pRavg, 1e-12)).toFixed(2)}×`);
    add('Resistor voltage', eng(mx.vR, 'V'), `${L.pkg} max ${RPKG[L.pkg][1]} V`, verdict(RPKG[L.pkg][1] / mx.vR, 1.5, 1), 'OK');
    const e = Math.abs(r.typ.I / L.iT - 1);
    add(`Nearest ${L.series} value`, eng(r.d.R, 'Ω'), `${pct(e, 1)} off target`, L.sizeFor === 'max' ? 'ok' : verdict(1 / Math.max(e, 1e-9), 20, 10), L.sizeFor === 'max' ? 'next up' : 'OK');
  } else {
    const p = mx.pD * r.D, th = L.driver === 'sink' ? L.qth : L.ccrTh, tq = L.taMax + p * th, need = L.driver === 'sink' ? L.vsat : L.ccrVdo;
    add('Regulates at Vs min', eng(mn.vq, 'V'), `needs ${eng(need, 'V')}`, mn.drop ? 'bad' : verdict(mn.vq / need, 1.5, 1), mn.drop ? 'drops out' : 'OK');
    add('Driver junction', degC(tq), `${eng(p, 'W')} × ${th} °C/W`, verdict(150 / tq, 1.2, 1), tq < 125 ? 'OK' : 'hot');
  }
  add('LED junction', degC(mx.T), `max ${L.tjMax} °C`, verdict((L.tjMax - mx.T) / 10, 1, 0), L.tjMax - mx.T >= 10 ? 'OK' : 'hot');
  if (r.str.m > 1) { const im = sharingL(r); add('String current sharing', isFinite(im) ? pct(im, 0) : 'no ballast', L.ballast === 'each' ? (res ? 'resistor per string' : 'driver per string') : (res ? 'one shared resistor' : 'one driver for all'), isFinite(im) ? verdict(1 / Math.max(im, 1e-9), 10, 5) : 'bad', isFinite(im) && im <= 0.1 ? 'OK' : 'uneven'); }
  if (L.pwm === 'on') { const f = L.fpwm; add('PWM flicker (IEEE 1789)', eng(f, 'Hz'), f >= 3000 ? 'no observable effect' : f >= 1250 ? 'low risk' : `low risk needs ≤ ${(0.08 * f).toFixed(0)} % mod.`, f >= 1250 ? 'ok' : f >= 90 ? 'warn' : 'bad', f >= 1250 ? 'OK' : 'raise f'); }
  return rows;
}
export interface W { t: string; bad?: boolean }
export function ledWarn(r: A): W[] {
  const L = r.L, out: W[] = [], mx = r.mx, mn = r.mn;
  if (L.nAsked > LED_MAX_STRING) out.push({ t: `At most ${LED_MAX_STRING} LEDs in one string: the results are for ${LED_MAX_STRING}.`, bad: true });
  if (L.vsNom < L.vsMin || L.vsNom > L.vsMax) out.push({ t: `Nominal supply ${eng(L.vsNom, 'V')} is outside the ${eng(L.vsMin, 'V')} to ${eng(L.vsMax, 'V')} range. Set min and max around it.`, bad: true });
  if (r.mx.T > L.tjMax) out.push({ t: `LED Tj ${degC(r.mx.T)} (Rth ${L.rth} °C/W × ${eng(r.mx.I * r.mx.vf, 'W')}) is above the ${L.tjMax} °C limit. Add copper under the LED or lower the current.`, bad: true });
  if (!r.d.ok) out.push({ t: `${L.n} LEDs need ${eng(L.n * L.vfTyp, 'V')}, the supply is ${eng(L.vsNom, 'V')}. Use fewer LEDs per string or a boost driver.`, bad: true });
  if (mx.I > L.ifMax) out.push({ t: `Highest-corner current ${eng(mx.I, 'A')} is above the ${eng(L.ifMax, 'A')} rating. ${L.driver === 'res' ? `Use R ≥ ${eng(around((L.vsMax - L.n * mx.vf) / L.ifMax / 0.9, L.series)[1], 'Ω')} (10 % margin) or a current sink.` : 'Lower the set current.'}`, bad: true });
  if (L.driver === 'res' && r.spread > 0.5) out.push({ t: `Current spread ${pct(mn.I / r.typ.I - 1, 0).replace('-', '−')} / +${pct(mx.I / r.typ.I - 1, 0)}: the resistor drops ${eng(L.vsNom - L.n * r.typ.vf, 'V')} of ${eng(L.vsNom, 'V')}. Use fewer LEDs per string, a higher supply or a current sink (${pct((r.all.sink[2].I - r.all.sink[0].I) / r.all.sink[1].I, 0)} spread).` });
  if (L.driver === 'res' && r.pRavg > r.allowed) out.push({ t: `Resistor ${eng(r.pRavg, 'W')} at ${L.taMax} °C. A ${L.pkg} allows ${eng(r.allowed, 'W')} at ${L.marg} % of its derated rating. Use a ${r.pkgNeed} or two resistors in series.` });
  if (L.driver !== 'res' && mn.drop) out.push({ t: `${L.driver === 'sink' ? 'Sink' : 'Regulator'} drops out at ${eng(L.vsMin, 'V')} with the Vf max bin: current ${eng(mn.I, 'A')}. Use one LED fewer per string or a lower reference.`, bad: true });
  if (r.str.m > 1 && L.ballast === 'shared' && r.str.imbShared > 0.2) out.push({ t: `Shared ${L.driver === 'res' ? 'resistor' : 'driver'}: string currents differ by ${pct(r.str.imbShared, 0)} and the hot string runs away. Use one ${L.driver === 'res' ? 'resistor' : 'driver'} per string.` });
  if (L.pwm === 'on' && L.fpwm < 1250) out.push({ t: `PWM ${eng(L.fpwm, 'Hz')} at 100 % modulation is above the IEEE 1789 low-risk line. Use ≥ 1.25 kHz (low risk) or ≥ 3 kHz (no observable effect).` });
  return out;
}
/** the band gap the placed LED carries so its Vf follows the datasheet tempco: eg = Vj - XTI Vt - T TC (XTI = 3, T = 300.15 K) */
export function ledEg(r: A): number {
  const L = r.L;
  return (r.typ.vf - r.typ.I * r.K.LM.rs) - 3 * VT - 300.15 * L.tc;
}
/** the LED part parameters of the placed circuit (docs/DEVICES.md keys), at the corner c */
export function ledPart(r: A, c: A): Record<string, any> {
  const L = r.L;
  return { color: L.color, vf: L.vfTyp, if_test: L.ift, vf_tol: +((L.vfMax - L.vfMin) / 2).toFixed(4), vf_dev: +c.dev.toFixed(4), rth_ja: L.rth, tamb: c.ta, eg: +ledEg(r).toFixed(3) };
}
/** one-LED placed-string current with vf_dev (the engine's LED) at the supply and temperature of a corner, the same maths the
 *  placed circuit runs */
export function sinkRs(r: A) { return r.d.rs; }

/** the Monte Carlo the placed circuit runs (Tolerance analysis, gauss, 3 sigma = the limits): ambient at its nominal, the supply drawn
 *  like the other tolerances (3 sigma = half the range), the Vf bin centred on typical. Seeded, so the limits it gives are stable. */
export function ledMcPlaced(r: A, N = 3000) {
  const L = r.L, K = r.K, rnd = rng(23), out: number[] = [], sg = (L.vfMax - L.vfMin) / 6;
  for (let k = 0; k < N; k++) {
    let dsum = 0; for (let q = 0; q < L.n; q++) dsum += gauss3(rnd) * sg;   // every LED of the string draws its own Vf shift
    const vs = L.vsNom + gauss3(rnd) * (L.vsMax - L.vsMin) / 6, dev = dsum / L.n;
    const tf = { r: gauss3(rnd) * L.rtol / 300, v: gauss3(rnd) * L.vtol / 300, s: gauss3(rnd) * L.stol / 300, c: gauss3(rnd) * L.ccrTol / 300 };
    out.push(K.drv(L.driver, vs, dev, L.taNom, tf, r.d).I);
  }
  const m = out.reduce((a, b) => a + b, 0) / N, sd = Math.sqrt(out.reduce((a, b) => a + (b - m) ** 2, 0) / N);
  out.sort((a, b) => a - b);
  return { mean: m, sigma: sd, lo: out[Math.floor(N * 0.00135)], hi: out[Math.ceil(N * 0.99865) - 1], min: out[0], max: out[N - 1] };
}
