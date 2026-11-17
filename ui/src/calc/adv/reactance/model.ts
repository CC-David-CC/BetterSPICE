// Reactance, Advanced model (0.8.1). Ideal: XL = 2 pi f L, XC = 1 / (2 pi f C). Real capacitor: ESR + jw (ESL + mounting L)
// + 1 / (jw C_eff), C_eff after DC bias with n parts in parallel, SRF = 1 / (2 pi sqrt(ESL C)). Real inductor:
// (DCR + jwL) || 1 / (jw Cp) || Rp with Cp = 1 / (L (2 pi SRF)^2), Rp the loss that sets the height of the SRF peak. The
// apparent value a meter at f would read: C_app = -1 / (w Im Z), L_app = Im Z / w. Two capacitors in parallel make an
// anti-resonance between their SRFs where the larger one is already inductive (Murata, KEMET and TDK application data;
// Novak on power distribution networks).
import { eng, pct, sp, range, cx, type Cx, TWO_PI, DIEL, biasLeft, stdVolt, type Chk, worstOf } from '../timing/common';
import { verdict } from '../plot';

export function rxSolve(s: any): any {
  const H = s.head, isC = H.part === 'C', v = { ...s.v }, W: string[] = [];
  // the ideal relation, solved for what was asked
  if (H.find === 'v') { if (isC) v.c = 1 / (TWO_PI * v.f * v.x); else v.l = v.x / (TWO_PI * v.f); }
  if (H.find === 'f') v.f = isC ? 1 / (TWO_PI * v.x * v.c) : v.x / (TWO_PI * v.l);
  const Xi = isC ? -1 / (TWO_PI * v.f * v.c) : TWO_PI * v.f * v.l;
  const cap = s.cap, ind = s.ind, n = Math.max(1, Math.round(cap.n));
  const bias = isC && DIEL[cap.diel].bias ? biasLeft(cap.vdc, cap.vr, cap.pkg) : 1;
  const Ceff = v.c * n * bias, ESL = cap.esl / n + cap.mnt, ESR = cap.esr / n;
  const Cp = 1 / (v.l * (TWO_PI * ind.srf) ** 2);
  const Zc = (f: number): Cx => { const w = TWO_PI * f; return [ESR, w * ESL - 1 / (w * Ceff)]; };
  const Zl = (f: number): Cx => { const w = TWO_PI * f; return cx.par(cx.par([ind.dcr, w * v.l], [0, -1 / (w * Cp)]), [ind.rp, 0]); };
  const Z = isC ? Zc : Zl;
  const Z2 = (f: number): Cx => { const w = TWO_PI * f; return [s.two.esr, w * (s.two.esl + cap.mnt) - 1 / (w * s.two.c)]; };
  const two = isC && s.two.on === 'c2';
  const Zt = (f: number): Cx => (two ? cx.par(Zc(f), Z2(f)) : Z(f));
  const srf = isC ? 1 / (TWO_PI * Math.sqrt(ESL * Ceff)) : ind.srf;
  const srf2 = 1 / (TWO_PI * Math.sqrt((s.two.esl + cap.mnt) * s.two.c));
  const z = Z(v.f), mag = cx.abs(z), ph = cx.arg(z);
  const app = (f: number) => { const q = Z(f)[1], w = TWO_PI * f; return isC ? (q < 0 ? -1 / (w * q) : NaN) : (q > 0 ? q / w : NaN); };
  const nominal = isC ? v.c : v.l;
  const appF = app(v.f);
  // where the apparent value is off by 10 %
  let f10 = NaN;
  for (const f of range(srf / 1e4, srf, 400, true)) { const a = app(f); if (!isFinite(a) || Math.abs(a / (isC ? Ceff : v.l) - 1) > 0.1) { f10 = f; break; } }
  const Q = Math.abs(z[1]) / Math.max(z[0], 1e-12);
  // anti-resonance of the pair
  let ar: { f: number; z: number } | null = null;
  if (two) { const a = Math.min(srf, srf2), b = Math.max(srf, srf2); let best = 0, bf = a; for (const f of range(a, b, 300, true)) { const m = cx.abs(Zt(f)); if (m > best) { best = m; bf = f; } } ar = { f: bf, z: best }; }
  const r: any = { s, isC, v, Xi, Ceff, ESL, ESR, Cp, Z, Zt, Z2, two, srf, srf2, z, mag, ph, app, appF, nominal, f10, Q, ar, bias, W, n };
  const C: Chk[] = [];
  C.push([`Frequency vs the part's SRF`, eng(v.f, 'Hz'), `SRF ${eng(srf, 'Hz')}`, v.f <= 0.3 * srf ? 'ok' : v.f < srf ? 'warn' : 'bad', v.f < srf ? `${(srf / v.f).toFixed(1)}×` : (isC ? 'inductive' : 'capacitive')]);
  const dev = isFinite(appF) ? Math.abs(appF / nominal - 1) : Infinity;
  C.push(['Apparent value at f', eng(appF, isC ? 'F' : 'H'), `nominal ${eng(nominal, isC ? 'F' : 'H')}`, dev <= 0.1 ? 'ok' : dev <= 0.3 ? 'warn' : 'bad', isFinite(appF) ? sp(appF / nominal - 1, 0) : 'turned']);
  C.push(['|Z| real vs ideal at f', eng(mag, 'Ω'), `ideal ${eng(Math.abs(Xi), 'Ω')}`, verdict(1 / Math.abs(mag / Math.abs(Xi) - 1 || 1e-9), 10, 3), sp(mag / Math.abs(Xi) - 1, 0)]);
  if (isC && DIEL[cap.diel].bias) C.push(['C left at the DC bias', pct(bias, 0), `${eng(cap.vdc, 'V')} on ${cap.pkg} ${cap.vr} V`, verdict(bias, 0.8, 0.5), `${pct(1 - bias, 0)} lost`]);
  if (isC) C.push(['|Z| at f vs target', eng(cx.abs(Zt(v.f)), 'Ω'), `target ${eng(s.two.zt, 'Ω')}`, verdict(s.two.zt / cx.abs(Zt(v.f)), 1, 0.7), cx.abs(Zt(v.f)) <= s.two.zt ? 'OK' : 'high']);
  if (two && ar) C.push(['Anti-resonance peak', eng(ar.z, 'Ω'), `at ${eng(ar.f, 'Hz')}, target ${eng(s.two.zt, 'Ω')}`, verdict(s.two.zt / ar.z, 1, 0.5), `${(ar.z / s.two.zt).toFixed(1)}× target`]);
  C.push(['Q at f', Q.toFixed(1), isC ? `ESR ${eng(ESR, 'Ω')}` : `DCR ${eng(ind.dcr, 'Ω')}, Rp ${eng(ind.rp, 'Ω')}`, 'ok', Q.toFixed(0)]);
  r.checks = C; r.verdict = worstOf(C);
  if (v.f >= srf) W.push(`At ${eng(v.f, 'Hz')} the ${isC ? 'capacitor is above its self-resonance (' + eng(srf, 'Hz') + ') and acts as an inductor of ' + eng(ESL, 'H') + '. A smaller case, a smaller value or more parts in parallel (ESL / n) raise the SRF.' : 'inductor is above its self-resonance and acts as a capacitor of ' + eng(Cp, 'F') + '. Use a part with a higher SRF (smaller L, single-layer winding).'}`);
  else if (v.f > 0.3 * srf) W.push(`At ${eng(v.f, 'Hz')} the part is ${sp(appF / nominal - 1, 0)} off its marked value because the ${isC ? 'ESL' : 'winding capacitance'} cancels part of the reactance near the SRF (${eng(srf, 'Hz')}). The ideal formula holds below ${eng(f10, 'Hz')}.`);
  if (isC && bias < 0.8) W.push(`${eng(cap.vdc, 'V')} DC bias leaves ${pct(bias, 0)} of the ${eng(v.c, 'F')} (${cap.pkg} X7R ${cap.vr} V), ${eng(Ceff, 'F')} effective. Use a higher voltage rating or a larger case.`);
  if (two && ar && ar.z > s.two.zt) W.push(`Anti-resonance at ${eng(ar.f, 'Hz')}: ${eng(ar.z, 'Ω')}, ${(ar.z / s.two.zt).toFixed(1)} × the target. Between the two SRFs the large capacitor is inductive and the small one capacitive. Add a middle value (10 nF), more of the same value or lower-ESL parts. Some ESR damps the peak.`);
  return r;
}
/** the band where one capacitor alone is under the target impedance, or how many in parallel reach it at the SRF */
export function targetBand(r: any) {
  const zt = r.s.two.zt, lo = 1 / (TWO_PI * zt * r.Ceff), hi = zt / (TWO_PI * r.ESL);
  if (r.ESR >= zt) return { kind: 'never' as const };
  if (lo < hi) return { kind: 'band' as const, lo, hi };
  return { kind: 'count' as const, n: Math.ceil(1 / (TWO_PI * zt * Math.sqrt(r.Ceff / r.n * (r.ESL * r.n)))) };
}
export { stdVolt };
