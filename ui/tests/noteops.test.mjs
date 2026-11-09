// What an in-place text note edit writes (ui/src/editor/noteops.ts): one op list per edit, so one undo step.
// Run: node --test ui/tests/noteops.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteOps, stepSize } from '../src/editor/noteops.ts';

const F = { size: 0.6, bold: false, align: 'left' };

test('a new note is one graphic op; an empty one places nothing', () => {
  assert.deepEqual(noteOps(-1, null, [3, 4], 'Hello\nthere', F), [{ op: 'graphic', g: { kind: 'text', at: [3, 4], text: 'Hello\nthere', size: 0.6 } }]);
  assert.deepEqual(noteOps(-1, null, [3, 4], '  \n ', F), []);
  const [op] = noteOps(-1, null, [1, 2], 'X', { size: 1.2, bold: true, align: 'center' });
  assert.deepEqual(op.g, { kind: 'text', at: [1, 2], text: 'X', size: 1.2, bold: true, align: 'center' });
});

test('an edit sets only what changed; an emptied note is removed', () => {
  const was = { kind: 'text', at: [0, 0], text: 'old', bold: true, align: 'right' };
  assert.deepEqual(noteOps(2, was, [0, 0], 'old', { size: 0.6, bold: true, align: 'right' }), []);
  assert.deepEqual(noteOps(2, was, [0, 0], 'new', { size: 1, bold: false, align: 'left' }), [
    { op: 'set', id: 'gr:2', key: 'text', value: 'new' },
    { op: 'set', id: 'gr:2', key: 'size', value: 1 },
    { op: 'set', id: 'gr:2', key: 'bold', value: undefined },
    { op: 'set', id: 'gr:2', key: 'align', value: undefined },
  ]);
  assert.deepEqual(noteOps(2, was, [0, 0], '', F), [{ op: 'del', ids: ['gr:2'] }]);
});

test('size steps', () => {
  assert.equal(stepSize(0.6, 1), 0.8);
  assert.equal(stepSize(0.6, -1), 0.5);
  assert.equal(stepSize(0.7, 1), 0.8);
  assert.equal(stepSize(0.7, -1), 0.6);
  assert.equal(stepSize(3, 1), 3);
  assert.equal(stepSize(0.4, -1), 0.4);
});
