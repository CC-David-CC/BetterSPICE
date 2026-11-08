// The runtime estimate and the faster-choice offer (ui/src/panels/analysis/estimate.ts). Run: node --test ui/tests/estimate.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LONG_RUN_S, estimateRun, projectFromProgress, fasterOffer, fmtDuration } from '../src/panels/analysis/estimate.ts';

test('the estimate is steps times the measured cost of a step', () => {
  const e = estimateRun(1, 1e-6, 20, 5);          // 1e6 steps at 5 us
  assert.equal(e.steps, 1e6);
  assert.ok(Math.abs(e.seconds - 5) < 1e-9);
  assert.equal(e.basis, 'measured');
});

test('without a measurement the part count stands in, and a bigger circuit costs more', () => {
  const small = estimateRun(1, 1e-6, 5, 0), big = estimateRun(1, 1e-6, 500, 0);
  assert.equal(small.basis, 'part count');
  assert.ok(big.seconds > 10 * small.seconds);
});

test('a setup that cannot be estimated gives nothing', () => {
  for (const [stop, ms] of [[0, 1e-6], [1, 0], [NaN, 1], [1, Infinity], [-1, 1e-6]]) assert.equal(estimateRun(stop, ms, 10, 5), null);
});

test('only a run over 30 s is long', () => {
  assert.equal(LONG_RUN_S, 30);
  assert.ok(estimateRun(1, 1e-6, 20, 20).seconds < LONG_RUN_S);     // 20 s
  assert.ok(estimateRun(1, 1e-6, 20, 40).seconds > LONG_RUN_S);     // 40 s
});

test('the projection from progress waits for something to go on', () => {
  assert.equal(projectFromProgress(1, 0.5), null);                  // too early
  assert.equal(projectFromProgress(5, 0.005), null);                // nothing done yet
  assert.equal(projectFromProgress(10, 0.25), 40);
  assert.equal(projectFromProgress(10, 1.5), null);
});

test('the faster choice is offered for trapezoidal only, with its drawbacks and a shorter time', () => {
  const o = fasterOffer('trap', 1e-6, 120);
  assert.equal(o.method, 'gear');
  assert.equal(o.maxStep, 4e-6);
  assert.equal(o.seconds, 30);
  assert.equal(o.drawbacks.length, 2);
  assert.match(o.drawbacks[0], /less accurate/);
  assert.match(o.drawbacks[0], /damps real ringing/);
  assert.equal(fasterOffer('gear', 1e-6, 120), null);
  assert.equal(fasterOffer('be', 1e-6, 120), null);
});

test('durations read plainly', () => {
  assert.equal(fmtDuration(45), '45 s');
  assert.equal(fmtDuration(120), '2 min');
  assert.equal(fmtDuration(7200), '2.0 h');
});
