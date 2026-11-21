// Calculators, numbers against independent hand formulas (bug hunt HX3 round 2): every Simple calculator with three
// input sets per formula, the expected value written here from the standard or textbook form, not from the calculator.
// Run: node tools/qa/hx3-calc-numbers.mjs   (VERBOSE=1 prints every check)
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const ui = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ui');
const { createServer } = await import(pathToFileURL(createRequire(path.join(ui, 'package.json')).resolve('vite')).href);
const vite = await createServer({ root: ui, appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
const { CALCS } = await vite.ssrLoadModule('/src/calc/types.ts');
await vite.ssrLoadModule('/src/calc/defs/index.ts');
const def = id => CALCS.find(d => d.id === id);
let fails = 0, n = 0;
const PI = Math.PI, ln = Math.log, log10 = Math.log10, sqrt = Math.sqrt;
function run(id, c, v, solve) {
  const d = def(id);
  const s = { v: { ...Object.fromEntries(d.fields.map(f => [f.key, f.value])), ...v }, c: { ...Object.fromEntries((d.choices || []).map(x => [x.key, x.value])), ...c }, solve };
  const r = d.solve(s);
  return { r, out: (re, k = 0) => { const o = r.outputs.filter(o => re.test(o.label))[k]; if (!o) throw new Error(`${id}: no output ${re} in ${r.outputs.map(o => o.label).join(', ')}`); return o.value; }, v: r.v };
}
function eq(what, got, want, rel = 1e-3) {
  n++;
  const ok = Number.isFinite(got) && Math.abs(got - want) <= rel * Math.max(Math.abs(want), 1e-30);
  if (!ok) fails++;
  if (!ok || process.env.VERBOSE) console.log(`${ok ? 'PASS' : 'FAIL'} ${what}: ${got} (hand ${want})`);
}
const K = db => 10 ** (db / 20);

// attenuator pads, exact values (Pi: R1 = R3 = Z (K+1)/(K-1), R2 = Z (K^2-1)/(2K); T: R1 = R2 = Z (K-1)/(K+1), R3 = 2 Z K/(K^2-1))
for (const [db, z] of [[6, 50], [10, 75], [20, 600]]) {
  const k = K(db);
  let t = run('atten', { tab: 'PI', e: 'exact' }, { db, z });
  eq(`atten Pi ${db} dB ${z} ohm shunt`, t.out(/shunt/), z * (k + 1) / (k - 1)); eq(`atten Pi ${db} dB series`, t.out(/series/), z * (k * k - 1) / (2 * k));
  t = run('atten', { tab: 'T', e: 'exact' }, { db, z });
  eq(`atten T ${db} dB ${z} ohm series`, t.out(/series/), z * (k - 1) / (k + 1)); eq(`atten T ${db} dB shunt`, t.out(/shunt/), 2 * z * k / (k * k - 1));
}
// buck (synchronous, 100 % efficiency): D = Vout/Vin, L = (Vin - Vout) D / (fs dI), dI = ripple Iout; Cout = dI / (8 fs (dV - ESR dI))
for (const [vin, vout, iout, fs, rip] of [[12, 5, 2, 500e3, 30], [24, 3.3, 1, 1e6, 40], [5, 1.8, 3, 2e6, 20]]) {
  const t = run('buck', { tab: 'buck', rect: 'sync' }, { vin, vout, iout, fs, ripple: rip, eff: 100, dv: 0.02, esr: 0.01 }, 'l');
  const D = vout / vin, dI = rip / 100 * iout, L = (vin - vout) * D / (fs * dI);
  eq(`buck ${vin}->${vout} V duty`, t.out(/^Duty/) / 100, D); eq(`buck ${vin}->${vout} V L exact`, t.out(/Inductance, exact/), L);
  const Le = t.out(/Inductance, E/), dIe = (vin - vout) * D / (fs * Le);
  eq(`buck ${vin}->${vout} V ripple with the E6 L`, t.out(/Inductor ripple/), dIe); eq(`buck peak`, t.out(/Peak inductor/), iout + dIe / 2);
  eq(`buck Cout min`, t.out(/Output capacitor, minimum/), dIe / (8 * fs * (0.02 - 0.01 * dIe)));
}
// boost: D = 1 - Vin/Vout, Iin = Iout/(1-D), L = Vin D/(fs dI), dI = ripple Iin
for (const [vin, vout, iout, fs, rip] of [[5, 12, 0.5, 500e3, 30], [3.3, 5, 1, 1e6, 40], [12, 24, 2, 300e3, 20]]) {
  const t = run('buck', { tab: 'boost', rect: 'sync' }, { vin, vout, iout, fs, ripple: rip, eff: 100 }, 'l');
  const D = 1 - vin / vout, iin = iout / (1 - D), L = vin * D / (fs * rip / 100 * iin);
  eq(`boost ${vin}->${vout} V duty`, t.out(/^Duty/) / 100, D); eq(`boost ${vin}->${vout} V L exact`, t.out(/Inductance, exact/), L);
}
// crystal: C1 = C2 = 2 (CL - Cstray); gm critical = 4 ESR (2 pi f)^2 (C0 + CL)^2
for (const [cl, cs, f, esr, c0] of [[18e-12, 3e-12, 16e6, 40, 3e-12], [12.5e-12, 2e-12, 32768, 50e3, 1.5e-12], [8e-12, 4e-12, 25e6, 30, 2e-12]]) {
  const t = run('crystal', {}, { cl, cstray: cs, freq: f, esr, c0 }, 'c1');
  eq(`crystal CL ${cl * 1e12} pF C1 = C2`, t.out(/^C1 = C2/), 2 * (cl - cs)); eq(`crystal gm critical`, t.out(/gm critical/), 4 * esr * (2 * PI * f) ** 2 * (c0 + cl) ** 2);
}
// dB levels: dBm into Z -> P, Vrms = sqrt(P Z), dBV = 20 log Vrms, dBu = 20 log (V / 0.7746), Vpp = 2 sqrt 2 Vrms
for (const [x, z] of [[0, 50], [10, 50], [-30, 600]]) {
  const t = run('db', { tab: 'level', unit: 'dBm' }, { x, z }), P = 1e-3 * 10 ** (x / 10), V = sqrt(P * z);
  eq(`dB ${x} dBm ${z} ohm Vrms`, t.out(/V rms/), V); eq(`dB ${x} dBm dBV`, t.out(/^dBV/), 20 * log10(V)); eq(`dB ${x} dBm dBu`, t.out(/^dBu$/), 20 * log10(V / sqrt(0.6)));
  eq(`dB ${x} dBm Vpp`, t.out(/peak to peak/), 2 * sqrt(2) * V);
}
// divider: Vout = Vs R2/(R1+R2), Rout = R1 || R2
for (const [vs, r1, r2] of [[5, 4700, 9100], [12, 10e3, 2.2e3], [3.3, 1e6, 330e3]]) {
  const t = run('divider', { mode: 'solve', load: 'no' }, { vs, r1, r2 }, 'vo');
  eq(`divider ${vs} V ${r1}/${r2} Vout`, t.out(/Output \(Vout\)/), vs * r2 / (r1 + r2)); eq(`divider Rout`, t.out(/Output resistance/), r1 * r2 / (r1 + r2));
}
// RC / RL filter: f = 1/(2 pi R C), R/(2 pi L)
for (const [r, c, l] of [[22, 10e-9, 10e-6], [1e3, 100e-9, 1e-3], [47e3, 1e-12, 1]]) {
  eq(`filter RC ${r} ${c}`, run('filter', { cfg: 'RC' }, { r, c }, 'f').v.f, 1 / (2 * PI * r * c));
  eq(`filter RL ${r} ${l}`, run('filter', { cfg: 'RL' }, { r, l }, 'f').v.f, r / (2 * PI * l));
}
// IPC-2221 trace: A [mil^2] = (I / (k dT^0.44))^(1/0.725), k = 0.048 outer, 0.024 inner; width = A / thickness (1.378 mil per oz)
for (const [I, dT, oz, layer] of [[3, 10, '1', 'ext'], [10, 20, '2', 'ext'], [1, 10, '0.5', 'int']]) {
  const t = run('trace', { method: 'ipc2221', layer, oz }, { I, dT }, 'w'), k = layer === 'ext' ? 0.048 : 0.024, A = (I / (k * dT ** 0.44)) ** (1 / 0.725);
  eq(`trace IPC-2221 ${I} A ${dT} C ${oz} oz ${layer} area`, t.out(/Cross section/), A, 2e-3); eq(`trace width mil`, t.out(/^Width/, 1), A / (1.378 * +oz), 3e-3);
}
// microstrip, thin copper: Hammerstad-Jensen (Z01 and the effective permittivity), within 0.5 %
function hj(w, h, er) {
  const u = w / h, fu = 6 + (2 * PI - 6) * Math.exp(-((30.666 / u) ** 0.7528));
  const z01 = 60 * ln(fu / u + sqrt(1 + 4 / (u * u)));
  const a = 1 + ln((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + ln(1 + (u / 18.1) ** 3) / 18.7, b = 0.564 * ((er - 0.9) / (er + 3)) ** 0.053;
  const ee = (er + 1) / 2 + (er - 1) / 2 * (1 + 10 / u) ** (-a * b);
  return [z01 / sqrt(ee), ee];
}
for (const [w, h, er] of [[0.35e-3, 0.2e-3, 4.3], [3e-3, 1.6e-3, 4.5], [0.15e-3, 0.1e-3, 3.66]]) {
  const t = run('impedance', { type: 'micro' }, { w, h, er, t: 1e-9 }), [z, ee] = hj(w, h, er);
  eq(`microstrip w ${w * 1e3} h ${h * 1e3} er ${er} Z0 (thin copper)`, t.out(/^Z0/), z, 5e-3); eq(`microstrip effective er`, t.out(/Effective/), ee, 5e-3);
}
// LC: f0 = 1/(2 pi sqrt(LC)), Z0 = sqrt(L/C), series Q = Z0/R, BW = f0/Q
for (const [l, c, r] of [[10e-6, 100e-12, 10], [1e-3, 1e-6, 1], [100e-9, 10e-12, 50]]) {
  const t = run('lc', { tab: 'series' }, { l, c, r }, 'f'), f0 = 1 / (2 * PI * sqrt(l * c)), z0 = sqrt(l / c);
  eq(`LC ${l} ${c} f0`, t.out(/Resonance/), f0); eq(`LC Z0`, t.out(/Characteristic/), z0); eq(`LC series Q`, t.out(/^Q$/), z0 / r); eq(`LC BW`, t.out(/Bandwidth/), f0 / (z0 / r));
}
// LED: Kirchhoff around the loop with the standard value: Vs = n Vf + I R
for (const [vs, color, count, i] of [[5, 'red', 1, 0.01], [12, 'white', 3, 0.02], [24, 'green', 2, 0.005]]) {
  const t = run('led', { color, series: 'E24' }, { vs, count, i }, 'r'), R = t.out(/Standard value/), I = t.out(/Current with it/), vf = t.out(/Vf per LED/);
  eq(`LED ${vs} V ${count} x ${color} loop`, count * vf + I * R, vs); eq(`LED resistor power`, t.out(/Resistor power/), I * I * R, 2e-3);
}
// op-amp: inverting |G| = Rf/R1 (Rf solved from the gain), noise gain 1 + Rf/R1, BW = GBW/NG; non-inverting G = 1 + Rf/R1
for (const [r1, g, gbw] of [[10e3, 10, 1e6], [1e3, 47, 10e6], [2.2e3, 2, 3e6]]) {
  let t = run('opamp', { tab: 'inverting' }, { r1, gain: g, gbw }, 'rf');
  eq(`op-amp inverting R1 ${r1} gain ${g}: Rf`, t.v.rf, g * r1); eq(`op-amp inverting gain`, t.out(/^Gain$/), -t.v.rf / r1);
  eq(`op-amp noise gain`, t.out(/Noise gain/), 1 + t.v.rf / r1); eq(`op-amp BW`, t.out(/Bandwidth/), gbw / (1 + t.v.rf / r1));
  t = run('opamp', { tab: 'noninverting' }, { r1, gain: g, gbw }, 'rf');
  eq(`op-amp non-inverting R1 ${r1} gain ${g}: Rf`, t.v.rf, (g - 1) * r1); eq(`op-amp non-inverting gain`, t.out(/^Gain$/), 1 + t.v.rf / r1);
}
// reactance: XL = 2 pi f L, XC = 1/(2 pi f C)
for (const [f, l, c] of [[1e6, 10e-6, 100e-9], [50, 0.1, 10e-6], [2.4e9, 1e-9, 1e-12]]) {
  eq(`XL ${f} ${l}`, run('reactance', { tab: 'L' }, { f, l }, 'x').v.x, 2 * PI * f * l); eq(`XC ${f} ${c}`, run('reactance', { tab: 'C' }, { f, c }, 'x').v.x, 1 / (2 * PI * f * c));
}
// time constant: tau = RC, 90 % at tau ln 10, 10-90 % at tau ln 9, 2 % settling at tau ln 50
for (const [r, c] of [[10e3, 100e-9], [1e6, 1e-6], [50, 1e-12]]) {
  const t = run('tau', { tab: 'RC' }, { r, c, pct: 90 }, 't'), tau = r * c;
  eq(`tau ${r} ${c}`, t.out(/^Time constant/), tau); eq(`tau 90 %`, t.out(/Time to 90/), tau * ln(10)); eq(`tau 10-90`, t.out(/Rise time/), tau * ln(9)); eq(`tau 2 %`, t.out(/Settling to 2/), tau * ln(50));
}
// thermal: Tj = Ta + P (jc + cs + sa), Tc = Ta + P (cs + sa), P limit = (Tjmax - Ta)/theta
for (const [p, rjc, rcs, rsa, ta] of [[5, 1.5, 0.5, 8, 25], [20, 0.5, 0.2, 2, 40], [1, 60, 0, 0, 25]]) {
  const t = run('thermal', {}, { p, rjc, rcs, rsa, ta, tjmax: 125 }), th = rjc + rcs + rsa;
  eq(`thermal ${p} W Tj`, t.out(/Junction/), ta + p * th); eq(`thermal Tc`, t.out(/Case/), ta + p * (rcs + rsa)); eq(`thermal P limit`, t.out(/Power limit/), (125 - ta) / th);
}
// 555 astable (plain): tH = ln2 (RA + RB) C, tL = ln2 RB C
for (const [ra, rb, c] of [[1e3, 10e3, 100e-9], [4.7e3, 47e3, 10e-9], [10e3, 10e3, 1e-6]]) {
  const t = run('timer555', { tab: 'astable', diode: 'plain' }, { ra, rb, c }), th = ln(2) * (ra + rb) * c, tl = ln(2) * rb * c;
  eq(`555 ${ra}/${rb}/${c} f`, t.out(/^Frequency/), 1 / (th + tl), 2e-3); eq(`555 duty`, t.out(/Duty/) / 100, th / (th + tl), 2e-3);
}
// via: barrel area pi ((d/2 + t)^2 - (d/2)^2), IPC-2221 outer current 0.048 dT^0.44 A^0.725 (A in mil^2), Johnson L = 5.08 h (ln(4h/d) + 1) nH
for (const [d, tp, h, I, dT] of [[0.3e-3, 25e-6, 1.6e-3, 2, 10], [0.2e-3, 20e-6, 1e-3, 1, 20], [0.5e-3, 35e-6, 2.4e-3, 5, 10]]) {
  const t = run('via', { cls: '2' }, { d, tp, h, I, dT }, 'n'), A = PI * ((d / 2 + tp) ** 2 - (d / 2) ** 2), Amil = A / (25.4e-6) ** 2;
  const i1 = 0.048 * dT ** 0.44 * Amil ** 0.725, nv = Math.ceil(I / i1 - 1e-9), hin = h / 0.0254, din = d / 0.0254;
  eq(`via ${d * 1e3} mm current per via`, t.out(/Current per via/), i1, 2e-3); eq(`via vias needed`, t.out(/Vias needed/), nv);
  eq(`via L of the vias in parallel`, t.out(/^Inductance/), 5.08e-9 * hin * (ln(4 * hin / din) + 1) / nv, 5e-3);
}
// wire: AWG d = 0.127 mm 92^((36 - n)/39), R = rho/A (1.7241e-8 at 20 C), Onderdonk t = (A_cmil/I)^2 log10(1 + (1083 - Ta)/(234 + Ta)) / 33, Preece 10244 d^1.5
for (const [awg, If, Ta] of [[22, 100, 25], [10, 1000, 25], [30, 20, 40]]) {
  const t = run('wire', { size: 'awg', cond: 'solid' }, { awg, If, Ta, T: 20 }, 'tf'), dmm = 0.127 * 92 ** ((36 - awg) / 39), A = PI * (dmm * 1e-3) ** 2 / 4, cmil = (dmm / 0.0254) ** 2;
  eq(`wire ${awg} AWG ohm/m`, t.out(/R per length/), 1.7241e-8 / A, 2e-3); eq(`wire Onderdonk time`, t.out(/Fusing time/), (cmil / If) ** 2 * log10(1 + (1083 - Ta) / (234 + Ta)) / 33, 5e-3);
  eq(`wire Preece`, t.out(/Preece/), 10244 * (dmm / 25.4) ** 1.5, 2e-3);
}
// Advanced active filter (analog designer): the cascade of the designed sections, each evaluated here from its own
// circuit equation (unity-gain Sallen-Key LP 1/(1 + s C2 (R1+R2) + s^2 R1 R2 C1 C2), HP s^2 R1 R2 C1 C2/(1 + s R1 (C1+C2) + s^2 ...),
// first order 1/(1 + s R1 C1)), with the exact part values: Butterworth is -3.0103 dB at fc, n = 2 to 6, low and high pass
{
  const F = await vite.ssrLoadModule('/src/calc/adv/filter/model.ts'), D = await vite.ssrLoadModule('/src/calc/adv/filter/defaults.ts');
  const cmul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]], cdiv = (a, b) => { const m = b[0] ** 2 + b[1] ** 2; return [(a[0] * b[0] + a[1] * b[1]) / m, (a[1] * b[0] - a[0] * b[1]) / m]; };
  const H = (type, c, f) => {
    const w = 2 * PI * f, p = c.R1 * c.R2 * c.C1 * c.C2;
    if (type === 'sk-lp2') return cdiv([1, 0], [1 - w * w * p, w * c.C2 * (c.R1 + c.R2)]);
    if (type === 'sk-hp2') return cdiv([-w * w * p, 0], [1 - w * w * p, w * c.R1 * (c.C1 + c.C2)]);
    if (type === 'sk-lp1') return cdiv([1, 0], [1, w * c.R1 * c.C1]);
    if (type === 'sk-hp1') return cdiv([0, w * c.R1 * c.C1], [1, w * c.R1 * c.C1]);
    throw new Error(type);
  };
  for (const pass of ['low', 'high']) for (const nn of [2, 3, 4, 6]) for (const fc of [1e3, 25e3]) {
    const r = F.flSolve({ ...D.defaults(), pass, topo: 'sk', apx: 'butter', n: nn, fc }, true);
    const h = r.st.reduce((acc, st) => cmul(acc, H(st.type, st.exact, fc)), [1, 0]);
    eq(`active filter Sallen-Key ${pass} pass Butterworth n ${nn} at fc ${fc}: dB`, 20 * log10(Math.hypot(h[0], h[1])), -3.0103, 2e-3);
  }
}
await vite.close();
console.log(`${n - fails} of ${n} hand checks agree${fails ? `, ${fails} FAILED` : ''}`);
process.exit(fails ? 1 : 0);
