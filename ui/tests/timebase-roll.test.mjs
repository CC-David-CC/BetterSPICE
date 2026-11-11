// The timebase slider rolls past its ends into the next or previous unit (ui/src/shell/timebaseRoll.ts).
// Run: node --test ui/tests/timebase-roll.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const T = await import('../src/shell/timebaseRoll.ts');
const ns = 1e-9, us = 1e-6, ms = 1e-3;
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.abs(b);

test('inside the unit the unit stays, the ends included', () => {
  for (const [v, u] of [[1 * ns, ns], [200 * ns, ns], [1000 * ns, ns], [1 * us, us], [500 * us, us]]) {
    const r = T.rollTimebase(Math.log10(v), u);
    assert.equal(r.unit, u); assert.ok(close(r.value, v), `${v} -> ${r.value}`);
  }
});
test('past the right end the drag rolls into the next unit and goes on', () => {
  const r = T.rollTimebase(Math.log10(1100 * ns), ns);
  assert.equal(r.unit, us); assert.ok(close(r.value, 1.1 * us), String(r.value));
  // the next step of the same drag is read in the new unit
  const r2 = T.rollTimebase(Math.log10(20 * us), r.unit);
  assert.equal(r2.unit, us); assert.ok(close(r2.value, 20 * us));
  // several units in one long drag
  const r3 = T.rollTimebase(Math.log10(3 * ms), ns);
  assert.equal(r3.unit, ms); assert.ok(close(r3.value, 3 * ms), String(r3.value));
});
test('past the left end the drag rolls into the previous unit', () => {
  const r = T.rollTimebase(Math.log10(900 * ns), us);
  assert.equal(r.unit, ns); assert.ok(close(r.value, 900 * ns), String(r.value));
});
test('the whole range stops at 1 ps/s and 10 s/s', () => {
  assert.ok(close(T.rollTimebase(-20, 1e-12).value, 1e-12));
  assert.ok(close(T.rollTimebase(5, 1).value, 10));
  assert.equal(T.rollTimebase(5, 1).unit, 1);
});
test('a drag of the full slider width moves one unit (three decades)', () => {
  const lg = T.dragLg(Math.log10(1 * ns), 100, 100, ns);
  assert.ok(Math.abs(lg - Math.log10(1 * us)) < 1e-12);
  // the s unit spans one decade (1 ... 10 s/s): its width is one decade
  assert.ok(Math.abs(T.dragLg(0, 50, 100, 1) - 0.5) < 1e-12);
});
