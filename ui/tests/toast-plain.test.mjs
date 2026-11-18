// Toasts (BRK-09): the same message while it is up is one toast, the refused-edit author tag is not shown, and a file's raw
// parser text is turned into words. Run: node --test ui/tests/toast-plain.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const store = new Map();
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), clear: () => store.clear() };
const U = await import('../src/state/ui.ts');
const clear = () => { for (const t of [...U.toasts.peek()]) U.dismissToast(t.id); };

test('the same toast three times is one toast', () => {
  clear();
  for (let i = 0; i < 3; i++) U.showToast('Could not open x.bsc: it is empty');
  assert.equal(U.toasts.peek().length, 1);
  U.showToast('Something else');
  U.showToast('Could not open x.bsc: it is empty');
  assert.deepEqual(U.toasts.peek().map(t => t.text), ['Something else', 'Could not open x.bsc: it is empty']);
  clear();
});
test('a refused edit does not show the internal author tag', () => {
  clear();
  U.showToast('Edit rejected (user): label needs a name');
  const t = U.toasts.peek()[0].text;
  assert.ok(!/rejected \(|\(user\)/.test(t), t);
  assert.ok(t.includes('label needs a name'), t);
  clear();
});
test('a JSON parser message becomes plain words', () => {
  let err; try { JSON.parse('<^binary'); } catch (e) { err = e; }
  assert.ok(!/Unexpected token/.test(U.plainFileError(err)));
  assert.match(U.plainFileError(err), /not a BetterSPICE file/);
  assert.equal(U.plainFileError(new Error('Cannot write the file: disk full')), 'Cannot write the file: disk full');
});
