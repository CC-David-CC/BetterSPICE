// rangeMinMax (ui/src/panels/analysis/decimate.ts) gives exactly the extremes a scan of every sample gives at its ragged
// ends, also now that the finer pyramid levels skip blocks there. Run: node --test ui/tests/decimate-exact.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rangeMinMax, pyramid } from '../src/panels/analysis/decimate.ts';

/** The function as it was (0.4.3): raw ends, the level-L blocks in between. */
function before(v, i0, i1) {
  let lo = Infinity, hi = -Infinity;
  const raw = (a, b) => { for (let i = a; i < b; i++) { const x = v[i]; if (x < lo && x !== -Infinity) lo = x; if (x > hi && x !== Infinity) hi = x; } };
  if (i1 - i0 < 64) { raw(i0, i1); return [lo, hi]; }
  const p = pyramid(v);
  let L = -1;
  for (let k = p.levels.length - 1; k >= 0; k--) if (p.levels[k].block * 4 <= i1 - i0) { L = k; break; }
  if (L < 0) { raw(i0, i1); return [lo, hi]; }
  const { block, min, max } = p.levels[L];
  const b0 = Math.ceil(i0 / block), b1 = Math.floor(i1 / block);
  raw(i0, b0 * block);
  for (let b = b0; b < b1; b++) { if (min[b] < lo) lo = min[b]; if (max[b] > hi) hi = max[b]; }
  raw(b1 * block, i1);
  return [lo, hi];
}
const same = (a, b) => Object.is(a[0], b[0]) && Object.is(a[1], b[1]);

test('the same extremes as before, bit for bit, on smooth, noisy and awkward data', () => {
  let s = 7;
  const rnd = () => { s = (s * 1103515245 + 12345) >>> 0; return s / 2 ** 32; };
  const n = 300000;
  const kinds = {
    smooth: i => 3.3 + Math.sin(i * 1e-4) * 1e-3 + i * 1e-12,
    noise: () => rnd() * 2 - 1,
    // values float32 rounds onto each other (12 V with µV ripple), so the stored min / max sit within an ulp
    ripple: i => 12 + 1e-6 * Math.sin(i * 0.01) + 1e-9 * rnd(),
    zeros: i => (i % 7 === 0 ? -0 : 0),
    gaps: i => (i % 1000 === 3 ? NaN : i % 777 === 5 ? -Infinity : i % 555 === 9 ? Infinity : Math.cos(i * 3e-3)),
    tiny: () => (rnd() - 0.5) * 1e-44,
  };
  for (const [name, f] of Object.entries(kinds)) {
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = f(i);
    for (let r = 0; r < 400; r++) {
      const a = Math.floor(rnd() * n), len = Math.floor(rnd() ** 2 * (n - a));
      const want = before(v, a, a + len), got = rangeMinMax(v, a, a + len);
      assert.ok(same(want, got), `${name} [${a}, ${a + len}): ${want} vs ${got}`);
    }
  }
});

test('values float32 cannot hold are scanned as they are', () => {
  const v = new Float64Array(5000).map((_, i) => Math.sin(i));
  v[10] = 1e39; v[4990] = -2e39;
  for (const [a, b] of [[0, 5000], [3, 4999], [9, 600], [4500, 5000]]) assert.deepEqual(rangeMinMax(v, a, b), before(v, a, b), `[${a}, ${b})`);
});
