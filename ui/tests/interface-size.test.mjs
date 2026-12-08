// View > Interface size (P26): a stored value outside 90..150 comes back as 100, a step is offered only while the window
// still holds the 1024 x 640 minimum layout at that size, and the size steps down and back up with the window.
// The web app's CSS zoom: media queries and vw / vh are rewritten to switch and size as they do at 100 %.
// Run: node --test ui/tests/interface-size.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { STEPS, clampStep, stepFits, effectiveStep, scaleMediaText, scaleViewportUnits, hasViewportUnit } = await import('../src/shell/interfaceSizeRules.ts');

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

test('media queries: widths and heights scale by the zoom, other features stay', () => {
  assert.equal(scaleMediaText('(max-width: 1600px)', 1.5), '(max-width: 2400px)');
  assert.equal(scaleMediaText('(max-width: 1599px), (max-height: 899px)', 1.2), '(max-width: 1918.8px), (max-height: 1078.8px)');
  assert.equal(scaleMediaText('(min-width: 821px) and (max-width: 1279px)', 1.5), '(min-width: 1231.5px) and (max-width: 1918.5px)');
  assert.equal(scaleMediaText('(max-height: 520px) and (orientation: landscape)', 1.5), '(max-height: 780px) and (orientation: landscape)');
  assert.equal(scaleMediaText('(400px <= width <= 700px)', 2), '(800px <= width <= 1400px)');
  assert.equal(scaleMediaText('(max-width: 60em)', 1.5), '(max-width: 90em)');
  // no width or height: as written
  assert.equal(scaleMediaText('(prefers-reduced-motion: reduce)', 1.5), '(prefers-reduced-motion: reduce)');
  assert.equal(scaleMediaText('print', 1.5), 'print');
  assert.equal(scaleMediaText('(max-device-width: 800px)', 1.5), '(max-device-width: 800px)');
  assert.equal(scaleMediaText('(max-width: 1600px)', 1), '(max-width: 1600px)');
  // a 1920 px window at 150 % lays out 1280 CSS px: a rule for at most 1365 px applies, as it does on the desktop at 150 %
  const at = (q, w) => Number(/(\d+(?:\.\d+)?)px/.exec(q)[1]) >= w;
  assert.equal(at(scaleMediaText('(max-width: 1365px)', 1.5), 1920), true);
  assert.equal(at(scaleMediaText('(max-width: 1365px)', 1.2), 1920), false); // 1600 CSS px
});

test('vw / vh: divided by the zoom, other numbers and names untouched', () => {
  assert.equal(scaleViewportUnits('100vw', 1.5), '66.6667vw');
  assert.equal(scaleViewportUnits('calc(100vh - 32px)', 1.5), 'calc(66.6667vh - 32px)');
  assert.equal(scaleViewportUnits('min(440px, calc(100vw - 16px))', 2), 'min(440px, calc(50vw - 16px))');
  assert.equal(scaleViewportUnits('min(50vh, 360px)', 1.25), 'min(40vh, 360px)');
  assert.equal(scaleViewportUnits('50px minmax(0, 1fr) var(--dock-h, clamp(120px, 30vh, 220px)) 26px', 1.5), '50px minmax(0, 1fr) var(--dock-h, clamp(120px, 20vh, 220px)) 26px');
  assert.equal(scaleViewportUnits('94vw', 1.1), '85.4545vw');
  assert.equal(scaleViewportUnits('.5dvh', 2), '0.25dvh');
  assert.equal(scaleViewportUnits('12px 0 4px', 1.5), '12px 0 4px');
  assert.equal(scaleViewportUnits('var(--gap-2vh)', 1.5), 'var(--gap-2vh)');
  assert.equal(scaleViewportUnits('100vw', 1), '100vw');
  assert.equal(hasViewportUnit('calc(100vh - 32px)'), true);
  assert.equal(hasViewportUnit('max-height: 70vh'), true);
  assert.equal(hasViewportUnit('12px 1em'), false);
  assert.equal(hasViewportUnit('var(--gap-2vh)'), false);
  // twice in a row (the pattern is global: no state left from the last call)
  assert.equal(hasViewportUnit('10vw'), true);
  assert.equal(hasViewportUnit('10vw'), true);
});
