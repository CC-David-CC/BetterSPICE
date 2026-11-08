// Console model: levels, channels, search, grouping and text export (ui/src/panels/console/console-model.ts).
// Run: node --test ui/tests/console-model.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const M = await import('../src/panels/console/console-model.ts');

let id = 1;
const L = (part, text, level = 'log', simTime, time = Date.UTC(2026, 10, 8, 12, 0, 0)) => ({ id: id++, time, simTime, part, level, text });
const kinds = new Map([['U1', 'ctrl'], ['M1', 'mcu'], ['B1', 'usb_uart']]);
const lines = [
  L('U1', 'duty = 0.5', 'log', 1e-3), L('U1', 'duty = 0.5', 'log', 2e-3), L('U1', 'duty = 0.5', 'log', 3e-3), L('U1', 'duty = 0.6', 'log', 4e-3),
  L('M1', 'got 12'), L('B1', 'hello from the MCU'), L('B1', '→ ping'), L('U1', "line 4 col 18: variable 'erro' not found", 'error', 6e-3), L('', 'Restarted after an edit', 'warn'),
];

test('levels: log is info, warn and error keep their level; the counts add up', () => {
  assert.deepEqual(lines.map(M.levelOf), ['info', 'info', 'info', 'info', 'info', 'info', 'info', 'error', 'warn']);
  assert.deepEqual(M.levelCounts(lines), { info: 7, warn: 1, error: 1 });
});

test('channels come from the type of the part a line names', () => {
  assert.deepEqual(lines.map(l => M.channelOf(l, kinds)), ['log', 'log', 'log', 'log', 'mcu', 'serial', 'serial', 'log', 'log']);
});

test('level and channel filters', () => {
  const only = (f) => lines.filter(l => M.matches(l, f, kinds)).length;
  assert.equal(only(M.FILTER_ALL), 9);
  assert.equal(only({ ...M.FILTER_ALL, levels: { info: false, warn: true, error: true } }), 2);
  assert.equal(only({ ...M.FILTER_ALL, levels: { info: false, warn: false, error: true } }), 1);
  assert.equal(only({ ...M.FILTER_ALL, channels: { log: false, mcu: true, serial: true } }), 3);
  assert.equal(only({ ...M.FILTER_ALL, channels: { log: false, mcu: false, serial: true } }), 2);
  assert.equal(only({ ...M.FILTER_ALL, levels: { info: false, warn: false, error: false } }), 0);
});

test('search: words are ANDed, case is ignored, -word excludes, "phrase" and part:ID work', () => {
  const n = (search) => lines.filter(l => M.matches(l, { ...M.FILTER_ALL, search }, kinds)).length;
  assert.equal(n('DUTY'), 4);
  assert.equal(n('duty 0.6'), 1);
  assert.equal(n('duty -0.5'), 1);
  assert.equal(n('"duty = 0.5"'), 3);
  assert.equal(n('part:U1'), 5);
  assert.equal(n('part:u1 error'), 1);
  assert.equal(n('-part:U1'), 4);
  assert.equal(n('hello'), 1);
  assert.equal(n('warn'), 1);   // the level name is searchable
  assert.equal(n('   '), 9);
  assert.equal(n('nothing like this'), 0);
});

test('repeats: consecutive identical lines group with a count, the first time stays and the last is kept', () => {
  const g = M.groupRepeats(lines);
  assert.deepEqual(g.map(x => x.count), [3, 1, 1, 1, 1, 1, 1]);
  assert.equal(g[0].first.simTime, 1e-3); assert.equal(g[0].last.simTime, 3e-3);
  // not consecutive: a different line between two equal ones keeps both groups
  const x = M.groupRepeats([L('U1', 'a'), L('U1', 'b'), L('U1', 'a')]);
  assert.deepEqual(x.map(y => y.count), [1, 1, 1]);
  // the same text from another part or at another level is not a repeat
  assert.deepEqual(M.groupRepeats([L('U1', 'a'), L('U2', 'a'), L('U2', 'a', 'error')]).map(y => y.count), [1, 1, 1]);
  assert.equal(M.groupRepeats(lines, false).length, 9);
  assert.deepEqual(M.groupRepeats([]), []);
});

test('grouping after a filter groups what remains (lines hidden in between do not break a run)', () => {
  const mixed = [L('U1', 'x'), L('M1', 'noise'), L('U1', 'x')];
  const kept = mixed.filter(l => M.matches(l, { ...M.FILTER_ALL, channels: { log: true, mcu: false, serial: true } }, kinds));
  assert.deepEqual(M.groupRepeats(kept).map(g => g.count), [2]);
});

test('time text: wall time to the millisecond, simulated time with a unit prefix', () => {
  assert.match(M.wallTime(Date.UTC(2026, 10, 8, 12, 0, 0)), /^\d\d:\d\d:\d\d\.000$/);
  assert.equal(M.simTimeText(1.25e-3), 't = 1.25 ms');
  assert.equal(M.simTimeText(2), 't = 2 s');
  assert.equal(M.simTimeText(3.3e-6), 't = 3.3 us');
  assert.equal(M.simTimeText(0), 't = 0 s');
  assert.equal(M.simTimeText(undefined), '');
  assert.equal(M.simTimeText(NaN), '');
});

test('copy and save text: one line per group, tab separated, with the repeat count', () => {
  const t = M.formatLines(M.groupRepeats(lines)).split('\n');
  assert.equal(t.length, 7);
  const c = t[0].split('\t');
  assert.equal(c.length, 5); assert.equal(c[1], 't = 1 ms'); assert.equal(c[2], 'U1'); assert.equal(c[3], 'INFO'); assert.equal(c[4], 'duty = 0.5 (x3)');
  assert.equal(t[4].split('	')[3], 'INFO'); assert.equal(t[5].split('	')[3], 'ERROR');
  assert.equal(t[6].split('	')[3], 'WARN');
});

test('a click names the part: the part field, else a part id found in the text', () => {
  const ids = new Set(['U1', 'R2', 'M1']);
  assert.deepEqual(M.partsNamed(L('U1', 'x'), ids), ['U1']);
  assert.deepEqual(M.partsNamed(L('', 'R2 is too hot, U1.out0 stuck'), ids), ['R2', 'U1']);
  assert.deepEqual(M.partsNamed(L('GONE', 'nothing here'), ids), []);
  assert.deepEqual(M.partsNamed(L('', 'URL1 R22'), ids), []);
});
