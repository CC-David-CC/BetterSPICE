// The JS fallback live engine's work of beta J5: the logic-analyzer channels of the pptc (thermal.rs ThermR "tripped") and
// of J4's ports (sw, pfd, divider, hbridge, gatedrv, ultrasonic, xo) against WASM, and the integer type of the JS Rhai
// subset (rhai.ts): Rhai's i64 and f64 with their own arithmetic, division, overflow, conversions and printing, checked
// against the ctrl block of the WASM engine (real Rhai 1.26) through the Console lines it logs (BSPICE_LIVE_PKG, else
// ui/src/engine/wasm/pkg; skipped without one).
// Run: node --test ui/tests/js-fallback-j5.test.mjs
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

// ------------------------------------------------------------------ logic-analyzer channels
/** Both engines' channels and every edge to `stop` at the circuit's step (the JS engine in whole live steps). */
function edges(doc, stop) {
  const dt = doc.sim.dt, out = [];
  const w = new wasm.Engine(JSON.stringify(doc));
  w.setDt(dt);
  const j = new JsEngine();
  const ld = j.load(structuredClone(doc));
  assert.equal(ld.filter(d => d.severity === 'error' || d.code === 'E_MODEL').length, 0, JSON.stringify(ld));
  j.setDt(dt);
  const eng = [
    { t: () => w.frame().t, adv: s => w.advance(s, 1e9), ch: () => [...w.digitalChannels()].map(c => ({ name: c.name, width: c.width, part: c.part })), take: () => w.takeDigital() },
    { t: () => j.frame().t, adv: s => j.advance(Math.max(s, dt), 1e9), ch: () => j.digitalChannels(), take: () => j.takeDigital() },
  ];
  for (const e of eng) {
    const ch = e.ch(), ev = ch.map(() => []);
    const drain = () => { const r = e.take(); for (let k = 0; k < r.t.length; k++) ev[r.ch[k]].push([r.t[k], r.value[k]]); };
    drain();
    for (let n = 0; e.t() < stop - 1e-12 && n < 1e6; n++) { const r = e.adv(Math.min(stop / 40, stop - e.t())); drain(); assert.ok(!r.stopped, JSON.stringify(r.diags)); }
    out.push({ ch, ev });
  }
  w.free();
  return out;
}

test('pptc: the logic-analyzer channel F1.tripped (thermal.rs ThermR digital: R at t_last above 100 r_ref) and its edges as WASM, through the trip on the short and the reset after the supply is off', { skip: noWasm }, () => {
  const [W, J] = edges(example('electromechanical/pptc-short-circuit.bsc'), 7);
  assert.deepEqual(J.ch, W.ch);
  assert.deepEqual(W.ch.map(c => c.name), ['F1.tripped']);
  assert.deepEqual(J.ev[0].map(e => e[1]), [0, 1, 0]);
  assert.deepEqual(J.ev[0].map(e => e[1]), W.ev[0].map(e => e[1]));
  // the trip a few ms after the short at 2 s, the reset after the supply goes off at 5 s
  assert.ok(W.ev[0][1][0] > 2 && W.ev[0][1][0] < 2.02 && W.ev[0][2][0] > 5 && W.ev[0][2][0] < 6.5, JSON.stringify(W.ev[0]));
  W.ev[0].forEach((e, i) => assert.ok(Math.abs(J.ev[0][i][0] - e[0]) <= 1e-9, `edge ${i}: JS ${J.ev[0][i][0]}, WASM ${e[0]}`));
});

test("channels of J4's ports (switch.rs Sw, blocks.rs Pfd and Divider, ctrl.rs Hbridge and GateDrv, modules.rs Module, osc.rs Xo): the same lists as WASM and the same edge values", { skip: noWasm }, () => {
  const runs = [
    ['digital-control/mcu-button-led.bsc', 0.1, ['SW1.state']],
    ['electromechanical/dip-switch-decoder-138.bsc', 1e-3, ['SW1.state']],
    ['pll-and-clocking/phase-detector-xor-vs-pfd.bsc', 3e-3, ['U1.up', 'U1.dn']],
    ['pll-and-clocking/pll-frequency-multiplier-x4.bsc', 4e-3, ['U2.out']],
    ['motors/h-bridge-speed-direction-ramp.bsc', 0.02, ['U2.in1', 'U2.in2']],
    ['power-management/tps40200-buck-bootstrap-driver.bsc', 1e-3, ['U2.ho']],
    ['sensors/ultrasonic-distance-echo-timer.bsc', 6e-3, ['S1.out']],
    // the 74HC74's clock sits at VDD / 2 (its threshold) while X1 starts, so U1 is left out: its start is round-off in both
    ['timing/xo-clock-divider-74hc74.bsc', 1.4e-5, ['X1.out']],
  ];
  let n = 0;
  for (const [f, stop, want] of runs) {
    const [W, J] = edges(example(f), stop);
    assert.deepEqual(J.ch, W.ch, f);
    for (const name of want) assert.ok(W.ch.some(c => c.name === name), `${f}: ${name}`);
    W.ch.forEach((c, k) => {
      if (!want.includes(c.name)) return;
      assert.deepEqual(J.ev[k].map(e => e[1]), W.ev[k].map(e => e[1]), `${f}: ${c.name} values`);
      W.ev[k].forEach((e, i) => { assert.ok(Math.abs(J.ev[k][i][0] - e[0]) <= 1e-9, `${f}: ${c.name} edge ${i}: JS ${J.ev[k][i][0]}, WASM ${e[0]}`); n++; });
    });
  }
  assert.ok(n > 1000, `edges compared: ${n}`);
});
