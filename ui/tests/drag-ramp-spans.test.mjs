// The ramp spans a dragged slider value sends the live engine (state/dragRamp.ts): a value that arrives late ramps over the
// real gap since the previous one instead of one frame followed by a flat stretch.
// Run: node --test ui/tests/drag-ramp-spans.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { dragRampSpans, RAMP_FIRST_S, RAMP_MAX_S } = await import('../src/state/dragRamp.ts');

test('the first value of a drag ramps over one frame, the longest ramp is RAMP_MAX_S', () => {
  const [first, max] = dragRampSpans(0.1, 5000, 0);
  assert.ok(Math.abs(first - 0.1 * RAMP_FIRST_S) < 1e-12);
  assert.ok(Math.abs(max - 0.1 * RAMP_MAX_S) < 1e-12);
});
test('a late value takes the wall gap since the previous one', () => {
  const [first] = dragRampSpans(1, 5000 + 180, 5000);
  assert.ok(Math.abs(first - 0.18) < 1e-9, String(first));
});
test('an on-time value (one frame) and a very quick one ramp over a frame at least', () => {
  assert.ok(Math.abs(dragRampSpans(1, 5016, 5000)[0] - 1 / 60) < 1e-3);
  assert.equal(dragRampSpans(1, 5002, 5000)[0], RAMP_FIRST_S);
});
test('after a pause longer than the maximum a new drag starts afresh', () => {
  assert.equal(dragRampSpans(1, 6000, 5000)[0], RAMP_FIRST_S);
});
test('spans scale with the timebase', () => {
  const a = dragRampSpans(0.001, 5100, 5000), b = dragRampSpans(1, 5100, 5000);
  assert.ok(Math.abs(b[0] / a[0] - 1000) < 1e-6 && Math.abs(b[1] / a[1] - 1000) < 1e-6);
});
