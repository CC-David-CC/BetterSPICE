// J6 group D: the node tests of this group's ports (see ../js-fallback-j6.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JsEngine, wasm, noWasm, P, doc, example, jsRun, wasmRun, at, worstAt, assertClose, rising, falling, since, withSet, VT } from './harness.mjs';

/** wasmRun, but stopping on the first accepted step at or past `stop` (the JS run's last time: with the same steps the frames,
 *  and so the readouts, are then at the same time; the JS engine ends a chunk before a step that would pass it, the WASM
 *  engine on the step that does) */
function wasmTo(d, stop, nets, pins = []) {
  const e = new wasm.Engine(JSON.stringify(d));
  e.setDt(d.sim.dt);
  const nn = e.netNames(), ix = nets.map(n => nn.indexOf(n));
  assert.ok(ix.every(k => k >= 0), `nets ${nets} in ${nn}`);
  const pp = pins.map(([id, k]) => d.parts.findIndex(p => p.id === id) | (k << 24));
  e.setSampler(Int32Array.from(ix), Uint32Array.from(pp), 1e-300);
  const f0 = e.frame(), out = [[f0.t, ...ix.map(k => f0.nodeV[k]), ...pins.map(([id, k]) => f0.pinI[d.parts.findIndex(p => p.id === id)][k])]], w = ix.length + pp.length + 1;
  const take = () => { const n = e.sampledLen(), b = new Float64Array(n); e.takeSamples(b); for (let j = 0; j < n; j += w) out.push(Array.from(b.subarray(j, j + w))); };
  while (e.frame().t < stop * (1 - 1e-13)) { e.advance(Math.min(d.sim.dt * 50, stop * (1 - 1e-13) - e.frame().t), 1e9); take(); }
  take();
  const frame = e.frame(), extra = JSON.parse(JSON.stringify(frame.extra ?? {})), logs = e.takeLogs?.() ?? [];
  e.free();
  return { rows: out, frame: { t: frame.t, extra }, logs };
}

// ------------------------------------------------------------------ audio.rs Transducer: speaker, buzzer
{
  /** a source V1 (vsin / vdc / vpulse) on node A, the transducer X1 from A to ground */
  const tdoc = (type, variant, p, src, sp) => doc(`${type}-${variant ?? ''}`, 1e-5, [
    P('V1', src, [[0, 0], [0, 10]], sp), P('X1', type, [[0, 0], [0, 10]], p, variant ? { variant } : {}), P('G1', 'gnd', [[0, 10]]),
  ], [], [['A', [0, 0]]]);

  test('speaker: the Thiele-Small network on a 1 V sine at fs, current within 1e-9 A of WASM at every step, the settled amplitude 1 / |Z(fs)|, the power readout as WASM', { skip: noWasm }, () => {
    const d = tdoc('speaker', undefined, {}, 'vsin', { amp: 1, freq: 150 });
    const j = jsRun(d, 0.12, ['A'], [['X1', 0]]), w = wasmTo(d, j.frame.t, ['A'], [['X1', 0]]);
    assert.ok(Math.abs(j.frame.t - w.frame.t) < 1e-15, `frames at ${j.frame.t} and ${w.frame.t} s`);
    assertClose(j.rows, w.rows, ['A', 'I(X1)'], [1e-12, 1e-9]);
    // re = 0.8 z = 6.4, le = 0.1 mH, Res = re qms / qes = 24: at fs the parallel Lces and Cmes cancel, Z = re + j w le + Res
    const Z = Math.hypot(6.4 + 24, 2 * Math.PI * 150 * 0.1e-3);
    let amp = 0; for (const r of j.rows) if (r[0] > 0.12 - 1 / 150) amp = Math.max(amp, Math.abs(r[2]));
    assert.ok(Math.abs(amp - 1 / Z) < 2e-3 / Z, `amplitude ${amp} A against 1 / |Z| = ${1 / Z} A`);
    const pj = j.frame.extra.X1, pw = w.frame.extra.X1;
    assert.ok(Math.abs(pj.p - pw.p) < 1e-12 && Math.abs(pj.spl - pw.spl) < 1e-9, `readouts ${JSON.stringify(pj)} against WASM ${JSON.stringify(pw)}`);
    // the averaged input power is near the real power 0.5 / |Z|^2 Re(Z) at resonance
    assert.ok(Math.abs(pj.p - 0.5 * 30.4 / (Z * Z)) < 0.05 * 0.5 * 30.4 / (Z * Z), `p ${pj.p} W against ${0.5 * 30.4 / (Z * Z)} W`);
  });

  test('speaker: a 5 V DC source draws 5 / (re + 1 uOhm), and W_RATING comes once the averaged power passes p_rated, as WASM', { skip: noWasm }, () => {
    const d = tdoc('speaker', undefined, { p_rated: 2 }, 'vdc', { v: 5 });
    const j = jsRun(d, 0.1, ['A'], [['X1', 0]]), w = wasmRun(d, 0.1, ['A'], [['X1', 0]]);
    assertClose(j.rows, w.rows, ['A', 'I(X1)'], [1e-12, 1e-9]);
    const i = j.rows[j.rows.length - 1][2];
    assert.ok(Math.abs(i - 5 / (6.4 + 1e-6)) < 1e-9, `I ${i} A against ${5 / (6.4 + 1e-6)} A`);
    const wr = j.warn.filter(x => x.code === 'W_RATING');
    assert.equal(wr.length, 1, JSON.stringify(j.warn));
    assert.match(wr[0].message, /^X1 power .* exceeds p_rated = 2 W\.$/);
  });

  for (const [variant, src, sp, tol] of [['magnetic', 'vsin', { amp: 3, freq: 2700 }, 1e-9], ['piezo', 'vpulse', { v1: 0, v2: 5, per: 250e-6, pw: 125e-6, tr: 1e-6, tf: 1e-6 }, 1e-8], ['active', 'vpulse', { v1: 0, v2: 5, per: 20e-3, pw: 10e-3, tr: 1e-5, tf: 1e-5 }, 1e-9], ['active_piezo', 'vsin', { amp: 6, freq: 50 }, 1e-9]]) {
    test(`buzzer ${variant}: current within ${tol} A of WASM at every step, spl and f as WASM`, { skip: noWasm }, () => {
      const d = tdoc('buzzer', variant, {}, src, sp);
      const j = jsRun(d, 0.04, ['A'], [['X1', 0]]), w = wasmTo(d, j.frame.t, ['A'], [['X1', 0]]);
      assert.ok(Math.abs(j.frame.t - w.frame.t) < 1e-15, `frames at ${j.frame.t} and ${w.frame.t} s`);
      assertClose(j.rows, w.rows, ['A', 'I(X1)'], [1e-9, tol]);
      const ej = j.frame.extra.X1, ew = w.frame.extra.X1;
      assert.ok(Math.abs(ej.spl - ew.spl) < 1e-9 && ej.f === ew.f, `readouts ${JSON.stringify(ej)} against WASM ${JSON.stringify(ew)}`);
    });
  }

  test('buzzer active: 5 V draws i_rated (30 mA) with the 2 % ripple at f0, reverse is open (1 nS)', { skip: noWasm }, () => {
    const d = tdoc('buzzer', 'active', {}, 'vsin', { amp: 5, freq: 10 });
    const j = jsRun(d, 0.1, ['A'], [['X1', 0]]);
    // near the crest (25 ms): v = 5 V, s = sigmoid(2 / 0.05) = 1, i = 30 mA (1 + 0.02 sin(2 pi 2700 t)) + 5 nA
    const k = j.rows.findIndex(r => r[0] >= 25e-3), [t, v, i] = j.rows[k];
    const want = Math.max(v, 0) / (5 / 30e-3) / (1 + Math.exp(-(v - 3) / 0.05)) * (1 + 0.02 * Math.sin(2 * Math.PI * 2700 * t)) + 1e-9 * v;
    assert.ok(Math.abs(i - want) < 1e-12, `I ${i} A at ${t} s against ${want} A`);
    const kr = j.rows.findIndex(r => r[0] >= 75e-3), [, vr, ir] = j.rows[kr];
    assert.ok(Math.abs(ir - 1e-9 * vr) < 1e-15, `reverse ${ir} A at ${vr} V`);
  });
}
