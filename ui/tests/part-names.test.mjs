// A plain part number finds the vendor models (ui/src/panels/library/partname.ts), same rules and fixture as
// crates/bs-models/src/partname.rs. Run: node --test ui/tests/part-names.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { partCore, tailOf, partLevel, findPart } from '../src/panels/library/partname.ts';

const fx = JSON.parse(readFileSync(new URL('../../tests/fixtures/part-names.json', import.meta.url), 'utf8'));

test('core strips what the catalog really adds', () => {
  for (const [n, c] of fx.core) assert.equal(partCore(n), c, n);
});

test('variants of real catalog names', () => {
  for (const [q, n, want] of fx.variant) {
    const qc = partCore(q), c = partCore(n);
    const got = c === qc ? 'yes' : (t => (t === null ? 'no' : t ? 'voltage' : 'yes'))(tailOf(c, qc));
    assert.equal(got, want, `${q} vs ${n}`);
  }
});

const catalog = [
  ['schottky', 'DI_1N5819HW', 'Diodes Incorporated'], ['schottky', 'DI_1N5819M', 'Diodes Incorporated'], ['schottky', 'M_1N5819', 'ON Semiconductor'],
  ['regulator', 'AMS1117-3.3', ''], ['regulator', 'AMS1117-1.8', ''], ['regulator', 'AMS1117-ADJ', ''],
  ['regulator', 'LM1117_N_3P3_TRANS', 'Texas Instruments'], ['regulator', 'LM1117_N_5P0_TRANS', 'Texas Instruments'],
  ['regulator', 'TPS54331_TRANS', 'Texas Instruments'],
  ['npn', '2N3904_C', 'Renesas'], ['npn', '2N3904-springer', ''], ['npn', 'Q2N3904X', ''], ['diode', '2n3904_avalanche', ''],
  ['pnp', '2N3906_C', 'Fairchild'], ['pnp', 'Q2N3906X', ''],
].map(([kind, mpn, mfr], i) => ({ id: `id${i}`, kind, mpn, mfr, status: 'ok' }));

test('library search finds each plain name, picks one or lists the voltages', () => {
  const one = (q) => findPart(catalog, q);
  const m = one('1N5819');
  assert.equal(m.choose, false);
  assert.equal(m.hits[0].mpn, 'M_1N5819', 'the vendor-wrapped name beats the package variants');
  assert.match(m.note, /DI_1N5819HW/);
  assert.equal(one('TPS54331').hits[0].mpn, 'TPS54331_TRANS');
  for (const q of ['AMS1117', 'LM1117']) {
    const r = one(q);
    assert.equal(r.choose, true, q);
    assert.ok(r.hits.length >= 2 && /one model per output voltage/.test(r.note), q);
  }
  assert.equal(one('AMS1117-3.3').level, 0, 'an exact name is not a fallback');
  const t = one('2N3904');
  assert.equal(t.choose, false);
  assert.equal(t.hits[0].mpn, '2N3904_C', 'validated, maker known');
  assert.ok(!t.hits.some(h => h.mpn === '2n3904_avalanche') && !t.others.some(h => h.mpn === '2n3904_avalanche'));
  assert.equal(one('2N3906').hits[0].mpn, '2N3906_C');
  assert.equal(one('BC999'), null);
});

test('a validated model beats an unvalidated one', () => {
  const c = [{ id: 'a', kind: 'npn', mpn: '2N3904_C', mfr: 'X', status: 'bad' }, { id: 'b', kind: 'npn', mpn: '2N3904-springer', mfr: '', status: 'ok' }];
  assert.equal(findPart(c, '2N3904').hits[0].id, 'b');
});

test('library ranking: vendor-named models of a plain part number rank with exact ones', () => {
  assert.equal(partLevel('1N5819', 'M_1N5819').level, 1);
  assert.equal(partLevel('1N5819', 'DI_1N5819HW').level, 2);
  assert.equal(partLevel('1N5', 'M_1N5819'), null, 'short queries stay plain substring search');
});
