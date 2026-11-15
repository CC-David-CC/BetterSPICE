// The JS fallback live engine's MCU and display work of beta J3 (j2/): the dac's static errors (blocks.rs StaticErr) in
// closed form and against WASM, the mcu without a program in the MCU language (models_b.rs Gpio modes, a Rhai program on a
// pinmap through ctrl.rs), the MCU debugger (mcu_debug.rs) and the logic-analyzer channels (Device::digital) through the
// same calls the live core makes (engine/mcuDebugCore.ts, core.ts drain), and the displays hd44780, oled_spi, tft_spi and
// epaper (models_b_display.rs): framebuffer contents and timing against WASM (BSPICE_LIVE_PKG, else
// ui/src/engine/wasm/pkg; skipped without one).
// Run: node --test ui/tests/js-fallback-j3.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from 'vite';
const here = path.dirname(fileURLToPath(import.meta.url));
const vite = await createServer({ root: path.join(here, '..'), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const { JsEngine } = await vite.ssrLoadModule('/src/engine/js/JsEngine.ts');

const pkg = process.env.BSPICE_LIVE_PKG || path.join(here, '..', 'src', 'engine', 'wasm', 'pkg');
let wasm = null;
if (fs.existsSync(path.join(pkg, 'bs_wasm.js'))) {
  wasm = await import(pathToFileURL(path.join(pkg, 'bs_wasm.js')).href);
  wasm.initSync({ module: fs.readFileSync(path.join(pkg, 'bs_wasm_bg.wasm')) });
}
const noWasm = wasm ? false : 'no WASM package (BSPICE_LIVE_PKG or ui/src/engine/wasm/pkg)';
const root = path.join(here, '..', '..');
const example = rel => JSON.parse(fs.readFileSync(path.join(root, 'examples', rel), 'utf8'));

/** A circuit from parts given as [id, type, [net names per pin], params, variant]: every pin at a point of its own with
 *  a label of its net; net '0' is ground (a gnd part on a label 0 point). */
function circuit(name, list, sim = {}) {
  const parts = [], labels = [];
  let y = 0;
  for (const [id, type, nets, p = {}, variant] of list) {
    const pins = nets.map((_, k) => [k * 2, y]);
    parts.push({ id, type, pins, p, ...(variant ? { variant } : {}) });
    nets.forEach((n, k) => { if (n) labels.push({ name: n, at: pins[k] }); });
    y += 4;
  }
  parts.push({ id: 'G0', type: 'gnd', pins: [[0, y]] });
  labels.push({ name: '0', at: [0, y] });
  return { bsc: 1, name, sim: { dt: 1e-6, ...sim }, parts, wires: [], labels, probes: [] };
}
const mcu = (id, nets, code, p = {}) => [id, 'mcu', ['VDD', '0', ...nets], { code, ...p }];
const supply = ['V1', 'vdc', ['VDD', '0'], { v: 3.3 }];

/** Both engines to `stop` at the circuit's step: Console lines, warnings, readouts and the node voltages of the labels at
 *  the end. The JS engine takes whole live steps as the live view does. */
function both(doc, stop) {
  const dt = doc.sim.dt;
  const e = new wasm.Engine(JSON.stringify(doc));
  e.setDt(dt);
  const wl = [], wd = [];
  for (let t = 0, n = 0; t < stop * (1 - 1e-9) && n < 100000; n++) {
    const r = e.advance(Math.min(stop / 50, stop - t), 1e9);
    t = r.t;
    for (const d of r.diags ?? []) wd.push(d);
    for (const l of e.takeLogs?.() ?? []) wl.push(String(l.text));
    if (r.stopped) break;
  }
  const fw = e.frame(), nn = e.netNames(), ids = [...e.partIds()];
  const W = { t: fw.t, logs: wl, diags: wd, v: {}, extra: {} };
  for (const l of doc.labels) { const k = nn.indexOf(l.name); if (k >= 0) W.v[l.name] = fw.nodeV[k]; }
  const ex = fw.extra;
  doc.parts.forEach(p => { const k = ids.indexOf(p.id); const x = Array.isArray(ex) ? ex[k] : ex?.[p.id]; if (x) W.extra[p.id] = { ...x }; });
  e.free();
  const j = new JsEngine();
  const ld = j.load(structuredClone(doc));
  const J = { t: 0, logs: [], diags: [], v: {}, extra: {}, load: ld };
  j.setDt(dt);
  let acc = 0;
  for (let n = 0; j.frame().t < stop * (1 - 1e-9) && n < 100000; n++) {
    acc += Math.min(stop / 50, stop - j.frame().t + dt);
    const a = j.advance(acc, 1e9);
    acc -= a.simTime;
    J.diags.push(...a.diags);
    for (const l of j.takeLogs()) J.logs.push(l.text);
    if (a.halted) break;
  }
  const f = j.frame();
  J.t = f.t;
  for (const l of doc.labels) { const k = f.netOfPoint.get(l.at.join(',')); if (k !== undefined) J.v[l.name] = f.nodeV[k]; }
  Object.assign(J.extra, f.extra ?? {});
  return { W, J };
}
/** Both engines sampled on every accepted step (the WASM sampler, the JS onStep), the label voltages interpolated at
 *  `times`: values at given instants, where the end times of two runs differ by a part of a step. */
function traces(doc, stop, names, times) {
  const dt = doc.sim.dt;
  const e = new wasm.Engine(JSON.stringify(doc));
  e.setDt(dt);
  const nn = e.netNames(), nets = names.map(n => nn.indexOf(n));
  e.setSampler(Int32Array.from(nets), new Uint32Array(0), 1e-300);
  const W = 1 + nets.length, buf = [];
  const f0 = e.frame();
  buf.push(f0.t, ...nets.map(k => f0.nodeV[k]));
  for (let t = 0, n = 0; t < stop && n < 100000; n++) { const r = e.advance(stop / 50, 1e9); t = r.t; const b = new Float64Array(e.sampledLen()); e.takeSamples(b); buf.push(...b); if (r.stopped) break; }
  e.free();
  const wt = [], wv = names.map(() => []);
  for (let k = 0; k + W <= buf.length; k += W) { wt.push(buf[k]); names.forEach((_, j) => wv[j].push(buf[k + 1 + j])); }
  const j = new JsEngine();
  j.load(structuredClone(doc));
  j.setDt(dt);
  const at = names.map(n => doc.labels.find(l => l.name === n).at.join(','));
  const jt = [], jv = names.map(() => []);
  const grab = () => { const f = j.frame(); jt.push(f.t); at.forEach((a, k) => jv[k].push(f.nodeV[f.netOfPoint.get(a)])); };
  grab();
  j.onStep = grab;
  let acc = 0;
  for (let n = 0; j.frame().t < stop && n < 100000; n++) { acc += stop / 50; const a = j.advance(acc, 1e9); acc -= a.simTime; if (a.halted) break; }
  const ip = (T, V, x) => { let lo = 0, hi = T.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= x) lo = m; else hi = m; } const u = (x - T[lo]) / ((T[hi] - T[lo]) || 1); return V[lo] + u * (V[hi] - V[lo]); };
  return times.map(x => names.map((_, k) => [ip(jt, jv[k], x), ip(wt, wv[k], x)]));
}
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: JS ${a}, WASM ${b} (${Math.abs(a - b)} > ${tol})`);
const codes = ds => ds.filter(d => /^W_MCU|^E_SCRIPT/.test(d.code)).map(d => `${d.code} ${d.message}`);


test('dac static errors (ofs_lsb, gain_err, inl, inl_curve, dnl): code (1 + gain) + offset + INL + DNL in LSB, in closed form and as WASM', { skip: noWasm }, () => {
  // blocks.rs StaticErr::dac: y = code (1 + gain_err / 100) + ofs_lsb + inl sin(pi code / 2^bits) + curve(code / 2^bits)
  // + dnl / 2 (2 frac(sin(12.9898 code + 78.233) 43758.5453) - 1), the output y vref / 2^bits through rout 1 ohm
  const err = { ofs_lsb: 0.5, gain_err: 2, inl: 0.3, inl_curve: [[1, 0.2], [0, 0], [0.5, -0.1]], dnl: 0.4 };
  const frac = x => x - Math.floor(x);
  // the curve: linear between its points sorted by x, flat beyond the ends
  const curve = (pts, x) => { const p = [...pts].sort((a, b) => a[0] - b[0]); if (x <= p[0][0]) return p[0][1]; for (let k = 1; k < p.length; k++) if (x <= p[k][0]) return p[k - 1][1] + (x - p[k - 1][0]) / (p[k][0] - p[k - 1][0]) * (p[k][1] - p[k - 1][1]); return p[p.length - 1][1]; };
  const lsb = (code, e) => {
    const f = code / 16;
    return code * (1 + (e.gain_err ?? 0) / 100) + (e.ofs_lsb ?? 0) + (e.inl ?? 0) * Math.sin(Math.PI * f) + (e.inl_curve ? curve(e.inl_curve, f) : 0)
      + (e.dnl ? 0.5 * e.dnl * (2 * frac(Math.sin(code * 12.9898 + 78.233) * 43758.5453) - 1) : 0);
  };
  const bitsOf = code => [0, 1, 2, 3].map(k => ((code >> k) & 1 ? 'H' : '0'));
  for (const [code, e] of [[11, err], [0, err], [15, err], [6, { ofs_lsb: -0.25 }], [9, { gain_err: -3 }], [5, { inl: 0.7 }], [13, { dnl: 1 }], [3, { inl_curve: [[0, 0.5], [1, -0.5]] }]]) {
    const dac = circuit('dac', [['V5', 'vdc', ['H', '0'], { v: 5 }], ['U1', 'dac', [...bitsOf(code), 'OUT', '0'], { bits: 4, vref: 5, ...e }], ['RL', 'res', ['OUT', '0'], { r: 1e6 }]]);
    const d = both(dac, 1e-4);
    assert.equal(d.J.extra.U1.code, code);
    const want = lsb(code, e);
    near(d.J.extra.U1.vout, want * 5 / 16, 1e-12, `vout closed form, code ${code} ${JSON.stringify(e)}`);
    near(d.J.v.OUT, want * 5 / 16 * 1e6 / (1e6 + 1), 1e-9, `V(OUT) closed form, code ${code}`);
    // the DNL hash multiplies sin by 43758.5453: Rust's correctly rounded sin and Math.sin (within 1 ulp, 1.1e-16 below 1)
    // can differ by 4.9e-12 there, and the product lands on the grid of h (one ulp 7.3e-12 below 65536): h differs by at
    // most 1.22e-11 and the output by dnl x that in LSB (code 11: sin 0.9353736980751971 correctly rounded,
    // 0.9353736980751972 by Math.sin). Everything else is the same arithmetic.
    const tol = 1e-15 + (e.dnl ?? 0) * 1.22e-11 * 5 / 16;
    near(d.J.extra.U1.vout, d.W.extra.U1.vout, tol, `vout WASM, code ${code}`);
    near(d.J.v.OUT, d.W.v.OUT, 1e-12 + tol, `V(OUT) WASM, code ${code}`);
  }
  // the offset holds from the start: code 0 at the DC point gives ofs_lsb vref / 2^bits without a second solve, and a
  // code that counts up through the static errors follows WASM at every instant
  const ramp = circuit('dac-ramp', [['V5', 'vdc', ['H', '0'], { v: 5 }], ['P0', 'vpulse', ['D0', '0'], { v1: 0, v2: 5, delay: 1e-5, rise: 1e-7, fall: 1e-7, width: 1e-5, period: 2e-5 }],
    ['P1', 'vpulse', ['D1', '0'], { v1: 0, v2: 5, delay: 2e-5, rise: 1e-7, fall: 1e-7, width: 2e-5, period: 4e-5 }],
    ['U1', 'dac', ['D0', 'D1', '0', 'H', 'OUT', '0'], { bits: 4, vref: 5, ...err }], ['RL', 'res', ['OUT', '0'], { r: 1e6 }]], { dt: 1e-7 });
  const r = traces(ramp, 8e-5, ['OUT'], Array.from({ length: 80 }, (_, k) => (k + 0.5) * 1e-6));
  r.forEach((row, i) => near(row[0][0], row[0][1], 1e-6, `V(OUT) at ${(i + 0.5)} us`));
  const j = new JsEngine(); j.load(structuredClone(ramp));
  const f = j.frame(), k = f.netOfPoint.get(ramp.labels.find(l => l.name === 'OUT').at.join(','));
  near(f.nodeV[k], lsb(8, err) * 5 / 16 * 1e6 / (1e6 + 1), 1e-9, 'V(OUT) at the DC point (code 8: d3 high)');
});

/** Every label of `doc` within `tol` of WASM at `n` instants up to `stop`, the readouts of `ids` at the end. */
function sameAsWasm(doc, stop, n, tol, ids, what) {
  const names = [...new Set(doc.labels.map(l => l.name))].filter(x => x !== '0');
  const times = Array.from({ length: n }, (_, k) => (k + 0.5) * stop / n);
  const r = traces(doc, stop, names, times);
  r.forEach((row, i) => row.forEach(([a, b], k) => near(a, b, tol, `${what}: V(${names[k]}) at ${times[i].toExponential(3)}`)));
  // r.at(t, name): WASM's V(name) at the instant nearest t
  r.at = (t, name) => r[Math.min(n - 1, Math.max(0, Math.round(t / stop * n - 0.5)))][names.indexOf(name)][1];
  const { W, J } = both(doc, stop);
  assert.equal(J.load.filter(d => d.severity === 'error' || d.code === 'E_MODEL').length, 0, JSON.stringify(J.load));
  for (const id of ids) {
    assert.deepEqual(Object.keys(J.extra[id] ?? {}).sort(), Object.keys(W.extra[id] ?? {}).sort(), `${what}: readouts of ${id}`);
    for (const [k, v] of Object.entries(W.extra[id] ?? {})) near(J.extra[id][k], v, Math.max(1e-12, 1e-9 * Math.abs(v)), `${what}: ${id}.${k}`);
  }
  return { W, J, r };
}

test('mcu without a program: the GPIO block (models_b.rs Gpio) with out, pwm, pull-up input and open drain, brown-out and back, as WASM', { skip: noWasm }, () => {
  // VDD ramps up, dips below vbor (1.8 V) at 2 ms (outputs released, run 0) and comes back
  const vdd = ['V1', 'vpwl', ['VDD', '0'], { points: [[0, 0], [0.5e-3, 3.3], [2e-3, 3.3], [2.1e-3, 1.5], [2.6e-3, 1.5], [2.7e-3, 3.3]] }];
  const doc = circuit('gpio', [vdd, ['U1', 'mcu', ['VDD', '0', 'PA0', 'PA1', 'PB0', 'PB1'], { gpio: { PA0: 'out1', PA1: 'pwm:2000:0.25', PB0: 'in_pu', PB1: 'od0' } }],
    ['R1', 'res', ['PA0', '0'], { r: 1000 }], ['R2', 'res', ['PA1', '0'], { r: 1000 }], ['R3', 'res', ['PB1', 'VDD'], { r: 10e3 }], ['C1', 'cap', ['PB0', '0'], { c: 1e-9 }]], { dt: 2e-6 });
  const { J, r } = sameAsWasm(doc, 4e-3, 400, 1e-6, ['U1'], 'gpio');
  assert.equal(J.extra.U1.run, 1);
  assert.equal(J.extra.U1.PA1_duty, 0.25);
  near(J.v.PA0, 3.3 * 1000 / 1025, 1e-3, 'PA0 out1 through rout 25 ohm into 1 k');
  // the dip: PA0 released while VDD is below vbor
  assert.ok(r.at(2.4e-3, 'PA0') < 0.8, 'PA0 low during the brown-out');
});

test('mcu without a program: a reset pin (NRST, 40 k pull-up) holds the outputs released, the gpio text form, as WASM', { skip: noWasm }, () => {
  const doc = circuit('gpio-rst', [supply, ['U1', 'mcu', ['VDD', '0', 'NRST', 'PA0', 'PA1'], { pinout: 'VDD GND NRST PA0 PA1', gpio: 'PA0=out1 PA1:pwm:5000:0.5' }],
    ['VR', 'vpulse', ['RIN', '0'], { v1: 3.3, v2: 0, delay: 1e-3, rise: 1e-6, fall: 1e-6, width: 0.5e-3, period: 1 }], ['RR', 'res', ['RIN', 'NRST'], { r: 1000 }],
    ['R1', 'res', ['PA0', '0'], { r: 1000 }], ['R2', 'res', ['PA1', '0'], { r: 2000 }]], { dt: 2e-6 });
  const { r } = sameAsWasm(doc, 2.5e-3, 250, 1e-6, ['U1'], 'reset');
  assert.ok(r.at(1.2e-3, 'PA0') < 0.1, 'PA0 released in reset');
  assert.ok(r.at(0.5e-3, 'PA0') > 3, 'PA0 high before');
});

test('mcu with a Rhai program on a pinmap (mcu.rs Mcu): the ctrl block drives the mapped pins, the GPIO block the rest, as WASM', { skip: noWasm }, () => {
  const code = 'fn step(s, t, ain) {\n  pwm(0, 1000.0, ain[0] / 3.3);\n  dout(1, ain[0] > 1.5);\n}\n';
  const doc = circuit('rhai-pinmap', [supply, ['U1', 'mcu', ['VDD', '0', 'PA0', 'PA1', 'PB0', 'PB1'], { code, pinmap: { PA0: 'ain0', PB0: 'out0', PB1: 'out1' }, gpio: { PA1: 'out1' } }],
    ['VP', 'vpwl', ['PA0', '0'], { points: [[0, 0], [4e-3, 3.3]] }], ['R1', 'res', ['PB0', '0'], { r: 1000 }], ['R2', 'res', ['PB1', '0'], { r: 1000 }], ['R3', 'res', ['PA1', '0'], { r: 1000 }]], { dt: 2e-6 });
  const { J, W } = sameAsWasm(doc, 4e-3, 400, 1e-6, ['U1'], 'rhai');
  near(J.v.PB1, W.v.PB1, 1e-9, 'PB1');
  assert.ok(J.v.PB1 > 3, 'dout(1) high above 1.5 V');
  near(J.v.PA1, 3.3 * 1000 / 1025, 1e-3, 'PA1 out1 from the GPIO block');
});

test('mcu without a program: a bad gpio or pinmap is refused with the message of WASM', { skip: noWasm }, () => {
  const code = 'fn step(s, t, ain) { dout(0, true); }';
  for (const [p, want] of [[{ gpio: { PC7: 'out1' } }, /gpio names pin PC7/], [{ gpio: { VDD: 'out1' } }, /supply pin VDD/], [{ gpio: 'PA0=blink' }, /gpio mode "blink" for PA0/],
    [{ gpio: { PA0: 'pwm:-5:0.5' } }, /gpio mode "pwm:-5:0.5"/], [{ code, pinmap: { PA0: 'x1' } }, /pinmap entry PA0 = "x1" is not ainN or outN/], [{ code, pinmap: { PA0: 'out200' } }, /must be below 159/],
    [{ code, pinmap: { PZ9: 'out0' } }, /pinmap names pin PZ9/]]) {
    const doc = circuit('bad', [supply, ['U1', 'mcu', ['VDD', '0', 'PA0', 'PA1', 'PB0', 'PB1'], p]]);
    let wmsg = '';
    try { const e = new wasm.Engine(JSON.stringify(doc)); e.free(); } catch (err) { wmsg = JSON.stringify(err?.diags ?? []) + String(err?.message ?? err); }
    const j = new JsEngine();
    const d = j.load(structuredClone(doc)).filter(x => x.severity === 'error');
    assert.ok(d.length && want.test(d[0].message), `JS: ${JSON.stringify(d)}`);
    assert.ok(wmsg.includes(d[0].message.replace(/"/g, '\\"')) || wmsg.includes(d[0].message), `${d[0].message}\n  WASM: ${wmsg.slice(0, 400)}`);
  }
});

test('mcu Rhai pinmap with the ctrl peripherals (ctrl.rs): timer_pwm with complement and dead time, pwm_off from on_comp, timer_every, adc_config at its own rate, on_edge, dac, log', { skip: noWasm }, () => {
  const code = [
    'fn init(s) { s.n = 0; s.e = 0; s.a = 0.0; timer_every(0.0005, "tick"); adc_config(1, #{ bits: 8, fs: 20000.0 }); comp_config(0, #{ ain: 0, threshold: 1.65, hyst: 0.1 }); }',
    'fn tick(s, t) { s.n += 1; dout(2, s.n % 2 == 1); }',
    'fn on_adc(s, ch, v) { s.a = v; }',
    'fn on_comp(s, ch, high) { if high { pwm_off(0); } log("comp " + high); }',
    'fn on_edge(s, pin, rising) { s.e += 1; if pin == 1 { log("edge " + rising); } }',
    'fn step(s, t, ain) { timer_pwm(0, 20000.0, 0.4, #{ complementary: 1, deadtime: 2e-7 }); dac(3, s.a); }',
  ].join('\n');
  const pinout = 'VDD GND PA0 PA1 PB0 PB1 PC0 PC1';
  const doc = circuit('rhai-periph', [supply, ['U1', 'mcu', ['VDD', '0', 'PA0', 'PA1', 'PB0', 'PB1', 'PC0', 'PC1'], { code, pinout, pinmap: { PA0: 'ain0', PA1: 'ain1', PB0: 'out0', PB1: 'out1', PC0: 'out2', PC1: 'out3' } }],
    ['VS', 'vsin', ['PA0', '0'], { offset: 1.65, amp: 1.2, freq: 700 }], ['VP', 'vpwl', ['PA1', '0'], { points: [[0, 0], [3e-3, 3.3]] }],
    ['R1', 'res', ['PB0', '0'], { r: 1000 }], ['R2', 'res', ['PB1', '0'], { r: 1000 }], ['R3', 'res', ['PC0', '0'], { r: 1000 }], ['R4', 'res', ['PC1', '0'], { r: 10e3 }]], { dt: 1e-6 });
  sameAsWasm(doc, 3e-3, 600, 1e-6, ['U1'], 'rhai peripherals');
  const { W, J } = both(doc, 3e-3);
  assert.ok(W.logs.some(l => l.startsWith('comp')) && W.logs.some(l => l.startsWith('edge')), W.logs.join('|'));
  assert.deepEqual(J.logs, W.logs);
});
