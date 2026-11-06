// A setup the run would refuse, said before it starts. Run: node --test ui/tests/setup-check.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { setupProblem, refusals, unreadable } = await import('../src/panels/analysis/setup-check.ts');

const tran = { stop: '10m', start: '0', maxStep: '1u', method: 'trap', uic: 'no' };
test('a good transient setup has no problem', () => assert.equal(setupProblem('tran', tran), null));
test('an empty or mistyped stop time is named, not replaced by 0.2 s', () => {
  assert.match(setupProblem('tran', { ...tran, stop: '' }), /Stop time is not a number \(it is empty\)/);
  assert.match(setupProblem('tran', { ...tran, stop: 'abc' }), /Stop time is not a number \("abc"\)/);
  assert.deepEqual(unreadable('tran', { ...tran, stop: 'x' }), ['stop']);
});
test('numbers the run refuses', () => {
  assert.match(setupProblem('tran', { ...tran, stop: '0' }), /Stop time: Must be greater than zero/);
  assert.match(setupProblem('tran', { ...tran, maxStep: '-1u' }), /greater than zero/);
  assert.match(setupProblem('tran', { ...tran, start: '20m' }), /Start saving at/);
  assert.ok(refusals('ac', { fStart: '0', fStop: '1k', ppd: '10' }).fStart);
  assert.ok(refusals('dc', { start: '0', stop: '5', step: '-1' }).step);
});
