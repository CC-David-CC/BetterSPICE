// Pixel-column envelopes of zoomed-out plots (ui/src/panels/analysis/decimate.ts). Run: node --test ui/tests/decimate.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { columnRange } from '../src/panels/analysis/decimate.ts';

test('a column covers only what the line through the samples covers in it', () => {
  const x = [0, 1, 2, 3, 4], v = [0, 10, 0, 10, 0];
  assert.deepEqual(columnRange(x, v, 0.5, 1.5), [5, 10]);   // edges at 5, the peak sample at 1 inside
  assert.deepEqual(columnRange(x, v, 1.25, 1.75), [2.5, 7.5]); // no sample inside: just the line's slope
  assert.deepEqual(columnRange(x, v, -2, -1), [NaN, NaN]);   // before the data
});

test('a sparse column next to a far, large sample does not borrow it (the spectrum DC-bin spike)', () => {
  // DC bin at +8 dBV, then a flat -60 dBV floor from 10 Hz up: the column around 10 Hz must stay at -60
  const f = [0, 10, 11, 12, 13], db = [8, -60, -60, -60, -60];
  assert.deepEqual(columnRange(f, db, 10, 10.5), [-60, -60]);
});

test('neighbouring columns meet, so the trace stays connected without stretching', () => {
  const x = Array.from({ length: 1000 }, (_, i) => i), v = x.map(i => Math.sin(i / 7));
  for (let c = 0; c < 99; c++) {
    const [lo1, hi1] = columnRange(x, v, c * 10, c * 10 + 10), [lo2, hi2] = columnRange(x, v, c * 10 + 10, c * 10 + 20);
    assert.ok(lo1 <= hi2 + 1e-12 && lo2 <= hi1 + 1e-12, `columns ${c} and ${c + 1} overlap`);
  }
});

test('non-finite samples are skipped', () => {
  // a dead AC node (-Infinity dB) around x = 1: nothing drawable in that column
  assert.deepEqual(columnRange([0, 1, 2], [1, -Infinity, 3], 0.9, 1.1), [NaN, NaN]);
  const [lo, hi] = columnRange([0, 1, 2, 3], [1, NaN, 3, 4], 1.5, 3);
  assert.ok(isFinite(lo) && isFinite(hi) && lo >= 3 && hi <= 4);
});
