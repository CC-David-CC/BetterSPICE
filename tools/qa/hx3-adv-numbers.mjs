// Calculators, Advanced views: numbers against independent hand formulas and published forms (bug hunt HX3 round 3).
// Every Advanced view, its main panels, three input sets each; the expected value is written here from the standard
// or textbook form (series RLC, Friis, IPC-2221 / IPC-2152 Brooks-Adam fit, Johnson and Graham via formulas,
// Hammerstad-Jensen, Onderdonk, Preece, the 555 charge equations, nodal analysis of the pads ...), not from the calculator.
// Run: node tools/qa/hx3-adv-numbers.mjs   (VERBOSE=1 prints every check)
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const ui = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');
const { createServer } = await import(pathToFileURL(createRequire(path.join(ui, 'package.json')).resolve('vite')).href);
const vite = await createServer({ root: ui, appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
const { CALCS } = await vite.ssrLoadModule('/src/calc/types.ts');
await vite.ssrLoadModule('/src/calc/defs/index.ts');
const M = async id => vite.ssrLoadModule(`/src/calc/adv/${id}/model.ts`);
const dflt = id => CALCS.find(d => d.id === id).advanced.defaults();
const merge = (a, b) => { const o = structuredClone(a); for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...o[k], ...v } : v; return o; };
let fails = 0, n = 0;
const PI = Math.PI, ln = Math.log, log10 = Math.log10, sqrt = Math.sqrt, C0 = 299792458, MIL = 25.4e-6;
function eq(what, got, want, rel = 1e-3) {
  n++;
  const ok = Number.isFinite(got) && Math.abs(got - want) <= rel * Math.max(Math.abs(want), 1e-30);
  if (!ok) fails++;
  if (!ok || process.env.VERBOSE) console.log(`${ok ? 'PASS' : 'FAIL'} ${what}: ${got} (hand ${want})`);
}
// complex helpers
const C = (re, im = 0) => [re, im], add = (a, b) => [a[0] + b[0], a[1] + b[1]], mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const div = (a, b) => { const m = b[0] ** 2 + b[1] ** 2; return [(a[0] * b[0] + a[1] * b[1]) / m, (a[1] * b[0] - a[0] * b[1]) / m]; };
const par = (a, b) => div(mul(a, b), add(a, b)), abs = a => Math.hypot(a[0], a[1]), argd = a => Math.atan2(a[1], a[0]) * 180 / PI;
const rhoCu = T => 1.7241e-8 * (1 + 0.00393 * (T - 20));

// ---- reactance: inductor with winding capacitance Cp = 1/(L (2 pi SRF)^2) and core loss Rp; capacitor ESR + ESL (C0G: no bias loss)
{
  const X = await M('reactance');
  for (const [f, l, dcr, srf, rp] of [[1e6, 10e-6, 0.1, 30e6, 20e3], [100e3, 1e-3, 2, 2e6, 1e5], [50e6, 100e-9, 0.02, 900e6, 5e3]]) {
    const r = X.rxSolve(merge(dflt('reactance'), { head: { part: 'L', find: 'x' }, v: { f, l }, ind: { dcr, srf, rp } }));
    const w = 2 * PI * f, cp = 1 / (l * (2 * PI * srf) ** 2), z = par(par(C(dcr, w * l), C(0, -1 / (w * cp))), C(rp));
    eq(`reactance L ${l} at ${f}: |Z|`, r.mag, abs(z)); eq(`reactance L phase`, r.ph, argd(z), 2e-3); eq(`reactance L Q`, r.Q, Math.abs(z[1]) / z[0], 2e-3);
  }
  for (const [f, c, esr, esl, mnt] of [[1e6, 100e-9, 0.02, 0.6e-9, 0.5e-9], [10e3, 1e-6, 0.05, 1e-9, 0.3e-9], [100e6, 1e-9, 0.2, 0.4e-9, 0.2e-9]]) {
    const r = X.rxSolve(merge(dflt('reactance'), { head: { part: 'C', find: 'x' }, v: { f, c }, cap: { diel: 'c0g', esr, esl, mnt, n: 1 }, two: { on: 'off' } }));
    const w = 2 * PI * f, L = esl + mnt, z = C(esr, w * L - 1 / (w * c));
    eq(`reactance C ${c} at ${f}: |Z|`, r.mag, abs(z)); eq(`reactance C self-resonance`, r.srf, 1 / (2 * PI * sqrt(L * c)));
  }
}
// ---- LC: f0 with the stray and the coil's winding capacitance; Qu = X0/(RL + RC); loaded Q with source and load (series)
{
  const L = await M('lc');
  for (const [l, c, cs, srf, rs, rl] of [[10e-6, 100e-12, 2e-12, 60e6, 50, 50], [1e-3, 10e-9, 5e-12, 2e6, 10, 10], [100e-9, 22e-12, 1e-12, 900e6, 50, 50]]) {
    const r = L.lcSolve(merge(dflt('lc'), { head: { topo: 'series', solve: 'f' }, v: { l, c, cs }, ind: { srf }, ckt: { mode: 'series', rs, rl } }));
    // zero reactance of the loop: (L || Cp) in series with C + Cs and the capacitor's ESL, found by bisection
    const cp = 1 / (l * (2 * PI * srf) ** 2), esl = r.s.cap.esl;
    const X = f => { const w = 2 * PI * f; return par(C(0, w * l), C(0, -1 / (w * cp)))[1] + w * esl - 1 / (w * (c + cs)); };
    let lo = 0.5 / (2 * PI * sqrt(l * c)), hi = 1.5 / (2 * PI * sqrt(l * c));
    for (let i = 0; i < 100; i++) { const m = sqrt(lo * hi); if (X(m) < 0) lo = m; else hi = m; }
    eq(`LC ${l} ${c} f0 with Cs, Cp and the capacitor's ESL`, r.f0, sqrt(lo * hi), 2e-3); eq(`LC X0`, r.X0, 2 * PI * r.f0 * l); eq(`LC Qu = X0/(RL+RC)`, r.Qu, r.X0 / (r.RL + r.RC)); eq(`LC QL = X0/(RL+RC+Rs+Rl)`, r.QL, r.X0 / (r.RL + r.RC + rs + rl));
  }
}
// ---- time constant: R + Rs charging C with the leakage across C: tau = C (Rt || Rleak); peak current V/Rt, peak power in R
{
  const T = await M('tau');
  for (const [r, rs, c, v1, rleak] of [[10e3, 50, 1e-6, 5, 1e8], [1e6, 0, 100e-9, 12, 1e9], [100, 10, 10e-6, 3.3, 1e7]]) {
    const o = T.solveTau(merge(dflt('tau'), { head: { ckt: 'RC', ev: 'charge' }, p: { r, rs, c, diel: 'film', rleak }, d: { v0: 0, v1 } }));
    const rt = r + rs, tau = c * rt * rleak / (rt + rleak);
    eq(`tau R ${r} C ${c}: tau`, o.tau, tau, 2e-3); eq(`tau peak current`, o.ipk, v1 / rt, 2e-3); eq(`tau peak power in R`, o.ppk, (v1 / rt) ** 2 * r, 3e-3);
  }
}
// ---- crystal: C1 = C2 = 2 (CL - Cs); load with the E12 parts; pulling (Cm/2)(1/(C0+CLa) - 1/(C0+CL)); gm critical 4 R w^2 (C0+CLa)^2; Lm
{
  const X = await M('crystal');
  for (const [f, cl, cs, esr, c0, cm, gm] of [[16e6, 18e-12, 3e-12, 40, 3e-12, 7e-15, 5e-3], [8e6, 20e-12, 4e-12, 60, 4e-12, 15e-15, 10e-3], [25e6, 10e-12, 2.5e-12, 30, 2e-12, 5e-15, 20e-3]]) {
    const r = X.xtSolve(merge(dflt('crystal'), { x: { f, cl, esr, c0, cm }, b: { cs }, o: { gm, rext: 0 } }));
    const w = 2 * PI * f, cla = r.c1 * r.c2 / (r.c1 + r.c2) + cs;
    eq(`crystal ${f} exact C1 = C2`, r.exact, 2 * (cl - cs)); eq(`crystal CL with the parts`, r.cl, cla);
    eq(`crystal error ppm`, r.err0, cm / 2 * (1 / (c0 + cla) - 1 / (c0 + cl)) * 1e6, 2e-3); eq(`crystal gm critical`, r.gmc, 4 * esr * w * w * (c0 + cla) ** 2, 2e-3);
    eq(`crystal margin`, r.margin, gm / r.gmc); eq(`crystal motional L`, r.Lm, 1 / (w * w * cm));
  }
}
// ---- thermal: Tj = Ta + P (jc + cs) + (P + P others) R mount; Tc = Tj - P jc; heatsink needed for the design Tj
{
  const H = await M('thermal');
  for (const [p, ta, tj] of [[12, 40, 125], [5, 25, 100], [30, 50, 150]]) {
    const r = H.thSolveAll(merge(dflt('thermal'), { p, ta, tjDes: tj }));
    const own = p * (r.rjc + r.rcs), all = p + r.pOth;
    eq(`thermal ${p} W Tj`, r.tj, r.tain + own + all * r.mountR, 2e-3); eq(`thermal Tc`, r.tc, r.tj - p * r.rjc, 2e-3); eq(`thermal heatsink needed`, r.need.rsa, (tj - r.tain - own) / all, 2e-3);
  }
}
// ---- divider: ratio, Thevenin resistance, input time constant with the ADC capacitor, LSB, worst R1 power at Vin max
{
  const D = await M('divider');
  for (const [vin, vout, bits, vfs, cf] of [[12, 2.5, 12, 3.3, 100e-9], [24, 1.2, 10, 1.8, 10e-9], [5, 3.0, 16, 4.096, 1e-6]]) {
    const r = D.dvSolve(merge(dflt('divider'), { vinNom: vin, vinMin: vin * 0.9, vinMax: vin * 1.1, voutT: vout, bits, vfs, cf, mode: 'pick' }));
    const k = r.r2 / (r.r1 + r.r2), rth = r.r1 * r.r2 / (r.r1 + r.r2);
    eq(`divider ${vin}->${vout} ratio`, r.k, k); eq(`divider Vout nominal`, r.vNom, vin * k); eq(`divider Rth`, r.rth, rth); eq(`divider input tau`, r.tauIn, rth * cf);
    eq(`divider LSB`, r.lsb, vfs / 2 ** bits); eq(`divider R1 power at Vin max`, r.pR1, (vin * 1.1 * (1 - k)) ** 2 / r.r1, 2e-3);
  }
}
// ---- attenuator pads: nodal analysis of the chosen standard parts between Z1 and Z2 (transducer loss, input return loss)
{
  const A = await M('atten');
  const solve2 = (topo, v, z1, z2) => { // source Vs = 1 behind z1, load z2
    if (topo === 'pi') { const [ra, rb, rc] = v, zo = par(C(rc), C(z2)), zin = par(C(ra), add(C(rb), zo)), vin = div(zin, add(zin, C(z1))), vout = mul(vin, div(zo, add(zo, C(rb)))); return { vout, zin }; }
    const [ra, rb, rc] = v, zo = add(C(rc), C(z2)), zsh = par(C(rb), zo), zin = add(C(ra), zsh), vmid = mul(C(1), div(zsh, add(zin, C(z1)))), vout = mul(vmid, div(C(z2), zo)); return { vout, zin };
  };
  for (const [topo, db, z1, z2, ser] of [['pi', 10, 50, 50, 'E24'], ['pi', 6, 75, 50, 'E96'], ['t', 20, 600, 600, 'E12']]) {
    const r = A.atSolve(merge(dflt('atten'), { topo, db, z1, z2, series: ser }));
    const { vout, zin } = solve2(topo, r.vals, z1, z2), att = -10 * log10((abs(vout) ** 2 / z2) / (1 / (4 * z1)));
    const g = abs(div(add(zin, C(-z1)), add(zin, C(z1))));
    eq(`atten ${topo} ${db} dB ${z1}/${z2} ${ser}: transducer loss`, r.fw.att, att, 1e-4); eq(`atten input return loss`, r.fw.rl, -20 * log10(g), 2e-3);
  }
}
// ---- dB: link budget (Friis), noise floor and sensitivity, ADC SNR forms, mismatch, a gain chain (Friis noise, cascaded IIP3)
{
  const B = await M('db');
  for (const [ptx, gtx, ltx, f, d, grx, lrx] of [[14, 2.15, 1, 868e6, 2000, 2.15, 1], [20, 6, 2, 2.4e9, 500, 3, 1], [30, 15, 3, 5.8e9, 10000, 20, 2]]) {
    const r = B.dbSolveAll(merge(dflt('db'), { lk: { ptx, gtx, ltx, f, d, grx, lrx } }));
    const fspl = 20 * log10(4 * PI * d * f / C0);
    eq(`dB link FSPL ${f} ${d} m`, r.fspl, fspl, 1e-4); eq(`dB EIRP`, r.eirp, ptx + gtx - ltx); eq(`dB received`, r.pr, ptx + gtx - ltx - fspl + grx - lrx, 1e-4);
  }
  for (const [bw, nf, snr] of [[200e3, 3, 10], [1e6, 6, 0], [10e3, 1.5, 20]]) {
    const r = B.dbSolveAll(merge(dflt('db'), { nz: { bw, nf, snr, tK: 290, src: 'typed' } }));
    const kT = 10 * log10(1.380649e-23 * 290 / 1e-3);
    eq(`dB kTB ${bw}`, r.NB, kT + 10 * log10(bw), 1e-4); eq(`dB sensitivity`, r.sens, kT + 10 * log10(bw) + nf + snr, 1e-4); eq(`dB Te`, r.Te, 290 * (10 ** (nf / 10) - 1), 1e-4);
  }
  for (const [bits, fin, jit] of [[12, 30e6, 1e-12], [16, 1e6, 100e-15], [8, 100e6, 5e-12]]) {
    const r = B.dbSolveAll(merge(dflt('db'), { adc: { bits, fin, jit } }));
    eq(`dB ADC ${bits} bit quantisation SNR`, r.snrQ, 6.02 * bits + 1.76, 1e-3); eq(`dB ADC jitter SNR`, r.snrJ, -20 * log10(2 * PI * fin * jit), 1e-4);
  }
  for (const [z0, rr, xx] of [[50, 75, 25], [50, 25, -10], [75, 300, 0]]) {
    const r = B.dbSolveAll(merge(dflt('db'), { z0, mm: { r: rr, x: xx } })), g = abs(div(C(rr - z0, xx), C(rr + z0, xx)));
    eq(`dB mismatch ${rr}+j${xx} on ${z0}: |G|`, r.mm.g, g); eq(`dB VSWR`, r.mm.vswr, (1 + g) / (1 - g)); eq(`dB return loss`, r.mm.rl, -20 * log10(g)); eq(`dB mismatch loss`, r.mm.ml, -10 * log10(1 - g * g));
  }
  const chains = [
    [[-1.5, 1.5, null], [18, 0.9, 32], [-2.5, 2.5, null], [-7, 7.5, 15], [30, 4, 40]],
    [[20, 2, 30], [10, 5, 35]],
    [[-3, 3, null], [15, 1.2, 25], [15, 3, 30], [-6, 6, 20]],
  ];
  for (const ch of chains) {
    const r = B.dbSolveAll(merge(dflt('db'), { chain: ch.map(([g, nf, o], i) => ({ n: 's' + i, g, nf, oip3: o, on: 1 })), nz: { src: 'chain' } }));
    let F = 0, G = 1, inv = 0;
    ch.forEach(([g, nf, o], i) => { const f = 10 ** (nf / 10); F += i === 0 ? f : (f - 1) / G; if (o !== null) inv += G / 10 ** ((o - g) / 10); G *= 10 ** (g / 10); });
    eq(`dB chain of ${ch.length}: Friis NF`, r.ch.NF, 10 * log10(F), 1e-4); eq(`dB chain IIP3`, r.ch.IIP3, 10 * log10(1 / inv), 1e-4); eq(`dB chain gain`, r.ch.Gd, ch.reduce((a, s) => a + s[0], 0), 1e-6);
  }
}
// ---- impedance: Hammerstad-Jensen for thin copper and no mask; delay sqrt(eeff)/c; dielectric loss (Np/m) of a microstrip
{
  const Z = await M('impedance');
  const hj = (w, h, er) => {
    const u = w / h, fu = 6 + (2 * PI - 6) * Math.exp(-((30.666 / u) ** 0.7528)), z01 = 60 * ln(fu / u + sqrt(1 + 4 / (u * u)));
    const a = 1 + ln((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + ln(1 + (u / 18.1) ** 3) / 18.7, b = 0.564 * ((er - 0.9) / (er + 3)) ** 0.053;
    const ee = (er + 1) / 2 + (er - 1) / 2 * (1 + 10 / u) ** (-a * b); return [z01 / sqrt(ee), ee];
  };
  for (const [w, h, er] of [[0.35e-3, 0.2e-3, 4.3], [3e-3, 1.6e-3, 4.5], [0.15e-3, 0.1e-3, 3.66]]) {
    const r = Z.zSolve(merge(dflt('impedance'), { type: 'micro', mode: 'check', w, h, er, t: 1e-9, mask: 0, etch: 0, rq: 0 })), [z, ee] = hj(w, h, er);
    eq(`impedance microstrip ${w * 1e3}/${h * 1e3} er ${er}: Z0 (thin, no mask)`, r.z0.z, z, 5e-3); eq(`impedance eeff`, r.z0.ee, ee, 5e-3);
    eq(`impedance delay per m`, r.tpd, sqrt(r.zf.eeF) / C0, 1e-3);
    const f = dflt('impedance').f, er2 = r.zf.er, eef = r.zf.eeF, td = r.zf.tand;
    eq(`impedance dielectric loss (Np/m)`, r.zf.ad, PI * f / C0 * er2 * (eef - 1) * td / (sqrt(eef) * (er2 - 1)), 5e-3);
  }
}
// ---- wire: R at the conductor temperature (there and back, the lay factor), drop, Preece on the equivalent diameter, Onderdonk from the running temperature
{
  const W = await M('wire');
  for (const [awg, I, L, If] of [[18, 8, 1, 150], [12, 20, 5, 600], [24, 1, 2, 40]]) {
    const r = W.wSolve(merge(dflt('wire'), { size: 'awg', cond: 'solid', awg, I, L, If }));
    const A = r.g.A, R = rhoCu(r.Tc) * r.Lw / A * r.g.lay, dIn = sqrt(4 * A / PI) / 0.0254, cmil = A / 5.067075e-10;
    eq(`wire ${awg} AWG R at Tc`, r.R, R, 2e-3); eq(`wire drop`, r.drop, I * r.R); eq(`wire Preece`, r.preece, 10244 * dIn ** 1.5, 2e-3);
    eq(`wire Onderdonk from Tc`, r.tMelt, (cmil / If) ** 2 * log10(1 + (1083 - r.Tc) / (234 + r.Tc)) / 33, 1e-2);
  }
}
// ---- via: IPC-2221 barrel current, Johnson L and pad C, the barrel as a coax in its antipad, stub quarter wave, R at its temperature
{
  const V = await M('via');
  for (const [d, tp, h, pad, anti, er, I, dT] of [[0.3e-3, 25e-6, 1.6e-3, 0.6e-3, 1.0e-3, 4.3, 4, 20], [0.2e-3, 20e-6, 1.0e-3, 0.45e-3, 0.8e-3, 3.7, 1, 10], [0.5e-3, 35e-6, 2.4e-3, 0.9e-3, 1.4e-3, 4.6, 10, 30]]) {
    const r = V.viSolve(merge(dflt('via'), { d, tp, h, pad, anti, er, I, dT, type: 'through', back: 'no', depth: 0.2e-3 }));
    const A = PI * ((d / 2 + tp) ** 2 - (d / 2) ** 2), Amil = A / MIL ** 2, hin = h / 0.0254;
    eq(`via ${d * 1e3} mm IPC-2221 current`, r.I2221, 0.048 * dT ** 0.44 * Amil ** 0.725, 2e-3);
    eq(`via Johnson L`, r.L, 5.08e-9 * hin * (ln(4 * h / d) + 1), 2e-3); eq(`via pad C`, r.Cp, 1.41e-12 * er * hin * (pad / 0.0254) / ((anti - pad) / 0.0254), 2e-3);
    eq(`via barrel Z in the antipad`, r.Zbar, 60 / sqrt(er) * ln(anti / (d + 2 * tp)), 1e-3); eq(`via stub quarter wave`, r.fStub, C0 / (4 * (h - 0.2e-3) * sqrt(er)), 1e-3);
    eq(`via R of the vias at their temperature`, r.R, rhoCu(r.Tv) * h / A / r.n, 3e-3);
  }
}
// ---- trace: the worst corner's rise by IPC-2152 (Brooks and Adam, external 215.3 I^2 W^-1.15 Th^-1) and IPC-2221, its R
{
  const T = await M('trace');
  for (const [I, oz, L, Ta] of [[8, 1, 0.06, 50], [3, 2, 0.1, 25], [15, 1, 0.03, 40]]) {
    const r = T.trSolve(merge(dflt('trace'), { I, oz, L, Ta, layer: 'ext', mode: 'size', Iac: 0 })), Wc = r.W, wm = Wc.w / MIL, tm = Wc.t / MIL;
    eq(`trace ${I} A ${oz} oz IPC-2152 bare rise`, r.meth['2152'], 215.3 * Wc.I ** 2 * wm ** -1.15 * tm ** -1, 1e-3);
    eq(`trace IPC-2221 rise`, r.meth['2221'], (Wc.I / (0.048 * (wm * tm) ** 0.725)) ** (1 / 0.44), 1e-3);
    eq(`trace R at its temperature`, Wc.R, rhoCu(Wc.Tt) * L / (Wc.w * Wc.t), 3e-3);
  }
}
// ---- LED: Kirchhoff around the loop at each corner (supply = n Vf + I R)
{
  const E = await M('led');
  for (const [color, vsNom, n, iT] of [['red', 5, 1, 0.01], ['white', 12, 3, 0.018], ['green', 24, 5, 0.005]]) {
    const r = E.ledSolve(merge(dflt('led'), { color, vsNom, n, iT, vsAuto: true, driver: 'res' }));
    for (const k of ['mn', 'typ', 'mx']) { const c = r[k]; eq(`LED ${n} x ${color} ${vsNom} V ${k} corner loop`, r.L.n * c.vf + c.I * c.R, c.vs, 1e-3); }
  }
}
// ---- op-amp (non-inverting): gain 1 + Rf/R1, slew need 2 pi fmax Vpk, full-power bandwidth SR/(2 pi Vpk)
{
  const O = await M('opamp');
  for (const [gain, fmax, vinPk, sr] of [[10, 100e3, 0.25, 8e6], [2, 1e6, 1, 20e6], [101, 10e3, 0.02, 0.5e6]]) {
    const r = O.oaSolve(merge(dflt('opamp'), { mode: 'noninv', gain, fmax, vinPk, sr }));
    eq(`op-amp non-inverting ${gain}: gain from the parts`, r.g, 1 + r.rf / r.r1, 1e-4); eq(`op-amp slew needed`, r.srNeed, 2 * PI * fmax * r.voPk, 1e-3); eq(`op-amp full-power bandwidth`, r.fpbw, sr / (2 * PI * r.voPk), 1e-3);
  }
}
// ---- op-amp output noise of the input voltage noise: en NG sqrt(fce ln(fH/fL) + fH - fL) (white plus 1/f)
{
  const O = await M('opamp');
  for (const [en, fce, fmax, gain] of [[8e-9, 100, 100e3, 10], [20e-9, 1e3, 20e3, 2], [3e-9, 10, 20e3, 50]]) { // (fmax under the closed-loop bandwidth: above it the model integrates the real roll-off)
    const r = O.oaSolve(merge(dflt('opamp'), { mode: 'noninv', en, fce, fmax, gain, band: 'signal' })), fL = r.o?.fL ?? dflt('opamp').fL, fH = r.fH;
    eq(`op-amp en ${en * 1e9} nV/rtHz NG ${r.ng.toFixed(2)}: output noise from en`, r.tot.en, en * r.ng * sqrt(fce * ln(fH / fL) + fH - fL), 2e-3);
  }
}
// ---- trace AC: Rac/Rdc = sqrt(Rdc^2 + Rac^2)/Rdc, Rs = sqrt(pi f mu0 rho) over the face toward the plane (w) or the perimeter
{
  const T = await M('trace');
  for (const [w, t, f, plane] of [[2e-3, 35e-6, 400e3, true], [0.5e-3, 70e-6, 10e6, false], [5e-3, 17.5e-6, 1e6, true]]) {
    const rho = 1.7241e-8, rdc = rho / (w * t), rs = sqrt(PI * f * 4e-7 * PI * rho), rac = rs / (plane ? w : 2 * (w + t));
    eq(`trace AC ratio w ${w * 1e3} t ${t * 1e6} f ${f}`, T.racRatio(w, t, f, plane), sqrt(rdc * rdc + rac * rac) / rdc, 2e-3);
  }
}
// ---- 555: the textbook charge equations (tH = ln2 (RA + RB) C, tL = ln2 RB C) for the parts it picked
{
  const T5 = await M('timer555');
  for (const [f, duty] of [[1000, 60], [10e3, 75], [50, 55]]) {
    const r = T5.solve555(merge(dflt('timer555'), { t: { f, duty } }));
    eq(`555 ${f} Hz ${duty} %: simple-form high time`, r.S0.tH, ln(2) * (r.P.ra + r.P.rb) * r.cUsed, 2e-3); eq(`555 simple-form low time`, r.S0.tL, ln(2) * r.P.rb * r.cUsed, 2e-3);
    eq(`555 exact model within 3 % of the textbook frequency`, r.N.f, 1 / (r.S0.tH + r.S0.tL), 3e-2);
  }
}
// ---- buck / boost: L for the ripple target (TI SLVA477 / SLVA372): buck (Vin - Vout) D/(fs dI), boost Vin D/(fs dI), dI = ripple x Iavg
{
  const P = await M('buck');
  for (const [vin, vout, iout, fs, rip] of [[16, 5, 2, 500e3, 30], [24, 3.3, 5, 1e6, 40], [5, 1.2, 10, 2e6, 20]]) {
    const D = vout / vin; eq(`buck L for ${vin}->${vout} V`, P.lFor(false, vin, vout, iout, fs, rip), (vin - vout) * D / (fs * rip / 100 * iout), 1e-6);
  }
  for (const [vin, vout, iout, fs, rip] of [[5, 12, 0.5, 500e3, 30], [3.3, 5, 1, 1e6, 40], [12, 48, 1, 300e3, 20]]) {
    const D = 1 - vin / vout; eq(`boost L for ${vin}->${vout} V`, P.lFor(true, vin, vout, iout, fs, rip), vin * D / (fs * rip / 100 * iout / (1 - D)), 1e-6);
  }
}
await vite.close();
console.log(`${n - fails} of ${n} hand checks agree${fails ? `, ${fails} FAILED` : ''}`);
process.exit(fails ? 1 : 0);
