// The scope's recording: reads at any zoom cost a screenful, zooming never loses detail, memory stays bounded.
// Run: node --test ui/tests/trace-record.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TraceRecord } from '../src/state/trace-record.ts';

const DT = 1e-6;
const sine = (t, f = 1e3) => Math.sin(2 * Math.PI * f * t);
function run(rec, rows, f = sine, from = 0) {
  const v = new Float64Array(2);
  for (let i = from; i < from + rows; i++) { const t = i * DT; v[0] = f(t); v[1] = -v[0]; rec.push(t, v); }
  return rec;
}
const all = (a = -Infinity, b = Infinity, budget = 4096) => [{ a, b, budget }];
const increasing = x => { for (let i = 1; i < x.length; i++) if (!(x[i] > x[i - 1])) return false; return true; };
function extent(v) { let lo = Infinity, hi = -Infinity; for (const y of v) { if (y < lo) lo = y; if (y > hi) hi = y; } return [lo, hi]; }

test('a newer read leaves the read a plot is about to draw intact (the trace jumped left and right)', () => {
  const rec = run(new TraceRecord(2), 3000);
  const first = rec.view(all(), rec.newest);
  const x = Array.from(first.x), v = Array.from(first.v[0]);
  // the app reads again before the plot has drawn the first read
  run(rec, 500, sine, 3000);
  rec.view(all(), rec.newest);
  rec.view(all(), rec.newest);
  assert.deepEqual(Array.from(first.x), x);
  assert.deepEqual(Array.from(first.v[0]), v);
});

test('fewer rows than the budget come back exactly as recorded', () => {
  const rec = run(new TraceRecord(2), 3000);
  const w = rec.view(all(), rec.newest);
  assert.equal(w.n, 3000);
  assert.equal(w.x[2999], 0);
  for (const i of [0, 1, 1500, 2999]) assert.ok(Math.abs(w.v[0][i] - sine(i * DT)) < 1e-6, String(i));
});

test('a read of millions of rows stays a screenful, in order, ending at the newest row', () => {
  const rec = run(new TraceRecord(2), 3_000_000);
  const w = rec.view(all(), rec.newest);
  assert.ok(w.n <= 2 * 4096 + 64, `${w.n} points`);
  assert.ok(w.n > 2000, `${w.n} points`);
  assert.ok(increasing(w.x));
  assert.equal(w.x[w.n - 1], 0);
  assert.ok(Math.abs(w.x[0] + 2999999 * DT) < 1e-9, `starts at ${w.x[0]}`);
});

test('zooming out then in again gives the same rows: reading never changes the recording', () => {
  const rec = run(new TraceRecord(2), 1_000_000), end = rec.newest;
  const zoomed = () => rec.view(all(end - 0.002, end - 0.001), end, true);
  const before = zoomed();
  assert.equal(before.n, 1001, 'every row in a 1 ms window, with one before it');
  rec.view(all(), end);
  rec.view(all(end - 0.5, end - 0.4, 64), end);
  const after = zoomed();
  assert.deepEqual([...after.x], [...before.x]);
  assert.deepEqual([...after.v[0]], [...before.v[0]]);
});

test('a one-row spike shows at every zoom out', () => {
  const at = 777_777;
  const rec = run(new TraceRecord(2), 2_000_000, t => (Math.round(t / DT) === at ? 50 : sine(t)));
  for (const budget of [8192, 4096, 1024, 256, 64]) assert.equal(extent(rec.view(all(-Infinity, Infinity, budget), rec.newest, true).v[0])[1], 50, `budget ${budget}`);
});

test('past the memory budget: the newest rows stay exact, older ones coarser but all there, spike and start included', () => {
  const bytes = 4 * 1024 * 1024;
  const spike = 100_000, n = 4_000_000;
  const rec = run(new TraceRecord(2, bytes), n, t => (Math.round(t / DT) === spike ? 50 : sine(t)));
  assert.ok(rec.allocated <= bytes * 2.5, `${rec.allocated} bytes`);
  const d = rec.detail;
  assert.ok(d.rows < n && d.rows > 50_000, `level 0 holds ${d.rows}`);
  assert.ok(Math.abs(rec.oldest) < 1e-3, `reaches back to ${rec.oldest}`);
  const end = rec.newest;
  const near = rec.view(all(end - 0.001, Infinity), end, true);
  assert.equal(near.n, 1002, 'the last millisecond at every row');
  const whole = rec.view(all(), end, true);
  assert.ok(increasing(whole.x));
  assert.ok(whole.x[0] + end < 1e-3, `starts at ${whole.x[0] + end}`);
  assert.equal(extent(whole.v[0])[1], 50, 'the old spike');
});

test('pieces at two resolutions join in order', () => {
  const rec = run(new TraceRecord(2), 2_000_000), end = rec.newest;
  const w = rec.view([{ a: -Infinity, b: end - 0.5, budget: 1024 }, { a: end - 0.5, b: end - 0.499, budget: 6144 }, { a: end - 0.499, b: Infinity, budget: 1024 }], end);
  assert.ok(increasing(w.x));
  assert.equal(w.x[w.n - 1], 0);
  const a = w.x.findIndex(x => x >= -0.5), b = w.x.findIndex(x => x >= -0.499);
  assert.ok(b - a >= 999 && b - a <= 1001, `${b - a} rows in the zoomed millisecond`);
});

test('a probe added or removed keeps the others, with no data for the new one', () => {
  const rec = run(new TraceRecord(2), 20_000);
  rec.remap([1, -1]);
  const w = rec.view(all(), rec.newest, true);
  assert.equal(w.v.length, 2);
  assert.ok(Math.abs(w.v[0][w.n - 1] + sine(19_999 * DT)) < 1e-6);
  assert.ok(w.v[1].every(y => y !== y));
  rec.push(rec.newest + DT, [0.5, 0.25]);
  const z = rec.view(all(), rec.newest, true);
  assert.equal(z.v[1][z.n - 1], 0.25);
});

test('a NaN stretch stays a gap at any level, values next to it are kept', () => {
  const rec = run(new TraceRecord(2), 200_000, t => (t < 0.1 ? NaN : sine(t)));
  const w = rec.view(all(-Infinity, Infinity, 256), rec.newest, true);
  assert.ok(w.v[0][0] !== w.v[0][0]);
  assert.ok(extent(w.v[0])[1] > 0.99);
});

test('costs: 60 k rows a second of pushing and a screen read are small', () => {
  const rec = new TraceRecord(6), v = new Float64Array(6);
  let t0 = performance.now();
  for (let i = 0; i < 2_000_000; i++) { for (let j = 0; j < 6; j++) v[j] = sine(i * DT, 1000 + j); rec.push(i * DT, v); }
  const pushNs = (performance.now() - t0) / 2_000_000 * 1e6;
  t0 = performance.now();
  for (let k = 0; k < 100; k++) rec.view(all(), rec.newest);
  const readMs = (performance.now() - t0) / 100;
  console.log(`${pushNs.toFixed(0)} ns per row (6 traces, with the sine), ${readMs.toFixed(2)} ms per screen read, ${rec.levelCount} levels, ${(rec.allocated / 1e6).toFixed(0)} MB`);
  assert.ok(readMs < 8, `${readMs} ms`);
});
