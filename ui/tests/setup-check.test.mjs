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

// UX-17: a circuit drawn after the setup was made left the source fields empty; the first AC run said "AC source  is not in the circuit."
const { sourceToFill } = await import('../src/panels/analysis/setup-check.ts');
test('an empty source field takes the circuit\'s only source; a chosen one stays', () => {
  const one = [{ id: 'R1', type: 'resistor' }, { id: 'V7', type: 'vsin' }];
  assert.equal(sourceToFill('ac', { source: '' }, one), 'V7');
  assert.equal(sourceToFill('dc', { source: '' }, one), 'V7');
  assert.equal(sourceToFill('noise', { source: 'V1' }, one), 'V7', 'the untouched V1 default of a circuit with no V1');
  assert.equal(sourceToFill('ac', { source: 'V7' }, one), null);
  assert.equal(sourceToFill('ac', { source: 'VX' }, one), null, 'a typed name is the user\'s, the dialog flags it');
  assert.equal(sourceToFill('ac', { source: '' }, [{ id: 'R1', type: 'resistor' }]), null);
  assert.equal(sourceToFill('ac', { source: '' }, [{ id: 'B1', type: 'vdc' }, { id: 'S1', type: 'vsin' }]), 'S1', 'AC prefers a sine');
  assert.equal(sourceToFill('dc', { source: '' }, [{ id: 'S1', type: 'vsin' }, { id: 'B1', type: 'vdc' }]), 'B1', 'DC prefers a dc source');
});
test('with no source chosen the run says what to do, not a blank name', () => {
  for (const k of ['ac', 'dc']) assert.match(setupProblem(k, { source: '', fStart: '1', fStop: '1k', ppd: '10', start: '0', stop: '5', step: '1' }), /Pick the input source\. If there is none, add one first\./);
  assert.match(setupProblem('noise', { source: '', out: 'OUT', fStart: '1', fStop: '1k', ppd: '10' }), /Pick the input source/);
});
