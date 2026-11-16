// Start-up session restore (ui/src/state/sessionCore.ts): what is kept per tab, what a restart reopens.
// Run: node --test ui/tests/session-restore.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const S = await import('../src/state/sessionCore.ts');

const tab = (o) => ({ title: 'x.bsc', path: null, dirty: false, text: '{"bsc":1}', ...o });
const three = [
  tab({ title: 'saved.bsc', path: 'C:/work/saved.bsc' }),
  tab({ title: 'rc low-pass', example: true }),
  tab({ title: 'untitled.bsc', dirty: true, text: '{"bsc":1,"parts":[1]}' }),
];

test('a clean file on disk keeps only its path; examples and new circuits keep their text', () => {
  const s = S.buildSession(three, 2, 5);
  assert.equal(s.tabs[0].kind, 'file'); assert.equal(s.tabs[0].text, undefined);
  assert.equal(s.tabs[1].kind, 'copy'); assert.equal(s.tabs[1].example, true); assert.ok(s.tabs[1].text);
  assert.equal(s.tabs[2].kind, 'copy'); assert.equal(s.tabs[2].dirty, true);
  assert.equal(s.active, 2);
});

test('a file with unsaved edits keeps its text and its path', () => {
  const s = S.buildSession([tab({ path: '/home/a/b.bsc', dirty: true, text: 'EDITED' })], 0);
  assert.deepEqual([s.tabs[0].kind, s.tabs[0].path, s.tabs[0].text, s.tabs[0].dirty], ['file', '/home/a/b.bsc', 'EDITED', true]);
});

test('a browser file (a bare name) is kept as a copy', () => {
  const s = S.buildSession([tab({ path: 'filter.bsc' })], 0);
  assert.equal(s.tabs[0].kind, 'copy'); assert.equal(s.tabs[0].path, 'filter.bsc');
});

test('three tabs round-trip through storage in order with the active one', () => {
  const raw = JSON.stringify(S.buildSession(three, 1, 7));
  const back = S.parseSession(raw);
  assert.deepEqual(back.tabs.map(t => t.title), ['saved.bsc', 'rc low-pass', 'untitled.bsc']);
  const plan = S.planRestore(back, false);
  assert.equal(plan.tabs.length, 3); assert.equal(plan.active, 1);
});

test('damaged or unknown storage is nothing to restore', () => {
  for (const raw of [null, '', 'not json', '{}', '{"v":2,"tabs":[]}', '{"v":1,"tabs":[]}', '{"v":1,"tabs":[{"kind":"file","title":"a"}]}'])
    assert.equal(S.parseSession(raw), null, String(raw));
});

test('entries that cannot be read are dropped and the active tab follows its entry', () => {
  const raw = JSON.stringify({ v: 1, time: 1, active: 2, tabs: [{ kind: 'bogus', title: 'a' }, { kind: 'file', title: 'b', path: '/b.bsc', dirty: false }, { kind: 'copy', title: 'c', path: null, dirty: false, text: '{}' }] });
  const s = S.parseSession(raw);
  assert.deepEqual(s.tabs.map(t => t.title), ['b', 'c']); assert.equal(s.active, 1);
});

test("after Don't save, unsaved edits are not brought back", () => {
  const s = S.buildSession([tab({ title: 'a.bsc', path: 'C:/a.bsc', dirty: true, text: 'EDITED' }), tab({ title: 'new', dirty: true }), tab({ title: 'b.bsc', path: 'C:/b.bsc' })], 1);
  const plan = S.planRestore(s, true);
  assert.deepEqual(plan.tabs.map(t => [t.title, t.kind, t.dirty]), [['a.bsc', 'file', false], ['b.bsc', 'file', false]]);
  assert.equal(plan.tabs[0].text, undefined);
  assert.equal(plan.active, 0); // the shown tab was dropped: the nearest one before it
});

test('the shown tab is clamped', () => {
  assert.equal(S.buildSession([tab({})], 9).active, 0);
  assert.equal(S.planRestore({ v: 1, time: 0, active: 0, tabs: [] }, false).active, 0);
});

test('absolute paths: Windows drive, UNC and POSIX are on disk, a bare name is not', () => {
  for (const p of ['C:/a.bsc', 'D:\\a.bsc', '\\\\srv\\a.bsc', '/home/a.bsc']) assert.equal(S.isAbsolutePath(p), true, p);
  for (const p of ['a.bsc', 'sub/a.bsc', '', null]) assert.equal(S.isAbsolutePath(p), false, String(p));
});

test('the note for skipped files is short and names them', () => {
  assert.equal(S.skippedNote([]), '');
  assert.equal(S.skippedNote([{ title: 'a.bsc', why: 'the file is missing' }]), 'a.bsc was not reopened: the file is missing.');
  assert.match(S.skippedNote([{ title: 'a', why: 'x' }, { title: 'b', why: 'y' }]), /^2 files were not reopened \(a, b\)/);
});

test('the unsaved circuits a start reopened are said, with the time they were kept (FX5)', () => {
  assert.equal(S.reopenedNote(0, 'then'), '');
  assert.equal(S.reopenedNote(1, '11/16/2026, 02:00:00'), 'Reopened 1 unsaved circuit from 11/16/2026, 02:00:00. Save to keep it.');
  assert.equal(S.reopenedNote(3, 'then'), 'Reopened 3 unsaved circuits from then. Save to keep them.');
});
