// J4 group B's part types in the JS fallback engine (beta J4): darr, bridge, gatedrv and the sensor modules (ultrasonic, pir,
// touch), each from its Rust device code (crates/bs-engine/src/devices/ext). Each type gets a small circuit run in both
// engines (the WASM engine where its package is there: BSPICE_LIVE_PKG, else ui/src/engine/wasm/pkg; skipped without
// one), compared at every WASM step, and a closed form where the part has one.
// Run: node --test ui/tests/js-fallback-j4b.test.mjs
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
const doc = (name, dt, parts, wires, labels, sim = {}) => ({ bsc: 1, name, sim: { dt, ...sim }, parts, wires, labels: labels.map(([n, at]) => ({ name: n, at })), probes: [] });

/** Every accepted step of the JS engine to `stop`: [t, V(label)...] */
function jsRun(d, stop, names) {
  const e = new JsEngine();
  const diags = e.load(structuredClone(d));
  assert.deepEqual(diags.filter(x => x.severity === 'error' || x.code === 'E_MODEL' || x.code === 'W_OP'), [], 'JS load');
  e.setDt(d.sim.dt);
  const keys = names.map(n => d.labels.find(l => l.name === n).at.join(','));
  const row = () => { const f = e.frame(); return [f.t, ...keys.map(k => f.nodeV[f.netOfPoint.get(k)])]; };
  const out = [row()];
  e.onStep = () => out.push(row());
  while (out[out.length - 1][0] < stop) { const r = e.advance(d.sim.dt * 50, 60000); assert.ok(!r.halted, JSON.stringify(r.diags)); }
  return out;
}
/** Every accepted step of the WASM engine to `stop`, the same rows */
function wasmRun(d, stop, names) {
  const e = new wasm.Engine(JSON.stringify(d));
  e.setDt(d.sim.dt);
  const nn = e.netNames(), ix = names.map(n => nn.indexOf(n));
  assert.ok(ix.every(k => k >= 0), `nets ${names} in ${nn}`);
  e.setSampler(Int32Array.from(ix), new Uint32Array(0), 1e-300);
  const f0 = e.frame(), out = [[f0.t, ...ix.map(k => f0.nodeV[k])]], w = ix.length + 1;
  while (out[out.length - 1][0] < stop) {
    e.advance(d.sim.dt * 50, 1e9);
    const n = e.sampledLen(), b = new Float64Array(n); e.takeSamples(b);
    for (let j = 0; j < n; j += w) out.push(Array.from(b.subarray(j, j + w)));
  }
  e.free();
  return out;
}
/** column k of run r at time t (linear between steps) */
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
/** the times column k crosses lvl upwards (linear between steps) */
const rising = (r, lvl, k = 1) => { const o = []; for (let i = 1; i < r.length; i++) { const a = r[i - 1][k] - lvl, b = r[i][k] - lvl; if (a < 0 && b >= 0) o.push(r[i - 1][0] + (r[i][0] - r[i - 1][0]) * a / (a - b)); } return o; };

/** U1's 16 pins on a row at x = 100 + 2 k (in1 .. in7, gnd, com, out7 .. out1) */
const row16 = (n, x0 = 100) => Array.from({ length: n }, (_, k) => [x0 + 2 * k, 0]);

test('darr: one ULN2003 channel sinking 200 mA saturates at vce_sat 0.9 V (0.771 V pair + 0.65 ohm), as the WASM engine', { skip: noWasm }, () => {
  // in1 at x 100, gnd at 114, com at 116, out1 at 130; 12 V through 55.5 ohm into out1 is 200 mA at 0.9 V
  const d = doc('darr', 2e-7, [
    P('V1', 'vpulse', [[100, 0], [100, 10]], { v1: 0, v2: 5, delay: 2e-6, rise: 1e-8, fall: 1e-8, width: 20e-6, period: 40e-6 }),
    P('U1', 'darr', row16(16), {}, { variant: 'uln2003' }), P('G1', 'gnd', [[100, 10]]), P('G2', 'gnd', [[114, 0]]),
    P('V2', 'vdc', [[116, 0], [116, 10]], { v: 12 }), P('G3', 'gnd', [[116, 10]]), P('R1', 'res', [[116, 0], [130, 0]], { r: 55.5 }),
  ], [], [['IN', [100, 0]], ['OUT', [130, 0]]]);
  const stop = 40e-6, j = jsRun(d, stop, ['OUT', 'IN']), w = wasmRun(d, stop, ['OUT', 'IN']);
  const [worst, when] = worstAt(j, w, 1, stop);
  assert.ok(worst < 1e-4, `V(OUT) within 0.1 mV of WASM, worst ${worst} V at ${when}`);
  // on: VCE(sat) at about 200 mA (the datasheet's 0.9 V at 200 mA through the fitted collector resistance)
  const von = at(j, 20e-6), ion = (12 - von) / 55.5;
  assert.ok(Math.abs(ion - 0.2) < 0.005, `sink current ${ion} A`);
  assert.ok(Math.abs(von - 0.9) < 0.02, `VCE(sat) ${von} V at ${ion} A`);
  // off: the output pulled to 12 V (leakage only)
  assert.ok(at(j, 38e-6) > 11.9, `off level ${at(j, 38e-6)} V`);
  // turn-on and turn-off edges (the output's 6 V crossing) within 20 ns of WASM's
  const fall = r => { for (let i = 1; i < r.length; i++) if (r[i - 1][1] > 6 && r[i][1] <= 6) return r[i][0]; return NaN; };
  const riseT = r => { for (let i = 1; i < r.length; i++) if (r[i][0] > 22e-6 && r[i - 1][1] < 6 && r[i][1] >= 6) return r[i][0]; return NaN; };
  assert.ok(Math.abs(fall(j) - fall(w)) < 2e-8, `turn-on ${fall(j)} vs ${fall(w)}`);
  assert.ok(Math.abs(riseT(j) - riseT(w)) < 2e-8, `turn-off ${riseT(j)} vs ${riseT(w)}`);
});

test('bridge: a 10 V 50 Hz full-wave rectifier into 1 kOhm peaks at 10 V less two diode drops of the fitted law, as the WASM engine', { skip: noWasm }, () => {
  // B1 pins ac1 (0,0), ac2 (0,8), + (8,0), - (8,8); the - pin is ground, R1 from + to ground
  const d = doc('bridge', 5e-5, [
    P('V1', 'vsin', [[0, 0], [0, 8]], { amp: 10, freq: 50 }), P('B1', 'bridge', [[0, 0], [0, 8], [8, 0], [8, 8]]),
    P('R1', 'res', [[8, 0], [12, 8]], { r: 1000 }), P('G1', 'gnd', [[8, 8]]),
  ], [[12, 8, 8, 8]], [['OUT', [8, 0]], ['AC1', [0, 0]], ['AC2', [0, 8]]]);
  const stop = 40e-3, j = jsRun(d, stop, ['OUT', 'AC1', 'AC2']), w = wasmRun(d, stop, ['OUT', 'AC1', 'AC2']);
  for (const k of [1, 2, 3]) {
    const [worst, when] = worstAt(j, w, k, stop);
    assert.ok(worst < 1e-6, `column ${k} within 1 uV of WASM, worst ${worst} V at ${when}`);
  }
  // closed form at the crest (t = 5 ms): vout = 10 - 2 vd, vd = vf + n Vt ln(i / if_test) with vf 1 V at if_test 1 A, n 1.8
  const VT = 1.38064852e-23 / 1.6021766208e-19 * 300.15;
  let vo = 8;
  for (let k = 0; k < 50; k++) vo = 10 - 2 * (1 + 1.8 * VT * Math.log(vo / 1000));
  const crest = at(j, 5e-3), trough = at(j, 15e-3);
  assert.ok(Math.abs(crest - vo) < 1e-3, `crest ${crest} V, closed form ${vo} V`);
  assert.ok(Math.abs(trough - vo) < 1e-3, `negative half rectified to ${trough} V`);
});

test('gatedrv: half_bridge HO / LO after tpd, LO with the dead time, levels of the Norton drive into 1 kOhm, as the WASM engine', { skip: noWasm }, () => {
  // U1 HIN (0,0) LIN (2,0) VDD (4,0) GND (6,0) HO (8,0) HS (10,0) LO (12,0) VB (14,0); HS on ground, 100 nF VB - HS
  const d = doc('gatedrv', 1e-9, [
    P('VH', 'vpulse', [[0, 0], [0, 10]], { v1: 0, v2: 5, delay: 1e-6, rise: 1e-8, fall: 1e-8, width: 2e-6, period: 6e-6 }),
    P('VL', 'vpulse', [[2, 0], [2, 10]], { v1: 0, v2: 5, delay: 3.5e-6, rise: 1e-8, fall: 1e-8, width: 2e-6, period: 6e-6 }),
    P('VD', 'vdc', [[4, 0], [4, 10]], { v: 12 }),
    P('U1', 'gatedrv', [[0, 0], [2, 0], [4, 0], [6, 0], [8, 0], [10, 0], [12, 0], [14, 0]], { deadtime: 1e-7 }, { variant: 'half_bridge' }),
    P('CB', 'cap', [[14, 0], [14, 10]], { c: 1e-7 }), P('RH', 'res', [[8, 0], [8, 10]], { r: 1000 }), P('RL', 'res', [[12, 0], [12, 10]], { r: 1000 }),
    P('G0', 'gnd', [[0, 10]]), P('G1', 'gnd', [[2, 10]]), P('G2', 'gnd', [[4, 10]]), P('G3', 'gnd', [[6, 0]]), P('G4', 'gnd', [[10, 0]]),
    P('G5', 'gnd', [[8, 10]]), P('G6', 'gnd', [[12, 10]]), P('G7', 'gnd', [[14, 10]]),
  ], [], [['HO', [8, 0]], ['LO', [12, 0]], ['VB', [14, 0]], ['LIN', [2, 0]]]);
  const stop = 6e-6, names = ['HO', 'LO', 'VB', 'LIN'], j = jsRun(d, stop, names), w = wasmRun(d, stop, names);
  for (const k of [1, 2, 3]) { const [worst, when] = worstAt(j, w, k, stop); assert.ok(worst < 1e-6, `${names[k - 1]} within 1 uV of WASM, worst ${worst} V at ${when}`); }
  // LO high: VDD through rs = 10 V / src_a 2 A = 5 ohm into 1 kOhm
  assert.ok(Math.abs(at(j, 5e-6, 2) - 12 * 0.2 / 0.201) < 1e-4, `LO high ${at(j, 5e-6, 2)} V`);
  // LO's edge starts tpd 20 ns + dead time 100 ns after LIN crosses vth + vhys / 2 = 2.05 V (rise 10 ns from 3.5 us), the
  // crossing located within EVENT_TOL 1 ns: at the edge's middle (2.5 ns in) w = 0.5, g = 0.5 / 5 + 0.5 / (10 / 3), V(LO) =
  // g w 12 / (g + 1 mS)
  const t0 = 3.5e-6 + 1e-8 * 2.05 / 5 + 20e-9 + 100e-9, g = 0.5 / 5 + 0.5 / (10 / 3), vmid = g * 0.5 * 12 / (g + 1e-3);
  const tmid = rising(j.filter(r => r[0] > 3.5e-6), vmid, 2)[0];
  assert.ok(tmid >= t0 + 2.5e-9 - 1e-12 && tmid <= t0 + 3.5e-9, `LO's edge middle at ${tmid}, closed form ${t0 + 2.5e-9} + up to 1 ns`);
  const tmidW = rising(w.filter(r => r[0] > 3.5e-6), vmid, 2)[0];
  assert.ok(Math.abs(tmid - tmidW) < 1e-12, `LO's edge middle ${tmid} vs WASM ${tmidW}`);
  // HO before VB charged: the bootstrap diode charges VB to about VDD - 0.6 V, HO high follows VB
  assert.ok(at(j, 2.5e-6, 3) > 10.5 && Math.abs(at(j, 2.5e-6, 1) - at(j, 2.5e-6, 3) * 0.2 / 0.201) < 0.05, `HO ${at(j, 2.5e-6, 1)} V on VB ${at(j, 2.5e-6, 3)} V`);
});

test('ultrasonic: a 20 us TRIG pulse gives ECHO 0.25 ms after its fall for the round trip 2 dist / 343 m/s, as the WASM engine', { skip: noWasm }, () => {
  // S1 VCC (0,0) TRIG (2,0) ECHO (4,0) GND (6,0); 10 kOhm on ECHO
  const d = doc('sonar', 1e-6, [
    P('VS', 'vdc', [[0, 0], [0, 10]], { v: 5 }), P('VT', 'vpulse', [[2, 0], [2, 10]], { v1: 0, v2: 5, delay: 1e-4, rise: 1e-7, fall: 1e-7, width: 2e-5, period: 1 }),
    P('S1', 'ultrasonic', [[0, 0], [2, 0], [4, 0], [6, 0]], { dist: 0.5 }), P('RE', 'res', [[4, 0], [4, 10]], { r: 1e4 }),
    P('G0', 'gnd', [[0, 10]]), P('G1', 'gnd', [[2, 10]]), P('G2', 'gnd', [[4, 10]]), P('G3', 'gnd', [[6, 0]]),
  ], [], [['ECHO', [4, 0]], ['TRIG', [2, 0]]]);
  const stop = 4e-3, j = jsRun(d, stop, ['ECHO', 'TRIG']), w = wasmRun(d, stop, ['ECHO', 'TRIG']);
  const [worst, when] = worstAt(j, w, 1, stop);
  assert.ok(worst < 1e-6, `V(ECHO) within 1 uV of WASM, worst ${worst} V at ${when}`);
  // TRIG falls through 1.5 V at 100 us + 100 ns rise + 20 us + 70 ns (located within EVENT_TOL 1 ns); ECHO's 1 us edge
  // starts 0.25 ms later and ends on a breakpoint (a step lands there), high 2 x 0.5 / 343 s, level 5 V x 10 k / (10 k + 50)
  const tf = 1e-4 + 1e-7 + 2e-5 + 1e-7 * 3.5 / 5, hi = 5 * 1e4 / (1e4 + 50);
  const upEnd = j.find(r => r[1] >= hi - 1e-9)[0], dnEnd = j.find(r => r[0] > upEnd && r[1] <= 1e-9)[0];
  assert.ok(upEnd >= tf + 0.25e-3 + 1e-6 - 1e-12 && upEnd <= tf + 0.25e-3 + 1e-6 + 1e-9, `ECHO's rising edge ends at ${upEnd}, closed form ${tf + 0.25e-3 + 1e-6} (+ EVENT_TOL)`);
  assert.ok(Math.abs(dnEnd - upEnd - 2 * 0.5 / 343) < 1e-12, `ECHO width ${dnEnd - upEnd}, closed form ${2 * 0.5 / 343}`);
  assert.ok(Math.abs(at(j, 2e-3) - hi) < 1e-6, `ECHO high ${at(j, 2e-3)} V`);
});

test('pir: motion set while running drives OUT to 3.3 V behind 100 ohm, held t_hold after it clears (Module::update)', () => {
  // P1 VCC (0,0) OUT (2,0) GND (4,0); 10 kOhm on OUT
  const d = doc('pir', 1e-4, [
    P('VS', 'vdc', [[0, 0], [0, 10]], { v: 5 }), P('P1', 'pir', [[0, 0], [2, 0], [4, 0]], { t_hold: 0.05 }), P('RO', 'res', [[2, 0], [2, 10]], { r: 1e4 }),
    P('G0', 'gnd', [[0, 10]]), P('G1', 'gnd', [[2, 10]]), P('G2', 'gnd', [[4, 0]]),
  ], [], [['OUT', [2, 0]]]);
  const e = new JsEngine();
  assert.deepEqual(e.load(structuredClone(d)).filter(x => x.severity === 'error' || x.code === 'E_MODEL'), []);
  e.setDt(1e-4);
  const key = '2,0', v = () => { const f = e.frame(); return f.nodeV[f.netOfPoint.get(key)]; };
  const run = t => { while (e.frame().t < t - 1e-12) e.advance(1e-3, 60000); };
  run(0.01);
  assert.ok(Math.abs(v()) < 1e-6, `OUT low without motion: ${v()} V`);
  assert.equal(e.setParam('P1', 'motion', 1), null);
  run(0.02);
  assert.ok(Math.abs(v() - 3.3 * 1e4 / (1e4 + 100)) < 1e-6, `OUT high ${v()} V`);
  assert.equal(e.setParam('P1', 'motion', 0), null);
  const tClear = e.frame().t;
  run(tClear + 0.045);
  assert.ok(v() > 3, `held for t_hold: ${v()} V`);
  run(tClear + 0.06);
  assert.ok(Math.abs(v()) < 1e-6, `low after t_hold: ${v()} V`);
});

test('touch: a touch set while running switches Q t_resp later, TOG toggles on each touch, as the WASM engine (Module::update)', { skip: noWasm }, () => {
  // T1 Q (0,0) VSS (2,0) I (4,0) AHLB (6,0) VDD (8,0) TOG (10,0); TOG tied to VDD, AHLB to VSS, 10 kOhm on Q
  const d = doc('touch', 1e-4, [
    P('VS', 'vdc', [[8, 0], [8, 10]], { v: 3.3 }), P('T1', 'touch', [[0, 0], [2, 0], [4, 0], [6, 0], [8, 0], [10, 0]], { t_resp: 0.01 }),
    P('RQ', 'res', [[0, 0], [0, 10]], { r: 1e4 }), P('RT', 'res', [[10, 0], [8, 0]], { r: 1 }),
    P('G0', 'gnd', [[8, 10]]), P('G1', 'gnd', [[0, 10]]), P('G2', 'gnd', [[2, 0]]), P('G3', 'gnd', [[6, 0]]),
  ], [], [['Q', [0, 0]]]);
  const e = new JsEngine();
  assert.deepEqual(e.load(structuredClone(d)).filter(x => x.severity === 'error' || x.code === 'E_MODEL'), []);
  e.setDt(1e-4);
  const ww = new wasm.Engine(JSON.stringify(d)); ww.setDt(1e-4);
  const kq = ww.netNames().indexOf('Q');
  const vj = () => { const f = e.frame(); return f.nodeV[f.netOfPoint.get('0,0')]; }, vw = () => ww.frame().nodeV[kq];
  const run = t => { while (e.frame().t < t - 1e-12) e.advance(1e-3, 60000); while (ww.frame().t < t - 1e-12) ww.advance(1e-3, 1e9); };
  const hi = 3.3 * 1e4 / (1e4 + 50), seen = [];
  const step = (t, touch) => { if (touch !== null) { e.setParam('T1', 'touch', touch); ww.setParam('T1', 'touch', touch); } run(t); seen.push([vj(), vw()]); };
  step(0.005, null); step(0.006, 1); step(0.0155, null); step(0.0175, null); step(0.02, 0); step(0.04, null); step(0.041, 1); step(0.06, null);
  ww.free();
  // each value is set at the end of the previous run: touch at 5 ms (Q at 15 ms), released at 17.5 ms (TOG: Q stays), touched
  // again at 40 ms (Q toggles low at 50 ms)
  const want = [0, 0, hi, hi, hi, hi, hi, 0];
  seen.forEach(([j, w], k) => { assert.ok(Math.abs(j - w) < 1e-6, `point ${k}: JS ${j} V, WASM ${w} V`); assert.ok(Math.abs(j - want[k]) < 1e-3, `point ${k}: Q ${j} V, want ${want[k]}`); });
});

test('hbridge: in1_in2 forward, reverse and brake into R-L, and the ilim chopping, as the WASM engine', { skip: noWasm }, () => {
  // U1 VM (0,0) GND (2,0) IN1 (4,0) IN2 (6,0) OUT1 (8,0) OUT2 (10,0); 10 ohm + 1 mH from OUT1 (via M) to OUT2
  const mk = ilim => doc('hbridge', 2e-7, [
    P('VM', 'vdc', [[0, 0], [0, 10]], { v: 12 }),
    P('V1', 'vpulse', [[4, 0], [4, 10]], { v1: 0, v2: 5, delay: 1e-5, rise: 1e-8, fall: 1e-8, width: 6e-4, period: 2e-3 }),
    P('V2', 'vpulse', [[6, 0], [6, 10]], { v1: 0, v2: 5, delay: 8e-4, rise: 1e-8, fall: 1e-8, width: 6e-4, period: 2e-3 }),
    P('U1', 'hbridge', [[0, 0], [2, 0], [4, 0], [6, 0], [8, 0], [10, 0]], { ilim }, { variant: 'in1_in2' }),
    P('R1', 'res', [[8, 0], [8, 6]], { r: 10 }), P('L1', 'ind', [[8, 6], [10, 0]], { l: 1e-3 }),
    P('G0', 'gnd', [[0, 10]]), P('G1', 'gnd', [[2, 0]]), P('G2', 'gnd', [[4, 10]]), P('G3', 'gnd', [[6, 10]]),
  ], [], [['OUT1', [8, 0]], ['M', [8, 6]], ['OUT2', [10, 0]]]);
  const names = ['OUT1', 'M', 'OUT2'], stop = 1.6e-3;
  const d = mk(3.6), j = jsRun(d, stop, names), w = wasmRun(d, stop, names);
  for (const k of [1, 2, 3]) { const [worst, when] = worstAt(j, w, k, stop); assert.ok(worst < 1e-5, `${names[k - 1]} within 10 uV of WASM, worst ${worst} V at ${when}`); }
  // forward settled (5 tau = 0.45 ms after 10 us): 12 V over 10 ohm + 2 rds_on 0.5 ohm
  const i = (r, t) => (at(r, t, 1) - at(r, t, 2)) / 10;
  assert.ok(Math.abs(i(j, 6e-4) - 12 / 11) < 2e-3, `forward current ${i(j, 6e-4)} A, closed form ${12 / 11} A`);
  assert.ok(Math.abs(i(j, 1.39e-3) + 12 / 11) < 2e-3, `reverse current ${i(j, 1.39e-3)} A`);
  // ilim 0.5 A: the high side opens for 25 us whenever it sources more than ilim, so the current stays at about ilim
  const dc = mk(0.5), jc = jsRun(dc, 7e-4, names), wc = wasmRun(dc, 7e-4, names);
  for (const k of [1, 2, 3]) { const [worst, when] = worstAt(jc, wc, k, 7e-4); assert.ok(worst < 1e-5, `chopping: ${names[k - 1]} within 10 uV of WASM, worst ${worst} V at ${when}`); }
  let pk = 0; for (const r of jc) if (r[0] > 1e-4) pk = Math.max(pk, (r[1] - r[2]) / 10);
  assert.ok(pk > 0.49 && pk < 0.5 * 1.02 + 1e-3, `chopped peak ${pk} A against ilim 0.5 A`);
});
