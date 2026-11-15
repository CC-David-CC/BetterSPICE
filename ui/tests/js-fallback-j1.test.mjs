// The part types J1 ported to the JS fallback engine (beta J1): vco, pid, amux, relay, the logic chips, pwmctl and the
// MOSFET levels 2 and 3 and VDMOS, each from its Rust device code (crates/bs-engine). Each type gets a small circuit run
// in both engines (the WASM engine where its package is there: BSPICE_LIVE_PKG, else ui/src/engine/wasm/pkg; skipped
// without one), compared at every WASM step, and a closed form where the part has one.
// Run: node --test ui/tests/js-fallback-j1.test.mjs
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

test('vco: a 2 V control gives f0 + kvco 2 V = 2 kHz at duty 0.5, its edges where the WASM engine puts them', { skip: noWasm }, () => {
  const d = doc('vco', 1e-6, [
    P('V1', 'vdc', [[0, 0], [0, 4]], { v: 2 }), P('U1', 'vco', [[0, 0], [8, 0], [4, 4]], { f0: 1000, kvco: 500 }),
    P('R1', 'res', [[8, 0], [8, 4]], { r: 10000 }), P('G1', 'gnd', [[0, 4]]),
  ], [[0, 4, 4, 4], [4, 4, 8, 4]], [['CTRL', [0, 0]], ['OUT', [8, 0]]]);
  const stop = 5e-3, j = jsRun(d, stop, ['OUT']), w = wasmRun(d, stop, ['OUT']);
  const ej = rising(j, 2.5), ew = rising(w, 2.5);
  assert.equal(ej.length, ew.length, `${ej.length} JS edges, ${ew.length} WASM`);
  assert.ok(ew.length >= 9, `${ew.length} edges`);
  for (let k = 0; k < ew.length; k++) assert.ok(Math.abs(ej[k] - ew[k]) < 1e-12, `edge ${k}: JS ${ej[k]} WASM ${ew[k]}`);
  // closed form: the period 1 / (1000 + 500 x 2) = 500 us between rising edges (the 10 ns edge's mid point)
  for (let k = 1; k < ej.length; k++) assert.ok(Math.abs(ej[k] - ej[k - 1] - 5e-4) < 2e-9, `period ${ej[k] - ej[k - 1]}`);
  // the output level vhi into 10 kohm behind rout 50 ohm
  const [dv] = worstAt(j, w, 1, stop);
  assert.ok(dv < 1e-9, `V(OUT) ${dv} V apart`);
  assert.ok(Math.abs(at(j, 1e-4) - 5 * 1e4 / (1e4 + 50)) < 1e-9, `high level ${at(j, 1e-4)}`);
});

test('pid: e = 1 V, kp 1, ki 100, fs 10 kHz: u = 1 + 0.01 (k + 1) at the k-th sample (the DC point samples too), as the WASM engine', { skip: noWasm }, () => {
  const d = doc('pid', 1e-5, [
    P('VIN', 'vdc', [[0, 0], [0, 8]], { v: 1 }), P('VSP', 'vdc', [[4, 0], [4, 8]], { v: 2 }),
    P('U1', 'pid', [[0, 0], [4, 0], [12, 0], [8, 8]], { kp: 1, ki: 100, fs: 1e4 }), P('G1', 'gnd', [[0, 8]]),
  ], [[0, 8, 4, 8], [4, 8, 8, 8]], [['OUT', [12, 0]]]);
  const stop = 5e-2, j = jsRun(d, stop, ['OUT']), w = wasmRun(d, stop, ['OUT']);
  const [dv, when] = worstAt(j, w, 1, stop);
  assert.ok(dv < 1e-9, `V(OUT) ${dv} V apart at ${when}`);
  // just before each sample k / fs the output holds the value of sample k - 1 (the edge of tr = 1 ns has long ended)
  for (const k of [1, 2, 10, 100, 250, 399, 450]) {
    const u = Math.min(5, 1 + 0.01 * k);
    assert.ok(Math.abs(at(j, k / 1e4 - 2e-6) - u) < 1e-9, `sample ${k - 1}: ${at(j, k / 1e4 - 2e-6)} vs ${u}`);
  }
  // the anti-windup holds the output at out_max 5 V
  assert.ok(Math.abs(at(j, 4.95e-2) - 5) < 1e-12);
});

test('amux spst: the switch closes t_bbm after its control rises over tsw, then ron 100 ohm at mid supply divides 2.5 V into 900 ohm (2.25 V), as the WASM engine', { skip: noWasm }, () => {
  const d = doc('amux', 1e-8, [
    P('VDD', 'vdc', [[0, 0], [0, 8]], { v: 5 }), P('VS', 'vdc', [[4, 0], [4, 8]], { v: 2.5 }),
    P('VC', 'vpulse', [[8, 0], [8, 8]], { v1: 0, v2: 5, delay: 1e-6, rise: 1e-8, fall: 1e-8, width: 2e-6, period: 4e-6 }),
    P('U1', 'amux', [[12, 0], [4, 0], [8, 0], [0, 0], [16, 8]], {}, { variant: 'spst' }),
    P('RL', 'res', [[12, 0], [12, 8]], { r: 900 }), P('G1', 'gnd', [[0, 8]]),
  ], [[0, 8, 4, 8], [4, 8, 8, 8], [8, 8, 12, 8], [12, 8, 16, 8]], [['NO', [12, 0]], ['IN', [8, 0]]]);
  const stop = 6e-6, j = jsRun(d, stop, ['NO']), w = wasmRun(d, stop, ['NO']);
  const [dv, when] = worstAt(j, w, 1, stop);
  assert.ok(dv < 1e-6, `V(NO) ${dv} V apart at ${when}`);
  // closed: 2.5 900 / (900 + 100); open: the 1 GOhm roff
  assert.ok(Math.abs(at(j, 2.5e-6) - 2.25) < 1e-6, `closed ${at(j, 2.5e-6)}`);
  assert.ok(Math.abs(at(j, 0.9e-6)) < 1e-5, `open ${at(j, 0.9e-6)}`);
  // the make: still open at the control's mid point + t_bbm, closed by + tsw
  assert.ok(at(j, 1.005e-6 + 1e-8) < 0.01 && at(j, 1.005e-6 + 1e-8 + 1.2e-7) > 2.2, `${at(j, 1.015e-6)} ${at(j, 1.135e-6)}`);
});

test('relay spst_no: a rated 5 V coil step closes NO t_op = 5 ms later (the L/R rise to ipick, then the armature travel, F11), as the WASM engine', { skip: noWasm }, () => {
  const d = doc('relay', 2e-5, [
    P('VC', 'vpulse', [[0, 0], [0, 8]], { v1: 0, v2: 5, delay: 1e-3, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }),
    P('K1', 'relay', [[0, 0], [4, 8], [8, 0], [12, 0]], {}, { variant: 'spst_no' }),
    P('VS', 'vdc', [[8, 0], [8, 8]], { v: 12 }), P('RL', 'res', [[12, 0], [12, 8]], { r: 100 }), P('G1', 'gnd', [[0, 8]]),
  ], [[0, 8, 4, 8], [4, 8, 8, 8], [8, 8, 12, 8]], [['NO', [12, 0]], ['COIL', [0, 0]]]);
  const stop = 9e-3, j = jsRun(d, stop, ['NO']), w = wasmRun(d, stop, ['NO']);
  const cj = rising(j, 6), cw = rising(w, 6);
  assert.equal(cj.length, 1); assert.equal(cw.length, 1);
  assert.ok(Math.abs(cj[0] - cw[0]) < 1e-9, `make JS ${cj[0]} WASM ${cw[0]}`);
  // the drive's mid point 1.0005 ms + t_op 5 ms, the contact's 1 us edge half way
  assert.ok(Math.abs(cj[0] - (1.0005e-3 + 5e-3 + 0.5e-6)) < 2e-6, `make at ${cj[0]}`);
  const [dv, when] = worstAt(j, w, 1, stop);
  assert.ok(dv < 1e-6, `V(NO) ${dv} V apart at ${when}`);
  // closed: 12 V across ron 50 mOhm and 100 ohm
  assert.ok(Math.abs(at(j, 8e-3) - 12 * 100 / 100.05) < 1e-6, `${at(j, 8e-3)}`);
});
