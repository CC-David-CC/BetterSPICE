// A resistor's package and power rating (ui/src/editor/rating.ts). Run: node --test ui/tests/rating.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RES_PACKAGES, CUSTOM_PKG, RATING_PRESETS, ratingOf, overPower, fmtRating, pkgAfterRating, pkgById } from '../src/editor/rating.ts';

test('every package has a distinct id and a positive rating, and the usual sizes are all there', () => {
  assert.equal(new Set(RES_PACKAGES.map(p => p.id)).size, RES_PACKAGES.length);
  assert.ok(RES_PACKAGES.every(p => p.w > 0));
  for (const id of ['SMD 0201', 'SMD 0402', 'SMD 0603', 'SMD 0805', 'SMD 1206', 'SMD 1210', 'SMD 2010', 'SMD 2512', 'Axial 1/8 W', 'Axial 1/4 W', 'Axial 1/2 W', 'Axial 1 W', 'Axial 2 W', 'Axial 3 W', 'Axial 5 W', 'TO-220']) assert.ok(pkgById(id), id);
  assert.equal(pkgById('Axial 1/4 W').w, 0.25);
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
