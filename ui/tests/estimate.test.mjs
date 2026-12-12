// The runtime estimate and the faster-choice offer (ui/src/panels/analysis/estimate.ts). Run: node --test ui/tests/estimate.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LONG_RUN_S, estimateRun, projectFromProgress, projectRest, fasterOffer, fmtDuration } from '../src/panels/analysis/estimate.ts';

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

test('the faster choice is offered for trapezoidal only, with its drawbacks and no promised time', () => {
  const o = fasterOffer('trap', 1e-6);
  assert.equal(o.method, 'gear');
  assert.equal(o.maxStep, 4e-6);
  // a quarter of the time was promised ("Gear with a maximum step of 800 ns, about 8 s" for the flyback that takes
  // 639 s with Gear): a switching circuit's steps at its edges stay, so only the steps the maximum step sets are cut
  assert.equal(o.seconds, undefined);
  assert.match(o.saves, /^Up to 4 times fewer steps where the maximum step sets them/);
  assert.match(o.saves, /A switching circuit saves much less/);
  assert.equal(o.drawbacks.length, 2);
  assert.match(o.drawbacks[0], /less accurate/);
  assert.match(o.drawbacks[0], /damps real ringing/);
  for (const x of [o.saves, ...o.drawbacks]) assert.doesNotMatch(x, /[;!—]/);
  assert.equal(fasterOffer('gear', 1e-6), null);
  assert.equal(fasterOffer('be', 1e-6), null);
});

test('durations read plainly', () => {
  assert.equal(fmtDuration(45), '45 s');
  assert.equal(fmtDuration(120), '2 min');
  assert.equal(fmtDuration(7200), '2.0 h');
});

// The mains flyback example in the desktop app (beta F20, the real exe, Gear, 870 s to the end of the transient): its
// percentage every 2 s for the first 128 s. 15.3 % after 2 s (the mains charging the bulk capacitor), then about 0.1 % a
// second. Its notice said "about 31 s" from the first seconds and never moved.
const TRACE = [[2,15.3],[4,16.6],[6,17.1],[8,17.4],[10,17.6],[12,17.9],[14,18.1],[16,18.4],[18,18.7],[20,18.9],[22,19.2],[24,19.4],[26,19.6],[28,19.9],[30,20.1],[32,20.3],[34,20.5],[36,20.7],[38,20.9],[40,21.1],[42,21.3],[44,21.5],[46,21.7],[48,21.9],[50,22.1],[52,22.3],[54,22.5],[56,22.7],[58,22.9],[60,23.2],[62,23.4],[64,23.6],[66,23.8],[68,24],[70,24.2],[72,24.4],[74,24.6],[76,24.8],[78,25],[80,25.2],[82,25.4],[84,25.6],[86,25.8],[88,26],[90,26.2],[92,26.4],[94,26.6],[96,26.8],[98,27],[100,27.1],[102,27.3],[104,27.5],[106,27.7],[108,27.9],[110,28.1],[112,28.3],[114,28.5],[116,28.7],[118,28.9],[120,29],[122,29.2],[124,29.4],[126,29.6],[128,29.8]];
const flyback = upTo => TRACE.filter(([t]) => t <= upTo).map(([t, pct]) => ({ t, f: pct / 100, q: t }));
const REAL = 870;

test('a run that slows after a fast start-up is projected at its speed now, "at least" while it slows', () => {
  // the whole-run average: 35 s at 6 s, 4 min at 60 s
  assert.ok(projectFromProgress(6, 0.171) < 40);
  assert.ok(projectFromProgress(60, 0.232) < 300);
  for (const at of [6, 8, 10]) {
    const p = projectRest(flyback(at));
    assert.equal(p.lowerBound, true, `at ${at} s it is still slowing: at least`);
    assert.ok(p.total > 150 && p.total <= REAL, `at ${at} s: ${p.total}`);
  }
  // once the speed holds it says "about", within a third of the real time, and never 20 times low
  for (const at of [16, 30, 60, 128]) {
    const p = projectRest(flyback(at));
    assert.ok(p.total > REAL * 2 / 3 && p.total < REAL * 4 / 3, `at ${at} s: ${p.total}`);
  }
  for (let at = 4; at <= 128; at += 2) {
    const p = projectRest(flyback(at));
    if (p && !p.lowerBound) assert.ok(p.total > REAL / 2, `"about" ${p.total} s at ${at} s`);
  }
});
test('a steady run is projected as before, a stalled one by what it took so far, nothing before 2 s', () => {
  const steady = [];
  for (let t = 0.25; t <= 40; t += 0.25) steady.push({ t, f: t / 100, q: t });
  const p = projectRest(steady);
  assert.ok(Math.abs(p.total - 100) < 1e-6 && !p.lowerBound, JSON.stringify(p));
  assert.equal(projectRest([{ t: 1, f: 0.5, q: 1 }]), null, 'too early');
  assert.equal(projectRest([]), null);
  // no progress over the last window: at least the time so far
  const stalled = [];
  for (let t = 0.25; t <= 40; t += 0.25) stalled.push({ t, f: Math.min(t, 20) / 100, q: t });
  const st = projectRest(stalled);
  assert.equal(st.lowerBound, true);
  assert.ok(st.total >= 40, `${st.total}`);
  // the points of an ngspice run against its share: points per share rising (more switching as it starts up)
  const pts = [];
  for (let t = 1; t <= 60; t += 1) { const f = t / 200; pts.push({ t, f, q: 1e8 * f * f * f }); }
  const pp = projectRest(pts);
  assert.ok(pp.lowerBound && pp.total > pts[pts.length - 1].q / pts[pts.length - 1].f, `${JSON.stringify(pp)}`);
});
