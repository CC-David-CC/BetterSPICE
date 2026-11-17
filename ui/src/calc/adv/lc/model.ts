// LC resonance and Q, Advanced model (0.8.1). Real parts: the inductor is (R_ac + jwL) in parallel with its
// self-capacitance Cp = 1 / (L (2 pi SRF)^2), R_ac = X / Q at f0 (the datasheet Q) growing as sqrt(f) (skin effect) and
// never below the DCR. The capacitor is DF / (wC) + jw ESL + 1 / (jwC). The board stray Cs sits across the tank.
// Unloaded Q = X0 / (R_L + R_C), parallel resistance Rp = Q X0, loaded Q from Rp, the source and the load, insertion
// loss -20 log(1 - Q_L / Q_u) (Zverev, Handbook of Filter Synthesis). The response and the -3 dB band are numeric.
import { eng, sp, range, cx, type Cx, TWO_PI, DIEL, cDrift, stdVolt, nearest, type Chk, worstOf } from '../timing/common';
import { verdict } from '../plot';

export function lcModel(s: any, L: number, C: number) {
  const ind = s.ind, cap = s.cap, par = s.head.topo === 'parallel';
  const Cp = 1 / (L * (TWO_PI * ind.srf) ** 2), Cs = s.v.cs, f0n = 1 / (TWO_PI * Math.sqrt(L * C));
  const Rl = (f: number) => Math.max(ind.dcr, TWO_PI * f0n * L / ind.q * Math.sqrt(f / f0n));
  const ZL = (f: number): Cx => { const w = TWO_PI * f; return cx.par([Rl(f), w * L], [0, -1 / (w * Cp)]); };
  const ZC = (f: number): Cx => { const w = TWO_PI * f; return [cap.df / 100 / (w * C), w * cap.esl - 1 / (w * C)]; };
  const ZS = (f: number): Cx => [0, -1 / (TWO_PI * f * Cs)];
  const Zt = (f: number): Cx => (Cs > 0 ? (par ? cx.par(cx.par(ZL(f), ZC(f)), ZS(f)) : cx.add(ZL(f), cx.par(ZC(f), ZS(f)))) : par ? cx.par(ZL(f), ZC(f)) : cx.add(ZL(f), ZC(f)));
  const H = (f: number): Cx => { const z = Zt(f); if (par) { const zl = cx.par(z, [s.ckt.rl, 0]); return cx.div(zl, cx.add(zl, [s.ckt.rs, 0])); } return cx.div([s.ckt.rl, 0], cx.add(z, [s.ckt.rs + s.ckt.rl, 0])); };
  // resonance of the real tank: |Z| max (parallel) or min (series), a scan then a golden-section search
  let best = f0n, bv = par ? 0 : Infinity;
  for (const f of range(f0n / 3, f0n * 3, 600, true)) { const m = cx.abs(Zt(f)); if (par ? m > bv : m < bv) { bv = m; best = f; } }
  let a = best / 1.01, b = best * 1.01;
  for (let k = 0; k < 60; k++) { const m1 = a + (b - a) * 0.382, m2 = a + (b - a) * 0.618, z1 = cx.abs(Zt(m1)), z2 = cx.abs(Zt(m2)); if (par ? z1 > z2 : z1 < z2) b = m2; else a = m1; }
  return { L, C, Cp, Cs, f0n, f0: (a + b) / 2, Rl, ZL, ZC, Zt, H, par };
}

export function lcSolve(s: any): any {
  const H0 = s.head, v = s.v, par = H0.topo === 'parallel', W: string[] = [];
  const ws = TWO_PI * s.ind.srf, Cp = 1 / (v.l * ws ** 2);
  let L = v.l, C = v.c, exact: number | null = null, which: string | null = null;
  if (H0.solve === 'c') { const w = TWO_PI * v.f; exact = 1 / (w * w * L) - (par ? Cp + v.cs : v.cs); which = 'c'; C = nearest(exact, 'E24'); if (exact <= 0) { W.push('The inductor self-capacitance and the stray resonate with L below this frequency. Use a smaller L.'); C = v.c; } }
  if (H0.solve === 'l') { const w = TWO_PI * v.f; exact = (1 / (w * w) - 1 / ws ** 2) / (C + v.cs); which = 'l'; L = nearest(exact, 'E12'); if (exact <= 0) { W.push('The target is above the inductor self-resonance, so no L value fits. Use a part with a higher SRF.'); L = v.l; } }
  const M = lcModel(s, L, C), CpL = 1 / (L * ws ** 2);
  const f0 = M.f0, w0 = TWO_PI * f0, X0 = w0 * L;
  const RL = M.Rl(f0), RC = s.cap.df / 100 / (w0 * C), Qu = X0 / (RL + RC), Rp = Qu * X0;
  const ck = s.ckt;
  const QL = par ? (1 / (1 / Rp + 1 / ck.rs + 1 / ck.rl)) / X0 : X0 / (RL + RC + ck.rs + ck.rl);
  const share: [string, number][] = par ? [['Inductor loss', RL / X0 ** 2], ['Capacitor loss', RC / X0 ** 2], ['Source R', 1 / ck.rs], ['Load R', 1 / ck.rl]] : [['Inductor loss', RL], ['Capacitor loss', RC], ['Source R', ck.rs], ['Load R', ck.rl]];
  // numeric response, -3 dB band
  const peak = cx.abs(M.H(f0)), lv = peak / Math.SQRT2;
  const edge = (dir: number) => { let a = f0, b = f0; const st = 1 + 1 / Math.max(QL, 0.5) / 20; for (let k = 0; k < 4000; k++) { b = dir > 0 ? b * st : b / st; if (cx.abs(M.H(b)) < lv) break; a = b; } for (let k = 0; k < 50; k++) { const m = Math.sqrt(a * b); if (cx.abs(M.H(m)) < lv) b = m; else a = m; } return Math.sqrt(a * b); };
  const fl = edge(-1), fh = edge(1), bw = fh - fl;
  const ideal = ck.rl / (ck.rs + ck.rl), IL = -20 * Math.log10(peak / ideal);
  // stress at resonance (source amplitude vs, peak values)
  let vC: number, iL: number;
  if (par) { vC = peak * ck.vs; iL = vC / X0; } else { iL = ck.vs / cx.abs(cx.add(M.Zt(f0), [ck.rs + ck.rl, 0])); vC = iL / (w0 * C); }
  // tolerance and temperature corners
  const fAt = (kL: number, kC: number, T: number, side: number) => { const Lx = L * kL * (1 + s.ind.tc * 1e-6 * (T - 25)), Cx = C * kC * (1 + cDrift(s.cap.diel, T, side)); return 1 / (TWO_PI * Math.sqrt(Lx * (Cx + (par ? CpL + v.cs : v.cs)))); };
  const fNom = fAt(1, 1, 25, 0);
  let fmin = Infinity, fmax = 0, tmin = Infinity, tmax = 0;
  for (const kL of [1 - s.ind.tol / 100, 1 + s.ind.tol / 100]) for (const kC of [1 - s.cap.tol / 100, 1 + s.cap.tol / 100]) for (const T of [ck.tmin, 25, ck.tmax]) for (const side of [-1, 1]) { const f = fAt(kL, kC, T, side); fmin = Math.min(fmin, f); fmax = Math.max(fmax, f); }
  for (const T of [ck.tmin, ck.tmax]) for (const side of [-1, 1]) { const f = fAt(1, 1, T, side); tmin = Math.min(tmin, f); tmax = Math.max(tmax, f); }
  const spread = Math.max(fNom - fmin, fmax - fNom) / fNom * f0;
  const srfC = 1 / (TWO_PI * Math.sqrt(s.cap.esl * C));
  const r: any = { s, M, L, C, exact, which, f0, X0, RL, RC, Qu, Rp, QL, share, fl, fh, bw, IL, peak, vC, iL, fmin: fmin / fNom * f0, fmax: fmax / fNom * f0, tmin: tmin / fNom * f0, tmax: tmax / fNom * f0, spread, srfC, Cp: CpL, par, W };
  r.f0ideal = 1 / (TWO_PI * Math.sqrt(L * C));
  const K: Chk[] = [];
  K.push(['Inductor SRF vs f0', eng(s.ind.srf, 'Hz'), `f0 ${eng(f0, 'Hz')}`, verdict(s.ind.srf / f0, 10, 3), `${(s.ind.srf / f0).toFixed(1)}×`]);
  K.push(['Capacitor SRF vs f0', eng(srfC, 'Hz'), `ESL ${eng(s.cap.esl, 'H')}`, verdict(srfC / f0, 10, 3), `${(srfC / f0).toFixed(0)}×`]);
  K.push(['f0 spread vs half the bandwidth', `±${eng(spread, 'Hz')}`, `BW/2 ${eng(bw / 2, 'Hz')}`, verdict(bw / 4 / spread, 1, 0.5), `${(spread / (bw / 2) * 100).toFixed(0)} %`]);
  K.push(['Insertion loss (Q_L / Q_u)', `${IL.toFixed(2)} dB`, `Q_u ${Qu.toFixed(0)}, Q_L ${QL.toFixed(1)}`, IL <= 1 ? 'ok' : IL <= 3 ? 'warn' : 'bad', IL <= 1 ? 'OK' : 'lossy']);
  K.push(['Bandwidth vs target', eng(bw, 'Hz'), `target ${eng(ck.bw, 'Hz')}`, Math.abs(bw / ck.bw - 1) <= 0.2 ? 'ok' : Math.abs(bw / ck.bw - 1) <= 0.5 ? 'warn' : 'bad', sp(bw / ck.bw - 1, 0)]);
  K.push(['Capacitor voltage at resonance', `${eng(vC, 'V')} pk`, `rated ${eng(s.cap.vr, 'V')}`, verdict(s.cap.vr / vC, 2, 1.2), `${(s.cap.vr / vC).toFixed(1)}×`]);
  K.push(['Inductor current at resonance', `${eng(iL / Math.SQRT2, 'A')} rms`, `rated ${eng(s.ind.irat, 'A')}`, verdict(s.ind.irat / (iL / Math.SQRT2), 1.5, 1), `${(s.ind.irat / (iL / Math.SQRT2)).toFixed(1)}×`]);
  const dOk = s.cap.diel === 'c0g' || s.cap.diel === 'film';
  K.push(['Capacitor dielectric', DIEL[s.cap.diel].name, DIEL[s.cap.diel].tc, dOk ? 'ok' : 'bad', dOk ? 'OK' : 'not for tanks']);
  r.checks = K; r.verdict = worstOf(K);
  if (Math.abs(f0 / r.f0ideal - 1) > 0.01) W.push(`Resonance at ${eng(f0, 'Hz')}, ${sp(f0 / r.f0ideal - 1, 1)} from 1/(2π√LC). ${par ? `The inductor self-capacitance (${eng(CpL, 'F')}) and the ${eng(v.cs, 'F')} stray add to C.` : `The ${eng(v.cs, 'F')} stray adds to C, and the inductor self-capacitance (${eng(CpL, 'F')}, SRF ${eng(s.ind.srf, 'Hz')}) raises the apparent L near the SRF.`} ${which === 'c' ? 'The solved C subtracts them.' : 'Select C for f0 to subtract them.'}`);
  if (spread > bw / 4) W.push(`Tolerance and temperature move f0 by ±${eng(spread, 'Hz')}, ${(spread / (bw / 2) * 100).toFixed(0)} % of half the bandwidth. Use ±1 % C0G and a ±2 % inductor, add a ±${eng(C * spread / f0 * 2, 'F')} trimmer or widen the band.`);
  if (IL > 1) W.push(`Loaded Q ${QL.toFixed(1)} is ${(QL / Qu * 100).toFixed(0)} % of the unloaded Q ${Qu.toFixed(0)}, so ${IL.toFixed(1)} dB is lost in the parts. An inductor with Q ≥ ${(QL / (1 - 10 ** (-1 / 20))).toFixed(0)} at f0 brings the loss under 1 dB.`);
  if (s.ind.srf / f0 < 3) W.push(`Inductor SRF ${eng(s.ind.srf, 'Hz')} is close to f0, where L and Q differ from the datasheet table. Use a part with SRF ≥ 10 × f0.`);
  if (vC > s.cap.vr / 1.2) W.push(`Capacitor voltage at resonance is ${eng(vC, 'V')} peak (${par ? 'the tank voltage' : 'Q times the drive'}). Use a ${stdVolt(vC * 2)} V part.`);
  return r;
}
export const lcIdealZ = (r: any) => (f: number) => { const w = TWO_PI * f, xl = w * r.L, xc = 1 / (w * r.C); return r.par ? Math.abs(xl * xc / (xl - xc)) : Math.abs(xl - xc); };
