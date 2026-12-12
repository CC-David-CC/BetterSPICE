// The Measurements header badge: no PASS over a result it cannot read (THD, failure estimate, .tf, .sens views).
// Run: node --test ui/tests/measure-badge.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { badgeOf } = await import('../src/panels/measure/measure.ts');

test('no data to judge gives no badge, never All PASS', () => {
  assert.equal(badgeOf([], true), null);
  assert.equal(badgeOf([[{ pass: true }]], false), null);
});

test('judged rows: PASS when none fails, FAIL when one does', () => {
  assert.equal(badgeOf([[{ pass: true }, { pass: null }]], true), 'pass');
  assert.equal(badgeOf([[{ pass: true }], [{ pass: false }]], true), 'fail');
});
