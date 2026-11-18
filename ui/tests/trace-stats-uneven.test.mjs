// ENG-10: the mean of a fast logic signal in the scope's statistics is time-weighted, so it does not depend on how the
// engine spaced its steps. Live recordings and Simulate rows are spaced differently (crowded at the edges, one with
// twice the rows); a plain sample mean differed 8 to 24 % between them, the time-weighted mean agrees.
// Run: node --test ui/tests/trace-stats-uneven.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { traceStats } = await import('../src/panels/scope/trace-stats.ts');

// a 5 V clock, 40 % high, period 1 ms, edges 1 ns wide; rows: sparse on the flats, dense at the edges
function rows(flatStep, edgeRows) {
  const x = [], v = []; const P = 1e-3, hi = 0.4e-3, tr = 1e-9;
  const push = (t, y) => { x.push(t); v.push(y); };
  for (let c = 0; c < 20; c++) {
    const t0 = c * P;
    push(t0, 0);
    for (let k = 1; k <= edgeRows; k++) push(t0 + tr * k / edgeRows, 5 * k / edgeRows);
    for (let t = t0 + flatStep; t < t0 + hi; t += flatStep) push(t, 5);
    push(t0 + hi, 5);
    for (let k = 1; k <= edgeRows; k++) push(t0 + hi + tr * k / edgeRows, 5 * (1 - k / edgeRows));
    for (let t = t0 + hi + flatStep; t < t0 + P - 1e-7; t += flatStep) push(t, 0);
  }
  return [x, v];
}

test('time-weighted mean of a logic clock is the same for different step spacing', () => {
  const [xa, va] = rows(97e-6, 3), [xb, vb] = rows(31e-6, 8);
  const a = traceStats(xa, va), b = traceStats(xb, vb);
  assert.ok(Math.abs(a.avg - 2.0) < 0.02, `coarse avg ${a.avg}`);   // 40 % of 5 V
  assert.ok(Math.abs(b.avg - 2.0) < 0.02, `fine avg ${b.avg}`);
  assert.ok(Math.abs(a.avg - b.avg) < 0.02);
  // the plain mean over the same rows is what used to differ
  const plain = v => v.reduce((s, y) => s + y, 0) / v.length;
  assert.ok(Math.abs(plain(va) - plain(vb)) > 0.05, 'the test rows must show the sampling effect on a plain mean');
  assert.equal(a.min, 0); assert.equal(a.max, 5);
});
