// File > Export EasyEDA Pro project / KiCad schematic: the file name the dialog offers (panels/export/schName.ts).
// The export itself is the desktop command over bs_cli (src-tauri/src/schexport.rs, tested there).
// Run: node --test ui/tests/export-schematic.test.mjs
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { test } = await import('node:test');
const assert = (await import('node:assert/strict')).default;
const { shortName } = await import('../src/panels/export/schName.ts');

const day = new Date(2026, 11, 10);

test('the circuit name then the date', () => {
  assert.equal(shortName('rectifier_and_ldo', day), 'rectifier_and_ldo_2026-12-10');
});

test('a long name is cut at whole words to 24 characters', () => {
  const n = shortName('crystal load capacitance with stray and trim', day);
  assert.equal(n, 'crystal_load_capacitance_2026-12-10');
  assert.ok(n.length <= 24 + 11);
});

test('one long word is cut to 24 characters', () => {
  assert.equal(shortName('abcdefghijklmnopqrstuvwxyz0123', day), 'abcdefghijklmnopqrstuvwx_2026-12-10');
});
