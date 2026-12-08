// View > Interface size (P26): a stored value outside 90..150 comes back as 100, a step is offered only while the window
// still holds the 1024 x 640 minimum layout at that size, and the size steps down and back up with the window.
// Run: node --test ui/tests/interface-size.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { STEPS, clampStep, stepFits, effectiveStep } = await import('../src/shell/interfaceSizeRules.ts');

test('only the seven steps are accepted, anything else is 100', () => {
  assert.deepEqual([...STEPS], [90, 100, 110, 120, 130, 140, 150]);
  for (const s of STEPS) assert.equal(clampStep(s), s);
  for (const bad of [300, 0, -5, 125, 95, '120', 'abc', null, undefined, NaN, {}, [120]]) assert.equal(clampStep(bad), 100);
});

test('130 % is refused in a 1100x700 window, 90 and 100 are not', () => {
  assert.equal(stepFits(130, 1100, 700, 100), false);
  assert.equal(stepFits(110, 1100, 700, 100), false);
  assert.equal(stepFits(100, 1100, 700, 100), true);
  assert.equal(stepFits(90, 1100, 700, 100), true);
});

test('the check uses the window size, not the CSS size at the zoom now applied', () => {
  // a 1600x1000 window at 130 % is 1231x769 CSS px: 130 % fits, 100 % too
  assert.equal(stepFits(130, 1600 / 1.3, 1000 / 1.3, 130), true);
  // a 1280x800 window at 100 %: 120 % gives 1066x666, 130 % gives 984x615
  assert.equal(stepFits(120, 1280, 800, 100), true);
  assert.equal(stepFits(130, 1280, 800, 100), false);
  // the same window already at 120 %: CSS px are 1066x666, same answers
  assert.equal(stepFits(130, 1280 / 1.2, 800 / 1.2, 120), false);
  assert.equal(stepFits(120, 1280 / 1.2, 800 / 1.2, 120), true);
});

test('the window shrinking steps the size down, growing brings the saved size back', () => {
  assert.equal(effectiveStep(130, 1600, 1000, 100), 130);
  assert.equal(effectiveStep(130, 1600 / 1.3, 1000 / 1.3, 130), 130);
  assert.equal(effectiveStep(130, 1280 / 1.3, 800 / 1.3, 130), 120); // window now 1280x800
  assert.equal(effectiveStep(130, 1100 / 1.2, 700 / 1.2, 120), 100); // 1100x700
  assert.equal(effectiveStep(130, 1280 / 1.2, 800 / 1.2, 120), 120); // grown back to 1280x800
  assert.equal(effectiveStep(130, 1500 / 1, 900 / 1, 100), 130);
  assert.equal(effectiveStep('abc', 1600, 1000, 100), 100);
  assert.equal(effectiveStep(90, 900, 500, 90), 90);
});

test('150 % fits a 1920x1080 window (1280x720 CSS px), not a 1280x800 one', () => {
  assert.equal(clampStep(150), 150);
  assert.equal(clampStep(140), 140);
  assert.equal(stepFits(150, 1920, 1080, 100), true);
  assert.equal(effectiveStep(150, 1920 / 1.5, 1080 / 1.5, 150), 150);
  assert.equal(stepFits(150, 1280, 800, 100), false);
  assert.equal(effectiveStep(150, 1280 / 1.5, 800 / 1.5, 150), 120); // window shrunk to 1280x800
});
