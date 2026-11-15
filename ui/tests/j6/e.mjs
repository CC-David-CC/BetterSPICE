// J6 group E: the node tests of this group's ports (see ../js-fallback-j6.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JsEngine, wasm, noWasm, P, doc, example, jsRun, wasmRun, at, worstAt, assertClose, rising, falling, since, withSet, VT } from './harness.mjs';

/** A circuit from nets by name: each part [id, type, [net per pin], p, extra]; every pin gets a point of its own and a label
 *  with its net's name joins them ('0' is ground: a gnd part on each such point) */
function circ(name, dt, list, sim = {}) {
  const parts = [], labels = [];
  let x = 0;
  for (const [id, type, nets, p = {}, extra = {}] of list) {
    const pins = nets.map((_, k) => [x, 3 * k]);
    parts.push(P(id, type, pins, p, extra));
    nets.forEach((nn, k) => { if (nn === '0') parts.push(P(`G_${id}_${k}`, 'gnd', [pins[k]])); else labels.push([nn, pins[k]]); });
    x += 7;
  }
  return doc(name, dt, parts, [], labels, sim);
}

test('loadsw loadsw: ON at 0.5 ms ramps VOUT over t_rise to 5 V x 10 / 10.03, as the WASM engine', { skip: noWasm }, () => {
  const d = circ('lsw', 1e-6, [
    ['V1', 'vdc', ['IN', '0'], { v: 5 }],
    ['V2', 'vpulse', ['ON', '0'], { v1: 0, v2: 3.3, delay: 0.5e-3, rise: 1e-6, fall: 1e-6, width: 1, period: 2 }],
    ['U1', 'loadsw', ['IN', 'OUT', 'ON', '0'], { ron: 0.03, t_rise: 1e-3 }, { variant: 'loadsw' }],
    ['RL', 'res', ['OUT', '0'], { r: 10 }], ['CL', 'cap', ['OUT', '0'], { c: 10e-6 }],
  ]);
  const j = jsRun(d, 3e-3, ['OUT'], [['U1', 0]]), w = wasmRun(d, 3e-3, ['OUT'], [['U1', 0]]);
  assertClose(j.rows, w.rows, ['OUT', 'I(U1.VIN)'], [1e-6, 1e-6]);
  // the on switch: gon (5 - v) less smax's offset 0.5 w0 (w0 = 1e-4 A) equals v / 10
  const gon = 1 / 0.03, vf = (gon * 5 - 0.5e-4) / (gon + 0.1);
  assert.ok(Math.abs(at(j.rows, 2.9e-3) - vf) < 1e-6, `VOUT ${at(j.rows, 2.9e-3)} V, closed form ${vf} V`);
  assert.ok(at(j.rows, 0.45e-3) < 1e-3, `off before ON: ${at(j.rows, 0.45e-3)} V`);
  // halfway through the ramp the output follows s V(IN) with s = 0.5 (smoothstep at its middle), less the load's lag
  const mid = at(j.rows, 0.5e-3 + 1e-6 * 0.5 + 0.5e-3);
  assert.ok(mid > 2.2 && mid < 2.6, `mid-ramp ${mid} V`);
  assert.deepEqual(j.frame.extra.U1, w.frame.extra.U1);
});

test('loadsw efuse: 12 V into 1 ohm limited to k_ilim / R(ILIM) = 2 A, tripped after t_flt, as the WASM engine', { skip: noWasm }, () => {
  const d = circ('efuse', 5e-6, [
    ['V1', 'vdc', ['IN', '0'], { v: 12 }], ['V2', 'vdc', ['EN', '0'], { v: 5 }],
    ['U1', 'loadsw', ['IN', 'OUT', 'EN', 'IL', '0'], { ron: 0.03, k_ilim: 1e5, t_flt: 1e-3, t_rise: 2e-4 }, { variant: 'efuse' }],
    ['RI', 'res', ['IL', '0'], { r: 50e3 }], ['RL', 'res', ['OUT', '0'], { r: 1 }],
  ]);
  const j = jsRun(d, 3e-3, ['OUT'], [['U1', 1]]), w = wasmRun(d, 3e-3, ['OUT'], [['U1', 1]]);
  assertClose(j.rows, w.rows, ['OUT', 'I(U1.VOUT)'], [1e-5, 1e-5]);
  // R(ILIM) = 50 k: the pin sits at 1 V x 50k / 51k, the limit k_ilim (1 - V) / (1k V) = 1e5 / 50k = 2 A
  const lim = 1e5 * (1 - 50 / 51) / (1e3 * 50 / 51);
  assert.ok(Math.abs(at(j.rows, 0.6e-3) - lim) < 2e-3 * lim, `limited output ${at(j.rows, 0.6e-3)} V into 1 ohm, closed form ${lim} A`);
  assert.ok(at(j.rows, 2.9e-3) < 1e-3, `tripped: ${at(j.rows, 2.9e-3)} V`);
  assert.equal(j.frame.extra.U1.fault, 1);
  assert.deepEqual(j.frame.extra.U1, w.frame.extra.U1);
});

test('loadsw ideal_diode: two supplies ORed, the higher one carries the load, no reverse current, as the WASM engine', { skip: noWasm }, () => {
  const d = circ('oring', 1e-6, [
    ['V1', 'vsin', ['A', '0'], { amp: 1, offset: 12, freq: 1000 }], ['V2', 'vdc', ['B', '0'], { v: 12.2 }], ['VC', 'vdc', ['CE', '0'], { v: 5 }],
    ['U1', 'loadsw', ['A', 'OUT', 'CE', '0'], {}, { variant: 'ideal_diode' }],
    ['U2', 'loadsw', ['B', 'OUT', 'CE', '0'], {}, { variant: 'ideal_diode' }],
    ['RL', 'res', ['OUT', '0'], { r: 12 }],
  ]);
  const j = jsRun(d, 2e-3, ['OUT'], [['U1', 0], ['U2', 0]]), w = wasmRun(d, 2e-3, ['OUT'], [['U1', 0], ['U2', 0]]);
  // the operating point: both within the Newton tolerance of the steep forward sigmoid (WASM's own point is 98 uV from the
  // one its first step settles on, the JS point is that one); every step after it within 1 uV
  assert.ok(Math.abs(j.rows[0][1] - w.rows[0][1]) < 1e-3 * 12, `DC ${j.rows[0][1]} V against ${w.rows[0][1]} V`);
  assertClose(j.rows.slice(1), w.rows.slice(1), ['OUT', 'I(U1)', 'I(U2)'], [1e-6, 1e-6, 1e-6]);
  // at the crest of A (13 V) U1 carries the load, U2 is reverse biased (a 1 nS leak only)
  const i2 = at(j.rows, 0.25e-3, 3);
  assert.ok(Math.abs(i2) < 1e-6, `U2 at A's crest ${i2} A`);
});
