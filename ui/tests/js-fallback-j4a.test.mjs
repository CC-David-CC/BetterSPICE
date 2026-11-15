// J4 group A part types in the JS fallback engine (beta J4): sw, the LED arrays (seg7, led_rgb), pfd, divider and xo,
// each from its Rust device code (crates/bs-engine/src/devices/ext). Each type gets a small circuit run in both
// engines (the WASM engine where its package is there: BSPICE_LIVE_PKG, else ui/src/engine/wasm/pkg; skipped without
// one), compared at every WASM step, and a closed form where the part has one.
// Run: node --test ui/tests/js-fallback-j4a.test.mjs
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
const falling = (r, lvl, k = 1) => { const o = []; for (let i = 1; i < r.length; i++) { const a = r[i - 1][k] - lvl, b = r[i][k] - lvl; if (a >= 0 && b < 0) o.push(r[i - 1][0] + (r[i][0] - r[i - 1][0]) * a / (a - b)); } return o; };
const VT = 1.38064852e-23 / 1.6021766208e-19 * 300.15;
/** rows r from the time ts on, with the time counted from ts */
const since = (r, ts) => r.filter(x => x[0] >= ts).map(x => [x[0] - ts, ...x.slice(1)]);

/** Both engines to t1, then `set` (id, key, value) in each, then on to t2: each engine's rows [t, V(label)...] and the time
 *  it took the value at */
function withSet(d, names, t1, set, t2) {
  const e = new JsEngine();
  assert.deepEqual(e.load(structuredClone(d)).filter(x => x.severity === 'error' || x.code === 'E_MODEL'), [], 'JS load');
  e.setDt(d.sim.dt);
  const keys = names.map(n => d.labels.find(l => l.name === n).at.join(','));
  const row = () => { const f = e.frame(); return [f.t, ...keys.map(k => f.nodeV[f.netOfPoint.get(k)])]; };
  const j = [row()];
  e.onStep = () => j.push(row());
  const w = new wasm.Engine(JSON.stringify(d)); w.setDt(d.sim.dt);
  const nn = w.netNames(), ix = names.map(n => nn.indexOf(n));
  w.setSampler(Int32Array.from(ix), new Uint32Array(0), 1e-300);
  const f0 = w.frame(), wr = [[f0.t, ...ix.map(k => f0.nodeV[k])]], wd = ix.length + 1;
  const runW = t => { while (wr[wr.length - 1][0] < t) { w.advance(d.sim.dt * 50, 1e9); const n = w.sampledLen(), b = new Float64Array(n); w.takeSamples(b); for (let q = 0; q < n; q += wd) wr.push(Array.from(b.subarray(q, q + wd))); } };
  const runJ = t => { while (j[j.length - 1][0] < t) { const r = e.advance(d.sim.dt * 50, 60000); assert.ok(!r.halted, JSON.stringify(r.diags)); } };
  runJ(t1); runW(t1);
  const tsJ = j[j.length - 1][0], tsW = wr[wr.length - 1][0];
  assert.equal(e.setParam(...set), null); w.setParam(...set);
  runJ(t2); runW(t2);
  w.free();
  return { j, w: wr, tsJ, tsW };
}

test('sw spdt: state 0 joins com to a through ron, state 1 set while running opens a at once and makes com-b t_break later, as the WASM engine', { skip: noWasm }, () => {
  // V1 5 V on COM, A and B each 1 kOhm to ground
  const d = doc('sw', 1e-6, [
    P('V1', 'vdc', [[0, 0], [0, 10]], { v: 5 }), P('S1', 'sw', [[0, 0], [4, 0], [8, 0]], { state: 0 }, { variant: 'spdt' }),
    P('R1', 'res', [[4, 0], [4, 10]], { r: 1000 }), P('R2', 'res', [[8, 0], [8, 10]], { r: 1000 }), P('G1', 'gnd', [[0, 10]]),
  ], [[0, 10, 4, 10], [4, 10, 8, 10]], [['A', [4, 0]], ['B', [8, 0]]]);
  const { j, w, tsJ, tsW } = withSet(d, ['A', 'B'], 1e-3, ['S1', 'state', 1], 3.5e-3);
  const on = 5 * 1000 / (1000 + 0.02), off = 5 * 1000 / (1000 + 1e9);
  // before the set: the same steps in both engines
  for (const k of [1, 2]) { const [worst, when] = worstAt(j.filter(r => r[0] <= tsJ), w.filter(r => r[0] <= tsW), k, Math.min(tsJ, tsW)); assert.ok(worst < 1e-9, `before the set, column ${k} within 1 nV of WASM, worst ${worst} V at ${when}`); }
  assert.ok(Math.abs(at(j, 0.5e-3, 1) - on) < 1e-9 && Math.abs(at(j, 0.5e-3, 2) - off) < 1e-9, `A ${at(j, 0.5e-3, 1)} V (closed form ${on}), B ${at(j, 0.5e-3, 2)} V (${off})`);
  // after it, each engine from the time it took the value: A opens over T_EDGE = 1 us, B makes t_break = 1 ms later
  const js = since(j, tsJ), ws = since(w, tsW);
  for (const k of [1, 2]) { const [worst, when] = worstAt(js, ws, k, 2.4e-3); assert.ok(worst < 1e-6, `after the set, column ${k} within 1 uV of WASM, worst ${worst} V at ${when} after the set`); }
  assert.ok(at(js, 1.5e-6, 1) < 1e-3, `A open 1.5 us after the set: ${at(js, 1.5e-6, 1)} V`);
  assert.ok(at(js, 1e-3 - 1e-7, 2) < 1e-3, `B still open just before t_break: ${at(js, 1e-3 - 1e-7, 2)} V`);
  assert.ok(Math.abs(at(js, 1e-3 + 1.5e-6, 2) - on) < 1e-9, `B made t_break + T_EDGE after the set: ${at(js, 1e-3 + 1.5e-6, 2)} V, closed form ${on} V`);
  const up = rising(js, on / 2, 2);
  assert.equal(up.length, 1);
  assert.ok(up[0] > 1e-3 && up[0] < 1e-3 + 1e-6, `B crosses half its level ${up[0]} s after the set, inside [t_break, t_break + 1 us]`);
});

test('sw push_no with bounce: a press set while running chatters three times within bounce, then stays closed, as the WASM engine', { skip: noWasm }, () => {
  const d = doc('swb', 1e-6, [
    P('V1', 'vdc', [[0, 0], [0, 10]], { v: 5 }), P('S1', 'sw', [[0, 0], [4, 0]], { bounce: 2e-3 }, { variant: 'push_no' }),
    P('R1', 'res', [[4, 0], [4, 10]], { r: 1000 }), P('G1', 'gnd', [[0, 10]]),
  ], [[0, 10, 4, 10]], [['A', [4, 0]]]);
  const { j, w, tsJ, tsW } = withSet(d, ['A'], 0.5e-3, ['S1', 'pressed', 1], 4e-3);
  const js = since(j, tsJ), ws = since(w, tsW);
  const [worst, when] = worstAt(js, ws, 1, 3.4e-3);
  assert.ok(worst < 1e-6, `A within 1 uV of WASM after the press, worst ${worst} V at ${when}`);
  // common.rs Contact::go: closed at 0, open at 10 %, closed at 25 %, open 45 %, closed 55 %, open 75 %, closed from 80 %
  const ups = rising(js, 2.5), dns = falling(js, 2.5), b = 2e-3;
  assert.equal(ups.length, 4); assert.equal(dns.length, 3);
  [0, 0.25, 0.55, 0.8].forEach((f, k) => assert.ok(ups[k] > f * b && ups[k] < f * b + 1e-6, `make ${k} at ${ups[k]} s, closed form ${f * b} s + under 1 us`));
  [0.1, 0.45, 0.75].forEach((f, k) => assert.ok(dns[k] > f * b && dns[k] < f * b + 1e-6, `break ${k} at ${dns[k]} s, closed form ${f * b} s + under 1 us`));
});

test('seg7 cc and led_rgb ca: each LED of the fitted law i = is (exp(v / 2 Vt) - 1), is = if_test / exp(vf / 2 Vt), through 470 ohm from 5 V, as the WASM engine', { skip: noWasm }, () => {
  // seg7: segments a .. dp each through 470 ohm from 5 V, com to ground; led_rgb ca: com at 5 V, r g b each through 470 ohm to ground
  const parts = [P('V1', 'vdc', [[0, 0], [0, 20]], { v: 5 }), P('G1', 'gnd', [[0, 20]])], labels = [['VP', [0, 0]]];
  const seg = [], rgb = [];
  for (let s = 0; s < 8; s++) { parts.push(P(`R${s}`, 'res', [[0, 0], [10 + 2 * s, 10]], { r: 470 })); seg.push([10 + 2 * s, 10]); labels.push([`S${s}`, [10 + 2 * s, 10]]); }
  parts.push(P('DS', 'seg7', [...seg, [40, 20]], { vf: 2, if_test: 0.01 }), P('G2', 'gnd', [[40, 20]]));
  for (let k = 0; k < 3; k++) { parts.push(P(`RC${k}`, 'res', [[50 + 2 * k, 10], [50 + 2 * k, 20]], { r: 470 }), P(`GC${k}`, 'gnd', [[50 + 2 * k, 20]])); rgb.push([50 + 2 * k, 10]); labels.push([`C${k}`, [50 + 2 * k, 10]]); }
  parts.push(P('D1', 'led_rgb', [...rgb, [0, 0]], { vf_r: 1.9, vf_g: 3, vf_b: 3.1, if_test: 0.02 }, { variant: 'ca' }));
  const d = doc('leds', 1e-6, parts, [], labels);
  const names = labels.map(l => l[0]).slice(1), stop = 2e-5;
  const j = jsRun(d, stop, names), w = wasmRun(d, stop, names);
  names.forEach((n, i) => { const [worst, when] = worstAt(j, w, i + 1, stop); assert.ok(worst < 1e-9, `${n} within 1 nV of WASM, worst ${worst} V at ${when}`); });
  // closed form: the LED voltage v with (vs - v) / 470 = is (exp(v / 2 Vt) - 1) + 1 pS v + gmin 1 pS v, by Newton
  const vled = (vs, vf, ift) => {
    const vte = 2 * VT, is = ift / Math.exp(vf / vte); let v = vf;
    for (let k = 0; k < 60; k++) { const f = (vs - v) / 470 - is * (Math.exp(v / vte) - 1) - 2e-12 * v, df = -1 / 470 - is * Math.exp(v / vte) / vte - 2e-12; v -= f / df; }
    return v;
  };
  const vs = vled(5, 2, 0.01);
  for (let s = 0; s < 8; s++) assert.ok(Math.abs(at(j, stop, s + 1) - vs) < 1e-6, `segment ${s} at ${at(j, stop, s + 1)} V, closed form ${vs} V`);
  [1.9, 3, 3.1].forEach((vf, k) => { const want = 5 - vled(5, vf, 0.02); assert.ok(Math.abs(at(j, stop, 9 + k) - want) < 1e-6, `rgb cathode ${k} at ${at(j, stop, 9 + k)} V, closed form ${want} V`); });
});

test('pfd: ref leading fb by 20 us sets UP for 20 us plus the reset delay, the reset holds DN low; divider n = 3 high 2 of 3 input periods, as the WASM engine', { skip: noWasm }, () => {
  const pulse = delay => ({ v1: 0, v2: 5, delay, rise: 1e-8, fall: 1e-8, width: 5e-5, period: 1e-4 });
  const d = doc('pll', 1e-6, [
    P('VR', 'vpulse', [[0, 0], [0, 10]], pulse(0)), P('VF', 'vpulse', [[4, 0], [4, 10]], pulse(2e-5)),
    P('U1', 'pfd', [[0, 0], [4, 0], [8, 0], [12, 0], [16, 10]]),
    P('RU', 'res', [[8, 0], [8, 10]], { r: 10000 }), P('RD', 'res', [[12, 0], [12, 10]], { r: 10000 }),
    P('U2', 'divider', [[0, 0], [20, 0], [16, 10]], { n: 3 }), P('RV', 'res', [[20, 0], [20, 10]], { r: 10000 }),
    P('G1', 'gnd', [[0, 10]]),
  ], [[0, 10, 4, 10], [4, 10, 8, 10], [8, 10, 12, 10], [12, 10, 16, 10], [16, 10, 20, 10]], [['UP', [8, 0]], ['DN', [12, 0]], ['DIV', [20, 0]]]);
  const names = ['UP', 'DN', 'DIV'], stop = 1e-3;
  const j = jsRun(d, stop, names), w = wasmRun(d, stop, names);
  names.forEach((n, i) => { const [worst, when] = worstAt(j, w, i + 1, stop); assert.ok(worst < 1e-6, `${n} within 1 uV of WASM, worst ${worst} V at ${when}`); });
  const hi = 5 * 10000 / 10050, half = hi / 2;
  // UP: set at ref's crossing of vth 2.5 V (5 ns into its 10 ns rise), reset tr = 10 ns after fb's crossing at 20 us + 5 ns
  const uu = rising(j, half, 1), ud = falling(j, half, 1);
  assert.ok(uu.length >= 9 && ud.length >= 9, `UP pulses ${uu.length}`);
  for (let k = 1; k < 9; k++) {
    const w0 = ud[k] - uu[k];
    assert.ok(Math.abs(w0 - (2e-5 + 1e-8)) < 2e-9, `UP pulse ${k} ${w0} s, closed form 20 us + the 10 ns reset delay`);
    assert.ok(Math.abs(uu[k] - (k * 1e-4 + 5e-9 + 5e-9)) < 2e-9, `UP edge ${k} at ${uu[k]} s, closed form k 100 us + 5 ns + half the 10 ns edge`);
  }
  // DN: fb's rising edge sets it, and the reset (both set) starts tr later from where DN is at that instant (Edge::go_delayed
  // takes the present value, 0): DN stays low, UP alone carries the phase error
  const dmax = Math.max(...j.map(r => Math.abs(r[2])));
  assert.ok(dmax < 1e-6, `DN stays low, peak ${dmax} V`);
  // divider: rising every 3 input periods, high for 2 of them
  const vu = rising(j, half, 3).filter(t => t > 1e-6), vd = falling(j, half, 3);
  assert.ok(vu.length >= 3, `divider edges ${vu}`);
  for (let k = 1; k < vu.length; k++) assert.ok(Math.abs(vu[k] - vu[k - 1] - 3e-4) < 1e-9, `divider period ${vu[k] - vu[k - 1]} s, closed form 300 us`);
  const fall = vd.find(t => t > vu[1]);
  assert.ok(Math.abs(fall - vu[1] - 2e-4) < 1e-9, `divider high for ${fall - vu[1]} s, closed form 200 us (ceil(3 / 2) input periods)`);
});

test('xo: a 1 MHz module enabled at the DC point runs at once with edges every half period, and a vcxo pulled by VC, as the WASM engine', { skip: noWasm }, () => {
  // X1 xo (EN, GND, OUT, VDD) EN tied to VDD, X2 vcxo with VC at 0.75 VDD (pull 100 ppm full scale: f (1 + 50e-6)), each into 10 kOhm
  const d = doc('xo', 1e-8, [
    P('V1', 'vdc', [[0, 0], [0, 10]], { v: 3.3 }), P('G1', 'gnd', [[0, 10]]),
    P('X1', 'xo', [[0, 0], [4, 10], [4, 0], [0, 0]], { freq: 1e6, startup: 1e-5, tr: 2e-9 }), P('R1', 'res', [[4, 0], [4, 10]], { r: 10000 }),
    P('V2', 'vdc', [[10, 0], [10, 10]], { v: 3.3 * 0.75 }),
    P('X2', 'xo', [[10, 0], [14, 10], [14, 0], [0, 0]], { freq: 1e6, tr: 2e-9 }, { variant: 'vcxo' }), P('R2', 'res', [[14, 0], [14, 10]], { r: 10000 }),
  ], [[0, 10, 4, 10], [4, 10, 10, 10], [10, 10, 14, 10]], [['O1', [4, 0]], ['O2', [14, 0]]]);
  const names = ['O1', 'O2'], stop = 2e-5;
  const j = jsRun(d, stop, names), w = wasmRun(d, stop, names);
  names.forEach((n, i) => { const [worst, when] = worstAt(j, w, i + 1, stop); assert.ok(worst < 1e-6, `${n} within 1 uV of WASM, worst ${worst} V at ${when}`); });
  const hi = 3.3 * 10000 / 10030, half = hi / 2;
  // the crossings are interpolated linearly between steps on the 2 ns smoothstep edges: 0.1 ns of slack
  const u1 = rising(j, half, 1), d1 = falling(j, half, 1), u2 = rising(j, half, 2), uw = rising(w, half, 1);
  assert.equal(u1.length, uw.length);
  u1.forEach((t, k) => assert.ok(Math.abs(t - uw[k]) < 1e-12, `X1 edge ${k} at ${t} s, WASM ${uw[k]} s`));
  // enabled at the DC point (no start-up delay there): the first edge starts at the first step
  assert.ok(u1[0] < 5e-9, `X1's first rising edge at ${u1[0]} s`);
  for (let k = 1; k < u1.length; k++) assert.ok(Math.abs(u1[k] - u1[k - 1] - 1e-6) < 1e-10, `X1 period ${u1[k] - u1[k - 1]} s, closed form 1 us`);
  assert.ok(Math.abs(d1[1] - u1[1] - 0.5e-6) < 1e-10, `X1 high for ${d1[1] - u1[1]} s, closed form duty 0.5 of 1 us`);
  const f2 = 1e6 * (1 + 100e-6 * (0.75 * 3.3 - 0.5 * 3.3) / (0.5 * 3.3));
  for (let k = 1; k < u2.length; k++) assert.ok(Math.abs(u2[k] - u2[k - 1] - 1 / f2) < 1e-10, `X2 period ${u2[k] - u2[k - 1]} s, closed form 1 / ${f2} Hz`);
});

