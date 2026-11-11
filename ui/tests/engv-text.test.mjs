// Part values written as text ("10n", "100k") show on the schematic as the engine reads them, not as "–" (owner's ORING
// sheet, 0.4.0: C90 "10n" and R47 "100k" showed "–" while the netlist had 1e-8 and 1e5).
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { test } = await import('node:test');
const assert = (await import('node:assert/strict')).default;
const { engv } = await import('../src/engine/format.ts');
test('engv reads engineering text as the number it names', () => {
  assert.equal(engv('10n', 'F'), engv(1e-8, 'F'));
  assert.equal(engv('100k', 'Ω'), engv(1e5, 'Ω'));
  assert.equal(engv('4k7', 'Ω'), engv(4700, 'Ω'));
  assert.equal(engv('50m', 'Ω'), engv(0.05, 'Ω'));
});
test('the values of the ORING sheet show (geometry.ts valueText passes p.c / p.r to engv)', () => {
  for (const [v, u, want] of [['10n', 'F', 1e-8], ['100k', 'Ω', 1e5]]) { const t = engv(v, u); assert.equal(t, engv(want, u)); assert.ok(!t.includes('–'), t); }
});
test('text that is not a number is shown as written', () => { assert.equal(engv('abc', 'F'), 'abc'); });
