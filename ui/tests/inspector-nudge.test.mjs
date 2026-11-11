// Keyboard nudging in the Inspector (ui/src/panels/inspector/nudge.ts) and its field headings and reset rule
// (ui/src/panels/inspector/groups.ts). Run: node --test ui/tests/inspector-nudge.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { nudge, nudgeStep, nudgeFactor } = await import('../src/panels/inspector/nudge.ts');
const { groupFields, groupOfKey, differs } = await import('../src/panels/inspector/groups.ts');

const up = (v, keys, opts) => nudge(v, 1, keys, opts), down = (v, keys, opts) => nudge(v, -1, keys, opts);

test('one step is one in the second significant digit of the decade moved into', () => {
  assert.equal(up(4700), 4800);
  assert.equal(down(4700), 4600);
  assert.equal(up(82000), 83000);
  assert.equal(up(1), 1.1);
  assert.equal(down(1), 0.99); // going down from 1.0 moves into the decade below
  assert.equal(up(9.9), 10);
  assert.equal(down(10), 9.9);
  assert.equal(up(1.07e-6), 1.1e-6); // the next step of the decade: 0.1 µ
  assert.equal(up(1.07e-6, { ctrl: true }), 1.08e-6);
  assert.equal(up(-5), -4.9);
  assert.equal(down(-5), -5.1);
});

test('Shift moves ten steps, Ctrl a tenth of a step, both together one step', () => {
  assert.equal(nudgeFactor({ shift: true }), 10);
  assert.equal(nudgeFactor({ ctrl: true }), 0.1);
  assert.equal(nudgeFactor({ shift: true, ctrl: true }), 1);
  assert.equal(up(82000, { shift: true }), 92000);
  assert.equal(up(82000, { ctrl: true }), 82100);
  assert.equal(up(82000, { shift: true, ctrl: true }), 83000);
  assert.equal(up(4700, { shift: true }), 5700);
  assert.equal(down(1.5, { shift: true }), 0.5);
  assert.equal(down(1, { shift: true }), 0.9);
  assert.equal(down(1, { ctrl: true }), 0.999);
  assert.equal(nudgeStep(82000, 1, { ctrl: true }), 100);
});

test('a decade step never crosses zero', () => {
  let v = 0.15;
  for (let k = 0; k < 40; k++) { v = down(v, { shift: true }); assert.ok(v > 0, `stayed positive, got ${v}`); }
  assert.equal(up(0), 0.1);
  assert.equal(down(0, { ctrl: true }), -0.01);
});

test('a field with its own step: linear, x10 and x0.1, whole numbers stay whole', () => {
  assert.equal(up(0.5, {}, { step: 0.01 }), 0.51);
  assert.equal(up(0.5, { shift: true }, { step: 0.01 }), 0.6);
  assert.equal(up(0.5, { ctrl: true }, { step: 0.01 }), 0.501);
  assert.equal(up(81.9, {}, { step: 1 }), 82); // the next whole step
  assert.equal(up(81.9, { shift: true }, { step: 1 }), 91);
  assert.equal(down(81.9, {}, { step: 1 }), 81);
  assert.equal(up(4750), 4800);
  assert.equal(down(4750), 4700);
  assert.equal(up(12, {}, { step: 1, limit: { int: true } }), 13);
  assert.equal(up(12, { shift: true }, { step: 1, limit: { int: true } }), 22);
  assert.equal(up(12, { ctrl: true }, { step: 1, limit: { int: true } }), 13); // never a fraction of a bit
});

test('limits: past ge / le it stops on the limit, at a gt limit it stays put', () => {
  // duty in %: 0 ... 100
  assert.equal(up(95, { shift: true }, { step: 1, limit: { ge: 0, le: 100 } }), 100);
  assert.equal(down(3, { shift: true }, { step: 1, limit: { ge: 0, le: 100 } }), 0);
  // efficiency: above 0, at most 1
  assert.equal(down(0.05, { shift: true }, { step: 0.01, limit: { gt: 0, le: 1 } }), 0.05);
  assert.equal(up(0.95, { shift: true }, { step: 0.01, limit: { gt: 0, le: 1 } }), 1);
  // a positive value nudged by decades never reaches its gt 0 limit
  assert.equal(down(1e-9, {}, { limit: { gt: 0 } }), 9.9e-10);
  assert.ok(Number.isNaN(up(NaN)));
});

test('headings: Levels, Timing, Edges for a square source, main field first, Start delay under Timing', () => {
  const keys = ['vlo', 'vhi', 'freq', 'duty', 'rise', 'fall', 'delay'];
  const g = groupFields(keys, k => groupOfKey('vsquare', undefined, k));
  assert.deepEqual(g.map(x => [x.group, x.items]), [['Levels', ['vlo', 'vhi']], ['Timing', ['freq', 'duty', 'delay']], ['Edges', ['rise', 'fall']]]);
  // a sine: the amplitude (main) stays first
  const s = groupFields(['amp', 'freq', 'offset', 'phase', 'delay'], k => groupOfKey('vsin', undefined, k));
  assert.deepEqual(s.map(x => [x.group, x.items]), [['Levels', ['amp', 'offset']], ['Timing', ['freq', 'phase', 'delay']]]);
});

test('headings only where they help, never empty', () => {
  // a resistor (2 fields), a DC source (1 field): none
  assert.deepEqual(groupFields(['r', 'tol'], k => groupOfKey('res', undefined, k)), [{ group: '', items: ['r', 'tol'] }]);
  assert.deepEqual(groupFields(['v'], k => groupOfKey('vdc', undefined, k)), [{ group: '', items: ['v'] }]);
  assert.deepEqual(groupFields([], () => 'X'), []);
  // a diode's four fields have no headings of their own
  assert.equal(groupFields(['n', 'bv', 'rs', 'cj0'], k => groupOfKey('diode', undefined, k))[0].group, '');
  // an op-amp: Speed and DC
  assert.deepEqual(groupFields(['gbw', 'slew', 'rail', 'vos'], k => groupOfKey('opamp', undefined, k)).map(x => [x.group, x.items]), [['Speed', ['gbw', 'slew']], ['DC', ['rail', 'vos']]]);
  // a regulator: its kind stays on top with no heading, then Output and Limits
  assert.deepEqual(groupFields(['kind', 'vset', 'vdo', 'ilim'], k => groupOfKey('reg', undefined, k)).map(x => [x.group, x.items]), [['', ['kind']], ['Output', ['vset', 'vdo']], ['Limits', ['ilim']]]);
  // single-field headings only (no heading over two fields or more): none
  assert.equal(groupFields(['a', 'b', 'c', 'd'], k => ({ a: 'A', b: 'B', c: 'C', d: 'D' })[k]).length, 1);
  // a def's own group wins
  assert.equal(groupOfKey('res', undefined, 'tol', 'Tolerance'), 'Tolerance');
});

test('reset shows for a value that differs from the default', () => {
  assert.equal(differs(undefined, 1000), false);
  assert.equal(differs(1000, 1000), false);
  assert.equal(differs('1k', 1000), false);
  assert.equal(differs(4700, 1000), true);
  assert.equal(differs(1e-9 * (1 + 1e-12), 1e-9), false);
  assert.equal(differs(0.819, 0.5), true);
  // a field that can be unset (no default of its own): any value set is a change
  assert.equal(differs(2.5, undefined), true);
  assert.equal(differs('', undefined), false);
  assert.equal(differs('from0', 'from0'), false);
  assert.equal(differs('custom', 'from0'), true);
  assert.equal(differs(100, Infinity), true);
});
