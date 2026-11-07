// Pixel-column envelopes of zoomed-out plots (ui/src/panels/analysis/decimate.ts). Run: node --test ui/tests/decimate.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { columnRange, timeColumns } from '../src/panels/analysis/decimate.ts';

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

test('timeColumns: a scroll moves the columns by whole pixels and a moment stays in its column', () => {
  const W = 3e-3, plotW = 730, step = W / plotW;
  for (const off of [4.7e-3, 4.7e-3 + 0.3 * step, 4.7e-3 + 2.6 * step, 1.234567]) {
    const c = timeColumns(-W, 0, off, plotW);
    assert.equal(c.width, 1);
    assert.ok(Math.abs(c.step - step) < 1e-18);
    assert.ok(Number.isInteger(c.origin) && c.origin >= -1 && c.origin <= 0, `origin ${c.origin}`);
    // the columns reach across the plot, and each starts on the time grid
    assert.ok(c.origin + c.count * c.width >= plotW);
    assert.ok(Math.abs((c.first * c.step - off + W) / c.step) <= 1);
  }
  // the same absolute time lands on the same column number whatever the scroll
  const a = timeColumns(-W, 0, 4.7e-3, plotW), b = timeColumns(-W, 0, 4.7e-3 + 2 * step, plotW);
  assert.equal(b.first - a.first, 2);
});

test('timeColumns: while the span changes the step stays on a power of two and covers the plot', () => {
  const a = timeColumns(-1.0e-3, 0, 1.0e-3, 730, true), b = timeColumns(-1.05e-3, 0, 1.05e-3, 730, true);
  assert.equal(a.step, b.step);
  assert.ok(a.width >= 1 && a.width < 2);
  assert.ok(a.origin <= 0 && a.origin + a.count * a.width >= 730);
});
