// Column bands for many traces (ui/src/panels/analysis/waveDraw.ts) against the one-column-at-a-time columnRange.
// Run: node --test ui/tests/wave-draw.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { columnRange, lowerBound } = await import('../src/panels/analysis/decimate.ts');
const { edgeIndex, bands } = await import('../src/panels/analysis/waveDraw.ts');

function rng(seed) { let s = seed; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }

test('edge indices match a binary search', () => {
  const r = rng(1), x = Float64Array.from({ length: 5000 }, (_, i) => i + r() * 0.5);
  const xe = Float64Array.from({ length: 800 }, (_, i) => -50 + i * 7.3);
  const idx = edgeIndex(x, xe);
  for (let e = 0; e < xe.length; e++) assert.equal(idx[e], lowerBound(x, xe[e]));
});

for (const [name, n] of [['sparse', 300], ['dense', 40000]]) {
  test(`bands equal columnRange (${name})`, () => {
    const r = rng(n), x = Float64Array.from({ length: n }, (_, i) => i / n * 0.3);
    const v = Float32Array.from({ length: n }, (_, i) => Math.sin(i / 37) * 3 + (r() - 0.5) + (i % 997 === 0 ? 20 : 0));
    v[5] = NaN; v[n - 9] = Infinity;
    const W = 500, xe = Float64Array.from({ length: W + 1 }, (_, i) => -0.02 + (i / W) * 0.36);
    const idx = edgeIndex(x, xe), lo = new Float64Array(W), hi = new Float64Array(W), edge = new Float64Array(W + 1);
    bands(x, v, xe, idx, lo, hi, edge);
    for (let c = 0; c < W; c++) {
      const [l, h] = columnRange(x, v, xe[c], xe[c + 1]);
      if (Number.isNaN(l)) assert.ok(lo[c] > hi[c], `column ${c} should be empty`);
      else { assert.ok(Math.abs(lo[c] - l) < 1e-9 && Math.abs(hi[c] - h) < 1e-9, `column ${c}: ${lo[c]} ${hi[c]} vs ${l} ${h}`); }
    }
  });
}

import { parseDrop } from '../src/panels/analysis/waveLink.ts';
test('a drop is one name or a JSON list of names', () => {
  assert.deepEqual(parseDrop('V(out)'), ['V(out)']);
  assert.deepEqual(parseDrop('["V(a)","I(R1)"]'), ['V(a)', 'I(R1)']);
  assert.deepEqual(parseDrop(''), []);
});
