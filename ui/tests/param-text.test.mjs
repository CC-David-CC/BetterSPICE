// Agent edits store numbers: engineering text for a numeric parameter is stored as the number the engine reads
// (ui/src/engine/paramtext.ts, used by docops applyOp; the CLI's doc.rs reads crates/bs-cli/src/param_kinds.json).
// Run: node --test ui/tests/param-text.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const T = await import('../src/engine/paramtext.ts');
const kinds = JSON.parse(fs.readFileSync(new URL('../../crates/bs-cli/src/param_kinds.json', import.meta.url), 'utf8'));
const text = new Set(kinds.str);
const store = (type, key, v) => T.storedParam(v, (kinds.num[type] ?? []).includes(key) && !text.has(key), text.has(key), 'X1', key);

test('engineering text for a numeric parameter becomes its number (SPICE rules)', () => {
  assert.equal(store('cap', 'c', '10n'), 1e-8);
  assert.equal(store('res', 'r', '100k'), 1e5);
  assert.equal(store('res', 'r', '2.2meg'), 2.2e6);
  assert.equal(store('res', 'r', '1M'), 1e-3, 'SPICE: M is milli, meg is mega');
  assert.equal(store('vdc', 'v', '5V'), 5);
  assert.equal(store('cap', 'c', '4.7e-6'), 4.7e-6);
  assert.equal(store('res', 'r', ' 470 '), 470);
});
test('text that is not a number is refused for a numeric parameter, with the fix in the message', () => {
  assert.throws(() => store('res', 'r', 'abc'), /X1\.r needs a number, not "abc"\. Write 10n, 100k/);
  assert.throws(() => store('cap', 'c', ''), /X1\.c needs a number, not ""\. Write 10n/);
});
test('numbers, null and booleans pass; "auto" is kept', () => {
  assert.equal(store('res', 'r', 1000), 1000);
  assert.equal(store('res', 'r', null), null);
  assert.equal(store('nmos', 'vdmos', true), true);
  assert.equal(store('res', 'r', 'auto'), 'auto');
});
test('text keys keep their text, even when it looks like a number', () => {
  assert.ok(text.has('net') && text.has('code'));
  assert.equal(store('gnd', 'net', '5V'), '5V');
  assert.equal(store('mcu', 'code', '1'), '1');
});
test('a key the catalog does not know (a vendor model parameter) is read as a number only when it is one', () => {
  assert.equal(store('npn', 'cje', '10p'), 1e-11);
  assert.equal(store('npn', 'model', '2N3904'), '2N3904');
  assert.equal(store('npn', 'model', 'BC547B'), 'BC547B');
  assert.equal(store('npn', 'note', 'hello'), 'hello');
});
test('a model reference keeps its text even when it reads as a number (catalog ids such as 7072060977862815)', () => {
  assert.equal(store('diode', 'modelId', '7072060977862815'), '7072060977862815');
  assert.equal(store('diode', 'modelId', '0954232024e4669c'), '0954232024e4669c');
  assert.equal(store('diode', 'model', '1000'), '1000');
  assert.equal(store('subckt', 'lib', '123'), '123');
  assert.equal(store('npn', 'cje', '10p'), 1e-11);
});
