// The mouse wheel over a number: Wheel one step (1-2-5), Shift fine, Alt x10; Alt+Wheel over a part steps E-series
// values (ui/src/shell/wheelStep.ts). Run: node --test ui/tests/wheel-step.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const W = await import('../src/shell/wheelStep.ts');

test('the modifiers pick the mode', () => {
  assert.equal(W.wheelMode({ shiftKey: false, altKey: false }), 'step');
  assert.equal(W.wheelMode({ shiftKey: true, altKey: false }), 'fine');
  assert.equal(W.wheelMode({ shiftKey: false, altKey: true }), 'x10');
  assert.equal(W.wheelDir({ deltaY: -100 }), 1);
  assert.equal(W.wheelDir({ deltaY: 100 }), -1);
  assert.equal(W.wheelDir({ deltaY: 0, deltaX: -100 }), 1);
});

test('the timebase example: 10 ms/s goes to 20, 11 and 100', () => {
  const ms = 1e-3;
  assert.equal(W.wheelValue(10 * ms, 1, 'step'), 20 * ms);
  assert.equal(W.wheelValue(10 * ms, 1, 'fine'), 11 * ms);
  assert.equal(W.wheelValue(10 * ms, 1, 'x10'), 100 * ms);
  assert.equal(W.wheelValue(10 * ms, -1, 'step'), 5 * ms);
  assert.equal(W.wheelValue(10 * ms, -1, 'fine'), 9.9 * ms);
  assert.equal(W.wheelValue(10 * ms, -1, 'x10'), 1 * ms);
});

test('1-2-5 from on and off the sequence, both ways', () => {
  for (const [v, up, down] of [[1, 2, 0.5], [2, 5, 1], [5, 10, 2], [3, 5, 2], [7.5, 10, 5], [200e-9, 500e-9, 100e-9], [0, 1, -1]]) {
    assert.equal(W.step125(v, 1), up, `up from ${v}`);
    assert.equal(W.step125(v, -1), down, `down from ${v}`);
  }
  assert.equal(W.step125(-2, 1), -1);
});

test('fine steps the second digit and never jumps past zero', () => {
  assert.equal(W.stepFine(4.7, 1), 4.8);
  assert.equal(W.stepFine(1, -1), 0.99);
  assert.equal(W.stepFine(99, 1), 100);
  assert.equal(W.stepFine(100, 1), 110);
});

test('a slider or counted field steps by its own step', () => {
  assert.equal(W.wheelValue(3, 1, 'step', 1), 4);
  assert.equal(W.wheelValue(3, 1, 'fine', 1), 3.1);
  assert.equal(W.wheelValue(3, -1, 'x10', 1), -7);
  assert.equal(W.wheelValue(0.1, 1, 'step', 0.1), 0.2);
});

test('E-series: 10k gives 12k / 8.2k in E12, 220 gives 270', () => {
  assert.equal(W.eSeriesStep(10e3, 1, 'E12'), 12e3);
  assert.equal(W.eSeriesStep(10e3, -1, 'E12'), 8.2e3);
  assert.equal(W.eSeriesStep(220, 1, 'E12'), 270);
  assert.equal(W.eSeriesStep(8.2e3, 1, 'E12'), 10e3);
  assert.equal(W.eSeriesStep(4.8e3, 1, 'E12'), 5.6e3);
  assert.equal(W.eSeriesStep(4.8e3, -1, 'E12'), 4.7e3);
  assert.equal(W.eSeriesStep(10e3, 1, 'E24'), 11e3);
  assert.equal(W.eSeriesStep(10e3, 1, 'E96'), 10.2e3);
  assert.equal(W.eSeriesStep(100e-9, -1, 'E12'), 82e-9);
});

test('the series follows the tolerance', () => {
  assert.equal(W.seriesFor(undefined), 'E12');
  assert.equal(W.seriesFor(10), 'E12');
  assert.equal(W.seriesFor(5), 'E24');
  assert.equal(W.seriesFor(1), 'E96');
  assert.equal(W.seriesFor(0.1), 'E96');
});

test('Alt+Wheel on a part: no tolerance steps E12, 1 % steps E96, 5 % E24; other parts 1-2-5', () => {
  assert.deepEqual(W.partWheelStep('res', 10e3, 1), { value: 12e3, series: 'E12' });
  assert.deepEqual(W.partWheelStep('res', 10e3, -1, undefined), { value: 8.2e3, series: 'E12' });
  assert.deepEqual(W.partWheelStep('res', 10e3, 1, 1), { value: 10.2e3, series: 'E96' });
  assert.deepEqual(W.partWheelStep('res', 10e3, -1, 1), { value: 9.76e3, series: 'E96' });
  assert.deepEqual(W.partWheelStep('res', 10e3, 1, 5), { value: 11e3, series: 'E24' });
  assert.deepEqual(W.partWheelStep('cap', 100e-9, 1, ''), { value: 120e-9, series: 'E12' });
  assert.deepEqual(W.partWheelStep('vdc', 5, 1), { value: 10, series: '' });
});
