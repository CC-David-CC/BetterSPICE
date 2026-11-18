// UX-7: a resistor of 1e99 ohm was accepted with no word; far-out values now warn under the field.
// Run: node --test ui/tests/soft-range.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const H = await import('../src/panels/inspector/paramHints.ts');

test('1e99 ohm warns, a normal resistor and a 1 Mohm do not', () => {
  const r = H.softRange('res', 'r');
  assert.ok(r, 'a resistor has a range');
  assert.match(H.rangeWarning(r, 1e99, 'Ω'), /far outside what a real part can be/);
  assert.match(H.rangeWarning(r, 1e-12, 'Ω'), /far outside/);
  assert.equal(H.rangeWarning(r, 4700, 'Ω'), null);
  assert.equal(H.rangeWarning(r, 1e9, 'Ω'), null, 'a 1 Gohm resistor exists');
});
test('a field with no range, or no number, says nothing', () => {
  assert.equal(H.softRange('opamp', 'gbw'), undefined);
  assert.equal(H.rangeWarning(undefined, 1e99), null);
  assert.equal(H.rangeWarning([1, 2], NaN), null);
});
