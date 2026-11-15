// Axis ticks are the same on every platform (0.8.0 FX3). In node 22 (V8 12.4, the Linux test lane) Math.pow(10, -5) is
// 0.000009999999999999999, in node 24 (V8 13.6, Windows) 0.00001: niceTicks ticked a 200 µs axis every 50 µs on Linux and
// every 25 µs on Windows, and the log axis of Compare curves started at 9.999999999999999e-6. Here Math.pow and Math.log10
// are made one ulp off (as such an engine is) and every tick and label must stay what an exact engine gives.
// Run: node --test ui/tests/axis-platform.test.mjs
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { test } = await import('node:test');
const assert = (await import('node:assert/strict')).default;
const { niceTicks, logTicks } = await import('../src/panels/analysis/decimate.ts');
const { tickLabels } = await import('../src/panels/analysis/axisLabels.ts');
const { pow10, decade } = await import('../src/panels/analysis/decimate.ts');
const cc = await import('../src/panels/model/compareCurves.ts');

const f64 = new Float64Array(1), u64 = new BigUint64Array(f64.buffer);
const ulp = (x, d) => { if (x === 0 || !isFinite(x)) return x; f64[0] = x; u64[0] += BigInt(d); return f64[0]; };

const AXES = [[0, 2e-4, 8, 's'], [-3.0105, -3.0101, 6, 'dB'], [-1e-6, 1e-6, 8, 'A'], [-0.0012, 0.0011, 8, 'V'], [15.0498, 15.0586, 12, 'V'],
  [0, 5, 8, 'V'], [-12, 12, 8, 'V'], [1e3, 1e6, 8, 'Hz'], [-180, 180, 8, '°'], [-60, 6, 8, 'dB'], [15.057986373901366, 15.057998542785645, 12, 'V'],
  [8.659338807204062e-5, 8.659343084981485e-5, 8, 's'], [0, 1e-9, 5, 's'], [0, 3e-7, 6, 's'], [-45.00012, -45.00002, 6, '°'], [1e6, 1e6 + 0.003, 6, 'Hz']];
const LOGS = [[1e-5, 1], [2e-5, 0.3], [1e-12, 1e-3], [10, 1e9]];
const all = () => ({
  ticks: AXES.map(([lo, hi, n, u]) => { const t = niceTicks(lo, hi, n), r = tickLabels(t, u); return { t, labels: r.labels, base: r.base, baseValue: r.baseValue }; }),
  logs: LOGS.map(([lo, hi]) => logTicks(lo, hi)),
  cc: LOGS.map(r => { const a = cc.axisRange(r, true); return [a, cc.ticks(a, true)]; }).concat([[cc.axisRange([0.42, 1.07], false), cc.ticks([0, 1.2], false)]]),
});

function withSkewedMath(dPow, dLog, fn) {
  const pow = Math.pow, log10 = Math.log10;
  // only the results an engine may round differently: negative and fractional powers of ten, logs that land on an integer
  Math.pow = (b, e) => (b === 10 && e < 0 ? ulp(pow(b, e), dPow) : pow(b, e));
  Math.log10 = x => { const l = log10(x); return Number.isInteger(l) ? ulp(l, dLog) : l; };
  try { return fn(); } finally { Math.pow = pow; Math.log10 = log10; }
}

test('pow10 and decade are exact: 10^e is the nearest double, decade tells 10^e from the double just below it', () => {
  for (let e = -320; e <= 308; e++) {
    assert.equal(pow10(e), Number(`1e${e}`));
    if (e > -300) { assert.equal(decade(pow10(e)), e, `decade(1e${e})`); assert.equal(decade(ulp(pow10(e), -1)), e - 1, `decade below 1e${e}`); }
  }
  assert.ok(Number.isNaN(decade(0)) && Number.isNaN(decade(-1)) && Number.isNaN(decade(NaN)));
});

test('ticks and labels do not move when Math.pow and Math.log10 are an ulp off (node 22 on Linux against node 24)', () => {
  const ref = all();
  assert.deepEqual(ref.ticks[0].labels.map(s => s.replace(/[⁠]/g, '').replace(/[   ]/g, ' ')), ['0 s', '25 µs', '50 µs', '75 µs', '100 µs', '125 µs', '150 µs', '175 µs', '200 µs']);
  assert.deepEqual(ref.cc[0][1], [1e-5, 1e-4, 1e-3, 1e-2, 1e-1, 1]);
  for (const [dp, dl] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1]]) {
    assert.deepEqual(withSkewedMath(dp, dl, all), ref, `pow ${dp} ulp, log10 ${dl} ulp`);
  }
});
