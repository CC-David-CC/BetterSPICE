// Time constant, Advanced model (0.8.1). RC: the step response integrated numerically (RK4, 2400 steps) with the real
// capacitor (DC-bias C(v) for class 2, leakage across it, source resistance in series) against the ideal 1 - e^(-t/tau).
// Settling to N bits: |error| <= 1/2 LSB of the step, t = tau ln 2^(N+1) (TI Analog Engineer's Pocket Reference).
// Energy: the source delivers V dq, the capacitor keeps the integral of v C(v) dv, the rest is lost in R (1/2 C dV^2 for
// a linear C whatever R is). RL: tau = L / (R + DCR); at turn-off the coil current is forced through the clamp: with a
// fixed clamp voltage Vc, L di/dt = -(i R + Vc), so i(t) = (I0 + Vc/R) e^(-t/tau) - Vc/R and the switch sees Vs + Vc
// (TE Connectivity relay coil suppression note: a plain diode lengthens the release, a diode plus zener restores it).
import { eng, pct, sp, range, clamp, DIEL, cDrift, biasLeft, stdVolt, STDV, type Chk, worstOf } from '../timing/common';
import { verdict } from '../plot';

export function rcCurve(s: any, o: any = {}) {
  const p = s.p, d = s.d, up = s.head.ev === 'charge';
  const Rt = (p.r + p.rs) * (o.kR || 1), C = p.c * (o.kC || 1), bias = DIEL[p.diel].bias && !o.ideal, rl = p.rleak > 0 && !o.ideal ? p.rleak : Infinity;
  const v0 = up ? d.v0 : d.v1, vT = up ? d.v1 : 0, tau = Rt * C;
  const Cv = (v: number) => C * (bias ? biasLeft(v, p.vr, p.pkg) : 1);
  const f = (v: number) => ((vT - v) / Rt - v / rl) / Cv(v);
  const tEnd = o.tEnd || 12 * tau, n = 2400, h = tEnd / n, pts: [number, number][] = [[0, v0]];
  let v = v0;
  for (let i = 1; i <= n; i++) { const k1 = f(v), k2 = f(v + h / 2 * k1), k3 = f(v + h / 2 * k2), k4 = f(v + h * k3); v += h / 6 * (k1 + 2 * k2 + 2 * k3 + k4); pts.push([i * h, v]); }
  return { pts, v0, vT, vF: vT * rl / (Rt + rl), tau, Rt, C, Cv, up };
}
export function cross(pts: [number, number][], level: number, rising: boolean): number {
  for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i]; if (rising ? (a[1] < level && b[1] >= level) : (a[1] > level && b[1] <= level)) return a[0] + (level - a[1]) / (b[1] - a[1]) * (b[0] - a[0]); }
  return NaN;
}
/** the smallest standard rating at which the case keeps 90 % of C at v volts */
export const vFor90 = (p: any, v: number) => STDV.find(x => x >= v * 1.2 && biasLeft(v, x, p.pkg) >= 0.9) ?? 100;

export function tauRC(s: any): any {
  const p = s.p, d = s.d, W: string[] = [];
  const real = rcCurve(s), ideal = rcCurve(s, { ideal: true }), up = real.up, A = real.vT - real.v0, tau = ideal.tau;
  const lev = (f: number) => real.v0 + f * A;
  const at = (c: any, f: number) => cross(c.pts, lev(f), up);
  const r: any = { s, rc: true, real, ideal, tau, A, up, W };
  r.tP = [at(ideal, d.pct / 100), at(real, d.pct / 100)];
  r.t63 = [tau, at(real, 1 - Math.exp(-1))];
  r.tr = [at(ideal, 0.9) - at(ideal, 0.1), at(real, 0.9) - at(real, 0.1)];
  const settle = (c: any) => { const tol = Math.abs(A) * 2 ** -(d.bits + 1), vf = c.vT; for (let i = c.pts.length - 1; i > 0; i--) if (Math.abs(c.pts[i][1] - vf) > tol) return c.pts[Math.min(i + 1, c.pts.length - 1)][0]; return 0; };
  r.tN = [tau * Math.log(2 ** (d.bits + 1)), settle(real)];
  if (r.tN[1] >= real.pts[real.pts.length - 1][0] * 0.99) r.tN[1] = NaN;
  const vAt = (c: any, t: number) => { const i = clamp(Math.round(t / c.pts[1][0]), 0, c.pts.length - 1); return c.pts[i][1]; };
  const e = Math.abs(vAt(real, d.tav) - real.vT) / Math.abs(A);   // error against the source, as an ADC sees it
  r.bitsAt = clamp(Math.log2(1 / Math.max(e, 1e-12)) - 1, 0, 30);
  /* thresholds: typ on the real curve, min and max with tau at its corners and the threshold spread */
  const T = [d.tmin, 25, d.tmax];
  let kmin = Infinity, kmax = 0;
  for (const t of T) for (const sr of [-1, 1]) for (const sc of [-1, 1]) { const k = (1 + sr * p.rtol / 100) * (1 + p.rtc * 1e-6 * (t - 25)) * (1 + sc * p.ctol / 100) * (1 + cDrift(p.diel, t, sc)); kmin = Math.min(kmin, k); kmax = Math.max(kmax, k); }
  r.kmin = kmin; r.kmax = kmax;
  const lo = rcCurve(s, { kR: 1, kC: kmin }), hi = rcCurve(s, { kR: 1, kC: kmax });
  r.lo = lo; r.hi = hi;
  const thA = up ? d.vthMin : d.vthMax, thB = up ? d.vthMax : d.vthMin;
  r.th = [cross(lo.pts, thA, up), cross(real.pts, d.vthTyp, up), cross(hi.pts, thB, up)];
  /* energy */
  const Cv = real.Cv, vEnd = real.pts[real.pts.length - 1][1];
  const integ = (a: number, b: number, g: (x: number) => number) => { const n = 400, h = (b - a) / n; let sum = 0; for (let i = 0; i < n; i++) { const x = a + (i + 0.5) * h; sum += g(x) * h; } return sum; };
  const dq = integ(real.v0, vEnd, v => Cv(v)), dE = integ(real.v0, vEnd, v => v * Cv(v));
  r.eStored = integ(0, Math.max(real.v0, vEnd), v => v * Cv(v));
  r.eR = Math.abs(real.vT * dq - dE);
  r.ipk = Math.abs(A) / real.Rt; r.ppk = r.ipk ** 2 * p.r;
  r.cEnd = DIEL[p.diel].bias ? biasLeft(d.v1, p.vr, p.pkg) : 1;
  r.leakErr = up ? 1 - real.vF / real.vT : 0;
  /* checks */
  const C: Chk[] = [];
  C.push(['Peak current vs the driver', eng(r.ipk, 'A'), `driver ${eng(d.imax, 'A')}`, verdict(d.imax / r.ipk, 1.2, 1), `${(d.imax / r.ipk).toFixed(1)}×`]);
  C.push(['Resistor peak power', eng(r.ppk, 'W'), `rated ${eng(d.prat, 'W')} continuous`, r.ppk <= d.prat ? 'ok' : 'warn', r.ppk <= d.prat ? 'OK' : 'pulse curve']);
  C.push(['Capacitor voltage rating', eng(Math.max(d.v0, d.v1), 'V'), `rated ${eng(p.vr, 'V')}`, verdict(p.vr / Math.max(d.v0, d.v1), 1.5, 1), `${(p.vr / Math.max(d.v0, d.v1)).toFixed(1)}×`]);
  if (DIEL[p.diel].bias) C.push(['C left at the end voltage (DC bias)', pct(r.cEnd, 0), `${p.pkg}, ${p.vr} V`, verdict(r.cEnd, 0.9, 0.7), `${pct(1 - r.cEnd, 0)} lost`]);
  C.push([up ? 'Final value with the leakage' : 'Leakage (speeds the discharge)', eng(real.vF, 'V'), `R leak ${eng(p.rleak, 'Ω')}`, verdict(1 / Math.max(r.leakErr, 1e-9), 1000, 100), sp(-r.leakErr, 2)]);
  C.push([`Settled to ${d.bits} bits in ${eng(d.tav, 's')}`, `${r.bitsAt.toFixed(1)} bits`, `needs ${eng(r.tN[1], 's')}`, verdict(r.bitsAt / d.bits, 1, 0.85), r.bitsAt >= d.bits ? 'OK' : 'short']);
  C.push(['Source resistance in τ', eng(p.rs, 'Ω'), `${pct(p.rs / real.Rt)} of R`, verdict(0.05 / Math.max(p.rs / real.Rt, 1e-9), 1, 0.4), pct(p.rs / real.Rt)]);
  C.push(['Threshold delay window', `${eng(r.th[0], 's')}–${eng(r.th[2], 's')}`, `typ ${eng(r.th[1], 's')}`, verdict(r.th[0] / r.th[2], 0.6, 0.35), `${(r.th[2] / r.th[0]).toFixed(2)}:1`]);
  r.checks = C; r.verdict = worstOf(C);
  if (DIEL[p.diel].bias && r.cEnd < 0.9) W.push(`The ${p.pkg} X7R keeps ${pct(r.cEnd, 0)} of its capacitance at ${eng(d.v1, 'V')}, so the charge runs ${pct(1 - r.t63[1] / r.t63[0], 0)} faster than R C. A ${vFor90(p, d.v1)} V ${p.pkg} keeps 90 %. For timing use a larger case, C0G or film.`);
  if (r.ipk > d.imax) W.push(`Peak current ${eng(r.ipk, 'A')} at t = 0 is above the ${eng(d.imax, 'A')} driver limit, so the start of the curve is current-limited. Raise R to ${eng(Math.abs(A) / d.imax, 'Ω')} or more.`);
  if (r.bitsAt < d.bits) W.push(`${r.bitsAt.toFixed(1)} bits in ${eng(d.tav, 's')}. ${d.bits} bits need ${eng(r.tN[1], 's')} (${(r.tN[1] / tau).toFixed(1)} τ). Lower R or C, or lengthen the acquisition time.`);
  if (r.leakErr > 1e-3) W.push(`R and the leakage resistance form a divider and the charge ends ${pct(r.leakErr, 2)} short of the step. Use a capacitor with a higher insulation resistance.`);
  if (p.diel === 'elec') W.push('Electrolytics leak and drift with temperature and age. A time constant on one is ±20 % at best.');
  return r;
}

export function tauRL(s: any): any {
  const L = s.l, W: string[] = [];
  const R = L.dcr + L.rext, tau = L.l / R, I0 = L.vs / R;
  const clampV = (k: string, i: number) => (k === 'diode' ? L.vd : k === 'zener' ? L.vz + L.vd : i * L.roff);
  const off = (k: string) => {
    const pts: [number, number][] = []; let tRel: number;
    if (k === 'res') { const t2 = L.l / (R + L.roff); tRel = t2 * Math.log(100 / L.irel); const tEnd = t2 * 8; for (const t of range(0, tEnd, 200)) pts.push([t, I0 * Math.exp(-t / t2)]); return { pts, tRel, tZero: Infinity, vpk: L.vs + I0 * L.roff, tau: t2 }; }
    const Vc = clampV(k, 0), a = I0 + Vc / R, tZero = tau * Math.log(a / (Vc / R));
    tRel = tau * Math.log(a / (I0 * L.irel / 100 + Vc / R));
    for (const t of range(0, tZero, 200)) pts.push([t, Math.max(0, a * Math.exp(-t / tau) - Vc / R)]);
    return { pts, tRel, tZero, vpk: L.vs + Vc, tau };
  };
  const offs: Record<string, any> = { diode: off('diode'), zener: off('zener'), res: off('res') }, sel = offs[L.clamp];
  const E = 0.5 * L.l * I0 * I0;
  // energy into the clamp: integral of Vc i dt (the rest heats the coil)
  const eClamp = (k: string) => { const pts: [number, number][] = offs[k].pts; let e = 0; for (let i = 1; i < pts.length; i++) { const dt = pts[i][0] - pts[i - 1][0], im = (pts[i][1] + pts[i - 1][1]) / 2; e += (k === 'res' ? im * im * L.roff : clampV(k, im) * im) * dt; } return e; };
  const hot = 1 + 0.00393 * (L.tmax - 25), cold = 1 + 0.00393 * (L.tmin - 25);
  const Ihot = L.vs / (L.dcr * hot + L.rext), Icold = L.vs / (L.dcr * cold + L.rext);
  const r: any = { s, rc: false, tau, I0, R, offs, sel, E, eClamp, Ihot, Icold, W, clampV, hot };
  r.tOn = [tau * Math.log(10) - tau * Math.log(10 / 9), tau * Math.log(100 / (100 - L.ipick))];
  const C: Chk[] = [];
  C.push(['Switch voltage at turn-off', eng(sel.vpk, 'V'), `rated ${eng(L.vsw, 'V')}`, verdict(L.vsw / sel.vpk, 1.25, 1), `${(L.vsw / sel.vpk).toFixed(2)}×`]);
  C.push(['Release time', eng(sel.tRel, 's'), `need ≤ ${eng(L.trel, 's')}`, verdict(L.trel / sel.tRel, 1, 0.8), sel.tRel <= L.trel ? 'OK' : 'slow']);
  C.push(['Coil current hot vs pick-up', eng(Ihot, 'A'), `pick-up ${L.ipick} % = ${eng(I0 * L.ipick / 100, 'A')}`, verdict(Ihot / (I0 * L.ipick / 100), 1.1, 1), pct(Ihot / I0, 0)]);
  C.push(['Energy into the clamp', eng(eClamp(L.clamp), 'J'), `of ½ L I² = ${eng(E, 'J')}`, 'ok', pct(eClamp(L.clamp) / E, 0)]);
  C.push(['Inductance tolerance on τ', `±${L.ltol} %`, `τ ${eng(tau * (1 - L.ltol / 100), 's')}–${eng(tau * (1 + L.ltol / 100), 's')}`, 'ok', 'OK']);
  r.checks = C; r.verdict = worstOf(C);
  if (L.clamp === 'diode') W.push(`Diode clamp: switch at ${eng(sel.vpk, 'V')}, release ${eng(sel.tRel, 's')}. A slow release makes the contacts arc longer. A ${L.vz} V zener in series cuts the release to ${eng(offs.zener.tRel, 's')} with ${eng(offs.zener.vpk, 'V')} on the switch.`);
  if (Ihot < I0 * L.ipick / 100 * 1.1) W.push(`At ${L.tmax} °C the copper coil resistance is ${pct(hot - 1, 0)} higher and the current drops to ${eng(Ihot, 'A')}, close to the pick-up current. Use a lower-voltage coil or a higher supply.`);
  if (sel.vpk > L.vsw) W.push(`Switch peak ${eng(sel.vpk, 'V')} at turn-off is above the ${eng(L.vsw, 'V')} rating. Use a lower clamp voltage or a higher-rated transistor.`);
  return r;
}
export const solveTau = (s: any) => (s.head.ckt === 'RL' ? tauRL(s) : tauRC(s));
export { stdVolt };
