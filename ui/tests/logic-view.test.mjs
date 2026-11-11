// Time window maths, search and export of the logic analyser (ui/src/logic/view.ts).
// Run: node --test ui/tests/logic-view.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const V = await import('../src/logic/view.ts');

const near = (a, b, e = 1e-12) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);

test('zoom keeps the time under the pointer fixed', () => {
  const r = V.zoomAbout({ span: 10, end: 20 }, 15, 0.5, 100, false);
  near(r.span, 5); near(r.end, 17.5);
  // the pointer time sits at the same fraction of the window
  near((15 - (r.end - r.span)) / r.span, (15 - 10) / 10);
});
test('zooming in at the live end keeps following', () => {
  assert.equal(V.zoomAbout({ span: 10, end: 100 }, 99.9, 0.5, 100, true).end, null);
  assert.notEqual(V.zoomAbout({ span: 10, end: 50 }, 45, 0.5, 100, true).end, null);
  assert.notEqual(V.zoomAbout({ span: 10, end: 100 }, 99, 2, 100, true).end, null);
});
test('pan back holds, pan forward to the live end follows again', () => {
  const a = V.panWindow({ span: 10, end: 100 }, -0.5, 100);
  near(a.end, 95);
  const b = V.panWindow({ span: 10, end: 95 }, 0.5, 100);
  assert.equal(b.end, null);
});
test('drag moves the window opposite to the pointer', () => {
  const r = V.dragWindow({ span: 10, end: 50 }, 100, 1000, 100);
  near(r.end, 49); near(r.span, 10);
  assert.equal(V.dragWindow({ span: 10, end: 99 }, -500, 1000, 100).end, null);
});
test('clampEnd keeps the window in the recording', () => {
  assert.equal(V.clampEnd(200, 10, 0, 100), 100);
  assert.equal(V.clampEnd(-5, 10, 0, 100), 10);
  assert.equal(V.clampEnd(-5, 10, NaN, 100), -5);
});
test('fit: whole recording when paused, automatic when running', () => {
  const p = V.fitView(false, 1, 11);
  near(p.span, 10); assert.equal(p.end, null);
  assert.deepEqual(V.fitView(true, 1, 11), { span: null, end: null });
  assert.deepEqual(V.fitView(false, NaN, 11), { span: null, end: null });
});
test('scrub centres the window', () => {
  const r = V.centreOn(10, 50, 0, 100);
  near(r.end, 55);
  assert.equal(V.centreOn(10, 99, 0, 100).end, null);
  near(V.centreOn(10, 0, 0, 100).end, 10);
});
test('cursors', () => {
  const c = V.defaultCursors(0, 9); near(c.a, 3); near(c.b, 6);
  assert.equal(V.cursorNear({ a: 3, b: 6 }, 3.1, 0.2), 'a');
  assert.equal(V.cursorNear({ a: 3, b: 6 }, 5.9, 0.2), 'b');
  assert.equal(V.cursorNear({ a: 3, b: 6 }, 4.5, 0.2), null);
  assert.equal(V.cursorNear({ a: null, b: null }, 4.5, 10), null);
});

const A = [
  { t0: 0.003, t1: 0.004, track: 'UART RX', kind: 'data', value: 0x48, bits: 8, text: '0x48' },
  { t0: 0.001, t1: 0.002, track: 'UART RX', kind: 'data', value: 0x1f, bits: 8, text: '0x1F' },
  { t0: 0.005, t1: 0.006, track: 'UART RX', kind: 'error', text: 'framing', err: 'Bad stop bit' },
];
test('search by number, hex, character and text', () => {
  assert.deepEqual(V.searchAnns(A, '0x1f', 'hex').map(a => a.t0), [0.001]);
  assert.deepEqual(V.searchAnns(A, '72', 'hex').map(a => a.t0), [0.003]);
  assert.deepEqual(V.searchAnns(A, 'b11111', 'hex').map(a => a.t0), [0.001]);
  assert.deepEqual(V.searchAnns(A, 'H', 'hex').map(a => a.t0), [0.003, 0.005].filter(x => x === 0.003));
  assert.deepEqual(V.searchAnns(A, 'stop bit', 'hex').map(a => a.t0), [0.005]);
  assert.deepEqual(V.searchAnns(A, '', 'hex'), []);
  assert.deepEqual(V.searchAnns(A, 'data', 'hex').map(a => a.t0), [0.001, 0.003]);
});
test('next match wraps round', () => {
  const t = [1, 2, 3];
  assert.equal(V.nextMatch(t, 1, 1), 1);
  assert.equal(V.nextMatch(t, 3, 1), 0);
  assert.equal(V.nextMatch(t, 2, -1), 0);
  assert.equal(V.nextMatch(t, 1, -1), 2);
  assert.equal(V.nextMatch([], 1, 1), -1);
});
test('csv of frames and edges', () => {
  const c = V.annsCsv(A, 'hex').split('\n');
  assert.equal(c[0], 'start_s,end_s,track,kind,value,error');
  assert.ok(c[1].startsWith('0.001'));
  assert.ok(c[3].endsWith('Bad stop bit'));
  const e = V.edgesCsv([{ name: 'A', t: [1, 3], v: [1, 0], base: 0 }, { name: 'B,x', t: [2], v: [NaN], base: 1 }]).split('\n');
  assert.equal(e[0], 'time_s,A,"B,x"');
  assert.equal(e[1], 'start,0,1');
  assert.equal(e[2], '1.00000000,1,1');
  assert.equal(e[3], '2.00000000,1,X');
  assert.equal(e[4], '3.00000000,0,X');
});
test('constrain keeps a held window inside the recording', () => {
  assert.deepEqual(V.constrain({ span: 10, end: null }, 0, 100), { span: 10, end: null });
  assert.equal(V.constrain({ span: 10, end: 3 }, 0, 100).end, 10);
  assert.equal(V.constrain({ span: 10, end: 99.9 }, 0, 100).end, null);
  assert.equal(V.constrain({ span: 500, end: 40 }, 0, 100).end, null);
  assert.equal(V.constrain({ span: 10, end: 50 }, 0, 100).end, 50);
});
