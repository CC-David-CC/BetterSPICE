// @ts-nocheck  (a function-by-function port of the mockup's math, which is untyped JS: the numbers are the reference)
// dB, levels and RF budget, Advanced view: the math (pure). Reference implementation: the design mockup section 3,
// report .claude/agent-reports/calc-deep-parts.md section 3. Levels into an impedance with a crest factor, ratios and level sums,
// noise floor and sensitivity (kT B), a gain chain (Friis noise figure, cascaded intercepts, IM3, SFDR), a free-space link budget
// (Friis, Fresnel zone), ADC SNR (quantisation, jitter, the datasheet figure), and mismatch (reflection coefficient, VSWR).
import { eng, pct } from '../plot';
const log10 = Math.log10;
export const fdb = (x, u = 'dB', d = 1) => x === Infinity ? '∞' : x === -Infinity ? '−∞' : !isFinite(x) ? '–' : `${x < 0 && Number(Math.abs(x).toFixed(d)) !== 0 ? '−' : ''}${Math.abs(x).toFixed(d)}${u ? ' ' + u : ''}`;
export const degC = (x, d = 0) => (isFinite(x) ? `${x.toFixed(d)} °C` : '–');
export const DBU = Math.sqrt(0.6), KB = 1.380649e-23, C0 = 299792458;
export const dbDefaults = () => ({ tab: 'levels',
  z0: 50,
  lv: { x: -10, unit: 'dBm', z: 50, wave: 'sine', cf: Math.SQRT2 },
  rt: { db: 6.0206, ratio: 2, kind: 'v', ssolve: 'db', a: -10, b: -13, pv: 4700 }, stab: 'level',
  nz: { bw: 200e3, snr: 10, tK: 290, src: 'chain', nf: 3, r: 1000 },
  pin: -80,
  chain: [{ n: 'Cable and filter', g: -1.5, nf: 1.5, oip3: null, on: 1 }, { n: 'LNA', g: 18, nf: 0.9, oip3: 32, on: 1 }, { n: 'SAW filter', g: -2.5, nf: 2.5, oip3: null, on: 1 }, { n: 'Mixer', g: -7, nf: 7.5, oip3: 15, on: 1 }, { n: 'IF amplifier', g: 30, nf: 4, oip3: 40, on: 1 }, { n: '', g: 0, nf: 0, oip3: null, on: 0 }],
  lk: { ptx: 14, gtx: 2.15, ltx: 1, f: 868e6, d: 2000, grx: 2.15, lrx: 1, fade: 10, eirp: 16.15 },
  adc: { bits: 12, fs: 100e6, bw: 5e6, fin: 30e6, jit: 1e-12, snrDs: 66, vpp: 1, zin: 100, use: 'on' },
  mm: { r: 75, x: 25, gs: 0.1 },
});
export const UNITS = [['dBm', 'dBm'], ['dBW', 'dBW'], ['dBV', 'dBV'], ['dBmV', 'dBmV'], ['dBuV', 'dBµV'], ['dBu', 'dBu'], ['Vrms', 'V rms'], ['Vpk', 'V peak'], ['Vpp', 'V p-p'], ['W', 'W'], ['Arms', 'A rms'], ['dBuA', 'dBµA']];
export const WAVES = { sine: Math.SQRT2, square: 1, triangle: Math.sqrt(3), noise: 3.29 };
export function toVrms(u, x, z, cf) {
  switch (u) {
    case 'dBm': return Math.sqrt(1e-3 * 10 ** (x / 10) * z); case 'dBW': return Math.sqrt(10 ** (x / 10) * z);
    case 'dBV': return 10 ** (x / 20); case 'dBmV': return 1e-3 * 10 ** (x / 20); case 'dBuV': return 1e-6 * 10 ** (x / 20); case 'dBu': return DBU * 10 ** (x / 20);
    case 'Vrms': return x; case 'Vpk': return x / cf; case 'Vpp': return x / (2 * cf); case 'W': return Math.sqrt(Math.max(x, 0) * z); case 'Arms': return x * z; case 'dBuA': return 1e-6 * 10 ** (x / 20) * z;
  }
}
export function levelsOf(V, z, cf) { const P = V * V / z, I = V / z; return { dBm: 10 * log10(P / 1e-3), dBW: 10 * log10(P), dBV: 20 * log10(V), dBmV: 20 * log10(V / 1e-3), dBuV: 20 * log10(V / 1e-6), dBu: 20 * log10(V / DBU), Vrms: V, Vpk: V * cf, Vpp: 2 * V * cf, W: P, Arms: I, dBuA: 20 * log10(I / 1e-6) }; }
export const fmtLv = (u, v) => u.startsWith('dB') ? fdb(v, '', 2) + ' ' + UNITS.find(x => x[0] === u)[1] : u === 'W' ? eng(v, 'W', 4) : u === 'Arms' ? eng(v, 'A', 4) + ' rms' : eng(v, 'V', 4) + (u === 'Vrms' ? ' rms' : u === 'Vpk' ? ' peak' : ' p-p');
export const lin = d => 10 ** (d / 10), dbp = x => 10 * log10(x);
export function chainOf(stages, pin, bw) {
  let G = 1, F = 1, inv = 0, rows = [];
  const N0 = dbp(KB * 290 * 1e3) + dbp(bw);
  stages.forEach((s, i) => {
    const g = lin(s.g), f = lin(s.nf), iip3 = s.oip3 === Infinity ? Infinity : lin(s.oip3 - s.g);
    const dF = i === 0 ? f - 1 : (f - 1) / G; F += dF; inv += iip3 === Infinity ? 0 : G / iip3; G *= g;
    const NF = dbp(F), IIP3 = inv > 0 ? dbp(1 / inv) : Infinity, Gd = dbp(G);
    rows.push({ s, i, dF, Gd, NF, IIP3, OIP3: IIP3 + Gd, pout: pin + Gd, nout: N0 + NF + Gd, im3: IIP3 === Infinity ? -Infinity : 3 * (pin + Gd) - 2 * (IIP3 + Gd) });
  });
  const last = rows[rows.length - 1] || { Gd: 0, NF: 0, IIP3: Infinity };
  const share = rows.map(x => x.dF / Math.max(F - 1, 1e-12));
  const ipShare = stages.map((s, i) => { const Gb = rows.slice(0, i).reduce((a, x) => a * lin(x.s.g), 1); return s.oip3 === Infinity ? 0 : Gb / lin(s.oip3 - s.g) / Math.max(inv, 1e-30); });
  return { rows, F, G, NF: last.NF, Gd: last.Gd, IIP3: last.IIP3, N0, share, ipShare, sfdr: last.IIP3 === Infinity ? Infinity : 2 / 3 * (last.IIP3 - (N0 + last.NF)) };
}
export function dbSolve(A0) {
  const Dd = { ...A0, chain: A0.chain.map(s => ({ ...s, oip3: s.oip3 == null || !isFinite(s.oip3) ? Infinity : s.oip3 })), rt: { ...A0.rt }, lv: { ...A0.lv } };
  const lv = Dd.lv, cf = lv.wave === 'custom' ? lv.cf : WAVES[lv.wave], V = toVrms(lv.unit, lv.x, lv.z, cf), lvl = levelsOf(V, lv.z, cf);
  const st = Dd.chain.filter(s => s.on), ch = chainOf(st, Dd.pin, Dd.nz.bw);
  const nf = Dd.nz.src === 'chain' ? ch.NF : Dd.nz.nf, kT = dbp(KB * Dd.nz.tK * 1e3), NB = kT + dbp(Dd.nz.bw), sens = NB + nf + Dd.nz.snr;
  const Fm = lin(nf), Te = 290 * (Fm - 1), vnd = Math.sqrt(4 * KB * Dd.nz.tK * Dd.nz.r), vn = vnd * Math.sqrt(Dd.nz.bw);
  const snrOut = Dd.pin - (ch.N0 + ch.NF);
  const k = Dd.lk, fspl = 20 * log10(4 * Math.PI * k.d * k.f / C0), eirp = k.ptx + k.gtx - k.ltx, pr = eirp - fspl + k.grx - k.lrx, margin = pr - sens, dmax = k.d * 10 ** ((margin - k.fade) / 20), fres = 8.66 * Math.sqrt(k.d / 1e3 / (k.f / 1e9));
  const a = Dd.adc, snrQ = 6.02 * a.bits + 1.76, snrJ = -20 * log10(2 * Math.PI * a.fin * a.jit), snrN = -dbp(10 ** (-snrJ / 10) + 10 ** (-Math.min(a.snrDs, snrQ) / 10)), pg = dbp(a.fs / (2 * a.bw)), snrB = snrN + pg, enob = (snrN - 1.76) / 6.02;
  const pfs = dbp((a.vpp / (2 * Math.SQRT2)) ** 2 / a.zin / 1e-3), nsdFs = -snrN - dbp(a.fs / 2), nsd = pfs + nsdFs, nfAdc = nsd - dbp(KB * 290 * 1e3), chD = dbp(KB * 290 * 1e3) + 0;
  const Ftot = ch.F + (lin(nfAdc) - 1) / ch.G, nfTot = dbp(Ftot), nfDeg = nfTot - ch.NF;
  const m = Dd.mm, zr = m.r, zx = m.x, z0 = Dd.z0, dn = (zr + z0) ** 2 + zx * zx, gr = ((zr - z0) * (zr + z0) + zx * zx) / dn, gi = (2 * zx * z0) / dn, g = Math.hypot(gr, gi);
  const mm = { gr, gi, g, ang: Math.atan2(gi, gr) * 180 / Math.PI, rl: -20 * log10(g), vswr: (1 + g) / (1 - g), ml: -dbp(1 - g * g), pt: 1 - g * g, mu: [20 * log10(1 - m.gs * g), 20 * log10(1 + m.gs * g)] };
  const rt = Dd.rt, pw = rt.kind === 'p', ratio = rt.ratio = 10 ** (rt.db / (pw ? 10 : 20)), sumInc = dbp(lin(rt.a) + lin(rt.b)), sumCoh = 20 * log10(10 ** (rt.a / 20) + 10 ** (rt.b / 20)), diffCoh = 20 * log10(Math.abs(10 ** (rt.a / 20) - 10 ** (rt.b / 20)));
  const chDens = dbp(KB * 290 * 1e3) + ch.NF + ch.Gd, adcGap = chDens - nsd;
  return { chDens, adcGap, nsdFs, cf, V, lvl, ch, st, nf, kT, NB, sens, Te, vnd, vn, snrOut, fspl, eirp, pr, margin, dmax, fres, snrQ, snrJ, snrN, pg, snrB, enob, pfs, nsd, nfAdc, nfTot, nfDeg, mm, ratio, pw, sumInc, sumCoh, diffCoh };
}

/** the warnings, by the panel they belong to (fact, number, fix) */
export function dbWarn(Dd, r) {
  const out = [], on = Dd.chain.filter(s => s.on);
  if (r.margin < 0) out.push({ k: 'link', t: `Link ${fdb(-r.margin, 'dB')} short at ${eng(Dd.lk.d, 'm')}. Range with fade margin: ${eng(r.dmax, 'm')}. Use higher-gain antennas, a lower NF or less bandwidth.`, bad: true });
  if (r.eirp > Dd.lk.eirp) out.push({ k: 'link', t: `EIRP ${fdb(r.eirp, 'dBm')} is above the ${fdb(Dd.lk.eirp, 'dBm')} limit.`, bad: true });
  if (r.nfDeg > 0.5) out.push({ k: 'adc', t: `ADC adds ${fdb(r.nfDeg, 'dB', 1)} to the NF. Chain noise at the ADC is ${r.adcGap >= 0 ? fdb(r.adcGap, 'dB', 0) + ' above' : fdb(-r.adcGap, 'dB', 0) + ' below'} its floor (${fdb(r.nsd, 'dBm/Hz')}). Add ${fdb(10 - r.adcGap, 'dB', 0)} of gain before the ADC for a 10 dB gap, or use an ADC with a lower floor.`, bad: r.nfDeg > 2 });
  if (on[0] && on[0].g < 0) out.push({ k: 'chain', t: `${fdb(-on[0].g, 'dB')} loss before the LNA adds ${fdb(-on[0].g, 'dB')} to the NF. Move the LNA closer to the antenna where the filtering allows.` });
  if (Dd.lv.z !== Dd.z0) out.push({ k: 'lvl', t: `Level referenced to ${eng(Dd.lv.z, 'Ω')}. System impedance is ${eng(Dd.z0, 'Ω')}.` });
  if (Dd.lv.z <= 75) out.push({ k: 'lvl', t: `Generator levels assume a ${eng(Dd.lv.z, 'Ω')} load. A 1 MΩ scope input reads twice the voltage (+6.02 dB).` });
  return out;
}
/** everything the view needs for one state */
export function dbSolveAll(a) {
  const r: any = dbSolve(a);
  r.a = a; r.warns = dbWarn(a, r);
  r.by = { lvl: [], chain: [], link: [], adc: [] };
  r.warns.forEach(x => r.by[x.k].push(x));
  r.dots = { chain: r.snrOut >= a.nz.snr ? 'ok' : 'bad', link: r.margin >= a.lk.fade && r.eirp <= a.lk.eirp ? 'ok' : r.margin >= 0 ? 'warn' : 'bad', adc: r.nfDeg <= 0.5 ? 'ok' : r.nfDeg <= 2 ? 'warn' : 'bad', mismatch: r.mm.rl >= 15 ? 'ok' : r.mm.rl >= 10 ? 'warn' : 'bad', noise: r.snrOut >= a.nz.snr ? 'ok' : 'warn' };
  return r;
}
/** the level (rms volts) on a generator of the open-circuit amplitude that puts the level into z: a source of 2 V(pk) with Rs = z
 *  reads V(pk) across a load z */
export const genAmp = (r) => 2 * r.V * r.cf;
