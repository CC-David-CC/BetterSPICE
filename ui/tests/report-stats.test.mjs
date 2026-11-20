// The report's waveform statistics: mean and RMS are time-weighted (uneven engine steps), as the Analysis view's are.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { waveStats } = await import('../src/panels/report/wave-stats.ts');

// a 30 % duty 0 / 10 V square at 1 kHz, 1 us steps on the edges and 100 us steps elsewhere (what an adaptive engine writes)
function square() {
  const t = [], v = [];
  const push = (tt, y) => { t.push(tt); v.push(y); };
  for (let k = 0; k < 20; k++) {
    const t0 = k * 1e-3;
    push(t0, 0); push(t0 + 1e-6, 10);            // rise
    for (let u = 100e-6; u < 300e-6; u += 100e-6) push(t0 + u, 10);
    push(t0 + 299e-6, 10); push(t0 + 300e-6, 10); push(t0 + 301e-6, 0);   // fall at 0.3 ms
    for (let u = 400e-6; u < 1e-3; u += 100e-6) push(t0 + u, 0);
  }
  return { t, v };
}
test('mean and RMS of an unevenly sampled square follow time, not the number of samples', () => {
  const { t, v } = square();
  const s = waveStats(t, v);
  assert.ok(Math.abs(s.mean - 3.0) < 0.05, `mean ${s.mean}`);
  assert.ok(Math.abs(s.rms - Math.sqrt(0.3) * 10) < 0.1, `rms ${s.rms}`);
  assert.ok(Math.abs(s.freq - 1000) < 5, `freq ${s.freq}`);
  assert.equal(s.min, 0); assert.equal(s.max, 10);
});
test('a flat trace and a single point do not throw', () => {
  const s = waveStats([0, 1, 2], [5, 5, 5]); assert.equal(s.mean, 5); assert.equal(s.pp, 0);
  const one = waveStats([0], [3]); assert.equal(one.mean, 3);
});

test('BUG-HN1-2: ripple is the last 20 % of the run in time, rise is interpolated between samples', () => {
  // RC exp decay, samples crowded at the start (t = 20 ms * (k/N)^3): the last 20 % of the count is not the last 20 % of time
  const N = 2000, T = 20e-3, tau = 1e-3, t = [], v = [];
  for (let k = 0; k <= N; k++) { const tt = T * (k / N) ** 3; t.push(tt); v.push(5 * Math.exp(-tt / tau)); }
  const s = waveStats(t, v);
  const want = 5 * Math.exp(-16e-3 / tau) - 5 * Math.exp(-20e-3 / tau);
  assert.ok(Math.abs(s.ripple - want) < 2e-3 * 5, `ripple ${s.ripple} want ${want}`);
  // 0 to 5 V ramp of 1 us on a 10 us grid: 10-90 % = 800 ns
  const r = waveStats([0, 10e-6, 20e-6, 21e-6, 30e-6], [0, 0, 0, 5, 5]);
  assert.ok(Math.abs(r.rise - 0.8e-6) < 1e-9, `rise ${r.rise}`);
  const r2 = waveStats([0, 10e-6, 20e-6], [0, 0, 5]);
  assert.ok(Math.abs(r2.rise - 8e-6) < 1e-9, `rise2 ${r2.rise}`);
});
