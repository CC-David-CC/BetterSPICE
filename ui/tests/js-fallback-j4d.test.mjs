// J4 group D (beta J4): servo, stepper, hbridge2 and stepdrv in the JS fallback engine, each from its Rust device code
// (crates/bs-engine/src/devices/ext/mech.rs, motors.rs, power2.rs). Each type gets a small circuit run in both engines (the
// WASM engine where its package is there: BSPICE_LIVE_PKG, else ui/src/engine/wasm/pkg; skipped without one), compared at
// every WASM step, and a closed form where the part has one.
// Run: node --test ui/tests/js-fallback-j4d.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
const here = path.dirname(fileURLToPath(import.meta.url));
const vite = await createServer({ root: path.join(here, '..'), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const { JsEngine } = await vite.ssrLoadModule('/src/engine/js/JsEngine.ts');

const pkg = process.env.BSPICE_LIVE_PKG || path.join(here, '..', 'src', 'engine', 'wasm', 'pkg');
let wasm = null;
if (fs.existsSync(path.join(pkg, 'bs_wasm.js'))) {
  wasm = await import(pathToFileURL(path.join(pkg, 'bs_wasm.js')).href);
  wasm.initSync({ module: fs.readFileSync(path.join(pkg, 'bs_wasm_bg.wasm')) });
}
const noWasm = wasm ? false : 'no WASM package (BSPICE_LIVE_PKG or ui/src/engine/wasm/pkg)';

const P = (id, type, pins, p = {}, extra = {}) => ({ id, type, pins, p, ...extra });
/** a part whose pins sit on a row of points, each joined to the net named in `nets` by a label ('0' = ground, '' open) */
let row = 0;
function rowPart(id, type, nets, p = {}, extra = {}) {
  const y = 10 * row++, pins = nets.map((_, k) => [2 * k, y]);
  return { part: P(id, type, pins, p, extra), labels: nets.flatMap((n, k) => (n && n !== '0' ? [[n, pins[k]]] : [])), gnd: nets.flatMap((n, k) => (n === '0' ? [pins[k]] : [])) };
}
function netDoc(name, dt, pieces) {
  const parts = pieces.map(x => x.part), labels = pieces.flatMap(x => x.labels);
  pieces.flatMap(x => x.gnd).forEach((pt, k) => parts.push(P(`GX${k}`, 'gnd', [pt])));
  return { bsc: 1, name, sim: { dt }, parts, wires: [], labels: labels.map(([n, at]) => ({ name: n, at })), probes: [] };
}

/** Every accepted JS step to `stop`: [t, V(net)..., I(part pin)...] and the last frame */
function jsRun(d, stop, nets, pins = []) {
  const e = new JsEngine();
  const diags = e.load(structuredClone(d));
  assert.deepEqual(diags.filter(x => x.severity === 'error' || x.code === 'E_MODEL' || x.code === 'W_OP' || x.code === 'W_DC_CYCLE'), [], 'JS load');
  e.setDt(d.sim.dt);
  const keys = nets.map(n => d.labels.find(l => l.name === n).at.join(','));
  const ix = pins.map(([id, k]) => [d.parts.findIndex(p => p.id === id), k]);
  const rw = () => { const f = e.frame(); return [f.t, ...keys.map(k => f.nodeV[f.netOfPoint.get(k)]), ...ix.map(([i, k]) => f.pinI[i][k])]; };
  const out = [rw()], warn = [];
  e.onStep = () => out.push(rw());
  while (out[out.length - 1][0] < stop) { const r = e.advance(d.sim.dt * 50, 60000); assert.ok(!r.halted, JSON.stringify(r.diags)); warn.push(...r.diags); }
  return { rows: out, frame: e.frame(), warn };
}
/** Every accepted WASM step to `stop`, the same rows, and the last frame */
function wasmRun(d, stop, nets, pins = []) {
  const e = new wasm.Engine(JSON.stringify(d));
  e.setDt(d.sim.dt);
  const nn = e.netNames(), ix = nets.map(n => nn.indexOf(n));
  assert.ok(ix.every(k => k >= 0), `nets ${nets} in ${nn}`);
  const pp = pins.map(([id, k]) => d.parts.findIndex(p => p.id === id) | (k << 24));
  e.setSampler(Int32Array.from(ix), Uint32Array.from(pp), 1e-300);
  const f0 = e.frame(), out = [[f0.t, ...ix.map(k => f0.nodeV[k]), ...pins.map(([id, k]) => f0.pinI[d.parts.findIndex(p => p.id === id)][k])]], w = ix.length + pp.length + 1;
  while (out[out.length - 1][0] < stop) {
    e.advance(d.sim.dt * 50, 1e9);
    const n = e.sampledLen(), b = new Float64Array(n); e.takeSamples(b);
    for (let j = 0; j < n; j += w) out.push(Array.from(b.subarray(j, j + w)));
  }
  const frame = e.frame(), extra = JSON.parse(JSON.stringify(frame.extra));
  e.free();
  return { rows: out, frame: { t: frame.t, extra } };
}
/** column k of rows r at time t (linear between steps) */
function at(r, t, k = 1) {
  let lo = 0, hi = r.length - 1;
  if (t <= r[0][0]) return r[0][k];
  if (t >= r[hi][0]) return r[hi][k];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (r[m][0] <= t) lo = m; else hi = m; }
  const a = r[lo], b = r[hi];
  return b[0] === a[0] ? b[k] : a[k] + (b[k] - a[k]) * (t - a[0]) / (b[0] - a[0]);
}
/** the largest |JS - WASM| of column k at the WASM step times up to `stop` */
function worstAt(j, w, k, stop) {
  let worst = 0, when = 0;
  for (const r of w) if (r[0] <= Math.min(stop, j[j.length - 1][0])) { const d = Math.abs(at(j, r[0], k) - r[k]); if (d > worst) { worst = d; when = r[0]; } }
  return [worst, when];
}
/** the times column k crosses lvl (linear between steps), up (dir 1) or down (-1) */
const cross = (r, lvl, k = 1, dir = 1) => { const o = []; for (let i = 1; i < r.length; i++) { const a = (r[i - 1][k] - lvl) * dir, b = (r[i][k] - lvl) * dir; if (a < 0 && b >= 0) o.push(r[i - 1][0] + (r[i][0] - r[i - 1][0]) * a / (a - b)); } return o; };

test('servo: a 1.5 ms pulse every 20 ms sets the target (pw - pw_min) / (pw_max - pw_min) 180 deg, the horn reaches it, the supply current as the WASM engine', { skip: noWasm }, () => {
  row = 0;
  const d = netDoc('servo', 1e-5, [
    rowPart('VC', 'vdc', ['VCC', '0'], { v: 5 }),
    rowPart('VS', 'vpulse', ['SIG', '0'], { v1: 0, v2: 5, delay: 1e-3, rise: 1e-7, fall: 1e-7, width: 1.5e-3, period: 20e-3 }),
    rowPart('M1', 'servo', ['SIG', 'VCC', '0'], { angle: 0 }),
  ]);
  const stop = 0.25, pins = [['M1', 1]], j = jsRun(d, stop, ['SIG'], pins), w = wasmRun(d, stop, ['SIG'], pins);
  // the pulse is measured between the 1.5 V crossings: 0.3 of the rise in, 0.7 of the fall out
  const pw = 1.5e-3 + 0.7e-7 + 0.7e-7, target = (pw - 1e-3) / 1e-3 * 180;
  // (the crossings are located to the engines' event tolerance: 1e-3 deg is 5.6 ns of pulse)
  assert.ok(Math.abs(j.frame.extra.M1.target - target) < 1e-3, `target ${j.frame.extra.M1.target} vs ${target}`);
  assert.ok(Math.abs(j.frame.extra.M1.target - w.frame.extra.M1.target) < 1e-9, `target JS ${j.frame.extra.M1.target} WASM ${w.frame.extra.M1.target}`);
  // the horn is at the target (600 deg/s, then within 10 deg the 16.7 ms approach), as WASM's at its own end time
  assert.ok(Math.abs(j.frame.extra.M1.angle - target) < 0.05, `angle ${j.frame.extra.M1.angle}`);
  assert.ok(Math.abs(j.frame.extra.M1.angle - w.frame.extra.M1.angle) < 1e-3, `angle JS ${j.frame.extra.M1.angle} WASM ${w.frame.extra.M1.angle}`);
  // the supply current (i_idle + i_stall err / 10 while it moves): every WASM step
  const [di, when] = worstAt(j.rows, w.rows, 2, stop);
  assert.ok(di < 1e-9, `I(M1 vcc) ${di} A apart at ${when}`);
  assert.ok(Math.abs(at(j.rows, 0.05, 2) - (6e-3 + 0.8) * Math.tanh(5 / 0.2)) < 1e-9, `moving at full stall current ${at(j.rows, 0.05, 2)}`);
});

test('stepper bipolar: phase A then phase B at 1 A turns the rotor one full step, 1.8 deg (te = 50 theta from 0 to pi / 2), the winding currents with their back-EMF as the WASM engine', { skip: noWasm }, () => {
  row = 0;
  const d = netDoc('stepper', 2e-5, [
    rowPart('VA', 'vpulse', ['AP', '0'], { v1: 12, v2: 0, delay: 5e-3, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }),
    rowPart('VB', 'vpulse', ['BP', '0'], { v1: 0, v2: 12, delay: 5e-3, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }),
    rowPart('M1', 'stepper', ['AP', '0', 'BP', '0'], { r_phase: 12, l_phase: 5e-3, i_rated: 1 }, { variant: 'bipolar' }),
  ]);
  const stop = 0.06, pins = [['M1', 0], ['M1', 2]], j = jsRun(d, stop, ['AP'], pins), w = wasmRun(d, stop, ['AP'], pins);
  // the same steps as the WASM engine: the currents at every one of them
  assert.ok(j.rows.length > 500);
  for (let k = 0; k < j.rows.length - 1; k++) assert.ok(Math.abs(j.rows[k][0] - w.rows[k][0]) <= 1e-9 * w.rows[k][0], `step ${k}: JS ${j.rows[k][0]} WASM ${w.rows[k][0]}`);
  for (const k of [2, 3]) { const [di, when] = worstAt(j.rows, w.rows, k, stop); assert.ok(di < 1e-9, `winding ${k - 1} ${di} A apart at ${when}`); }
  // held at theta = 0 by phase A (1 A at the DC point), then one full step to 360 / 200 deg on phase B
  assert.ok(Math.abs(at(j.rows, 0, 2) - 1) < 1e-9, `iA(0) ${at(j.rows, 0, 2)}`);
  assert.ok(Math.abs(j.frame.extra.M1.angle - 1.8) < 1e-3, `angle ${j.frame.extra.M1.angle}`);
  assert.equal(j.frame.extra.M1.step, 1);
  // the rotor swings past the step while it settles: its back-EMF moves the phase B current off 1 A
  const ib = j.rows.filter(r => r[0] > 6e-3 && r[0] < 2e-2).map(r => r[3]);
  assert.ok(Math.max(...ib) - Math.min(...ib) > 0.05, 'back-EMF on phase B');
});

test('stepper unipolar5: wave drive through 20 ohm low sides, the four half windings and the rotor as the WASM engine', { skip: noWasm }, () => {
  row = 0;
  const lo = (id, net, delay) => rowPart(id, 'vpulse', [net, '0'], { v1: 5, v2: 0, delay, rise: 1e-6, fall: 1e-6, width: 5e-3, period: 20e-3 });
  const d = netDoc('uni5', 1e-5, [
    rowPart('VC', 'vdc', ['COM', '0'], { v: 5 }), lo('V1', 'D1', 0), lo('V2', 'D2', 5e-3), lo('V3', 'D3', 10e-3), lo('V4', 'D4', 15e-3),
    rowPart('R1', 'res', ['D1', 'A1'], { r: 20 }), rowPart('R2', 'res', ['D2', 'B1'], { r: 20 }), rowPart('R3', 'res', ['D3', 'A2'], { r: 20 }), rowPart('R4', 'res', ['D4', 'B2'], { r: 20 }),
    rowPart('M1', 'stepper', ['COM', 'A1', 'B1', 'A2', 'B2'], { r_phase: 50, i_rated: 0.1, steps: 32, t_hold: 5.4e-4, t_detent: 5e-5, l_phase: 0.03, j: 1.5e-8, b: 4e-6 }, { variant: 'unipolar5' }),
  ]);
  const stop = 0.06, nets = ['A1', 'B1', 'A2', 'B2'], j = jsRun(d, stop, nets), w = wasmRun(d, stop, nets);
  for (let k = 0; k < j.rows.length - 1; k++) assert.ok(Math.abs(j.rows[k][0] - w.rows[k][0]) <= 1e-9 * w.rows[k][0], `step ${k}: JS ${j.rows[k][0]} WASM ${w.rows[k][0]}`);
  for (let k = 1; k <= 4; k++) { const [dv, when] = worstAt(j.rows, w.rows, k, stop); assert.ok(dv < 1e-8, `V(${nets[k - 1]}) ${dv} V apart at ${when}`); }
  // the rotor runs away from the wave drive (j 1.5e-8, light load): it has turned by about 100 deg at 60 ms, the step
  // count of both engines the same
  assert.equal(j.frame.extra.M1.step, w.frame.extra.M1.step);
  assert.ok(j.frame.extra.M1.angle > 90 && j.frame.extra.M1.angle < 110, `angle ${j.frame.extra.M1.angle}`);
});

test('hbridge2 in_in: AIN1 high drives AOUT1 to VM and AOUT2 to GND through ron / 2 each (12 V into 10 ohm + 0.36 ohm), the high side closes the dead time after the input, as the WASM engine', { skip: noWasm }, () => {
  row = 0;
  const d = netDoc('hb', 1e-7, [
    rowPart('VM', 'vdc', ['VM', '0'], { v: 12 }), rowPart('VS', 'vdc', ['SLP', '0'], { v: 3.3 }),
    rowPart('VI', 'vpulse', ['IN1', '0'], { v1: 0, v2: 3.3, delay: 1e-6, rise: 1e-8, fall: 1e-8, width: 4e-6, period: 10e-6 }),
    rowPart('U1', 'hbridge2', ['IN1', '0', '0', '0', 'O1', 'O2', '', '', 'VM', '0', 'SLP'], {}, { variant: 'in_in' }),
    rowPart('RL', 'res', ['O1', 'O2'], { r: 10 }),
  ]);
  const stop = 2e-5, nets = ['O1', 'O2'], j = jsRun(d, stop, nets), w = wasmRun(d, stop, nets);
  for (const k of [1, 2]) { const [dv, when] = worstAt(j.rows, w.rows, k, stop); assert.ok(dv < 1e-6, `V(${nets[k - 1]}) ${dv} V apart at ${when}`); }
  const i = 12 / (10 + 0.36);
  assert.ok(Math.abs(at(j.rows, 4e-6, 1) - (12 - 0.18 * i)) < 1e-6 && Math.abs(at(j.rows, 4e-6, 2) - 0.18 * i) < 1e-6, `${at(j.rows, 4e-6, 1)} ${at(j.rows, 4e-6, 2)}`);
  // the input's 1.4 V crossing, then the dead time 200 ns, then the 20 ns move of the switch (log-linear, the mid point)
  const uj = cross(j.rows, 9, 1), uw = cross(w.rows, 9, 1);
  assert.equal(uj.length, uw.length); assert.ok(uj.length >= 2);
  for (let k = 0; k < uj.length; k++) assert.ok(Math.abs(uj[k] - uw[k]) < 1e-11, `edge ${k}: JS ${uj[k]} WASM ${uw[k]}`);
  const tin = 1e-6 + 1.4 / 3.3 * 1e-8;
  assert.ok(uj[0] > tin + 2e-7 && uj[0] < tin + 2.2e-7, `make at ${uj[0]}`);
});

test('hbridge2: a 1 ohm load draws 8.8 A, over ilim 2 A: the bridge shuts off for 1.6 ms (W_RATING) and retries, as the WASM engine', { skip: noWasm }, () => {
  row = 0;
  const d = netDoc('hbocp', 1e-6, [
    rowPart('VM', 'vdc', ['VM', '0'], { v: 12 }), rowPart('VS', 'vdc', ['ON', '0'], { v: 3.3 }),
    rowPart('U1', 'hbridge2', ['ON', '0', '0', '0', 'O1', 'O2', '', '', 'VM', '0', 'ON'], {}, { variant: 'in_in' }),
    rowPart('RL', 'res', ['O1', 'O2'], { r: 1 }),
  ]);
  const stop = 4e-3, j = jsRun(d, stop, ['O1']), w = wasmRun(d, stop, ['O1']);
  const [dv, when] = worstAt(j.rows, w.rows, 1, stop);
  assert.ok(dv < 1e-6, `V(O1) ${dv} V apart at ${when}`);
  const rat = j.warn.filter(x => x.code === 'W_RATING');
  assert.equal(rat.length, 1);
  assert.match(rat[0].message, /^U1 output current \(overcurrent shutdown\) 8\.\d+ A exceeds ilim = 2 A\.$/);
  // off from the first step (the DC point closes the switches): O1 coasts at mid supply, the retries 1.6 ms apart each
  // drive it for a moment and trip again
  assert.ok(Math.abs(at(j.rows, 1e-3, 1) - 6) < 1e-3, `${at(j.rows, 1e-3, 1)}`);
  // each retry: the high side starts to close after the dead time and trips during its 20 ns move
  const moves = []; for (const r of j.rows) if (Math.abs(r[1] - 6) > 0.05 && (!moves.length || r[0] - moves[moves.length - 1] > 1e-4)) moves.push(r[0]);
  // (the first at the start: the DC point drives the load, the first step trips): OCP_RETRY 1.6 ms + the dead time apart
  assert.equal(moves.length, 3, `moves at ${moves}`);
  for (const k of [1, 2]) assert.ok(Math.abs(moves[k] - moves[k - 1] - 1.6e-3 - 2e-7) < 1e-7, `retries at ${moves}`);
});

test('stepdrv a4988: full steps, each STEP moves the phase currents along ilim (cos, sin) of 45 deg + 90 deg per step over toff, into 2.8 ohm windings, as the WASM engine', { skip: noWasm }, () => {
  row = 0;
  const d = netDoc('a4988', 1e-6, [
    rowPart('VMOT', 'vdc', ['VMOT', '0'], { v: 12 }), rowPart('VDD', 'vdc', ['VDD', '0'], { v: 5 }),
    rowPart('VST', 'vpulse', ['STEP', '0'], { v1: 0, v2: 5, delay: 1e-3, rise: 1e-7, fall: 1e-7, width: 1e-4, period: 1e-3 }),
    rowPart('U1', 'stepdrv', ['0', '0', '0', '0', 'VDD', 'VDD', 'STEP', 'VDD', 'VMOT', '0', 'A1', 'B1', 'A2', 'B2', 'VDD', '0'], { ilim: 1 }, { variant: 'a4988' }),
    rowPart('RA', 'res', ['A1', 'B1'], { r: 2.8 }), rowPart('RB', 'res', ['A2', 'B2'], { r: 2.8 }),
  ]);
  const stop = 3.5e-3, pins = [['RA', 0], ['RB', 0]], j = jsRun(d, stop, ['A1'], pins), w = wasmRun(d, stop, ['A1'], pins);
  for (const k of [2, 3]) { const [di, when] = worstAt(j.rows, w.rows, k, stop); assert.ok(di < 1e-7, `phase ${k - 1} ${di} A apart at ${when}`); }
  // the 10 kOhm Norton output of the bridge: i = it - 1e-4 V(winding), V = 2.8 i (the common-mode reference carries no
  // winding current)
  // and the body-diode knees at +-(VMOT + 0.7 V), 0.1 V wide: the fixed point of i = it - (knee(2.8 i - 12.7) -
  // knee(-2.8 i - 12.7)) / 0.5 - 1e-4 2.8 i
  const knee = x => 0.5 * (x + Math.sqrt(x * x + 0.01)), c = Math.SQRT1_2;
  const ic = it => { let i = it; for (let k = 0; k < 50; k++) i = it - (knee(2.8 * i - 12.7) - knee(-2.8 * i - 12.7)) / 0.5 - 1e-4 * 2.8 * i; return i; };
  assert.ok(Math.abs(at(j.rows, 0.9e-3, 2) - ic(c)) < 1e-9 && Math.abs(at(j.rows, 0.9e-3, 3) - ic(c)) < 1e-9, `45 deg ${at(j.rows, 0.9e-3, 2)}`);
  assert.ok(Math.abs(at(j.rows, 1.9e-3, 2) - ic(-c)) < 1e-9 && Math.abs(at(j.rows, 1.9e-3, 3) - ic(c)) < 1e-9, `135 deg ${at(j.rows, 1.9e-3, 2)}`);
  assert.ok(Math.abs(at(j.rows, 2.9e-3, 2) - ic(-c)) < 1e-9 && Math.abs(at(j.rows, 2.9e-3, 3) - ic(-c)) < 1e-9, `225 deg ${at(j.rows, 2.9e-3, 3)}`);
  assert.equal(j.frame.extra.U1.step, 3);
});

test('hbridge2 pwm_dir (TB6612): AIN1 high with PWMA pulses drives AO1 high and brakes it low between pulses (inputs against VCC / 2), as the WASM engine', { skip: noWasm }, () => {
  row = 0;
  const d = netDoc('tb6612', 1e-7, [
    rowPart('VM', 'vdc', ['VM', '0'], { v: 12 }), rowPart('VC', 'vdc', ['VCC', '0'], { v: 3.3 }),
    rowPart('VP', 'vpulse', ['PWM', '0'], { v1: 0, v2: 3.3, delay: 1e-6, rise: 1e-8, fall: 1e-8, width: 3e-6, period: 8e-6 }),
    rowPart('U1', 'hbridge2', ['VCC', '0', 'PWM', '0', '0', '0', 'VCC', 'O1', 'O2', '', '', 'VM', 'VCC', '0'], {}, { variant: 'pwm_dir' }),
    rowPart('RL', 'res', ['O1', 'O2'], { r: 10 }),
  ]);
  const stop = 2.4e-5, nets = ['O1', 'O2'], j = jsRun(d, stop, nets), w = wasmRun(d, stop, nets);
  for (const k of [1, 2]) { const [dv, when] = worstAt(j.rows, w.rows, k, stop); assert.ok(dv < 1e-6, `V(${nets[k - 1]}) ${dv} V apart at ${when}`); }
  const uj = cross(j.rows, 9, 1), uw = cross(w.rows, 9, 1);
  assert.equal(uj.length, 3); assert.equal(uw.length, 3);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(uj[k] - uw[k]) < 1e-11, `edge ${k}: JS ${uj[k]} WASM ${uw[k]}`);
  // between pulses both outputs low (short brake): no load current
  assert.ok(Math.abs(at(j.rows, 6e-6, 1)) < 1e-6 && Math.abs(at(j.rows, 6e-6, 2)) < 1e-6, `${at(j.rows, 6e-6, 1)}`);
});

test('stepdrv ripple (chopper): each bridge drives +-VMOT into an R-L winding, off for toff once the current reaches ilim cos 45 deg, as the WASM engine', { skip: noWasm }, () => {
  row = 0;
  const d = netDoc('chop', 1e-6, [
    rowPart('VMOT', 'vdc', ['VMOT', '0'], { v: 12 }), rowPart('VDD', 'vdc', ['VDD', '0'], { v: 5 }),
    rowPart('U1', 'stepdrv', ['0', '0', '0', '0', 'VDD', 'VDD', '0', 'VDD', 'VMOT', '0', 'A1', 'B1', 'A2', 'B2', 'VDD', '0'], { ilim: 1, ripple: 1, toff: 20e-6 }, { variant: 'a4988' }),
    rowPart('RA', 'res', ['A1', 'MA'], { r: 2.8 }), rowPart('LA', 'ind', ['MA', 'B1'], { l: 3e-3 }),
    rowPart('RB', 'res', ['A2', 'MB'], { r: 2.8 }), rowPart('LB', 'ind', ['MB', 'B2'], { l: 3e-3 }),
  ]);
  const stop = 2e-3, pins = [['RA', 0], ['RB', 0]], j = jsRun(d, stop, ['A1'], pins), w = wasmRun(d, stop, ['A1'], pins);
  for (const k of [2, 3]) { const [di, when] = worstAt(j.rows, w.rows, k, stop); assert.ok(di < 1e-6, `phase ${k - 1} ${di} A apart at ${when}`); }
  // the chopper holds the current in a band from the target down by the toff decay
  const late = j.rows.filter(r => r[0] > 1e-3).map(r => r[2]);
  assert.ok(Math.max(...late) < Math.SQRT1_2 * 1.01 && Math.min(...late) > 0.6, `band ${Math.min(...late)} ${Math.max(...late)}`);
});
