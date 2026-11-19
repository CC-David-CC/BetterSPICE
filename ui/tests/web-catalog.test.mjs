// The web build's catalog filter (ui/vite-web.ts): only models of "allowed" sources, no encrypted model, same formats.
// Run: node --test ui/tests/web-catalog.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildWebCatalog, webExample, sourceKey } from '../vite-web.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-web-'));
const w = (rel, v) => { const p = path.join(tmp, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };
const m = (id, kind, source, file, extra = {}) => ({ id, mpn: id.toUpperCase(), kind, manufacturer: null, dialect: 'generic', encrypted: false, pins: [], file, line: 1, description: '', source, type: 'subckt', ...extra });

const ledger = { sources: [
  { source: 'open-a', origin: 'raw', status: 'allowed', models: 3, licence: 'MIT', evidence: 'x' },
  { source: 'open-part', origin: 'raw', status: 'allowed', models: 2, licence: 'GPL', evidence: 'x', allow_prefixes: ['lib/'], exclude_prefixes: ['lib/maker.lib'] },
  { source: 'maker', origin: 'raw', status: 'not-allowed', models: 1, licence: 'all rights reserved', evidence: 'x' },
  { source: 'kicad', origin: 'kicad', status: 'unknown', models: 1, licence: '', evidence: '' },
] };

test('the filter keeps allowed sources only, drops encrypted and unknown, rewrites the index and the derived files', () => {
  w('models-nmos.json', [m('a1', 'nmos', 'raw', 'open-a/x.lib'), m('a2', 'nmos', 'raw', 'open-a/y.lib', { encrypted: true }), m('b1', 'nmos', 'raw', 'maker/z.lib'),
    m('p1', 'nmos', 'raw', 'open-part/lib/a.lib'), m('p2', 'nmos', 'raw', 'open-part/lib/maker.lib'), m('p3', 'nmos', 'raw', 'open-part/docs/a.lib')]);
  w('models-other-1.json', [m('a3', 'other', 'raw', 'open-a/o.lib', { st: 'p' }), m('a4', 'other', 'raw', 'open-a/o2.lib', { replacedBy: { id: 'b1', mpn: 'B1' } }), m('k1', 'other', 'kicad', 'Diode/k.lib')]);
  w('models-other-2.json', []);
  w('categories.json', { generated: 'x', total: 9, kinds: { nmos: 6, other: 3 }, dialects: { generic: 9 }, sources: { raw: { count: 8, root: 'library/raw' } }, encrypted: 2, manufacturers: {}, by_kind_dialect: {}, files: { nmos: ['models-nmos.json'], other: ['models-other-1.json', 'models-other-2.json'] }, fragments: 5, retired: 1 });
  w('model-params/nmos-1.json', { kind: 'nmos', part: 1, parts: 2, classes: { exact: 2 }, models: { a1: { class: 'exact' }, b1: { class: 'exact' } } });
  w('model-params/nmos-2.json', { kind: 'nmos', part: 2, parts: 2, classes: { approx: 1 }, models: { p1: { class: 'approx' }, zz: { class: 'approx' } } });
  w('model-equiv/other.json', { kind: 'other', count: 2, models: { a4: { x: 1 }, k1: { x: 2 } } });
  w('model-equiv/index.json', { count: 2, kinds: { other: 1 } });
  w('model-equiv/_stats.json', { x: 1 });
  w('model-figures/nmos.json', { kind: 'nmos', total: 5, models: { a1: { f: 1 }, b1: { f: 2 } } });
  w('picker/opamps.json', { count: 2, rows: [{ id: 'a1' }, { id: 'b1' }] });
  w('duplicates/nmos.json', { kind: 'nmos', count: 2, entries: [{ id: 'd1', keeper: 'a1' }, { id: 'd2', keeper: 'b1' }] });
  w('aliases.json', { count: 2, aliases: { old1: 'a1', old2: 'b1' } });
  w('retired.json', { count: 1, retired: { r1: { mpn: 'X' } } });
  w('fragments.json', [{ id: 'f1', source: 'raw', file: 'open-a/x.lib' }, { id: 'f2', source: 'raw', file: 'maker/x.lib' }]);
  w('taxonomy.json', { families: [] });
  fs.mkdirSync(path.join(tmp, 'model-status'), { recursive: true });
  w('model-status/index.json', { x: 1 });
  fs.writeFileSync(path.join(tmp, 'ledger.json'), JSON.stringify(ledger));
  const out = path.join(tmp, 'out');
  const s = buildWebCatalog(tmp, out, path.join(tmp, 'ledger.json'));
  const rd = f => JSON.parse(fs.readFileSync(path.join(out, f), 'utf8'));
  // kept: a1, p1, a4 (a3 is encrypted by its status, a2 by its flag)
  assert.equal(s.kept, 3);
  assert.deepEqual(rd('models-nmos.json').map(e => e.id).sort(), ['a1', 'p1']);
  assert.deepEqual(rd('models-other-1.json').map(e => e.id), ['a4']);
  assert.equal(rd('models-other-1.json')[0].replacedBy, undefined, 'a stand-in that was dropped is not referenced');
  assert.equal(s.dropped.encrypted, 2);
  assert.deepEqual(s.unknownSources, []);
  const c = rd('categories.json');
  assert.equal(c.total, 3); assert.equal(c.encrypted, 0); assert.deepEqual(c.files, { nmos: ['models-nmos.json'], other: ['models-other-1.json'] }); assert.deepEqual(c.kinds, { nmos: 2, other: 1 });
  assert.deepEqual(Object.keys(rd('model-params/nmos.json').models).sort(), ['a1', 'p1']);
  assert.equal(rd('model-params/nmos.json').parts, undefined);
  assert.deepEqual(rd('model-params/nmos.json').classes, { exact: 1, approx: 1 });
  assert.deepEqual(Object.keys(rd('model-equiv/other.json').models), ['a4']);
  assert.equal(rd('model-equiv/index.json').count, 1);
  assert.ok(!fs.existsSync(path.join(out, 'model-equiv', '_stats.json')));
  assert.deepEqual(Object.keys(rd('model-figures/nmos.json').models), ['a1']);
  assert.deepEqual(rd('picker/opamps.json').rows, [{ id: 'a1' }]);
  assert.deepEqual(rd('duplicates/nmos.json').entries, [{ id: 'd1', keeper: 'a1' }]);
  assert.deepEqual(rd('aliases.json').aliases, { old1: 'a1' });
  assert.deepEqual(rd('retired.json').retired, {});
  assert.deepEqual(rd('fragments.json').map(e => e.id), ['f1']);
  assert.ok(fs.existsSync(path.join(out, 'taxonomy.json')));
  assert.ok(!fs.existsSync(path.join(out, 'model-status')));
  const wm = rd('web-models.json');
  assert.deepEqual(wm.ids.sort(), ['a1', 'a4', 'p1']);
  assert.ok(wm.encrypted.includes('a2') && wm.encrypted.includes('a3'));
  // every kind that has files in the source has an empty shell, so the page gets no 404
  assert.ok(fs.existsSync(path.join(out, 'model-params', 'other.json')) && fs.existsSync(path.join(out, 'model-figures', 'other.json')));
});

test('source keys', () => {
  assert.equal(sourceKey('raw', 'murata/x/y.lib'), 'murata');
  assert.equal(sourceKey('rawfix', 'cat/y.lib'), 'rawfix/cat');
  assert.equal(sourceKey('kicad', 'Diode/y.lib'), 'kicad');
});

test('an example with a vendor model that is not shipped loses the embedded fit and is flagged', () => {
  const rules = new Map(ledger.sources.map(s => [s.source, s]));
  const doc = { parts: [{ id: 'U1', type: 'subckt', p: { model: 'uc3843', lib: 'maker/UC3843.sub', libSource: 'raw', equiv: { type: 'uc384x' } } }, { id: 'R1', type: 'res', p: { r: 1 } }] };
  const r = webExample(JSON.stringify(doc), rules);
  assert.equal(r.needsVendor, true);
  assert.equal(JSON.parse(r.text).parts[0].p.equiv, undefined);
  const ok = { parts: [{ id: 'U1', type: 'subckt', p: { lib: 'open-a/x.lib', libSource: 'raw', equiv: { type: 'q' } } }] };
  const r2 = webExample(JSON.stringify(ok), rules);
  assert.equal(r2.needsVendor, false);
  assert.equal(JSON.parse(r2.text).parts[0].p.equiv.type, 'q');
});
