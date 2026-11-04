// A resistor's package and power rating (ui/src/editor/rating.ts). Run: node --test ui/tests/rating.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RES_PACKAGES, CUSTOM_PKG, RATING_PRESETS, ratingOf, overPower, fmtRating, pkgAfterRating, pkgById } from '../src/editor/rating.ts';

test('every package has a distinct id and a positive rating, and the usual sizes are all there', () => {
  assert.equal(new Set(RES_PACKAGES.map(p => p.id)).size, RES_PACKAGES.length);
  assert.ok(RES_PACKAGES.every(p => p.val > 0));
  for (const id of ['SMD 0201', 'SMD 0402', 'SMD 0603', 'SMD 0805', 'SMD 1206', 'SMD 1210', 'SMD 2010', 'SMD 2512', 'Axial 1/8 W', 'Axial 1/4 W', 'Axial 1/2 W', 'Axial 1 W', 'Axial 2 W', 'Axial 3 W', 'Axial 5 W', 'TO-220']) assert.ok(pkgById(id), id);
  assert.equal(pkgById('Axial 1/4 W').val, 0.25);
  assert.ok([...RATING_PRESETS].sort((a, b) => a - b).every((v, i) => v === RATING_PRESETS[i]));
});

test('a part with no rating has none: missing, empty, zero, negative or not a number', () => {
  for (const prated of [undefined, null, '', ' ', 0, -1, NaN, 'abc']) assert.equal(ratingOf({ prated }), undefined, String(prated));
  assert.equal(ratingOf({ prated: 0.25 }), 0.25);
  assert.equal(ratingOf({ prated: '0.5' }), 0.5);
});

test('over power: the absolute reading above the rating, never without a rating', () => {
  assert.equal(overPower(1.2, 0.25), true);
  assert.equal(overPower(-1.2, 0.25), true);
  assert.equal(overPower(0.25, 0.25), false);     // at the rating is not over it
  assert.equal(overPower(0.2, 0.25), false);
  assert.equal(overPower(1e9, undefined), false);  // no rating, no warning
  assert.equal(overPower(NaN, 0.25), false);
  assert.equal(overPower(Infinity, 0.25), false);
});

test('ratings read as datasheets write them', () => {
  assert.equal(fmtRating(0.125), '1/8 W');
  assert.equal(fmtRating(0.25), '1/4 W');
  assert.equal(fmtRating(0.5), '1/2 W');
  assert.equal(fmtRating(1), '1 W');
  assert.equal(fmtRating(0.1), '0.1 W');
  assert.equal(fmtRating(20), '20 W');
});

test('a typed rating keeps the package only while it still matches, else Custom', () => {
  assert.equal(pkgAfterRating('SMD 1206', 0.25), 'SMD 1206');
  assert.equal(pkgAfterRating('SMD 1206', 0.3), CUSTOM_PKG);
  assert.equal(pkgAfterRating(undefined, 0.25), CUSTOM_PKG);
  assert.equal(pkgAfterRating(CUSTOM_PKG, 0.25), CUSTOM_PKG);
});

import { kindOf, overOf, overLimit, figures, isRated, RATING_KEYS, KINDS } from '../src/editor/rating.ts';

test('the kind of a part comes from its type and variant; parts the table does not list have none', () => {
  assert.equal(kindOf({ type: 'res' }).id, 'res');
  assert.equal(kindOf({ type: 'vdc' }), undefined);
  assert.equal(kindOf({ type: 'res', variant: 'anything' }).id, 'res');
  assert.ok(RATING_KEYS.includes('pkg') && RATING_KEYS.includes('prated'));
});

test('readings of a part from its pins match partReading: two pins V x I, more pins the power over all pins', () => {
  assert.deepEqual(figures([6, 0], [0.06, -0.06]), { v: 6, i: 0.06, p: 0.36 });
  assert.equal(figures([1], [0]), null);
  const f = figures([5, 1, 0], [0.002, 0.001, -0.003]);       // three pins: V across first and last, P over all
  assert.equal(f.v, 5); assert.equal(f.i, 0.002); assert.ok(Math.abs(f.p - (0.01 + 0.001)) < 1e-12);
});

test('overOf: nothing without a rating, the resistor over its power, within it quiet', () => {
  const r = { type: 'res', prated: 0.25 };
  assert.equal(overOf({ type: 'res' }, { v: 100, i: 1, p: 100 }), null);
  assert.equal(isRated({ type: 'res' }), false);
  assert.equal(isRated(r), true);
  assert.equal(overOf(r, { v: 6, i: 0.04, p: 0.24 }), null);
  const o = overOf(r, { v: 6, i: 0.06, p: -0.36 });
  assert.equal(o.unit, 'W'); assert.equal(o.value, 0.36); assert.equal(o.text((x, u) => `${x} ${u}`), '0.36 W: over the 1/4 W rating');
  assert.equal(overLimit(-3, 2, 'neg'), true); assert.equal(overLimit(3, 2, 'neg'), false);
});

// (the engines' view of a document without the notes, flatten.ts withoutNotes, needs the TypeScript hook: checked in the
// browser, scratch-ratings/equiv.mjs)

test('capacitors: a voltage rating by variant, polarised ones warn on reverse bias past 0.5 V (and only when rated)', () => {
  assert.equal(kindOf({ type: 'cap' }).id, 'cap-mlcc');
  assert.equal(kindOf({ type: 'cap', variant: 'ideal' }).id, 'cap-mlcc');
  assert.equal(kindOf({ type: 'cap', variant: 'ceramic' }).id, 'cap-mlcc');
  assert.equal(kindOf({ type: 'cap', variant: 'whatever' }).id, 'cap-mlcc');
  for (const [v, id] of [['polarized', 'cap-al'], ['tantalum', 'cap-ta'], ['polymer', 'cap-poly'], ['film', 'cap-film'], ['supercap', 'cap-super'], ['safety_x', 'cap-safety'], ['safety_y', 'cap-safety'], ['trimmer', 'cap-trim']]) assert.equal(kindOf({ type: 'cap', variant: v }).id, id, v);
  const tt = (x) => (n) => `${n} ${x}`;
  const al = { type: 'cap', variant: 'polarized', vwork: 25 };
  assert.equal(overOf(al, { v: 24.9, i: 0, p: 0 }), null);
  assert.match(overOf(al, { v: 25.1, i: 0, p: 0 }).text((x, u) => `${x} ${u}`), /^25.1 V: over the 25 V voltage rating$/);
  assert.match(overOf(al, { v: -26, i: 0, p: 0 }).text((x, u) => `${x} ${u}`), /^26 V: over the 25 V voltage rating$/);
  assert.equal(overOf(al, { v: -0.4, i: 0, p: 0 }), null);
  const rev = overOf(al, { v: -0.6, i: 0, p: 0 });
  assert.equal(rev.limit, null); assert.equal(rev.unit, 'V'); assert.equal(rev.rating, 0.5);
  assert.match(rev.text((x, u) => `${x} ${u}`), /reverse-biased/);
  assert.equal(overOf({ type: 'cap', variant: 'polarized' }, { v: -12, i: 0, p: 0 }), null);           // not rated: never warned
  assert.equal(overOf({ type: 'cap', variant: 'ceramic', vwork: 25 }, { v: -12, i: 0, p: 0 }), null);  // not polarised
  assert.equal(overOf({ type: 'cap', variant: 'tantalum', vwork: 10 }, { v: -0.7, i: 0, p: 0 }) !== null, true);
  assert.equal(overOf({ type: 'cap', variant: 'supercap', vwork: 2.7 }, { v: 2.8, i: 0, p: 0 }) !== null, true);
  assert.equal(fmtRating(6.3, 'V'), '6.3 V'); assert.equal(fmtRating(450, 'V'), '450 V');
  assert.ok(RATING_KEYS.includes('vwork'));
  for (const k of KINDS.filter(k => k.id.startsWith('cap'))) { assert.ok(k.pkgs.length > 0 && k.pkgs.every(p => p.val > 0 && k.groups.includes(p.group)), k.id); assert.ok(new Set(k.pkgs.map(p => p.id)).size === k.pkgs.length, k.id); }
});

test('inductors: a rated or saturation current, the absolute current above it warns, in mA under 1 A', () => {
  assert.equal(kindOf({ type: 'ind' }).id, 'ind');
  assert.equal(kindOf({ type: 'ind', variant: 'power' }).id, 'ind');
  const l = { type: 'ind', iwork: 2.5 };
  assert.equal(overOf(l, { v: 0, i: 2.4, p: 0 }), null);
  assert.equal(overOf(l, { v: 0, i: 2.5, p: 0 }), null);          // at the rating is not over it
  assert.equal(overOf(l, { v: 0, i: 2.6, p: 0 }).text((x, u) => `${x} ${u}`), '2.6 A: over the 2.5 A current rating');
  assert.equal(overOf(l, { v: 0, i: -2.6, p: 0 }).value, 2.6);    // either direction
  assert.equal(overOf({ type: 'ind' }, { v: 0, i: 99, p: 0 }), null);
  assert.equal(fmtRating(0.3, 'A'), '300 mA'); assert.equal(fmtRating(1.5, 'A'), '1.5 A');
  const ind = kindOf({ type: 'ind' });
  assert.ok(ind.pkgs.every(p => p.val > 0 && ind.groups.includes(p.group)) && new Set(ind.pkgs.map(p => p.id)).size === ind.pkgs.length);
  assert.ok(RATING_KEYS.includes('iwork'));
});

test('diodes and LEDs: forward current only in the forward direction, reverse voltage only in reverse, a zener by its power', () => {
  const id = (t, v) => kindOf({ type: t, variant: v })?.id;
  assert.equal(id('diode'), 'diode-rect'); assert.equal(id('diode', 'rectifier'), 'diode-rect'); assert.equal(id('diode', 'fast'), 'diode-rect');
  assert.equal(id('diode', 'signal'), 'diode-signal'); assert.equal(id('diode', 'switching'), 'diode-signal');
  assert.equal(id('diode', 'schottky'), 'diode-schottky'); assert.equal(id('diode', 'zener'), 'diode-zener');
  assert.equal(id('diode', 'tvs'), undefined); assert.equal(id('diode', 'varactor'), undefined);
  assert.equal(id('led'), 'led'); assert.equal(id('led', 'laser'), 'led');
  const d = { type: 'diode', ifmax: 1, vrmax: 100 };
  const t = o => o && o.text((x, u) => `${x} ${u}`);
  assert.equal(overOf(d, { v: 0.7, i: 0.9, p: 0.63 }), null);
  assert.equal(t(overOf(d, { v: 0.9, i: 1.2, p: 1 })), '1.2 A forward: over the 1 A maximum');
  assert.equal(overOf(d, { v: -50, i: -5, p: 250 }), null);          // reverse current is not a forward current
  assert.equal(overOf(d, { v: 5, i: -1, p: 0 }), null);              // forward voltage is not a reverse one
  assert.equal(t(overOf(d, { v: -120, i: 0, p: 0 })), '120 V reverse: over the 100 V maximum');
  assert.equal(overOf({ type: 'diode', ifmax: 1 }, { v: -500, i: 0, p: 0 }), null);   // only the limits it has
  const z = { type: 'diode', variant: 'zener', prated: 0.5, ifmax: 0.2 };
  assert.equal(overOf(z, { v: -5.1, i: -0.08, p: 0.408 }), null);    // regulating inside its power
  assert.equal(t(overOf(z, { v: -5.1, i: -0.12, p: 0.612 })), '0.612 W: over the 1/2 W rating');
  assert.equal(t(overOf(z, { v: 0.8, i: 0.3, p: 0.24 })), '0.3 A forward: over the 200 mA maximum');
  const led = { type: 'led', ifmax: 0.02 };
  assert.equal(t(overOf(led, { v: 1.9, i: 0.0988, p: 0.19 })), '0.0988 A forward: over the 20 mA maximum');
  assert.equal(overOf(led, { v: -5, i: -0.1, p: 0 }), null);
  for (const k of KINDS.filter(k => k.id.startsWith('diode') || k.id === 'led')) {
    assert.ok(k.pkgs.every(p => p.val > 0 && k.groups.includes(p.group)) && new Set(k.pkgs.map(p => p.id)).size === k.pkgs.length, k.id);
    assert.ok(k.limits.some(l => l.key === k.pkgKey), k.id);
  }
  assert.equal(pkgAfterRating('SMA', 1, kindOf({ type: 'diode', variant: 'schottky' })), 'SMA');
  assert.equal(pkgAfterRating('SMA', 2, kindOf({ type: 'diode', variant: 'schottky' })), CUSTOM_PKG);
  for (const k of ['ifmax', 'vrmax']) assert.ok(RATING_KEYS.includes(k));
});

test('potentiometers and trimmers: a power rating on the power in the whole part; shunts are resistors with sense packages', () => {
  for (const v of [undefined, 'lin', 'log', 'rlog', 'trimmer', 'slide', 'rheostat']) assert.equal(kindOf({ type: 'pot', variant: v }).id, 'pot', String(v));
  const pot = { type: 'pot', prated: 0.5 };
  assert.equal(overOf(pot, { v: 12, i: 0.1, p: 0.4 }), null);
  assert.equal(overOf(pot, { v: 12, i: 0.12, p: 1.44 }).value, 1.44);
  assert.equal(overOf({ type: 'pot' }, { v: 12, i: 1, p: 12 }), null);
  const k = kindOf(pot);
  assert.ok(k.pkgs.every(p => p.val > 0 && k.groups.includes(p.group)) && new Set(k.pkgs.map(p => p.id)).size === k.pkgs.length);
  const res = kindOf({ type: 'res' });
  const sense = res.pkgs.filter(p => p.group === 'Current sense (shunt)');
  assert.deepEqual(sense.map(p => p.id), ['Sense 1206', 'Sense 2010', 'Sense 2512']);
  assert.ok(res.groups.includes('Current sense (shunt)') && res.pkgs.every(p => res.groups.includes(p.group)));
  assert.equal(pkgAfterRating('Sense 2512', 2, res), 'Sense 2512');
});
