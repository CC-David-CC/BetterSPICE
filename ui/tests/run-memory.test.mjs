// The run notice's memory warning for an ngspice transient and the pre-run count of one (ui/src/panels/analysis/runMemory.ts,
// beta F19). The mains flyback example made 4.95 million points of 70 signals where its stop time over its maximum step gives
// 90,000, and the app gave no warning. Run: node --test ui/tests/run-memory.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryWarning, memoryWarningText, preRunPoints, fmtCount, fmtBytes } from '../src/panels/analysis/runMemory.ts';

const ALL_BUDGET = 3e7, MEM_FACTOR = 3;
// the flyback at 10 % of the run, as bs_ngspice::progress reports it: 495,000 points of 70 signals (71 vectors)
const flyback = (limit, frac = 0.1) => {
  const projected = 495000 / frac, bytes = projected * 71 * 8;
  return { points: 495000, signals: 70, projected_points: projected, projected_bytes: bytes, projected_need: bytes * MEM_FACTOR, ...(limit ? { limit, limit_from: '80 % of the memory free now' } : {}) };
};

test('a run heading for far more points than its setup gives is warned about, with the numbers', () => {
  const w = memoryWarning(flyback(13e9), 90000, ALL_BUDGET, MEM_FACTOR);
  assert.ok(w, 'warned');
  assert.equal(w.projected, 4.95e6);
  assert.equal(Math.round(w.times), 55);
  assert.equal(w.over, false);
  assert.ok(Math.abs(w.bytes - 2.81e9) < 0.01e9, `${w.bytes}`);
  assert.ok(Math.abs(w.need - 8.43e9) < 0.01e9, `${w.need}`);
  const t = memoryWarningText(w);
  assert.equal(t.head, 'This run is heading for about 5.0 million points of 70 signals, 55 times the 90,000 steps its stop time over its maximum step gives.');
  assert.match(t.detail, /^That is about 2\.8 GB of results and 8\.4 GB of memory while they come in\. The limit is 13\.0 GB \(80 % of the memory free now\)\. If the run heads over it, it stops and keeps nothing\./);
  for (const x of [t.head, t.detail]) assert.doesNotMatch(x, /[;!—]/, 'no semicolons, exclamation marks or em dashes in user text');
});

test('over the limit the warning says the run stops', () => {
  const w = memoryWarning(flyback(4e9), 90000, ALL_BUDGET, MEM_FACTOR);
  assert.equal(w.over, true);
  assert.match(memoryWarningText(w).detail, /over the limit of 4\.0 GB \(80 % of the memory free now\), so the run stops now and keeps nothing\./);
});

test('no projection yet, or a small run, gives no warning', () => {
  assert.equal(memoryWarning(undefined, 90000, ALL_BUDGET, MEM_FACTOR), null);
  assert.equal(memoryWarning({ points: 2000, signals: 70 }, 90000, ALL_BUDGET, MEM_FACTOR), null, 'before 3 % of the run');
  // 100,000 points of 70 signals is 7e6 values, under the budget, and 168 MB is far under half the limit
  const small = { points: 10000, signals: 70, projected_points: 1e5, projected_bytes: 1e5 * 71 * 8, projected_need: 1e5 * 71 * 8 * 3, limit: 13e9, limit_from: 'x' };
  assert.equal(memoryWarning(small, 90000, ALL_BUDGET, MEM_FACTOR), null);
});

test('a result under the values budget still warns when its memory need passes half the limit', () => {
  const m = { points: 10000, signals: 70, projected_points: 1e5, projected_bytes: 5.7e7, projected_need: 1.7e8, limit: 3e8, limit_from: '--max-memory' };
  const w = memoryWarning(m, 90000, ALL_BUDGET, MEM_FACTOR);
  assert.ok(w && !w.over);
  // without the need and the limit in the progress, the factor gives the need
  const w2 = memoryWarning({ points: 495000, signals: 70, projected_points: 4.95e6 }, 90000, ALL_BUDGET, MEM_FACTOR);
  assert.ok(w2 && Math.abs(w2.need - 4.95e6 * 71 * 8 * 3) < 1 && w2.limit === null && !w2.over);
  assert.doesNotMatch(memoryWarningText(w2).detail, /limit/);
});

test('the pre-run count of an ngspice run is a lower bound until a run has measured it', () => {
  assert.deepEqual(preRunPoints(90000, false), { steps: 90000, lowerBound: false }, 'the built-in engine takes the steps it is given');
  assert.deepEqual(preRunPoints(90000, true), { steps: 90000, lowerBound: true });
  const m = preRunPoints(90000, true, 55);
  assert.equal(m.steps, 4.95e6);
  assert.equal(m.lowerBound, false);
  assert.equal(m.ratio, 55);
  assert.deepEqual(preRunPoints(90000, true, NaN), { steps: 90000, lowerBound: true });
});

test('counts and sizes read as words', () => {
  assert.equal(fmtCount(4.95e6), '5.0 million');
  assert.equal(fmtCount(90000), '90,000');
  assert.equal(fmtBytes(2.81e9), '2.8 GB');
  assert.equal(fmtBytes(2.4e8), '240 MB');
});
