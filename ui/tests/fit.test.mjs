// Vertical fit to the visible time window (ui/src/panels/analysis/fit.ts), shared by the Analysis plot and the paused scope.
// Run: node --test ui/tests/fit.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { fitRange, visibleIdx } = await import('../src/panels/analysis/fit.ts');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

const x = Array.from({ length: 101 }, (_, i) => i / 100);          // 0 .. 1 s
const v = x.map(t => (t < 0.5 ? 1 : 5));                           // 1 V then 5 V
const i = x.map(t => 0.01 * t);

test('the whole record fits its extremes with 8 % either side', () => {
  const [lo, hi] = fitRange([{ values: v }], x, null);
  near(lo, 1 - 0.32); near(hi, 5 + 0.32);
});

test('a window that holds only the low part fits the low part (flat: 10 % of its value)', () => {
  const [lo, hi] = fitRange([{ values: v }], x, [0.1, 0.3]);
  near(lo, 0.9); near(hi, 1.1);
});

test('a window across the step fits both levels, and a window on the high part fits 5 V', () => {
  const [lo, hi] = fitRange([{ values: v }], x, [0.4, 0.6]);
  near(lo, 1 - 0.32); near(hi, 5 + 0.32);
  const [a, b] = fitRange([{ values: v }], x, [0.7, 0.9]);
  near(a, 4.5); near(b, 5.5);
});

test('several traces: the range covers all of them in the window', () => {
  const [lo, hi] = fitRange([{ values: v }, { values: v.map(q => q * 2) }], x, [0.7, 0.9]);
  // 5 V and 10 V: extremes 5 .. 10, pad 0.4
  near(lo, 4.6); near(hi, 10.4);
});

test('nothing finite gives [-1, 1], zero flat gives +-1, one sample either side of the window is included', () => {
  assert.deepEqual(fitRange([{ values: [NaN, NaN] }], [0, 1], null), [-1, 1]);
  assert.deepEqual(fitRange([{ values: [0, 0, 0] }], [0, 1, 2], null), [-1, 1]);
  // window [0.505, 0.515] lies between samples 0.50 (1 V... 5 V at 0.5) : the line enters from the sample before
  const [i0, i1] = visibleIdx(x, [0.505, 0.515]);
  assert.ok(i0 <= 50 && i1 >= 52);
});
