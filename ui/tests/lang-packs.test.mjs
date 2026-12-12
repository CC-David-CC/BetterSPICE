// Language packs (ui/src/i18n/translate.ts): reading a pack, looking texts up, English for anything a pack lacks, and
// the zh-CN file format (keyed by the English text). Fixtures: ui/tests/fixtures/lang. Run: node --test ui/tests/lang-packs.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);
const { readPack, compile, translate, lookup, coverage, norm } = await import('../src/i18n/translate.ts');

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = n => fs.readFileSync(path.join(here, 'fixtures', 'lang', n), 'utf8');
const sample = readPack('sample', fx('sample.json'));
const c = compile(sample.texts);

test('a pack file: its name and author from the _ keys, which are not texts, and an empty text is left out', () => {
  assert.deepEqual(sample.meta, { native: 'Sample', english: 'Sample pack (test)', author: 'BetterSPICE tests', version: '0.1', code: 'sample' });
  assert.equal(sample.texts.has('_note'), false);
  assert.equal(sample.texts.has('Simulate'), false);
  assert.equal(sample.texts.get('File'), 'FILE (sample)');
});

test('a text the pack has is swapped, one it lacks stays English', () => {
  assert.equal(translate(c, 'File'), 'FILE (sample)');
  assert.equal(translate(c, 'Simulate'), undefined, 'empty in the pack: English');
  assert.equal(translate(c, 'Help'), undefined, 'not in the pack: English');
  assert.equal(translate(c, '  Close \n'), '  CLOSE (sample) \n', 'blanks around the text are kept');
  assert.equal(translate(c, 'Open   packs\nfolder'), 'OPEN PACKS FOLDER (sample)', 'white space as the inventory writes it');
});

test('{x}: the app fills it in, the pack keeps it, {1} {2} reorder, a fill the pack knows is swapped too', () => {
  assert.equal(translate(c, 'Missing parameter R1.'), 'PARAMETER R1 MISSING (sample).');
  assert.equal(translate(c, 'From 1 ms to 5 ms'), 'TO 5 ms FROM 1 ms (sample)');
  assert.equal(translate(c, 'No source here.'), 'NO SOURCE (sample) HERE (sample).');
  assert.equal(translate(c, 'Missing parameter .'), undefined, 'a fill is never empty');
  assert.equal(lookup(c, 'Missing parameters R1.'), undefined, 'the words around {x} must match');
});

test('a pattern of fills and punctuation only is never used: it would match any text', () => {
  const k = compile(new Map([['{x}: {x}', 'X'], ['{x} ({x})', 'Y']]));
  assert.equal(lookup(k, 'Resistor: 10k'), undefined);
  assert.equal(lookup(k, 'R1 (10k)'), undefined);
});

test('the zh-CN format: a flat object keyed by the English text, no _ keys; names come from the file name', () => {
  const zh = readPack('zh-CN', fx('zh-CN-format.json'));
  assert.equal(zh.meta.native, '简体中文');
  assert.equal(zh.meta.english, 'Chinese (Simplified)');
  const k = compile(zh.texts);
  assert.equal(translate(k, 'File'), '文件');
  assert.equal(translate(k, 'Missing parameter VIN.'), '缺少参数 VIN。');
  assert.equal(translate(k, 'The stop parameter is abc, not a number.'), 'stop 参数为 abc，不是数字。');
  assert.equal(translate(k, 'Help'), undefined);
});

test('how complete a pack is: the English texts it has', () => {
  const en = ['File', 'Languages', 'Simulate', 'Help', 'Missing parameter {x}.'];
  assert.deepEqual(coverage(sample.texts, en), { done: 3, total: 5 });
});

test('a broken pack file is refused with a short reason', () => {
  assert.throws(() => readPack('bad', '{ "File": '), /bad\.json is not valid JSON/);
  assert.throws(() => readPack('bad', '["File"]'), /bad\.json is not a JSON object/);
  assert.equal(readPack('bom', '﻿{"File":"F"}').texts.get('File'), 'F', 'a byte order mark is fine');
});

test('the shipped English pack is the baseline: every key is its own text', () => {
  const p = path.join(here, '..', 'public', 'lang', 'en.json');
  const en = readPack('en', fs.readFileSync(p, 'utf8'));
  assert.ok(en.texts.size > 5000, `${en.texts.size} texts`);
  for (const [k, v] of en.texts) assert.equal(norm(v), k);
  for (const t of ['Languages', 'Language packs', 'Open packs folder']) assert.ok(en.texts.has(t), t);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(here, '..', 'public', 'lang', 'index.json'), 'utf8')).filter(x => typeof x !== 'string'), []);
});
