// A slider dragged while the live view runs (0.6.1): the engine reaches each value linearly over the run time since the
// drag's previous value (WasmEngine.rampParam -> Live::ramp_param) instead of jumping once per screen frame; the value
// at the end is exactly the one given; typed values still jump; the tolerance band repeats a ramp in its corners.
// Runs the real WASM engine in node (ui/src/engine/wasm/pkg). The ramp checks need a package built with rampParam
// (scripts/build-wasm.sh after 0.6.1); an older package must still set the value outright.
// Run: node --test ui/tests/slider-ramp.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
register('./ts-hooks.mjs', import.meta.url);
register('./tol-band-hooks.mjs', import.meta.url);
const bytes = readFileSync(new URL('../src/engine/wasm/pkg/bs_wasm_bg.wasm', import.meta.url));
globalThis.__bsWasm = async () => bytes;
const { loadWasmModule, WasmEngine } = await import('../src/engine/wasm.ts');
const mod = await loadWasmModule();
const { cornerEv } = await import('../src/state/bandPlan.ts');
const HAS_RAMP = typeof mod.Engine.prototype.rampParam === 'function';

const RC = { bsc: 1, name: 'ramp', parts: [
  { id: 'V1', type: 'vdc', pins: [[10, 10], [10, 14]], p: { v: 1 } },
  { id: 'R1', type: 'res', pins: [[10, 10], [16, 10]], p: { r: 1000 } },
  { id: 'C1', type: 'cap', pins: [[16, 10], [16, 14]], p: { c: 1e-7 } },
  { id: 'G1', type: 'gnd', pins: [[10, 14]] }], wires: [[16, 14, 10, 14]], labels: [], probes: [], sim: { dt: 1e-6 } };

/** The engine after 10 us of run, and V(in) (the source's node: the highest node voltage here). */
function started() {
  const e = new WasmEngine(mod);
  const ds = e.load(RC);
  assert.ok(!ds.some(d => d.severity === 'error'), JSON.stringify(ds));
  e.advance(1e-5, 1e4);
  return e;
}
const vin = e => Math.max(...e.frame().nodeV);
/** Advance in 1 us pieces (the circuit's max step) until `until`: [t, V(in)] after each. */
function walk(e, until) {
  const out = [];
  for (let k = 0; k < 10000 && e.frame().t < until; k++) { e.advance(1e-6, 1e4); out.push([e.frame().t, vin(e)]); }
  return out;
}

test('a typed value (setParam) is one jump', () => {
  const e = started();
  e.setParam('V1', 'v', 4);
  const rows = walk(e, e.frame().t + 3e-6);
  assert.equal(rows[0][1], 4);
});

test('rampParam on an engine build without it sets the value outright', () => {
  const e = started();
  const real = e['eng'];
  e['eng'] = new Proxy(real, { get: (o, k) => (k === 'rampParam' ? undefined : typeof o[k] === 'function' ? o[k].bind(o) : o[k]) });
  assert.equal(e.rampParam('V1', 'v', 4, 1e-4, 1e-3), null);
  e['eng'] = real;
  const rows = walk(e, e.frame().t + 3e-6);
  assert.equal(rows[0][1], 4);
});

test('a dragged value ramps over the run time and ends exactly on the value', { skip: !HAS_RAMP && 'WASM package without rampParam: rebuild it' }, () => {
  const e = started();
  const t0 = e.frame().t;
  assert.equal(e.rampParam('V1', 'v', 4, 1e-4, 1e-3), null);
  const rows = walk(e, t0 + 2.1e-4);
  let prev = 1, worst = 0;
  for (const [, x] of rows) { assert.ok(x >= prev - 1e-12 && x <= 4); worst = Math.max(worst, x - prev); prev = x; }
  // 3 V over 200 us (first span 100 us times the engine's lead of 2) at 1 us a step: about 15 mV a step, never the 3 V jump
  assert.ok(worst < 0.02, `largest step ${worst} V`);
  const mid = rows.find(r => r[0] >= t0 + 1e-4);
  assert.ok(Math.abs(mid[1] - 2.5) < 0.07, `half way: ${mid}`);
  assert.equal(rows[rows.length - 1][1], 4);
  // the document copy and the engine agree on the end value
  assert.equal(e['doc'].parts.find(p => p.id === 'V1').p.v, 4);
});

test('a bad end value is refused and nothing moves', { skip: !HAS_RAMP && 'WASM package without rampParam: rebuild it' }, () => {
  const e = started();
  const d = e.rampParam('R1', 'r', -5, 1e-4, 1e-3);
  assert.ok(d && d.code === 'E_PARAM', JSON.stringify(d));
  const before = vin(e);
  walk(e, e.frame().t + 5e-6);
  assert.equal(vin(e), before);
});

test('the tolerance band repeats a ramp in its corners (cornerEv keeps it)', () => {
  const parts = [{ id: 'R1', key: 'r', nominal: 1000, tol: 1, dist: 'uniform' }];
  const ev = cornerEv({ k: 'params', ops: [{ id: 'R1', key: 'r', value: 2000 }], ramp: [1e-4, 1e-3] }, parts, 1, d => d);
  assert.deepEqual(ev.ramp, [1e-4, 1e-3]);
  assert.equal(ev.ops.length, 1);
  const plain = cornerEv({ k: 'params', ops: [{ id: 'V1', key: 'v', value: 2 }] }, parts, 0, d => d);
  assert.equal(plain.ramp, undefined);
});
