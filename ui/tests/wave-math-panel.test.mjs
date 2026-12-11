// The Math panel's expressions (ui/src/panels/analysis/mathExpr.ts) against closed forms: d/dt on non-uniform steps
// (the engine's second-order derivative, exact for a parabola), the integral, a product's unit (V x A = W), and the
// plain-words error for a signal the run does not have.
// Run: node --test ui/tests/wave-math-panel.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { evaluate } = await import('../src/panels/analysis/mathExpr.ts');

const t = [0, 1e-3, 3e-3, 4e-3, 7e-3, 7.5e-3];
const sq = { name: 'V(OUT)', unit: 'V', values: t.map(x => 1e3 * x * x) };
const cur = { name: 'I(RF)', unit: 'A', values: t.map(() => 2e-3) };
const env = { t, sigs: [sq, cur] };

test('d/dt of a parabola on uneven steps is exact (engine derivative), unit V/s', () => {
  const r = evaluate('d/dt(V(OUT))', env);
  t.forEach((x, i) => assert.ok(Math.abs(r.values[i] - 2e3 * x) < 1e-9, `at ${x}: ${r.values[i]}`));
  assert.equal(r.unit, 'V/s');
});

test('integral of a constant current is linear, unit A·s', () => {
  const r = evaluate('integ(I(RF))', env);
  t.forEach((x, i) => assert.ok(Math.abs(r.values[i] - 2e-3 * x) < 1e-15));
  assert.equal(r.unit, 'A·s');
});

test('V x A is power in W', () => {
  const r = evaluate('V(OUT)*I(RF)', env);
  assert.equal(r.unit, 'W');
  assert.ok(Math.abs(r.values[4] - 1e3 * 49e-6 * 2e-3) < 1e-15);
});

test('an unknown signal says what the run has', () => {
  assert.throws(() => evaluate('V(OUTT)', env), /V\(OUT\)/);
});
