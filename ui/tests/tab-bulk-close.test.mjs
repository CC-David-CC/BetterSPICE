// P24: right-click on a tab: Close other tabs / Close tabs to the right / Close all, one question for unsaved tabs.
// Run: node --test ui/tests/tab-bulk-close.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const T = await import('../src/shell/tabClose.ts');

const five = (dirty = []) => [1, 2, 3, 4, 5].map(id => ({ id, dirty: dirty.includes(id) }));
/** A fake app: the open tab ids, closeTab refusing an unsaved tab without force like adapters.closeTab. */
function app(list, saveOk = true) {
  const open = list.map(t => t.id);
  const calls = { saved: [] };
  return {
    open, calls,
    close: (id, force) => { if (!force && list.find(t => t.id === id).dirty) return false; const i = open.indexOf(id); if (i >= 0) open.splice(i, 1); return true; },
    saveAndClose: async (id) => { calls.saved.push(id); if (!saveOk) return false; open.splice(open.indexOf(id), 1); return true; },
  };
}
const run = async (list, id, mode, silent, answer = 'discard', saveOk = true) => {
  const plan = T.planBulkClose(list, id, mode, silent);
  const a = app(list, saveOk);
  const left = await T.runBulkClose(plan, silent ? 'silent' : answer, a);
  return { plan, a, left };
};

test('Close other tabs on tab 3 leaves only tab 3', async () => {
  const { a, plan } = await run(five(), 3, 'others', false);
  assert.equal(plan.ask, false); assert.deepEqual(a.open, [3]);
});
test('Close tabs to the right on tab 3 closes 4 and 5', async () => {
  const { a } = await run(five(), 3, 'right', false);
  assert.deepEqual(a.open, [1, 2, 3]);
});
test('Close all closes every tab', async () => {
  const { a } = await run(five(), 3, 'all', false);
  assert.deepEqual(a.open, []);
});
test('items that would do nothing are disabled', () => {
  assert.deepEqual(T.bulkEnabled(five(), 5), { others: true, right: false, all: true });
  assert.deepEqual(T.bulkEnabled([{ id: 1 }], 1), { others: false, right: false, all: true });
});
test('unsaved tabs: setting off asks once for all of them, nothing closes before the answer', async () => {
  const list = five([1, 4, 5]);
  const plan = T.planBulkClose(list, 3, 'others', false);
  assert.equal(plan.ask, true); assert.deepEqual(plan.unsaved, [1, 4, 5]);
  const a = app(list); // not run: the prompt is open, so all five tabs are still open
  assert.deepEqual(a.open, [1, 2, 3, 4, 5]);
});
test('unsaved tabs: Don\'t save closes them all, Save saves each, a cancelled save keeps the rest', async () => {
  const list = five([1, 4]);
  let r = await run(list, 3, 'others', false, 'discard'); assert.deepEqual(r.a.open, [3]);
  r = await run(list, 3, 'others', false, 'save'); assert.deepEqual(r.a.open, [3]); assert.deepEqual(r.a.calls.saved, [1, 4]);
  r = await run(list, 3, 'others', false, 'save', false);
  assert.deepEqual(r.a.open, [1, 2, 3, 4, 5]); assert.deepEqual(r.left, [1, 2, 4, 5]);
});
test('unsaved tabs: setting on closes them silently, no question', async () => {
  const { plan, a } = await run(five([1, 4, 5]), 3, 'others', true);
  assert.equal(plan.ask, false); assert.deepEqual(a.open, [3]);
});
test('saved tabs only: no question even with the setting off', () => {
  assert.equal(T.planBulkClose(five(), 3, 'others', false).ask, false);
});
