// The readouts' frame out of a finished transient run (ui/src/panels/analysis/tranFrame.ts). Run: node --test ui/tests/tran-frame.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { frameAt } = await import('../src/panels/analysis/tranFrame.ts');

// run: 0 .. 10 ms; net 1 charges 0 -> 5 V linearly, a 1k resistor between net 1 and ground
const x = Array.from({ length: 11 }, (_, i) => i * 1e-3);
const v1 = x.map(t => t * 500);
const i1 = x.map(t => (t * 500) / 1000);
const netOf = new Map([['0,0', 0], ['10,0', 1], ['20,0', 2]]);
const base = { nNets: 3, hasGround: true, netOf, pins: [1, 2, 2], silent: [true, false, false] };

test('values are the run interpolated at the playhead; ground reads 0', () => {
  const src = { ...base, voltage: n => (n === 1 ? v1 : null), current: k => (k === 1 ? i1 : null) };
  const { frame } = frameAt(src, x, 2.5e-3);
  assert.equal(frame.t, 2.5e-3);
  assert.equal(frame.nodeV[0], 0);
  assert.ok(Math.abs(frame.nodeV[1] - 1.25) < 1e-12);
  assert.ok(Math.abs(frame.pinI[1][0] - 1.25e-3) < 1e-15);
  assert.ok(Math.abs(frame.pinI[1][1] + 1.25e-3) < 1e-15, 'the current leaves by the other pin');
  assert.equal(frame.netOfPoint, netOf);
});

test('what the run did not save is NaN, never a value', () => {
  const src = { ...base, voltage: n => (n === 1 ? v1 : null), current: k => (k === 1 ? i1 : null) };
  const out = frameAt(src, x, 5e-3);
  assert.ok(Number.isNaN(out.frame.nodeV[2]), 'net 2 was not saved');
  assert.ok(Number.isNaN(out.frame.pinI[2][0]) && Number.isNaN(out.frame.pinI[2][1]), 'part 2 has no current in the run');
  assert.deepEqual([out.nets, out.netsSaved, out.parts, out.partsSaved], [2, 1, 2, 1]);
});

test('the ground symbol is not counted as a part the run lacks; a saved column of NaN is not counted as saved', () => {
  const src = { ...base, voltage: n => (n === 1 ? v1 : n === 2 ? x.map(() => NaN) : null), current: k => (k === 1 ? i1 : k === 2 ? i1 : null) };
  const out = frameAt(src, x, 5e-3);
  assert.equal(out.parts, 2);
  assert.equal(out.partsSaved, 2);
  assert.equal(out.netsSaved, 1);
  assert.deepEqual(Array.from(out.frame.pinI[0]), [0]);
});

test('before the first sample and after the last it holds the ends of the run', () => {
  const src = { ...base, voltage: n => (n === 1 ? v1 : null), current: () => null };
  assert.equal(frameAt(src, x, -1).frame.nodeV[1], 0);
  assert.equal(frameAt(src, x, 1).frame.nodeV[1], 5);
});

test('a column of the every-signal copy is read on its own time axis', () => {
  // net 2 kept at 3 points (0, 5, 10 ms) while the probe of net 1 has 11
  const x2 = [0, 5e-3, 10e-3], v2 = [0, 2, 4];
  const src = { ...base, voltage: n => (n === 1 ? v1 : n === 2 ? v2 : null), current: () => null, xOf: c => (c === v2 ? x2 : undefined) };
  const { frame } = frameAt(src, x, 2.5e-3);
  assert.ok(Math.abs(frame.nodeV[1] - 1.25) < 1e-12);
  assert.ok(Math.abs(frame.nodeV[2] - 1) < 1e-12, `net 2 read ${frame.nodeV[2]}`);
});
