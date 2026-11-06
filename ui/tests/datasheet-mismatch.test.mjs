// Datasheet-mismatch records (tools/model-index/datasheet-mismatch.json, mirrored into the UI). Run: node --test ui/tests/datasheet-mismatch.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { mismatchOfModel, mismatchOfPart, mismatchSentence, figureText } = await import('../src/panels/library/datasheetMismatch.ts');

const src = JSON.parse(readFileSync(new URL('../../tools/model-index/datasheet-mismatch.json', import.meta.url), 'utf8'));
const mirror = JSON.parse(readFileSync(new URL('../src/panels/library/datasheet-mismatch.json', import.meta.url), 'utf8'));

test('the UI mirror is the tracked file', () => assert.deepEqual(mirror, src));

test('every record is same-vendor and outside the documented threshold', () => {
  assert.ok(src.records.length >= 5);
  for (const r of src.records) {
    assert.equal(r.modelVendor.split(' ')[0].toLowerCase(), r.datasheet.vendor.split(' ')[0].toLowerCase(), r.mpn);
    for (const f of r.figures) {
      if (f.basis === 'max') assert.ok(f.model > f.sheetMax * 1.1, r.mpn);
      else assert.ok(f.model >= 2 * f.sheetTyp || f.model <= 0.5 * f.sheetTyp, r.mpn);
    }
  }
});

test('found by id, by an old id, and by name + file when the id was renumbered', () => {
  assert.equal(mismatchOfModel({ id: 'a3a28a0011afbf65', mpn: 'BAT54' })?.datasheet.vendor, 'Diotec Semiconductor');
  assert.equal(mismatchOfModel({ id: '4ca3e0fdc4d8d041', mpn: 'BAT54' })?.mpn, 'BAT54');
  assert.equal(mismatchOfModel({ id: 'renumbered', mpn: 'bat54', file: 'diotec/bat54/bat54_spice.lib' })?.mpn, 'BAT54');
  assert.equal(mismatchOfModel({ id: 'x', mpn: 'AO3400', file: 'gh-RuiNelson-SpiceModelCollection/fets.lib' })?.datasheet.part, 'AO3400');
});

test('the other makers: Fairchild 2N7000 / 2N7002, International Rectifier IRLZ44, Diotec 2N7002A, TI LM1117 (no 2.85 V: the sheet has none)', () => {
  const v = id => mismatchOfModel({ id, mpn: 'x' })?.datasheet.vendor;
  assert.equal(v('550c42b1d3a3a31e'), 'Fairchild Semiconductor');
  assert.equal(v('5a33164f2034c4cc'), 'Fairchild Semiconductor');
  assert.equal(v('508ce2493d9ec504'), 'International Rectifier');
  assert.equal(v('0a8a9b83c62226de'), 'Diotec Semiconductor');
  assert.equal(v('092d16cab35e0527'), 'Texas Instruments');
  assert.equal(v('9f8bd17a1e46b816'), undefined);
});

test('a placed part running an edited copy of its model has no datasheet note', () => {
  assert.ok(mismatchOfPart({ p: { model: 'BAT54', modelId: 'a3a28a0011afbf65' } }));
  assert.equal(mismatchOfPart({ p: { model: 'BAT54', modelId: 'a3a28a0011afbf65', modelText: '.subckt BAT54 a n k .ends' } }), undefined);
});

test('a model with another file or no record has none (the SMC BAT54 is not the Diotec one)', () => {
  assert.equal(mismatchOfModel({ id: '2ed50b56dd5324e4', mpn: 'BAT54', file: 'smc-diodes/BAT54.txt' }), undefined);
  assert.equal(mismatchOfModel({ id: 'zzz', mpn: '2N3904' }), undefined);
});

test('a placed part is found through modelId or model + lib; a generic part has none', () => {
  assert.ok(mismatchOfPart({ p: { model: 'BAT54', modelId: 'a3a28a0011afbf65' } }));
  assert.ok(mismatchOfPart({ p: { model: 'AO3401', lib: 'x/fets.lib' } }));
  assert.equal(mismatchOfPart({ p: { r: 10 } }), undefined);
  assert.equal(mismatchOfPart({}), undefined);
});

test('the sentence names the vendor, the figure, the sheet value and the sheet', () => {
  const s = mismatchSentence(mismatchOfModel({ id: 'a3a28a0011afbf65', mpn: 'BAT54' }));
  assert.match(s, /^Differs from the Diotec Semiconductor datasheet: Forward voltage VF 0\.414 V at IF = 0\.1 mA/);
  assert.match(s, /sheet max 0\.24 V/);
  assert.match(s, /and 2 more points/);
  assert.match(s, /Version 2026-05-22/);
  assert.match(figureText(mismatchOfModel({ id: '9b2d7da8fd60fda6', mpn: 'AO3400' }).figures[0]), /Ciss 2157 pF.*typical 630 pF/);
});

test('lookup stays cheap: 200,000 rows in well under a second', () => {
  const t = performance.now();
  let n = 0;
  for (let i = 0; i < 200000; i++) if (mismatchOfModel({ id: 'id' + i, mpn: 'PART' + i, file: 'f/' + (i % 50) + '.lib' })) n++;
  const ms = performance.now() - t;
  assert.equal(n, 0);
  assert.ok(ms < 1000, `${ms.toFixed(0)} ms`);
});
