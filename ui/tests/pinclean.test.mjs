// Run: node --test ui/tests/pinclean.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { cleanPins } = await import('../src/panels/library/pinclean.ts');

test('a comment on the .subckt line is not a pin list', () => {
  assert.deepEqual(cleanPins(['1', '2', '3', '**Changes', 'my', 'be', 'required', 'on', 'this', 'line**']), ['1', '2', '3']);
  assert.deepEqual(cleanPins(['2', '1', '4', '5', '3', '**********************************************************']), ['2', '1', '4', '5', '3']);
});
test('real pin names are kept, also with $ and digits', () => {
  assert.deepEqual(cleanPins(['G', '$N_0002']), ['G', '$N_0002']);
  assert.deepEqual(cleanPins(['In', 'Aj', 'Out']), ['In', 'Aj', 'Out']);
  assert.deepEqual(cleanPins([]), []);
});
