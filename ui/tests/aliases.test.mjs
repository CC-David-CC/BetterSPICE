// Alias resolution of old catalog ids (ui/src/panels/library/aliases.ts). Run: node --test ui/tests/aliases.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveAlias } from '../src/panels/library/aliases.ts';

test('old ids resolve to their keeper, through chains', () => {
  const a = { dup1: 'keep1', old0: 'dup2', dup2: 'keep2' };
  assert.equal(resolveAlias('dup1', a), 'keep1');
  assert.equal(resolveAlias('old0', a), 'keep2');
  assert.equal(resolveAlias('keep1', a), 'keep1');
  assert.equal(resolveAlias('unknown', a), 'unknown');
});

test('cycles and inherited keys leave the id unchanged', () => {
  assert.equal(resolveAlias('c1', { c1: 'c2', c2: 'c1' }), 'c1');
  assert.equal(resolveAlias('toString', {}), 'toString');
  assert.equal(resolveAlias('__proto__', {}), '__proto__');
});
