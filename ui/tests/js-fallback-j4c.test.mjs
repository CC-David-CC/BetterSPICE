// J4 group C in the JS fallback live engine (beta J4): can (j4/can.ts from iface.rs Can) and chip (j4/chip.ts from ic.rs
// Chip and chip_mem.rs MemChip: generic, eeprom, spi_flash, rtc). Each circuit runs in both engines (the WASM engine where
// its package is there: BSPICE_LIVE_PKG, else ui/src/engine/wasm/pkg; skipped without one) and is compared with it, with a
// closed form where the part has one.
// Run: node --test ui/tests/js-fallback-j4c.test.mjs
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

/** A circuit from parts given as [id, type, [net names per pin], params, variant]: every pin at a point of its own with
 *  a label of its net; net '0' is ground. */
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
const mcu = (id, nets, code) => ['U1', 'mcu', ['VDD', '0', ...nets], { code }];
const supply = ['V1', 'vdc', ['VDD', '0'], { v: 3.3 }];

/** Every accepted step of both engines to `stop`: rows [t, V(name)...], the Console lines and the warnings */
function runs(doc, stop, names) {
  const dt = doc.sim.dt;
  const e = new wasm.Engine(JSON.stringify(doc));
  e.setDt(dt);
  const nn = e.netNames(), ix = names.map(n => nn.indexOf(n));
  assert.ok(ix.every(k => k >= 0), `nets ${names} in ${nn}`);
  e.setSampler(Int32Array.from(ix), new Uint32Array(0), 1e-300);
  const f0 = e.frame(), w = [[f0.t, ...ix.map(k => f0.nodeV[k])]], W = ix.length + 1, wl = [], wd = [];
  while (w[w.length - 1][0] < stop) {
    const r = e.advance(Math.max(stop / 100, dt * 50), 1e9);
    for (const d of r.diags ?? []) wd.push(d.code);
    for (const l of e.takeLogs?.() ?? []) wl.push(String(l.text));
    const n = e.sampledLen(), b = new Float64Array(n); e.takeSamples(b);
    for (let k = 0; k < n; k += W) w.push(Array.from(b.subarray(k, k + W)));
    if (r.stopped) break;
  }
  const wx = e.frame().extra, ids = [...e.partIds()];
  e.free();
  const j = new JsEngine();
  const ld = j.load(structuredClone(doc));
  assert.deepEqual(ld.filter(x => x.severity === 'error' || x.code === 'E_MODEL'), [], 'JS load');
  j.setDt(dt);
  const keys = names.map(n => doc.labels.find(l => l.name === n).at.join(','));
  const row = () => { const f = j.frame(); return [f.t, ...keys.map(k => f.nodeV[f.netOfPoint.get(k)])]; };
  const js = [row()], jl = [], jd = [];
  j.onStep = () => js.push(row());
  while (js[js.length - 1][0] < stop) {
    const r = j.advance(Math.max(stop / 100, dt * 50), 1e9);
    jd.push(...r.diags.map(d => d.code));
    for (const l of j.takeLogs()) jl.push(l.text);
    assert.ok(!r.halted, JSON.stringify(r.diags));
  }
  const extraOf = id => { const k = ids.indexOf(id); return Array.isArray(wx) ? wx[k] : wx?.[id]; };
  return { w, js, wl, jl, wd, jd, wextra: extraOf, jextra: id => j.frame().extra?.[id] };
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
/** the largest |JS - WASM| of column k at the WASM step times */
function worst(j, w, k) {
  let m = 0;
  for (const r of w) if (r[0] <= j[j.length - 1][0]) m = Math.max(m, Math.abs(at(j, r[0], k) - r[k]));
  return m;
}

test('can: a dominant bit puts v_dom across the 60 ohm bus (v_dom (110 / 60) through 50 ohm into 60 || 50 k), RXD follows tpd later, as the WASM engine', { skip: noWasm }, () => {
  const doc = circuit('can', [
    ['VCC', 'vdc', ['VCC', '0'], { v: 5 }],
    ['VTX', 'vpulse', ['TXD', '0'], { v1: 5, v2: 0, delay: 1e-6, rise: 1e-8, fall: 1e-8, width: 2e-6, period: 5e-6 }],
    ['U1', 'can', ['TXD', '0', 'VCC', 'RX1', 'VR1', 'CANL', 'CANH', '0'], { v_dom: 2, tpd: 1e-7 }, '5v'],
    ['U2', 'can', ['VCC', '0', 'VCC', 'RX2', 'VR2', 'CANL', 'CANH', '0'], { v_dom: 2, tpd: 1e-7 }, '5v'],
    ['RT1', 'res', ['CANH', 'CANL'], { r: 120 }], ['RT2', 'res', ['CANH', 'CANL'], { r: 120 }],
  ], { dt: 1e-9 });
  const names = ['CANH', 'CANL', 'RX2', 'VR2'];
  const { w, js } = runs(doc, 4e-6, names);
  // dominant: the source v_dom' = 2 x 110 / 60 behind 2 x 25 ohm into the terminations and the receiver's two 25 k legs
  const rl = 1 / (1 / 60 + 1 / 50e3), vd = 2 * 110 / 60 * rl / (rl + 50);
  assert.ok(Math.abs(at(js, 2.5e-6, 1) - at(js, 2.5e-6, 2) - vd) < 1e-9, `vdiff ${at(js, 2.5e-6, 1) - at(js, 2.5e-6, 2)} vs ${vd}`);
  // recessive: both lines at VCC / 2, VREF at VCC / 2, RXD high
  assert.ok(Math.abs(at(js, 0.5e-6, 1) - 2.5) < 1e-9 && Math.abs(at(js, 0.5e-6, 2) - 2.5) < 1e-9);
  assert.ok(Math.abs(at(js, 0.5e-6, 4) - 2.5) < 1e-6 && at(js, 0.5e-6, 3) > 4.99);
  // RXD of the receiver low tpd after the bus turned dominant (the input crossed at 1.005 us, the lines move at +100 ns)
  assert.ok(at(js, 1.3e-6, 3) < 0.01 && at(js, 1.2e-6, 3) > 4.9, `RX2 ${at(js, 1.2e-6, 3)} ${at(js, 1.3e-6, 3)}`);
  for (let k = 1; k <= names.length; k++) assert.ok(worst(js, w, k) < 1e-9, `${names[k - 1]} off WASM by ${worst(js, w, k)}`);
});

test('chip rtc: 23:59:58 on 31.12.99 written, read 2.2 s later as 00:00:00 on Saturday 1.1.00, as the WASM engine', { skip: noWasm }, () => {
  const code = 'bus RTC i2c SDA SCL 100kHz\nsend RTC 0x68 0 0x58 0x59 0x23 0x01 0x31 0x12 0x99\nwait 2200ms\nsend RTC 0x68 0\nread RTC 0x68 7 into t\nprint "t" RTC.byte(0) RTC.byte(1) RTC.byte(2) RTC.byte(3) RTC.byte(4) RTC.byte(5) RTC.byte(6)\nsend RTC 0x68 8 0x5A\nsend RTC 0x68 8\nread RTC 0x68 1 into r\nprint "ram" RTC.byte(0)\n';
  const doc = circuit('rtc', [supply, mcu('U1', ['SDA', 'SCL'], code), ['R1', 'res', ['SDA', 'VDD'], { r: 4700 }], ['R2', 'res', ['SCL', 'VDD'], { r: 4700 }],
    ['U2', 'chip', ['', 'VDD', '', '', '0', 'VDD', 'SDA', 'SCL'], {}, 'rtc']], { dt: 1e-4 });
  const r = runs(doc, 2.3, ['SDA', 'SCL']);
  // BCD bytes printed as numbers: 0x00 0x00 0x00, day 2 (0x02), date 0x01, month 0x01, year 0x00
  assert.deepEqual(r.wl, ['t 0 0 0 2 1 1 0', 'ram 90']);
  assert.deepEqual(r.jl, r.wl);
  assert.deepEqual(r.jd, r.wd);
  for (const k of [1, 2]) assert.ok(worst(r.js, r.w, k) < 1e-9, `off WASM by ${worst(r.js, r.w, k)}`);
  const jx = r.jextra('U2'), wx = r.wextra('U2');
  for (const k of ['seconds', 'minutes', 'hours']) assert.equal(jx[k], wx[k], k);
});

test('chip eeprom: a page write NACKs its address during the 5 ms write cycle, then reads back, as the WASM engine', { skip: noWasm }, () => {
  const code = 'bus E i2c SDA SCL 100kHz\nsend E 0x50 0x10 0x11 0x22 0x33\nsend E 0x50 0x10\nwait 6ms\nsend E 0x50 0x10\nread E 0x50 3 into t\nprint "rd" E.byte(0) E.byte(1) E.byte(2)\n';
  const doc = circuit('ee', [supply, mcu('U1', ['SDA', 'SCL'], code), ['R1', 'res', ['SDA', 'VDD'], { r: 4700 }], ['R2', 'res', ['SCL', 'VDD'], { r: 4700 }],
    ['U2', 'chip', ['0', '0', '0', '0', 'SDA', 'SCL', '0', 'VDD'], {}, 'eeprom']], { dt: 1e-5 });
  const r = runs(doc, 12e-3, ['SDA', 'SCL']);
  assert.deepEqual(r.wl, ['rd 17 34 51']);
  assert.ok(r.wd.includes('W_MCU_BUS'), r.wd.join(' '));
  assert.deepEqual(r.jl, r.wl);
  assert.deepEqual(r.jd, r.wd);
  for (const k of [1, 2]) assert.ok(worst(r.js, r.w, k) < 1e-9, `off WASM by ${worst(r.js, r.w, k)}`);
});

test('chip spi_flash: JEDEC ID EF 40 15, BUSY after a page program, the bytes read back, as the WASM engine', { skip: noWasm }, () => {
  const code = 'bus F spi SCK MOSI MISO CS 1MHz\nsend F 0x9F 0 0 0 into r\nprint "id" F.byte(1) F.byte(2) F.byte(3)\nsend F 0x06\nsend F 0x02 0 0 0x10 0xAA 0x55\nsend F 0x05 0 into r\nprint "st" F.byte(1)\nwait 1ms\nsend F 0x03 0 0 0x10 0 0 into r\nprint "rd" F.byte(4) F.byte(5)\n';
  const doc = circuit('fl', [supply, mcu('U1', ['SCK', 'MOSI', 'MISO', 'CS'], code), ['RC', 'res', ['CS', 'VDD'], { r: 10e3 }],
    ['U2', 'chip', ['CS', 'MISO', 'VDD', '0', 'MOSI', 'SCK', 'VDD', 'VDD'], {}, 'spi_flash']], { dt: 1e-6 });
  const r = runs(doc, 1.2e-3, ['MISO', 'SCK']);
  assert.deepEqual(r.wl, ['id 239 64 21', 'st 1', 'rd 170 85']);
  assert.deepEqual(r.jl, r.wl);
  assert.deepEqual(r.jd, r.wd);
  for (const k of [1, 2]) assert.ok(worst(r.js, r.w, k) < 1e-9, `off WASM by ${worst(r.js, r.w, k)}`);
});

test('chip generic: idd tanh(V / 0.3) from each supply pin, 1 GOhm on the others, a 50 k pull-up, as the WASM engine', { skip: noWasm }, () => {
  const doc = circuit('gen', [supply, ['U2', 'chip', ['VDD', '0', 'A', 'B'], { pinout: 'VCC:l GND:l IN:r EN:r', pullups: 'EN', idd: 2e-3 }, 'generic']], { dt: 1e-6 });
  const r = runs(doc, 1e-5, ['A', 'B']);
  // each input pin: 1 GOhm to GND, the ESD clamps (IS 1e-14, n 1, 1 pS across and the engine's gmin 1 pS) to VDD and GND,
  // B a 50 k pull-up; the pin voltage solved from KCL by bisection
  const VT = 1.38064852e-23 / 1.6021766208e-19 * 300.15;
  const led = v => (v < -5 * VT ? -1e-14 : 1e-14 * (Math.exp(v / VT) - 1)) + 2e-12 * v;
  const kcl = (v, rp) => -led(v - 3.3) + led(-v) - v * 1e-9 + (rp ? (3.3 - v) / rp : 0);
  const solve = rp => { let lo = 0, hi = 3.3; for (let k = 0; k < 200; k++) { const m = 0.5 * (lo + hi); if (kcl(m, rp) > 0) lo = m; else hi = m; } return lo; };
  assert.ok(Math.abs(at(r.js, 1e-5, 1) - solve(0)) < 1e-9, `A ${at(r.js, 1e-5, 1)} vs ${solve(0)}`);
  assert.ok(Math.abs(at(r.js, 1e-5, 2) - solve(50e3)) < 1e-9, `B ${at(r.js, 1e-5, 2)} vs ${solve(50e3)}`);
  for (const k of [1, 2]) assert.ok(worst(r.js, r.w, k) < 1e-9, `off WASM by ${worst(r.js, r.w, k)}`);
  assert.ok(Math.abs(r.jextra('U2').idd - 2e-3 * Math.tanh(3.3 / 0.3)) < 1e-12);
});

/** a 12 V to 3.3 V buck around buckic: L 10 uH, 47 uF, the divider 31.6 k / 10 k, a 6.6 ohm load */
const buck = (variant, p, en, extra = []) => circuit('buck', [
  ['VIN', 'vdc', ['VIN', '0'], { v: 12 }], en,
  ['U1', 'buckic', variant === 'sync' ? ['VIN', 'SW', '0', 'FB', 'EN', 'BST', 'PG'] : ['VIN', 'SW', '0', 'FB', 'EN', 'BST'], { vref: 0.8, fsw: 5e5, ilim: 3, ss_time: 1e-3, ...p }, variant],
  ['CB', 'cap', ['BST', 'SW'], { c: 1e-7 }], ['L1', 'ind', ['SW', 'VOUT'], { l: 1e-5 }], ['CO', 'cap', ['VOUT', '0'], { c: 4.7e-5 }],
  ['R1', 'res', ['VOUT', 'FB'], { r: 31600 }], ['R2', 'res', ['FB', '0'], { r: 10000 }], ['RL', 'res', ['VOUT', '0'], { r: 6.6 }], ...extra,
], { dt: 2e-8 });

test('buckic averaged: EN at 0.2 ms soft-starts vref over 1 ms, then V(FB) settles to vref (1 nS leak aside) and VOUT = vref (1 + R1 / R2), as the WASM engine', { skip: noWasm }, () => {
  const doc = buck('async', {}, ['VE', 'vpulse', ['EN', '0'], { v1: 0, v2: 5, delay: 2e-4, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }]);
  doc.sim.dt = 1e-6;
  const r = runs(doc, 20e-3, ['FB', 'VOUT', 'SW']);
  assert.ok(Math.abs(at(r.js, 0.15e-3, 2)) < 1e-3, `off before EN: ${at(r.js, 0.15e-3, 2)}`);
  for (const k of [1, 2, 3]) assert.ok(worst(r.js, r.w, k) < 1e-6, `off WASM by ${worst(r.js, r.w, k)}`);
  // during the soft start FB rises behind the ramp vref (t - 0.2 ms) / 1 ms (the integrator's lag)
  for (const t of [0.4e-3, 0.7e-3, 1e-3]) { const f = at(r.js, t, 1); assert.ok(f > 0 && f < 0.8 * (t - 0.2e-3) / 1e-3, `FB ${f} at ${t}`); }
  const fb = at(r.js, 20e-3, 1), vo = at(r.js, 20e-3, 2);
  assert.ok(Math.abs(fb - 0.8) < 1e-5, `FB ${fb}`);
  assert.ok(Math.abs(vo - fb * (31600 + 10000) / 10000) < 1e-6, `VOUT ${vo}`);
  for (const k of [1, 2, 3]) assert.ok(worst(r.js, r.w, k) < 1e-6, `off WASM by ${worst(r.js, r.w, k)}`);
});

test('buckic sync ripple: peak current mode at fsw 500 kHz with the dead time, PG released above 0.92 vref, as the WASM engine', { skip: noWasm }, () => {
  const doc = buck('sync', { ripple: 1, deadtime: 2e-8 }, ['VE', 'vdc', ['EN', '0'], { v: 5 }], [['RP', 'res', ['PG', 'VIN'], { r: 100e3 }]]);
  const r = runs(doc, 0.2e-3, ['SW', 'VOUT', 'FB', 'PG']);
  const rises = R => R.filter((x, i) => i > 0 && x[0] > 0.1e-3 && x[0] <= 0.2e-3 && R[i - 1][1] < 6 && x[1] >= 6).length;
  assert.equal(rises(r.js), 50, `SW rising edges in 0.1 ms: ${rises(r.js)}`);
  assert.equal(rises(r.w), 50);
  assert.ok(at(r.js, 0.2e-3, 4) > 11.9, `PG ${at(r.js, 0.2e-3, 4)}`);
  // the first cycle step for step: the engines then part where Newton's halving of a reversing update (engine.rs newton,
  // JsEngine stepOnce) is decided by the sign of a sum that is round-off in both (-2e-19 A^2 from the inductor current at
  // 2.0035 us): JS halves the 12.5 V rise of SW and cuts that step, WASM takes it whole; the edges, the output and PG agree
  const w1 = r.w.filter(x => x[0] <= 2.0e-6), j1 = r.js.filter(x => x[0] <= 2.0e-6 + 1e-15);
  for (const k of [1, 2, 3, 4]) assert.ok(worst(j1, w1, k) < 1e-9, `${k} off WASM in the first cycle by ${worst(j1, w1, k)}`);
  assert.ok(worst(r.js, r.w, 2) < 1e-3 && worst(r.js, r.w, 3) < 1e-4 && worst(r.js, r.w, 4) < 1e-6, `VOUT ${worst(r.js, r.w, 2)} FB ${worst(r.js, r.w, 3)} PG ${worst(r.js, r.w, 4)}`);
});
