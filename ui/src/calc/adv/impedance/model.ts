// Trace impedance, Advanced view: the math (pure). The engine's own formulas (crates/bs-engine/src/devices/ext/tline_geom.rs)
// so the calculator and the placed tline agree: Hammerstad-Jensen 1980 microstrip with thickness, Wheeler stripline with
// thickness (Cohn exact as the check), conductor-backed CPW by conformal mapping, Kirschning-Jansen 1984 coupled
// microstrip, Cohn coupled stripline. Added: solder mask / cover as a blend of the air share of the field (IPC-2141 form),
// etch trapezoid as the mean width, Djordjevic-Sarkar wideband eps(f) and tan delta(f), Kirschning-Jansen 1982 microstrip
// dispersion, Hammerstad or Groiss roughness, and a Monte Carlo of the fab spread. Reference: the design mockup
import { MU0, RHO, C0, ETA0, skinDepth, bisect, clamp, verdict, eng, pct, n3, mm, um, type ChkRow } from '../pcbphys';
import { rng, gauss } from '../plot';

export type ZState = Record<string, any>;
export const zDefaults = (): ZState => ({ tab: 'design', type: 'micro', mode: 'size', zt: 50, ztol: 10, w: 0.35e-3, s: 0.2e-3, h: 0.2e-3, t: 40e-6, etch: 0.02e-3, mask: 20e-6, emask: 3.6, h2: 0.15e-3, er: 4.3, tand: 0.018, fref: 1e9, foil: 'std', rq: 1.8e-6, rmodel: 'hj', len: 0.15, f: 5e9, lossMax: 3, wmin: 0.1e-3, tw: 0.025e-3, thp: 10, ter: 0.2, ttp: 15, tmask: 10e-6, skew: 5e-12 });
export const ZTYPE: Record<string, Record<string, number>> = { micro: { zt: 50, w: 0.35e-3, h: 0.2e-3, t: 40e-6 }, emb: { zt: 50, w: 0.3e-3, h: 0.2e-3, t: 35e-6, h2: 0.15e-3 }, strip: { zt: 50, w: 0.2e-3, h: 0.2e-3, t: 18e-6 }, cpwg: { zt: 50, w: 0.35e-3, s: 0.2e-3, h: 0.2e-3, t: 40e-6 }, dmicro: { zt: 100, w: 0.15e-3, s: 0.2e-3, h: 0.1e-3, t: 40e-6 }, dstrip: { zt: 100, w: 0.12e-3, s: 0.2e-3, h: 0.2e-3, t: 18e-6 } };
export const FOIL: Record<string, number> = { std: 1.8e-6, rtf: 0.8e-6, vlp: 0.5e-6, hvlp: 0.25e-6 };
export const isDiff = (t: string) => t === 'dmicro' || t === 'dstrip';
export const isMs = (t: string) => t === 'micro' || t === 'emb' || t === 'dmicro' || t === 'cpwg';

function agm(a: number, b: number) { if (b === 0) return 0; for (let i = 0; i < 60; i++) { const an = (a + b) / 2, bn = Math.sqrt(a * b); if (Math.abs(an - bn) <= 1e-16 * an) return an; a = an; b = bn; } return a; }
const kRatio = (k: number, kp: number) => agm(1, k) / agm(1, kp);
const kr = (k: number) => kRatio(k, Math.sqrt(Math.max(0, 1 - k * k)));
export function hjZ01(u: number) { const f = 6 + (2 * Math.PI - 6) * Math.exp(-Math.pow(30.666 / u, 0.7528)); return ETA0 / (2 * Math.PI) * Math.log(f / u + Math.sqrt(1 + 4 / (u * u))); }
export function hjEeff(u: number, er: number) { const a = 1 + Math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + Math.log(1 + (u / 18.1) ** 3) / 18.7, b = 0.564 * Math.pow((er - 0.9) / (er + 3), 0.053); return (er + 1) / 2 + (er - 1) / 2 * Math.pow(1 + 10 / u, -a * b); }
function hjDw(u: number, th: number, er: number): [number, number] { if (th <= 0) return [0, 0]; const coth = 1 / Math.tanh(Math.sqrt(6.517 * u)); const du1 = th / Math.PI * Math.log(1 + 4 * Math.E / (th * coth * coth)); return [du1, 0.5 * (1 + 1 / Math.cosh(Math.sqrt(Math.max(er - 1, 0)))) * du1]; }
export function msLine(w: number, h: number, t: number, er: number) { const u = w / h, [du1, dur] = hjDw(u, t / h, er), u1 = u + du1, ur = u + dur; return { z0: hjZ01(ur) / Math.sqrt(hjEeff(ur, er)), ee: hjEeff(ur, er) * (hjZ01(u1) / hjZ01(ur)) ** 2 }; }
function stripCohn(w: number, b: number, er: number) { const x = Math.PI * w / (2 * b); return ETA0 / (4 * Math.sqrt(er)) * kRatio(1 / Math.cosh(x), Math.tanh(x)); }
export function stripW(w: number, b: number, t: number, er: number) { const bt = b - t; let wp = w / bt; if (t > 0) { const x = t / b, m = 2 / (1 + 2 / 3 * x / (1 - x)); wp += x / (Math.PI * (1 - x)) * (1 - 0.5 * Math.log((x / (2 - x)) ** 2 + Math.pow(0.0796 * x / (w / b + 1.1 * x), m))); } const a = 8 / (Math.PI * wp); return 30 / Math.sqrt(er) * Math.log(1 + 4 / (Math.PI * wp) * (a + Math.sqrt(a * a + 6.27))); }
function cpwgLine(w: number, s: number, h: number, er: number) { const k = w / (w + 2 * s), a = Math.PI * w / (4 * h), b = Math.PI * (w + 2 * s) / (4 * h), k3 = Math.tanh(a) / Math.tanh(b), kp = 2 * Math.sqrt(s * (w + s)) / (w + 2 * s), sa = 1 / Math.cosh(a), sb = 1 / Math.cosh(b), k3p = Math.sqrt(Math.max(0, (sa - sb) * (sa + sb))) / Math.tanh(b); const k1 = kRatio(k, kp), k3r = kRatio(k3, k3p), q = k3r / k1, ee = (1 + er * q) / (1 + q); return { z0: 60 * Math.PI / Math.sqrt(ee) / (k1 + k3r), ee }; }
export function kjCoupled(u: number, g: number, er: number) {
  const z0 = hjZ01(u) / Math.sqrt(hjEeff(u, er)), ee0 = hjEeff(u, er);
  const v = u * (20 + g * g) / (10 + g * g) + g * Math.exp(-g);
  const ae = 1 + Math.log((v ** 4 + (v / 52) ** 2) / (v ** 4 + 0.432)) / 49 + Math.log(1 + (v / 18.1) ** 3) / 18.7, be = 0.564 * Math.pow((er - 0.9) / (er + 3), 0.053);
  const eee = (er + 1) / 2 + (er - 1) / 2 * Math.pow(1 + 10 / v, -ae * be);
  const ao = 0.7287 * (ee0 - (er + 1) / 2) * (1 - Math.exp(-0.179 * u)), bo = 0.747 * er / (0.15 + er), co = bo - (bo - 0.207) * Math.exp(-0.414 * u), dd = 0.593 + 0.694 * Math.exp(-0.562 * u);
  const eeo = ((er + 1) / 2 + ao - ee0) * Math.exp(-co * Math.pow(g, dd)) + ee0;
  const q1 = 0.8695 * Math.pow(u, 0.194), q2 = 1 + 0.7519 * g + 0.189 * Math.pow(g, 2.31);
  const q3 = 0.1975 + Math.pow(16.6 + (8.4 / g) ** 6, -0.387) + Math.log(g ** 10 / (1 + (g / 3.4) ** 10)) / 241;
  const q4 = 2 * q1 / q2 / (Math.exp(-g) * Math.pow(u, q3) + (2 - Math.exp(-g)) * Math.pow(u, -q3));
  const q5 = 1.794 + 1.14 * Math.log(1 + 0.638 / (g + 0.517 * Math.pow(g, 2.43)));
  const q6 = 0.2305 + Math.log(g ** 10 / (1 + (g / 5.8) ** 10)) / 281.3 + Math.log(1 + 0.598 * Math.pow(g, 1.154)) / 5.1;
  const q7 = (10 + 190 * g * g) / (1 + 82.3 * g ** 3), q8 = Math.exp(-6.5 - 0.95 * Math.log(g) - (g / 0.15) ** 5), q9 = Math.log(q7) * (q8 + 1 / 16.5);
  const q10 = (q2 * q4 - q5 * Math.exp(Math.log(u) * q6 * Math.pow(u, -q9))) / q2;
  const s = Math.sqrt(ee0) * z0 / ETA0;
  return { ze: z0 * Math.sqrt(ee0 / eee) / (1 - s * q4), zo: z0 * Math.sqrt(ee0 / eeo) / (1 - s * q10), eee, eeo };
}
/** cover (solder mask, or the buried microstrip's dielectric above the trace): the air share (1 - q) of the field near the
 *  strip is filled as 1 - exp(-1.55 c / h), the form IPC-2141 gives for the buried microstrip. Estimate. */
export function cover(ee: number, er: number, c: number, h: number, ec: number) { if (!(c > 0) || !(ec > 1)) return ee; const q = clamp((ee - 1) / Math.max(er - 1, 1e-9), 0, 1); return ee + (1 - q) * (1 - Math.exp(-1.55 * c / h)) * (ec - 1); }

export interface Line { z: number; zm: number; zo?: number; ze?: number; ee: number; eee?: number; ks: number; w: number; t: number; u: number }
/** Z0 (or Zdiff = 2 Zodd) of a line with the engine's formulas and the fab corrections */
export function zLine(p: ZState): Line {
  const tp: string = p.type, w = Math.max(p.w - p.etch / 2, 1e-7), s = p.s + p.etch / 2, h = p.h, t = p.t, er = p.er;
  const cv = tp === 'emb' ? [p.h2, er] : [p.mask, p.emask], useC = tp !== 'strip' && tp !== 'dstrip' && p.useMask !== false;
  const rs = Math.sqrt(Math.PI * MU0 * RHO);
  if (tp === 'micro' || tp === 'emb') { const m = msLine(w, h, t, er); const ee2 = useC ? cover(m.ee, er, cv[0], h, cv[1]) : m.ee; const u = w / h, gpl = u / (u + 5.8 + 0.03 / u); return { z: m.z0 * Math.sqrt(m.ee / ee2), zm: m.z0 * Math.sqrt(m.ee / ee2), ee: ee2, ks: rs / w * (1 + gpl), w, t, u }; }
  if (tp === 'strip') { const b = 2 * h + t, z = stripW(w, b, t, er); return { z, zm: z, ee: er, ks: rs * (0.5 / w + 0.5 / (w + 2 * b)), w, t, u: w / h }; }
  if (tp === 'cpwg') { const m = cpwgLine(w, Math.max(s, 1e-7), h, er); const ee2 = useC ? cover(m.ee, er, cv[0], h, cv[1]) : m.ee; const z = m.z0 * Math.sqrt(m.ee / ee2); return { z, zm: z, ee: ee2, ks: rs / w * 1.2, w, t, u: w / h }; }
  if (tp === 'dmicro') {
    const [, dur] = hjDw(w / h, t / h, er), we = w + dur * h, se = Math.max(s - dur * h, 0.05 * s), k = kjCoupled(we / h, se / h, er);
    const eo = useC ? cover(k.eeo, er, cv[0], h, cv[1]) : k.eeo, ee = useC ? cover(k.eee, er, cv[0], h, cv[1]) : k.eee;
    const zo = k.zo * Math.sqrt(k.eeo / eo), ze = k.ze * Math.sqrt(k.eee / ee), u = we / h, gpl = u / (u + 5.8 + 0.03 / u);
    return { z: 2 * zo, zm: zo, zo, ze, ee: eo, eee: ee, ks: rs / w * (1 + gpl), w, t, u: w / h };
  }
  const b = 2 * h + t, x1 = Math.PI * w / (2 * b), x2 = Math.PI * (w + s) / (2 * b), zz = ETA0 / (4 * Math.sqrt(er));
  let ze = zz / kr(Math.tanh(x1) * Math.tanh(x2)), zo = zz / kr(Math.tanh(x1) / Math.tanh(x2));
  if (t > 0) { const corr = stripW(w, b, t, er) / stripCohn(w, b, er); ze *= corr; zo *= corr; }
  return { z: 2 * zo, zm: zo, zo, ze, ee: er, eee: er, ks: rs * (0.5 / w + 0.5 / (w + 2 * b)), w, t, u: w / h };
}
/** Djordjevic-Sarkar wideband Debye model: one (er, tan d) pair at fref sets the curve; poles at 1 kHz and 1 THz */
export function dsModel(er: number, tand: number, fref: number, f: number) {
  const fl = 1e3, fh = 1e12, lg = (re: number, im: number) => [Math.log(Math.hypot(re, im)), Math.atan2(im, re)];
  const ka = lg(fh, fref), kb = lg(fl, fref), k = [ka[0] - kb[0], ka[1] - kb[1]];
  const fa = lg(fh, f), fb = lg(fl, f), fd = [fa[0] - fb[0], fa[1] - fb[1]];
  const epd = -tand * er / k[1], epinf = er * (1 + tand * k[0] / k[1]);
  const re = epinf + epd * fd[0], im = epd * fd[1];
  return { er: re, tand: -im / re };
}
/** Kirschning-Jansen 1982 microstrip dispersion of eeff, fn = f (GHz) h (mm) */
export function kjDisp(ee0: number, er: number, u: number, f: number, h: number) { const fn = f / 1e9 * h * 1e3; const P1 = 0.27488 + (0.6315 + 0.525 / Math.pow(1 + 0.0157 * fn, 20)) * u - 0.065683 * Math.exp(-8.7513 * u), P2 = 0.33622 * (1 - Math.exp(-0.03442 * er)), P3 = 0.0363 * Math.exp(-4.6 * u) * (1 - Math.exp(-Math.pow(fn / 38.7, 4.97))), P4 = 1 + 2.751 * (1 - Math.exp(-Math.pow(er / 15.916, 8))); const P = P1 * P2 * Math.pow((0.1844 + P3 * P4) * fn, 1.5763); return er - (er - ee0) / (1 + P); }
export const rough = (f: number, rq: number, model: string) => { if (!(rq > 0)) return 1; const d = skinDepth(f); return model === 'gr' ? 1 + Math.exp(-Math.pow(d / (2 * rq), 1.6)) : 1 + 2 / Math.PI * Math.atan(1.4 * (rq / d) ** 2); };
export function zAtF(p: ZState, f: number) {
  const m = dsModel(p.er, p.tand, p.fref, f), q = zLine({ ...p, er: m.er });
  let ee = q.ee; if (isMs(p.type) && p.type !== 'cpwg') ee = kjDisp(q.ee, m.er, q.u, f, p.h);
  const tanEff = isMs(p.type) ? m.tand * m.er / ee * (ee - 1) / Math.max(m.er - 1, 1e-9) : m.tand;
  const rdc = RHO / (q.w * q.t), rsk = q.ks * Math.sqrt(f), K = rough(f, p.rq, p.rmodel);
  const Rs = Math.sqrt(rdc * rdc + rsk * rsk), Rr = Math.sqrt(rdc * rdc + (K * rsk) ** 2);
  const ac = Rs / (2 * q.zm), acr = Rr / (2 * q.zm), ad = Math.PI * f * Math.sqrt(ee) * tanEff / C0;
  return { ...q, er: m.er, tand: m.tand, eeF: ee, ac, acr, ad, K, db: 8.686 * (acr + ad) };
}
export function zSolve(p0: ZState) {
  const p: ZState = { ...p0 }, d = isDiff(p.type);
  let reach = true;
  if (p.mode === 'size') {
    const f = (w: number) => zLine({ ...p, w }).z - p.zt, lo = Math.max(p.etch / 2 + 2e-6, p.h * 0.02), hi = p.h * 40;
    if (f(lo) < 0 || f(hi) > 0) reach = false; else p.w = Math.round(bisect(f, lo, hi, 80) * 1e7) / 1e7;
  }
  const z0 = zLine(p), zf = zAtF(p, p.f), tpd = Math.sqrt(zf.eeF) / C0, tpd0 = Math.sqrt(z0.ee) / C0;
  const zNoMask = zLine({ ...p, useMask: false });
  // Monte Carlo: the ± entries are 3 sigma limits; the two lines of a pair etch together
  const u = rng(7), R = () => gauss(u), N = 1500, zs: number[] = [];
  for (let i = 0; i < N; i++) { const q = { ...p, w: p.w + R() * p.tw / 3, h: p.h * (1 + R() * p.thp / 300), er: p.er + R() * p.ter / 3, t: p.t * (1 + R() * p.ttp / 300), mask: Math.max(0, p.mask + R() * p.tmask / 3) }; zs.push(zLine(q).z); }
  zs.sort((a, b) => a - b);
  const mean = zs.reduce((a, b) => a + b, 0) / N, sd = Math.sqrt(zs.reduce((a, b) => a + (b - mean) ** 2, 0) / N);
  const lo = p.zt * (1 - p.ztol / 100), hi = p.zt * (1 + p.ztol / 100), yieldP = zs.filter(z => z >= lo && z <= hi).length / N;
  const sensIn: [string, string, Record<string, number>][] = [['Width', `±${mm(p.tw)}`, { w: p.w + p.tw }], ['Dielectric height', `±${p.thp} %`, { h: p.h * (1 + p.thp / 100) }], ['εr', `±${p.ter}`, { er: p.er + p.ter }], ['Copper', `±${p.ttp} %`, { t: p.t * (1 + p.ttp / 100) }]];
  if (p.type !== 'strip' && p.type !== 'dstrip' && p.type !== 'emb') sensIn.push(['Mask', `±${um(p.tmask)}`, { mask: p.mask + p.tmask }]);
  const sens = sensIn.map(([n, tol, ch]) => [n, tol, zLine({ ...p, ...ch }).z - z0.z] as [string, string, number]);
  const v2 = sens.reduce((a, s) => a + s[2] ** 2, 0);
  const zeng = zLine({ ...p, useMask: false, etch: 0 });
  return { p, d, reach, z0, zf, tpd, tpd0, zNoMask, zs, mean, sd, lo, hi, yieldP, sens, v2, zeng, kc: d ? ((z0.ze ?? 0) - (z0.zo ?? 0)) / ((z0.ze ?? 0) + (z0.zo ?? 0)) : 0 };
}
export type ZResult = ReturnType<typeof zSolve>;

export function zChecks(r: ZResult): ChkRow[] {
  const p = r.p, e = Math.abs(r.z0.z / p.zt - 1), dbL = r.zf.db * p.len;
  const rows: ChkRow[] = [
    { label: 'Nominal vs target', value: `${n3(r.z0.z, 4)} Ω`, limit: `target ${p.zt} Ω`, st: e <= 0.02 ? 'ok' : e <= 0.05 ? 'warn' : 'bad', margin: `${(100 * (r.z0.z / p.zt - 1)).toFixed(1).replace(/^-0\.0$/, '0.0')} %` },
    { label: `Yield inside ±${p.ztol} %`, value: pct(r.yieldP, 1), limit: `±3σ ${n3(r.mean - 3 * r.sd, 3)} to ${n3(r.mean + 3 * r.sd, 3)} Ω`, st: r.yieldP >= 0.997 ? 'ok' : r.yieldP >= 0.95 ? 'warn' : 'bad', margin: r.yieldP >= 0.997 ? 'OK' : 'tighten' },
    { label: `Loss at ${eng(p.f, 'Hz')}`, value: `${dbL.toFixed(2)} dB`, limit: `${mm(p.len)}, budget ${p.lossMax} dB`, st: verdict(p.lossMax / dbL, 1, 0.8), margin: `${(p.lossMax / dbL).toFixed(2)}×` },
    { label: 'Width vs fab minimum', value: mm(p.w), limit: `min ${mm(p.wmin)}`, st: verdict(p.w / p.wmin, 1, 0.999), margin: p.w >= p.wmin ? 'OK' : 'too thin' },
    { label: 'Formula range', value: `w/h ${n3(r.z0.u, 3)}`, limit: isDiff(p.type) ? `s/h ${n3(p.s / p.h, 3)}, 0.1 to 10` : '0.1 to 20', st: (r.z0.u >= 0.1 && r.z0.u <= (isDiff(p.type) ? 10 : 20)) && (!isDiff(p.type) || (p.s / p.h >= 0.1 && p.s / p.h <= 10)) ? 'ok' : 'warn', margin: 'fitted' },
    { label: 'Copper roughness factor', value: `${r.zf.K.toFixed(2)}×`, limit: `Rq ${um(p.rq)}, δ ${um(skinDepth(p.f))}`, st: r.zf.K > 1.6 ? 'warn' : 'ok', margin: r.zf.K > 1.6 ? 'smoother foil' : 'OK' },
  ];
  if (isDiff(p.type)) rows.push({ label: 'Coupling', value: `k = ${r.kc.toFixed(3)}`, limit: `Zcm ${n3((r.z0.ze ?? 0) / 2, 3)} Ω`, st: 'info', margin: r.kc > 0.1 ? 'tight' : 'loose' }, { label: `Skew budget ${eng(p.skew, 's')}`, value: mm(p.skew / r.tpd), limit: 'length mismatch allowed', st: 'info', margin: 'limit' });
  if (p.type === 'cpwg' && p.t > 0.3 * p.s) rows.push({ label: 'Copper vs gap', value: um(p.t), limit: `gap ${mm(p.s)}`, st: 'warn', margin: 'Z0 high' });
  return rows;
}
export function zWarn(r: ZResult): string[] {
  const p = r.p, out: string[] = [];
  if (!r.reach) out.push(`No width reaches ${p.zt} Ω with this height and εr. ${r.z0.z > p.zt ? 'Use a thinner dielectric.' : 'Use a thicker dielectric or a smaller εr.'}`);
  if (r.yieldP < 0.997) { const top = r.sens.slice().sort((a, b) => Math.abs(b[2]) - Math.abs(a[2]))[0]; out.push(`${pct(r.yieldP)} of boards inside ±${p.ztol} %. Largest share: ${top[0].toLowerCase()} (${top[1]}, ${n3(top[2], 2)} Ω). Tighten the ${top[0].toLowerCase()} tolerance or widen the impedance tolerance.`); }
  if (r.zf.db * p.len > p.lossMax) out.push(`${(r.zf.db * p.len).toFixed(2)} dB at ${eng(p.f, 'Hz')} over ${mm(p.len)}, budget ${p.lossMax} dB. ${r.zf.ad > r.zf.acr ? `Dielectric loss dominates (tan δ ${p.tand}). A laminate with tan δ 0.004 to 0.009 halves it.` : `Copper loss dominates. Use a wider line or a smoother foil (${p.foil === 'std' ? 'RTF or VLP' : 'HVLP'}).`}`);
  if (p.type === 'emb') out.push(`The ${mm(p.h2)} cover lowers Z0 by ${n3(r.zNoMask.z - r.z0.z, 2)} Ω against the bare microstrip. Estimate from the IPC-2141 cover blend. Confirm with the fab field solver.`);
  else if (p.mask > 0 && isMs(p.type)) out.push(`The ${um(p.mask)} solder mask lowers Z by ${n3(r.zNoMask.z - r.z0.z, 2)} Ω (estimate). Field solvers give 1 to 3 Ω on a 50 Ω line${r.d ? ' and more on a pair, where the mask fills the gap' : ''}. Ask the fab for a model with their mask.`);
  if (isDiff(p.type)) out.push('Pair model: Kirschning-Jansen and Cohn coupled lines, as in the engine tline_diff. Within a few % of a field solver for 0.1 ≤ w/h and s/h ≤ 10.');
  return out;
}
/** the engine's tline geometry for this structure (no mask, no etch, one εr): what a placed line really is */
export function engineLine(p: ZState) { return zLine({ ...p, useMask: false, etch: 0 }); }
/** the loss of the engine's tline at f over the line length (dB), as in the mockup's Verify table */
export function engineLossDb(p: ZState) {
  const q = engineLine(p), rdc = RHO / (q.w * q.t), rr = Math.sqrt(rdc * rdc + q.ks ** 2 * p.f);
  const tanE = isMs(p.type) ? p.tand * p.er / q.ee * (q.ee - 1) / (p.er - 1) : p.tand;
  return 8.686 * (rr / (2 * q.zm) + Math.PI * p.f * Math.sqrt(q.ee) * tanE / C0) * p.len;
}
