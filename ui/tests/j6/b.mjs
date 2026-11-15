// J6 group B: the node tests of this group's ports (see ../js-fallback-j6.test.mjs): scr, triac, diac, gdt, mov, crd, the diode
// variant tvs_bi, opto, ssr, lamp and igbt, each against WASM at every WASM step and a closed form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noWasm, P, doc, jsRun, wasmRun, at, assertClose, falling } from './harness.mjs';

// A circuit from parts whose pins are named nets: every net is a point (x = 4 k, y = 0), "0" is ground; every other net is
// labelled with its own name, so the rows carry V(net) in the order of `nets`.
function circ(name, dt, parts, sim = {}) {
  const pts = new Map(), pt = nm => { if (!pts.has(nm)) pts.set(nm, [4 * pts.size, 0]); return pts.get(nm); };
  pt('0');
  const ps = parts.map(([id, type, nets, p = {}, extra = {}]) => P(id, type, nets.map(pt), p, extra));
  ps.push(P('G0', 'gnd', [pts.get('0')]));
  const labels = [...pts].filter(([nm]) => nm !== '0').map(([nm, xy]) => [nm, xy]);
  return { d: doc(name, dt, ps, [], labels, sim), nets: labels.map(([nm]) => nm) };
}
/** both engines to `stop` on every net and the given pin currents */
function both(c, stop, pins = []) {
  const j = jsRun(c.d, stop, c.nets, pins), w = wasmRun(c.d, stop, c.nets, pins);
  return { j: j.rows, w: w.rows, names: [...c.nets.map(n => `V(${n})`), ...pins.map(([id, k]) => `I(${id}.${k})`)], jf: j.frame, wf: w.frame };
}
const last = (r, k) => r[r.length - 1][k];
const col = (c, net) => c.nets.indexOf(net) + 1;
/** the root of f in [lo, hi] (f(lo) and f(hi) of opposite signs) by bisection */
function root(f, lo, hi) { const s = Math.sign(f(lo)); for (let k = 0; k < 200; k++) { const m = 0.5 * (lo + hi); if (Math.sign(f(m)) === s) lo = m; else hi = m; } return 0.5 * (lo + hi); }
/** ssr.rs Triac on-state: v / roff + w softplus((v - vtm) / w) / ron (w = 20 mV) */
const onI = (v, ron, vtm, roff) => v / roff + 0.02 * Math.log1p(Math.exp((v - vtm) / 0.02)) / ron;

test('scr: a gate pulse latches it, it holds without the gate until its current falls below ih, as WASM and the on-state closed form', { skip: noWasm }, () => {
  // 12 V through 100 ohm into the anode; a 2 V, 0.2 ms gate pulse through 1 kOhm at 0.5 ms; the supply steps to 0.3 V at 3 ms
  // (0.3 V / 100 ohm is below ih 5 mA)
  const c = circ('scr', 1e-6, [
    ['V1', 'vpwl', ['S', '0'], { points: [[0, 12], [3e-3, 12], [3.001e-3, 0.3]] }],
    ['R1', 'res', ['S', 'A'], { r: 100 }], ['X1', 'scr', ['A', '0', 'G']],
    ['V2', 'vpulse', ['P', '0'], { v1: 0, v2: 2, delay: 0.5e-3, rise: 1e-6, fall: 1e-6, width: 0.2e-3, period: 1 }], ['R2', 'res', ['P', 'G'], { r: 1000 }],
  ]);
  const r = both(c, 5e-3, [['X1', 0], ['X1', 2]]);
  assertClose(r.j, r.w, r.names, [...c.nets.map(() => 1e-6), 1e-9, 1e-9]);
  const kA = col(c, 'A');
  assert.ok(at(r.j, 0.4e-3, kA) > 11.9, `off before the gate: ${at(r.j, 0.4e-3, kA)} V`);
  // on: (12 - v) / 100 = the triac core's on-state current at v (ron = 0.3 vtm / itm, knee 0.7 vtm; vtm 1.4, itm 5)
  const von = root(v => (12 - v) / 100 - onI(v, 0.3 * 1.4 / 5, 0.7 * 1.4, 1e9), 0, 12);
  assert.ok(Math.abs(at(r.j, 2e-3, kA) - von) < 1e-6, `latched after the gate pulse ended: ${at(r.j, 2e-3, kA)} V, closed form ${von} V`);
  assert.ok(at(r.j, 4.5e-3, kA) > 0.29, `off again once the current fell below ih: ${at(r.j, 4.5e-3, kA)} V`);
});

test('triac: a positive gate pulse fires it in quadrant 1 but not in quadrant 4 unless quadrants has 4, it holds to the zero crossing, as WASM', { skip: noWasm }, () => {
  for (const q of ['123', '1234']) {
    const c = circ('triac', 2e-5, [
      ['V1', 'vsin', ['S', '0'], { amp: 100, freq: 50 }], ['R1', 'res', ['S', 'M2'], { r: 100 }], ['X1', 'triac', ['0', 'M2', 'G'], { quadrants: q }],
      ['V2', 'vpulse', ['P', '0'], { v1: 0, v2: 5, delay: 2e-3, rise: 1e-6, fall: 1e-6, width: 0.5e-3, period: 10e-3 }], ['R2', 'res', ['P', 'G'], { r: 100 }],
    ]);
    const r = both(c, 40e-3, [['X1', 1]]);
    assertClose(r.j, r.w, r.names, [...c.nets.map(() => 1e-4), 1e-6]);
    const kM = col(c, 'M2'), vs = t => 100 * Math.sin(2 * Math.PI * 50 * t);
    assert.ok(Math.abs(at(r.j, 1.5e-3, kM) - vs(1.5e-3)) < 0.01, `off before the first gate pulse: ${at(r.j, 1.5e-3, kM)} V`);
    assert.ok(Math.abs(at(r.j, 4e-3, kM)) < 2, `quadrant 1 fires: ${at(r.j, 4e-3, kM)} V`);
    if (q === '123') assert.ok(Math.abs(at(r.j, 14e-3, kM) - vs(14e-3)) < 0.01, `quadrant 4 refused: ${at(r.j, 14e-3, kM)} V`);
    else assert.ok(Math.abs(at(r.j, 14e-3, kM)) < 2, `quadrant 4 allowed: ${at(r.j, 14e-3, kM)} V`);
  }
  // quadrants 1 and 3: a gate fed from the supply itself fires each half wave once |ig| passes igt 10 mA
  const c = circ('triac13', 2e-5, [
    ['V1', 'vsin', ['S', '0'], { amp: 100, freq: 50 }], ['R1', 'res', ['S', 'M2'], { r: 100 }], ['X1', 'triac', ['0', 'M2', 'G']], ['R2', 'res', ['S', 'G'], { r: 2000 }],
  ]);
  const r = both(c, 40e-3, [['X1', 1]]);
  assertClose(r.j, r.w, r.names, [...c.nets.map(() => 1e-4), 1e-6]);
  const kM = col(c, 'M2');
  assert.ok(Math.abs(at(r.j, 25e-3, kM)) < 2 && Math.abs(at(r.j, 35e-3, kM)) < 2, `conducting in both half waves: ${at(r.j, 25e-3, kM)} / ${at(r.j, 35e-3, kM)} V`);
});

test('diac: a relaxation oscillator fires above vbo 32 V, as WASM and the RC charging time', { skip: noWasm }, () => {
  const c = circ('diac', 1e-5, [
    ['V1', 'vdc', ['S', '0'], { v: 60 }], ['R1', 'res', ['S', 'C'], { r: 1e6 }], ['C1', 'cap', ['C', '0'], { c: 10e-9 }],
    ['D1', 'diac', ['C', 'L']], ['R2', 'res', ['L', '0'], { r: 100 }],
  ], { start: 'rest' });
  const r = both(c, 40e-3);
  assertClose(r.j, r.w, r.names, c.nets.map(() => 1e-4));
  const kC = col(c, 'C'), fire = falling(r.j, 31.5, kC);
  assert.ok(fire.length >= 3, `${fire.length} firings`);
  // the first charge to 32 V from rest: t = RC ln(60 / 28) (60 V / 1 MOhm is below ih, so it falls back off after each firing)
  const t1 = 1e6 * 10e-9 * Math.log(60 / 28);
  assert.ok(Math.abs(fire[0] - t1) < 1e-4, `first firing at ${fire[0]} s, closed form ${t1} s`);
});

test('gdt 2pin and 3pin: impulse spark-over v_spark (1 + k_imp log10(dv/dt / 100)) on a ramp, glow then arc, as WASM', { skip: noWasm }, () => {
  for (const v3 of [false, true]) {
    const parts = [['V1', 'vpwl', ['S', '0'], { points: [[0, 0], [1e-3, 200], [3e-3, 200], [3.5e-3, 0]] }], ['R1', 'res', ['S', 'A'], { r: 1000 }]];
    if (v3) parts.push(['X1', 'gdt', ['A', 'B', '0'], {}, { variant: '3pin' }], ['R2', 'res', ['B', '0'], { r: 1e6 }]);
    else parts.push(['X1', 'gdt', ['A', '0']]);
    const c = circ(v3 ? 'gdt3' : 'gdt2', 2e-6, parts);
    const r = both(c, 4e-3, [['X1', 0]]);
    assertClose(r.j, r.w, r.names, [...c.nets.map(() => 1e-4), 1e-7]);
    const kA = col(c, 'A'), dn = falling(r.j, 80, kA);
    assert.ok(dn.length >= 1, 'fired');
    // a ramp of 200 kV/s: 90 (1 + 0.1 log10(2000)) = 119.7 V
    const vs = 90 * (1 + 0.1 * Math.log10(200 / 1e-3 / 100));
    const peak = Math.max(...r.j.filter(x => x[0] < dn[0]).map(x => x[kA]));
    assert.ok(Math.abs(peak - vs) < 1, `${v3 ? '3pin' : '2pin'} spark-over ${peak} V, closed form ${vs} V`);
  }
});

test('mov: clamps a 600 V surge on its 1 mA (v / v1ma)^alpha law, the absorbed energy, as WASM', { skip: noWasm }, () => {
  const c = circ('mov', 1e-6, [
    ['V1', 'vpwl', ['S', '0'], { points: [[0, 0], [10e-6, 600], [40e-6, 600], [60e-6, 0]] }], ['R1', 'res', ['S', 'A'], { r: 2 }], ['M1', 'mov', ['A', '0']],
  ]);
  const r = both(c, 80e-6, [['M1', 0]]);
  assertClose(r.j, r.w, r.names, [1e-6, 1e-3, 1e-5]);
  const kA = col(c, 'A'), va = at(r.j, 30e-6, kA), i = at(r.j, 30e-6, 3);
  // v = r_bulk i + v1ma (i / 1 mA)^(1 / alpha)
  const vlaw = 1 * i + 470 * Math.pow(i / 1e-3, 1 / 30);
  assert.ok(Math.abs(va - vlaw) < 0.5, `clamped at ${va} V with ${i} A, law ${vlaw} V`);
  const ej = r.jf.extra.M1.energy, ew = r.wf.extra.M1.energy;
  assert.ok(ew > 0 && Math.abs(ej - ew) < 1e-4 * ew, `energy ${ej} J against WASM ${ew} J`);
});

test('crd: regulates ip tanh(1.3 v / vk) (1 + v / 1000 V), the reverse diode below 0 V, as WASM', { skip: noWasm }, () => {
  const c = circ('crd', 1e-5, [['V1', 'vsin', ['S', '0'], { amp: 20, freq: 100 }], ['D1', 'crd', ['S', 'K']], ['R1', 'res', ['K', '0'], { r: 100 }]]);
  const r = both(c, 10e-3, [['D1', 0]]);
  assertClose(r.j, r.w, r.names, [1e-6, 1e-6, 1e-9]);
  for (const t of [2.5e-3, 1.5e-3]) {
    const v = at(r.j, t, 1) - at(r.j, t, 2), i = at(r.j, t, 3), law = 10e-3 * Math.tanh(1.3 * v / 2.5) * (1 + v / 1000);
    assert.ok(Math.abs(i - law) < 1e-6, `at ${t} s: ${i} A, law ${law} A`);
  }
});

test('diode tvs_bi: breakdown at +-bv behind rdyn in both polarities, as WASM', { skip: noWasm }, () => {
  const c = circ('tvs', 1e-5, [
    ['V1', 'vsin', ['S', '0'], { amp: 20, freq: 100 }], ['R1', 'res', ['S', 'A'], { r: 100 }], ['D1', 'diode', ['A', '0'], { bv: 6.8, rdyn: 0.5 }, { variant: 'tvs_bi' }],
  ]);
  const r = both(c, 10e-3);
  assertClose(r.j, r.w, r.names, [1e-6, 1e-6]);
  const kA = col(c, 'A'), hi = Math.max(...r.j.map(x => x[kA])), lo = Math.min(...r.j.map(x => x[kA]));
  // at the crest: 20 V through 100 ohm into 6.8 V behind 0.5 ohm
  const vc = 6.8 + 0.5 * (20 - 6.8) / 100.5;
  assert.ok(Math.abs(hi - vc) < 0.03 && Math.abs(lo + vc) < 0.03, `clamps at ${hi} / ${lo} V, closed form +-${vc} V`);
});

test('opto: every variant (transistor, transistor_b, darlington, slot, reflective, triac, triac_zc, logic) as WASM, the slot collector current ctr if', { skip: noWasm }, () => {
  const pulse = ['V1', 'vpulse', ['P', '0'], { v1: 0, v2: 5, delay: 50e-6, rise: 1e-7, fall: 1e-7, width: 200e-6, period: 500e-6 }];
  for (const v of ['transistor', 'transistor_b', 'darlington', 'slot', 'reflective']) {
    const pins = v === 'transistor_b' ? ['L', '0', 'C', '0', 'B'] : ['L', '0', 'C', '0'];
    const parts = [pulse, ['R1', 'res', ['P', 'L'], { r: 390 }], ['U1', 'opto', pins, {}, { variant: v }], ['V2', 'vdc', ['VC', '0'], { v: 5 }], ['R2', 'res', ['VC', 'C'], { r: v === 'slot' ? 100 : 10e3 }]];
    if (v === 'transistor_b') parts.push(['R3', 'res', ['B', '0'], { r: 1e6 }]);
    const c = circ(`opto-${v}`, 1e-6, parts);
    const r = both(c, 1e-3, [['U1', 0], ['U1', 2]]);
    assertClose(r.j, r.w, r.names, [...c.nets.map(() => 1e-5), 1e-8, 1e-8]);
    if (v === 'slot') {
      // ctr 0.2, out of saturation through 100 ohm: ic = (ctr if + iceo) (bf + 1) / bf at the settled filter current
      const t = 240e-6, iF = r.jf.extra.U1.if, ic = at(r.j, t, c.nets.length + 2), iled = at(r.j, t, c.nets.length + 1);
      const law = (0.2 * iled + 1e-8) * 301 / 300;
      assert.ok(Math.abs(ic - law) < 0.01 * law, `slot: ic ${ic} A against (ctr if + iceo) (bf + 1) / bf ${law} A (if ${iled} A, filtered ${iF})`);
    }
  }
  for (const v of ['triac', 'triac_zc']) {
    const c = circ(`opto-${v}`, 1e-5, [
      ['V1', 'vpulse', ['P', '0'], { v1: 0, v2: 5, delay: 3e-3, rise: 1e-6, fall: 1e-6, width: 20e-3, period: 1 }], ['R1', 'res', ['P', 'L'], { r: 330 }],
      ['U1', 'opto', ['L', '0', 'M1', 'M2'], {}, { variant: v }], ['V2', 'vsin', ['S', '0'], { amp: 100, freq: 50 }], ['R2', 'res', ['S', 'M2'], { r: 10e3 }], ['R3', 'res', ['M1', '0'], { r: 1 }],
    ]);
    const r = both(c, 40e-3, [['U1', 3]]);
    assertClose(r.j, r.w, r.names, [...c.nets.map(() => 1e-4), 1e-8]);
  }
  const c = circ('opto-logic', 2e-8, [
    ['V1', 'vpulse', ['P', '0'], { v1: 0, v2: 5, delay: 1e-6, rise: 1e-9, fall: 1e-9, width: 2e-6, period: 5e-6 }], ['R1', 'res', ['P', 'L'], { r: 330 }],
    ['U1', 'opto', ['L', '0', 'VC', 'O', '0', 'VC'], {}, { variant: 'logic' }], ['V2', 'vdc', ['VC', '0'], { v: 5 }], ['R2', 'res', ['VC', 'O'], { r: 350 }],
  ]);
  const r = both(c, 10e-6);
  assertClose(r.j, r.w, r.names, c.nets.map(() => 1e-5));
  const kO = col(c, 'O'), dn = falling(r.j, 2.5, kO), dnW = falling(r.w, 2.5, kO);
  assert.equal(dn.length, dnW.length);
  dn.forEach((t, k) => assert.ok(Math.abs(t - dnW[k]) < 1e-10, `logic edge ${t} s against WASM ${dnW[k]} s`));
});

test('ssr dc, photomos and ac: the LED command with its delays, the contact or the zero-cross triac, as WASM', { skip: noWasm }, () => {
  for (const v of ['dc', 'photomos']) {
    const c = circ(`ssr-${v}`, 2e-6, [
      ['V1', 'vpulse', ['P', '0'], { v1: 0, v2: 5, delay: 0.2e-3, rise: 1e-6, fall: 1e-6, width: 1e-3, period: 2e-3 }], ['R1', 'res', ['P', 'L'], { r: 330 }],
      ['K1', 'ssr', ['L', '0', 'O', '0'], {}, { variant: v }], ['V2', 'vdc', ['S', '0'], { v: 12 }], ['R2', 'res', ['S', 'O'], { r: 100 }],
    ]);
    const r = both(c, 4e-3, [['K1', 2]]);
    assertClose(r.j, r.w, r.names, [...c.nets.map(() => 1e-6), 1e-8]);
    // t_on 0.1 ms after the LED current passes if_on, then the contact closes over T_EDGE to 12 V x 0.1 / 100.1
    const kO = col(c, 'O'), dn = falling(r.j, 6, kO);
    assert.ok(dn.length >= 1 && dn[0] > 0.3e-3 && dn[0] < 0.302e-3, `${v} closes at ${dn[0]} s, t_on after the LED`);
    assert.ok(Math.abs(at(r.j, 0.8e-3, kO) - 12 * 0.1 / 100.1) < 1e-6, `${v} closed level ${at(r.j, 0.8e-3, kO)} V`);
  }
  const c = circ('ssr-ac', 1e-5, [
    ['V1', 'vpulse', ['P', '0'], { v1: 0, v2: 5, delay: 2.5e-3, rise: 1e-6, fall: 1e-6, width: 25e-3, period: 1 }], ['R1', 'res', ['P', 'L'], { r: 330 }],
    ['K1', 'ssr', ['L', '0', 'O', 'M'], {}, { variant: 'ac' }], ['V2', 'vsin', ['S', '0'], { amp: 325, freq: 50 }], ['R2', 'res', ['S', 'O'], { r: 100 }], ['R3', 'res', ['M', '0'], { r: 0.1 }],
  ]);
  const r = both(c, 60e-3, [['K1', 2]]);
  assertClose(r.j, r.w, r.names, [...c.nets.map(() => 1e-4), 1e-6]);
  // the command 0.1 ms after the LED, but the triac waits for the zero-cross window |v| < vzc 15 V before 10 ms:
  // 10 ms - asin(15 / 325) / (2 pi 50 Hz)
  const kI = c.nets.length + 1, on = r.j.find(x => Math.abs(x[kI]) > 1e-3), tz = 10e-3 - Math.asin(15 / 325) / (2 * Math.PI * 50);
  assert.ok(on && Math.abs(on[0] - tz) < 20e-6, `fires at ${on && on[0]} s, the zero-cross window opens at ${tz} s`);
});

test('lamp: a filament at its rated voltage settles at 2700 K and the rated current after a cold inrush, a neon relaxation oscillator, as WASM', { skip: noWasm }, () => {
  const c = circ('lamp', 1e-4, [['V1', 'vdc', ['S', '0'], { v: 12 }], ['R1', 'res', ['S', 'A'], { r: 1e-3 }], ['L1', 'lamp', ['A', '0'], { v_rated: 12, p_rated: 5, tau: 0.05 }]], { start: 'rest' });
  const r = both(c, 0.5, [['L1', 0]]);
  assertClose(r.j, r.w, r.names, [1e-9, 1e-6, 1e-6]);
  // cold: r_hot / (2700 / 300)^1.215, r_hot = 12^2 / 5
  const rCold = 144 / 5 / Math.pow(9, 1.215), i0 = Math.max(...r.j.map(x => x[3]));
  assert.ok(Math.abs(i0 - 12 / (rCold + 1e-3)) < 0.05 * 12 / rCold, `inrush ${i0} A, cold closed form ${12 / rCold} A`);
  assert.ok(Math.abs(last(r.j, 3) - 5 / 12) < 1e-3, `settled at ${last(r.j, 3)} A, rated ${5 / 12} A`);
  assert.ok(Math.abs(r.jf.extra.L1.T - 2700) < 2, `filament ${r.jf.extra.L1.T} K`);
  const n = circ('neon', 2e-5, [
    ['V1', 'vdc', ['S', '0'], { v: 150 }], ['R1', 'res', ['S', 'C'], { r: 10e6 }], ['C1', 'cap', ['C', '0'], { c: 10e-9 }], ['L1', 'lamp', ['C', '0'], {}, { variant: 'neon' }],
  ], { start: 'rest' });
  const q = both(n, 0.5);
  assertClose(q.j, q.w, q.names, n.nets.map(() => 1e-4));
  const kC = col(n, 'C'), f = falling(q.j, 80, kC);
  assert.ok(f.length >= 3, `${f.length} flashes`);
  // the first strike: 150 (1 - exp(-t / RC)) = 90 V (150 V - 60 V over 10 MOhm is below the 10 uA hold, so it goes out again)
  const t1 = 0.1 * Math.log(150 / 60);
  assert.ok(Math.abs(f[0] - t1) < 2e-3, `first strike at ${f[0]} s, closed form ${t1} s`);
});

test('igbt: Vce(sat) at ic_vce through rce, the gate charge, the co-packed diode and the turn-off tail, as WASM and the datasheet point', { skip: noWasm }, () => {
  // 100 V through 9.83 ohm: 10 A with the gate at 15 V, where the model passes vce_sat 1.7 V (rce 20 mOhm, vth 5 V, kp 10)
  const ig = { vce_sat: 1.7, ic_vce: 10, rce: 0.02, vth: 5, kp: 10, cies: 1e-9, cres: 50e-12, coes: 150e-12, fwd: 1, tf: 200e-9, tail_frac: 0.3 };
  const c = circ('igbt', 2e-8, [
    ['V1', 'vdc', ['S', '0'], { v: 100 }], ['R1', 'res', ['S', 'C'], { r: 9.83 }], ['Q1', 'igbt', ['C', 'G', '0'], ig],
    ['V2', 'vpulse', ['P', '0'], { v1: 0, v2: 15, delay: 1e-6, rise: 20e-9, fall: 20e-9, width: 4e-6, period: 10e-6 }], ['R2', 'res', ['P', 'G'], { r: 10 }],
  ]);
  const r = both(c, 12e-6, [['Q1', 0], ['Q1', 1]]);
  assertClose(r.j, r.w, r.names, [...c.nets.map(() => 1e-4), 1e-5, 1e-5]);
  const kC = col(c, 'C');
  assert.ok(Math.abs(at(r.j, 4.5e-6, kC) - 1.7) < 0.01, `Vce(sat) ${at(r.j, 4.5e-6, kC)} V at ${at(r.j, 4.5e-6, c.nets.length + 1)} A, datasheet 1.7 V at 10 A`);
  assert.ok(at(r.j, 8e-6, kC) > 99, `off: ${at(r.j, 8e-6, kC)} V`);
  // the co-packed diode: the emitter driven 1 A above the collector conducts at about fwd_vf 1.5 V
  const d = circ('igbt-fwd', 1e-6, [['I1', 'idc', ['E', '0'], { i: 1 }], ['Q1', 'igbt', ['0', '0', 'E'], { fwd: 1 }]]);
  const q = both(d, 1e-5);
  assertClose(q.j, q.w, q.names, [1e-9]);
  assert.ok(Math.abs(at(q.j, 5e-6, 1) - 1.5) < 1e-6, `fwd diode at 1 A: ${at(q.j, 5e-6, 1)} V`);
});
