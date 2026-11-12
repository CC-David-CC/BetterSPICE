// The live frame damage check (ui/src/editor/damage.ts) and the GPU dot pieces (ui/src/editor/dotsgl.ts).
// Run: node --test ui/tests/damage.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { FrameDamage } = await import('../src/editor/damage.ts');
const { buildDotSegs, fillDyn } = await import('../src/editor/dotsgl.ts');

const frame = (nodeV, wireI, pinI, extra) => ({ t: 0, nodeV: Float64Array.from(nodeV), wireI: Float64Array.from(wireI), pinI: pinI.map(p => Float64Array.from(p)), netOfPoint: new Map(), extra, seq: 1 });

test('a frame equal to the drawn one is not a change, a visible move is', () => {
  const d = new FrameDamage(), f = frame([5, 0.001], [1e-3], [[1e-3, -1e-3]]);
  assert.equal(d.changed(f), true, 'nothing drawn yet');
  d.capture(f);
  assert.equal(d.changed(frame([5, 0.001], [1e-3], [[1e-3, -1e-3]])), false);
  assert.equal(d.changed(frame([5 * (1 + 1e-5), 0.001], [1e-3], [[1e-3, -1e-3]])), false, 'far below one colour step');
  assert.equal(d.changed(frame([5 * (1 + 1e-3), 0.001], [1e-3], [[1e-3, -1e-3]])), true, 'a voltage moved by 0.1 %');
  assert.equal(d.changed(frame([5, 0.001], [1.01e-3], [[1e-3, -1e-3]])), true, 'a wire current moved by 1 %');
  assert.equal(d.changed(frame([5, 0.001], [1e-3], [[1e-3, -1.01e-3]])), true, 'a pin current moved by 1 %');
  assert.equal(d.changed(frame([5, 0.001], [1e-3], [[1e-3, -1e-3]], { U1: { vdd: 3.3 } })), true, 'an extra readout appeared');
});

test('the reference is the frame drawn, so a slow drift is drawn once it adds up', () => {
  const d = new FrameDamage();
  d.capture(frame([1], [0], [[0]]));
  let v = 1, drawnAt = -1;
  for (let i = 1; i <= 1000 && drawnAt < 0; i++) { v *= 1 + 1e-5; if (d.changed(frame([v], [0], [[0]]))) drawnAt = i; }
  assert.ok(drawnAt > 1 && drawnAt < 100, 'drawn after ' + drawnAt + ' steps of 1e-5');
});

test('NaN to NaN is no change, a value that became NaN is', () => {
  const d = new FrameDamage();
  d.capture(frame([NaN, 1], [0], []));
  assert.equal(d.changed(frame([NaN, 1], [0], [])), false);
  assert.equal(d.changed(frame([0, 1], [0], [])), true);
});

test('dot pieces: wire, lead polyline ownership at the joint, body gap', () => {
  const doc = { wires: [[0, 0, 5, 0], [3, 3, 3, 3]] };
  const dp = { pin: 1, pts: [0, 0, 40, 0, 40, 30], len: 70, skip: [30, 50], pos: 3 };
  const geo = { parts: [{ idx: 7, dots: [dp] }] };
  const s = buildDotSegs(doc, geo, 100);
  assert.equal(s.n, 3, 'the zero-length wire has no dots; the lead has two pieces');
  const row = i => Array.from(s.data.slice(i * 9, i * 9 + 9));
  assert.deepEqual(row(0).slice(0, 4), [0, 0, 500, 0]);
  const a = row(1), b = row(2);
  assert.ok(a[5] > 40 && b[4] > 40 && Math.abs(a[5] - b[4]) < 1e-3, 'one joint value shared: never both, never neither');
  assert.equal(b[5], 70, 'the last piece owns up to the path length');
  assert.deepEqual([a[6], a[7]], [30, 50]);
  assert.equal(b[8], 40, 's0 of the second piece is the length of the first');
  const f = { wireI: [1e-3, 5], pinI: [[], [], [], [], [], [], [], [0, 2e-3]] };
  const dyn = new Float32Array(6), bins = new Float32Array(3);
  const any = fillDyn(s, f, new Float64Array([30, 0]), dyn, bins, true);
  assert.equal(any, true);
  assert.ok(bins[0] >= 0 && bins[1] >= 0 && bins[2] >= 0);
  assert.equal(dyn[0], 2, 'phase = position mod spacing (30 mod 28)');
  assert.equal(dyn[2], 3);
  const none = fillDyn(s, { wireI: [0, 0], pinI: [] }, new Float64Array(2), dyn, bins, true);
  assert.equal(none, false);
});
