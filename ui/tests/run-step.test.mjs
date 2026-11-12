// A Simulate run shows as numbered steps, each with its own progress, from start to the drawn result
// (ui/src/panels/analysis/AnalysisView.tsx runStep). Run: node --test ui/tests/run-step.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const vite = await createServer({ root: path.join(here, '..'), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const { runStep } = await vite.ssrLoadModule('/src/panels/analysis/runStep.ts');

test('an ngspice run goes through 6 steps, with counts and percentages where there are some', () => {
  const ng = (o, pct = null, phase = null) => runStep({ ngspice: true, status: '', ...o }, pct, phase);
  assert.deepEqual([ng({ prep: { step: 1, label: 'x', done: 0, total: 0 } }).step, ng({ prep: { step: 1, label: 'x', done: 0, total: 0 } }).steps], [1, 6]);
  const m = ng({ prep: { step: 2, label: 'x', done: 3, total: 12 } });
  assert.equal(m.label, 'Finding the vendor models'); assert.equal(m.frac, 0.25); assert.equal(m.detail, '3 of 12');
  assert.equal(ng({ prep: { step: 3, label: 'x', done: 0, total: 0 } }).label, 'Loading the netlist into ngspice');
  assert.equal(ng({ status: 'op' }).step, 4);
  const sim = ng({ status: 'tran: 37%' }, 37);
  assert.equal(sim.step, 5); assert.ok(sim.simulating); assert.equal(sim.frac, 0.37);
  assert.equal(ng({ wrap: 'packing the result' }, 100).step, 6);
  const rx = ng({ engineDone: true }, 100, { label: 'receiving the result', done: 300e6, total: 1200e6 });
  assert.equal(rx.step, 6); assert.equal(rx.frac, 0.25); assert.match(rx.detail, /receiving the result \(300 of 1,200 MB\)/);
  assert.equal(ng({ engineDone: true }, 100, { label: 'drawing the result' }).detail, 'drawing the result');
});

test('the built-in engine has 4 steps; a full bar is never left on "Simulating"', () => {
  const be = (pct, o = {}, phase = null) => runStep({ ngspice: false, status: '', ...o }, pct, phase);
  assert.equal(be(null).label, 'Preparing the circuit');
  assert.equal(be(0).label, 'Finding the operating point');
  assert.equal(be(50).step, 3);
  const done = be(100);
  assert.equal(done.step, 4); assert.equal(done.label, 'Wrapping up'); assert.ok(!done.simulating);
});
