// J6 group C: the node tests of this group's ports (see ../js-fallback-j6.test.mjs): the blocks.rs blocks (filter, adc, sh,
// deadtime, softstart, uvlo, ocp) and the analog.rs blocks (mult, inamp, audioamp, bridge_sensor, pot_dual, timer556,
// digipot), each against the WASM engine at every WASM step and against its closed form where it has one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wasm, noWasm, P, doc, jsRun, wasmRun, at, assertClose, rising, falling } from './harness.mjs';

// Circuits are given by net names: every pin of a net sits on that net's own grid point (connectivity is geometry), the
// net "0" is ground, and every named net has a label, so V(name) is read in both engines.
function circ(name, dt, parts, sim = {}) {
  const pts = new Map(), pt = n => { if (!pts.has(n)) pts.set(n, [4 * pts.size, 0]); return pts.get(n); };
  pt('0');
  const ps = parts.map(([id, type, nets, p = {}, extra = {}]) => P(id, type, nets.map(pt), p, extra));
  ps.push(P('G0', 'gnd', [pt('0')]));
  return doc(name, dt, ps, [], [...pts.entries()].filter(([n]) => n !== '0'), sim);
}
/** both engines to `stop`: JS and WASM rows of the nets and pins */
function both(d, stop, nets, pins = [], allow = []) { return { j: jsRun(d, stop, nets, pins, { allow }), w: wasmRun(d, stop, nets, pins) }; }
const R = (id, a, b, r) => [id, 'res', [a, b], { r }];
const V = (id, a, b, v) => [id, 'vdc', [a, b], { v }];
const PULSE = (id, a, b, p) => [id, 'vpulse', [a, b], p];
const PWL = (id, a, b, points) => [id, 'vpwl', [a, b], { points }];
/** an LvlOut high level vhi into a load r (rout 50 ohm) */
const hiInto = (r, vhi = 5) => vhi * r / (r + 50);

// ------------------------------------------------------------------ blocks.rs: filter, adc, sh, deadtime, softstart, uvlo, ocp

test('filter fir, iir and biquad: the sampled output of every kind as the WASM engine at every step, the fir and iir step responses in closed form', { skip: noWasm }, () => {
  // a 1 V step at 2.5 ms into three filters at fs 1 kHz, each output through rout 1 ohm into 1 MOhm
  const d = circ('filters', 2e-5, [
    PULSE('V1', 'IN', '0', { v1: 0, v2: 1, delay: 2.5e-3, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }),
    ['U1', 'filter', ['IN', 'F', '0'], { kind: 'fir', fs: 1000, coeffs: [0.25, 0.25, 0.25, 0.25] }],
    ['U2', 'filter', ['IN', 'I', '0'], { kind: 'iir', fs: 1000, coeffs: { b: [0.1], a: [1, -0.9] } }],
    ['U3', 'filter', ['IN', 'B', '0'], { kind: 'biquad', fs: 1000, coeffs: [[0.9853815331024971, -1.8743070561880768, 0.9853815331024971, -1.7499439899830826, 0.8464], [0.2, 0.4, 0.2, -0.5, 0.3]] }],
    R('R1', 'F', '0', 1e6), R('R2', 'I', '0', 1e6), R('R3', 'B', '0', 1e6),
  ]);
  const { j, w } = both(d, 12e-3, ['F', 'I', 'B']);
  assertClose(j.rows, w.rows, ['F', 'I', 'B'], 1e-12);
  const k = 1e6 / (1e6 + 1);
  // the step is first seen by the sample at 3 ms: after sample m (3 + m ms) the fir holds 0.25 (m + 1), the iir 1 - 0.9^(m + 1)
  for (let m = 0; m < 6; m++) {
    const t = 3.5e-3 + m * 1e-3;
    assert.ok(Math.abs(at(j.rows, t, 1) - k * Math.min(0.25 * (m + 1), 1)) < 1e-12, `fir at ${t}: ${at(j.rows, t, 1)}`);
    assert.ok(Math.abs(at(j.rows, t, 2) - k * (1 - 0.9 ** (m + 1))) < 1e-12, `iir at ${t}: ${at(j.rows, t, 2)}`);
  }
  // before the step every section settled at the DC point on 0 V
  assert.ok(Math.abs(at(j.rows, 2e-3, 3)) < 1e-15);
});

test('filter at the DC point: an iir and a biquad settle to H(1) x of a 2 V input, an integrator (sum a = 0) runs, as the WASM engine', { skip: noWasm }, () => {
  const d = circ('settle', 1e-5, [
    V('V1', 'IN', '0', 2),
    ['U1', 'filter', ['IN', 'I', '0'], { kind: 'iir', fs: 1000, coeffs: { b: [0.1, 0.05], a: [1, -0.6] } }],
    ['U2', 'filter', ['IN', 'B', '0'], { kind: 'biquad', fs: 1000, coeffs: [0.2, 0.4, 0.2, -0.5, 0.3] }],
    ['U3', 'filter', ['IN', 'S', '0'], { kind: 'iir', fs: 1000, coeffs: { b: [0.001], a: [1, -1] } }],
    R('R1', 'I', '0', 1e6), R('R2', 'B', '0', 1e6), R('R3', 'S', '0', 1e6),
  ]);
  const { j, w } = both(d, 5e-3, ['I', 'B', 'S']);
  assertClose(j.rows, w.rows, ['I', 'B', 'S'], 1e-12);
  const k = 1e6 / (1e6 + 1);
  assert.ok(Math.abs(at(j.rows, 2.5e-3, 1) - k * 2 * 0.15 / 0.4) < 1e-12, `iir H(1) x: ${at(j.rows, 2.5e-3, 1)}`);
  assert.ok(Math.abs(at(j.rows, 2.5e-3, 2) - k * 2) < 1e-12, `biquad H(1) x: ${at(j.rows, 2.5e-3, 2)}`);
});

test('adc: a 4-bit converter clocked by its clk pin codes a ramp as floor(v / LSB + 1/2) after tconv, fs sampling and sigma-delta, as the WASM engine', { skip: noWasm }, () => {
  const bits = ['D0', 'D1', 'D2', 'D3'];
  const d = circ('adc', 1e-6, [
    PWL('V1', 'AIN', '0', [[0, 0.3], [2e-3, 4.9]]),
    PULSE('V2', 'CLK', '0', { v1: 0, v2: 5, delay: 50e-6, rise: 1e-8, fall: 1e-8, width: 50e-6, period: 100e-6 }),
    ['U1', 'adc', ['AIN', 'CLK', ...bits, '0'], { bits: 4, fs: 0, vref: 5, tconv: 2e-6 }],
    ['U2', 'adc', ['AIN', 'CLK', 'E0', 'E1', 'E2', 'E3', '0'], { bits: 4, fs: 20e3, vref: 5 }],
    ['U3', 'adc', ['AIN', 'CLK', 'S0', 'S1', 'S2', 'S3', '0'], { bits: 4, fs: 2e3, osr: 16, arch: 'sigma_delta', vref: 5 }],
    ...bits.map((b, k) => R(`R${k}`, b, '0', 1e5)),
  ]);
  const nets = [...bits, 'E0', 'E3', 'S0', 'S3'];
  // a clocked converter publishes its code at every round of the DC point (blocks.rs Adc::publish at dc), so both engines
  // stop the rounds with W_DC_CYCLE
  const { j, w } = both(d, 2e-3, nets, [], ['W_DC_CYCLE']);
  const we = new wasm.Engine(JSON.stringify(d)), wd = we.advance(1e-6, 1e6)?.diags ?? [];
  we.free();
  for (const e of [j.load, wd]) assert.ok(e.some(x => x.code === 'W_DC_CYCLE' && x.parts.includes('U1')), JSON.stringify(e));
  assertClose(j.rows, w.rows, nets, 1e-9);
  // the code of U1 at the clock edge k (rising at 50 us + k 100 us), on the outputs 2 us + 5 ns later
  for (let k = 2; k < 19; k += 4) {
    const te = 50e-6 + k * 100e-6, v = 0.3 + 4.6 * te / 2e-3, code = Math.min(Math.floor(v / (5 / 16) + 0.5), 15);
    const got = bits.reduce((s, b, q) => s + (at(j.rows, te + 50e-6, q + 1) > 2.5 ? 1 << q : 0), 0);
    assert.equal(got, code, `code after the clock edge at ${te} s (v ${v} V)`);
  }
});

test('sh: tracks while ctrl is high, holds (with droop) while it is low, the hold node a 1 nF state, as the WASM engine', { skip: noWasm }, () => {
  const d = circ('sh', 1e-6, [
    ['V1', 'vsin', ['IN', '0'], { amp: 1, freq: 1000, offset: 1 }],
    PULSE('V2', 'CTRL', '0', { v1: 0, v2: 5, delay: 0, rise: 1e-8, fall: 1e-8, width: 20e-6, period: 100e-6 }),
    ['U1', 'sh', ['IN', 'CTRL', 'OUT', '0'], { tacq: 1e-6, droop: 100 }],
    R('R1', 'OUT', '0', 1e4),
  ]);
  const { j, w } = both(d, 2e-3, ['IN', 'OUT']);
  assertClose(j.rows, w.rows, ['IN', 'OUT'], 1e-6);
  // a hold from 1.12 ms (ctrl falls at k 100 us + 20 us): the output stays at the input then, less the droop (100 V/s) and
  // the buffer's drop into 10 kOhm (rout 1 ohm)
  const t0 = 1.12e-3, v0 = 1 + Math.sin(2 * Math.PI * 1000 * t0), held = at(j.rows, t0 + 70e-6, 2);
  assert.ok(Math.abs(held - (v0 - 100 * 70e-6) * 1e4 / (1e4 + 1)) < 2e-3, `held ${held} V, input at the hold ${v0} V`);
  assert.ok(Math.abs(at(j.rows, t0 + 70e-6, 1) - held) > 0.1, 'the input moved on while the output held');
});

test('deadtime: outB falls at the input crossing, outA rises td later, the edges from the interpolated crossing, as the WASM engine', { skip: noWasm }, () => {
  const d = circ('dt', 1e-8, [
    PULSE('V1', 'IN', '0', { v1: 0, v2: 5, delay: 1e-6, rise: 1e-7, fall: 1e-7, width: 2e-6, period: 5e-6 }),
    ['U1', 'deadtime', ['IN', 'A', 'B', '0'], { td: 2e-7, vhi: 5 }],
    R('R1', 'A', '0', 1e4), R('R2', 'B', '0', 1e4),
  ]);
  const { j, w } = both(d, 12e-6, ['A', 'B']);
  assertClose(j.rows, w.rows, ['A', 'B'], 1e-6);
  // the input crosses vth + hyst / 2 = 2.55 V at 1 us + 0.51 x 100 ns; outB's 10 ns edge from there, outA's td = 200 ns later
  // (the half-level crossing of the 10 ns smoothstep read linearly between the accepted points: within 0.1 ns)
  const lvl = hiInto(1e4) / 2, tc = 1e-6 + 0.51e-7;
  assert.ok(Math.abs(falling(j.rows, lvl, 2)[0] - (tc + 5e-9)) < 1e-10, `outB falls ${falling(j.rows, lvl, 2)[0]}`);
  assert.ok(Math.abs(rising(j.rows, lvl, 1)[0] - (tc + 2e-7 + 5e-9)) < 1e-10, `outA rises ${rising(j.rows, lvl, 1)[0]}`);
  // and back: outA falls at the falling input's crossing of 2.45 V (3.1 us + 0.51 x 100 ns), outB rises td later
  const tf = 3.1e-6 + 0.51e-7;
  assert.ok(Math.abs(falling(j.rows, lvl, 1)[0] - (tf + 5e-9)) < 1e-10, `outA falls ${falling(j.rows, lvl, 1)[0]}`);
  assert.ok(Math.abs(rising(j.rows, lvl, 2)[0] - (tf + 2e-7 + 5e-9)) < 1e-10, `outB rises ${rising(j.rows, lvl, 2)[0]}`);
});

test('uvlo and softstart: the uvlo output tpd after von, the soft start ramping to vset over tss (half way at tss / 2), back over tdis, as the WASM engine', { skip: noWasm }, () => {
  const d = circ('ss', 1e-6, [
    PWL('V1', 'IN', '0', [[0, 0], [1e-3, 6], [4e-3, 6], [5e-3, 0]]),
    ['U1', 'uvlo', ['IN', 'OK', '0'], { von: 4.5, voff: 4, vhi: 5, tpd: 1e-6 }],
    ['U2', 'softstart', ['OK', 'SS', '0'], { vset: 3.3, tss: 1e-3, tdis: 1e-4, vhi: 5 }],
    R('R1', 'OK', '0', 1e5), R('R2', 'SS', '0', 1e5),
  ]);
  const { j, w } = both(d, 6e-3, ['OK', 'SS']);
  assertClose(j.rows, w.rows, ['OK', 'SS'], 1e-6);
  // V(IN) reaches von 4.5 V at 0.75 ms: OK starts tpd = 1 us later (10 ns edge)
  const k = hiInto(1e5) / 5, up = rising(j.rows, 2.5 * k, 1)[0];
  assert.ok(Math.abs(up - (0.75e-3 + 1e-6 + 5e-9)) < 2e-9, `OK rises at ${up}`);
  // the ramp starts when OK crosses the soft start's 2.55 V: half of vset tss / 2 later, vset after tss (rout 50 ohm into 100 k)
  const ts = rising(j.rows, 2.55, 1)[0];
  assert.ok(Math.abs(at(j.rows, ts + 0.5e-3, 2) - 1.65 * k) < 1e-5, `SS half way ${at(j.rows, ts + 0.5e-3, 2)} at ${ts + 0.5e-3}`);
  assert.ok(Math.abs(at(j.rows, 3.5e-3, 2) - 3.3 * k) < 1e-9, `SS at vset ${at(j.rows, 3.5e-3, 2)}`);
  // voff 4 V at 4.333 ms: OK falls, the output discharges over tdis = 100 us
  assert.ok(at(j.rows, 4.6e-3, 2) < 1e-6, `SS discharged ${at(j.rows, 4.6e-3, 2)}`);
});

test('ocp: a fault tdelay after V(cs) reaches vth, released after tretry when not latched, latched (and inverted) otherwise, as the WASM engine', { skip: noWasm }, () => {
  const d = circ('ocp', 1e-6, [
    PWL('V1', 'CS', '0', [[0, 0], [1e-3, 0.2], [2e-3, 0.2], [3e-3, 0]]),
    ['U1', 'ocp', ['CS', 'F1', '0'], { vth: 0.1, tdelay: 20e-6, latch: 0, tretry: 300e-6 }],
    ['U2', 'ocp', ['CS', 'F2', '0'], { vth: 0.15, tdelay: 5e-6, invert: 1 }],
    R('R1', 'F1', '0', 1e5), R('R2', 'F2', '0', 1e5),
  ]);
  const { j, w } = both(d, 3.5e-3, ['F1', 'F2']);
  assertClose(j.rows, w.rows, ['F1', 'F2'], 1e-6);
  const lvl = hiInto(1e5) / 2, up = rising(j.rows, lvl, 1);
  // CS reaches 0.1 V at 0.5 ms: fault at 0.52 ms; retried after 300 us while still over, the delay counted again
  assert.ok(Math.abs(up[0] - (0.52e-3 + 5e-9)) < 2e-9, `first fault ${up[0]}`);
  assert.ok(Math.abs(up[1] - (0.52e-3 + 300e-6 + 20e-6 + 5e-9)) < 2e-9, `second fault ${up[1]}`);
  // U2 latched (inverted: high until the fault at 0.75 ms + 5 us), stays low
  const dn = falling(j.rows, lvl, 2);
  assert.equal(dn.length, 1);
  assert.ok(Math.abs(dn[0] - (0.755e-3 + 5e-9)) < 2e-9, `U2 fault ${dn[0]}`);
});
