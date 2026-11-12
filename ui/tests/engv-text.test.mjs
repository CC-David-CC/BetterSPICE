// Part values written as text ("10n", "100k") show on the schematic as the engine reads them, not as "–" (owner's ORING
// sheet, 0.4.0: C90 "10n" and R47 "100k" showed "–" while the netlist had 1e-8 and 1e5).
// The engine reads text SPICE style (bs-engine params.rs parse_value): "1M" is 1 milli, "4k7" is 4 k, "2.2 k" is 2.2, so
// the label shows those, the values that are simulated (0.4.1 hunt: the label showed 1 MΩ, 4.7 kΩ, 2.2 kΩ while the
// exported netlist had 1e-3, 4e3 and 2.2e0).
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { test } = await import('node:test');
const assert = (await import('node:assert/strict')).default;
const { engv, engineValue, partNum } = await import('../src/engine/format.ts');
test('engv reads engineering text as the number it names', () => {
  assert.equal(engv('10n', 'F'), engv(1e-8, 'F'));
  assert.equal(engv('100k', 'Ω'), engv(1e5, 'Ω'));
  assert.equal(engv('50m', 'Ω'), engv(0.05, 'Ω'));
  assert.equal(engv('1meg', 'Ω'), engv(1e6, 'Ω'));
});
test('the values of the ORING sheet show (geometry.ts valueText passes p.c / p.r to engv)', () => {
  for (const [v, u, want] of [['10n', 'F', 1e-8], ['100k', 'Ω', 1e5]]) { const t = engv(v, u); assert.equal(t, engv(want, u)); assert.ok(!t.includes('–'), t); }
});
test('text that is not a number is shown as written', () => { assert.equal(engv('abc', 'F'), 'abc'); });
test('text is read as the engine reads it (params.rs parse_value), not as a typed value', () => {
  // the netlist the engine exports for these values: 1e-3, 4e3, 2.2e0, 1e6, 1e-5, 1e-15, 2.54e-4
  for (const [t, want] of [['1M', 1e-3], ['1m', 1e-3], ['4k7', 4e3], ['2.2 k', 2.2], ['1meg', 1e6], ['1MEG', 1e6], ['10uF', 1e-5], ['1F', 1e-15],
    ['10mil', 254e-6], ['1e-3', 1e-3], ['.5', 0.5], ['1.', 1], ['+2', 2], ['5 V', 5], ['100Ω', 100], ['2µ', 2e-6], [' 3k ', 3e3]]) {
    const x = engineValue(t);
    assert.ok(Math.abs(x - want) <= 1e-12 * Math.abs(want), `${t}: ${x}, want ${want}`);
  }
  for (const t of ['', 'abc', 'k5', '.', 'e5', '1e', 'inf', 'nan', 'NaN', '1-2']) assert.ok(Number.isNaN(engineValue(t)), t);
});
test('partNum is Part::num: numbers, true / false, text, else the default', () => {
  assert.equal(partNum(5, 1), 5); assert.equal(partNum(true, 7), 1); assert.equal(partNum(false, 7), 0);
  assert.equal(partNum('10k', 1), 1e4); assert.equal(partNum('', 3), 3); assert.equal(partNum('x', 3), 3); assert.equal(partNum(undefined, 3), 3);
  assert.equal(partNum(null, 3), 3); assert.equal(partNum([1], 3), 3);
});
test('a part value under 0.1 pF is femto, not zero (a 50 fF capacitor labelled "0 F")', () => {
  assert.match(engv(5e-14, 'F'), /^50\W*fF$/u);
  assert.match(engv(2e-15, 'F'), /^2\W*fF$/u);
  assert.match(engv('50f', 'F'), /^50\W*fF$/u);
  assert.match(engv(1e-13, 'F'), /^0\.1\W*pF$/u);
  assert.match(engv(0, 'F'), /^0\W*F$/u);
});
