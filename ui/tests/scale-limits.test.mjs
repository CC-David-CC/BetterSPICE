// Min and max typed for a plot's y axis. Run: node --test ui/tests/scale-limits.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { parseLimit, limitedRange, needsAuto } = await import('../src/panels/scope/scale-limits.ts');

test('what a limit field reads', () => {
  assert.equal(parseLimit(''), null);
  assert.equal(parseLimit('   '), null);
  for (const [t, v] of [['5', 5], ['-5', -5], ['\u22125', -5], ['2.5 V', 2.5], ['500m', 0.5], ['500 mV', 0.5], ['1.5A', 1.5], ['1k', 1000], ['-20u', -20e-6], ['1e-3', 1e-3]]) assert.ok(Math.abs(parseLimit(t) - v) < Math.abs(v) * 1e-12, t);
  for (const t of ['-', 'abc', '1..2']) assert.ok(Number.isNaN(parseLimit(t)), t);
});

test('both limits set: they are the axis, whatever the trace does', () => {
  assert.deepEqual(limitedRange([-1000, 1000], [-5, 5]), [-5, 5]);
  assert.deepEqual(limitedRange(null, [-5, 5]), [-5, 5]);
  assert.equal(needsAuto([-5, 5]), false);
});

test('one limit set: the other side follows the auto scale', () => {
  assert.deepEqual(limitedRange([-1, 1000], [null, 5]), [-1, 5]);
  assert.deepEqual(limitedRange([-1000, 3], [-5, null]), [-5, 3]);
  assert.equal(needsAuto([null, 5]), true);
});

test('a limit past the whole trace still gives the axis a height', () => {
  const r = limitedRange([10, 20], [null, 5]);
  assert.ok(r[1] === 5 && r[0] < 5);
  const s = limitedRange([10, 20], [30, null]);
  assert.ok(s[0] === 30 && s[1] > 30);
  const z = limitedRange(null, [0, null]);
  assert.ok(z[0] === 0 && z[1] > 0);
});

test('no limits, or crossed ones: the auto scale', () => {
  assert.deepEqual(limitedRange([1, 2], undefined), [1, 2]);
  assert.deepEqual(limitedRange([1, 2], [null, null]), [1, 2]);
  assert.deepEqual(limitedRange([1, 2], [5, 5]), [1, 2]);
  assert.equal(limitedRange(null, undefined), undefined);
});
