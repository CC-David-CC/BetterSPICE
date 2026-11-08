// Share links: encode then decode gives back the same circuit for every example, links stay in size, and a cut or changed
// link says what is wrong instead of opening something else.
// Run: node --test ui/tests/share-codec.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { encodeDoc, decodeDoc, ShareError, inflateRaw, forceNoStreams, parseFragment, linkFor, linkSize, crc32, normalizeViewerUrl, LINK_SHORT, LINK_MAX } from '../src/share/codec.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../examples');
const files = fs.readdirSync(root, { recursive: true }).map(String).filter(f => f.endsWith('.bsc')).sort();
const docs = files.map(f => [f, JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'))]);

// every example file is in examples/index.json and nothing else (the count grows as examples are added)
const indexed = (j => (Array.isArray(j) ? j : j.examples) ?? [])(JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8')));
test('every example file is listed in the index', () => { assert.equal(files.length, indexed.length); assert.ok(files.length >= 644); });

test('encode then decode is identical for every example (deflate)', async () => {
  const lens = [];
  for (const [f, d] of docs) {
    const t = await encodeDoc(d);
    assert.match(t, /^[A-Za-z0-9_-]+$/, f);
    assert.deepEqual(await decodeDoc(t), d, f);
    lens.push(t.length + '#c='.length);
  }
  lens.sort((a, b) => a - b);
  const q = p => lens[Math.min(lens.length - 1, Math.floor(p * lens.length))];
  const base = 'https://betterspice.app/view'.length;
  const stats = { count: lens.length, min: lens[0], median: q(0.5), p90: q(0.9), p99: q(0.99), max: lens[lens.length - 1], baseLen: base,
    short: lens.filter(l => linkSize(l + base) === 'short').length, long: lens.filter(l => linkSize(l + base) === 'long').length, toobig: lens.filter(l => linkSize(l + base) === 'toobig').length };
  console.log('LINK LENGTHS (payload + "#c=")', JSON.stringify(stats));
  assert.equal(stats.toobig, 0, 'no example is too big for a link');
});

test('encode then decode is identical for every example (plain, no compression)', async () => {
  for (const [f, d] of docs) {
    const t = await encodeDoc(d, { compress: false });
    assert.ok(t.startsWith('~'), f);
    assert.deepEqual(await decodeDoc(t), d, f);
  }
});

test('the built-in inflate reads what the browser stream wrote, and what zlib writes', async () => {
  for (const [f, d] of docs.filter((_, i) => i % 7 === 0)) {
    const json = Buffer.from(JSON.stringify(d));
    for (const lvl of [0, 1, 6, 9]) assert.deepEqual(Buffer.from(inflateRaw(zlib.deflateRawSync(json, { level: lvl }))), json, f + ' level ' + lvl);
    const t = await encodeDoc(d);
    forceNoStreams(true);
    try { assert.deepEqual(await decodeDoc(t), d, f); } finally { forceNoStreams(false); }
  }
});

test('a browser without compression streams still makes a link', async () => {
  forceNoStreams(true);
  try {
    const t = await encodeDoc(docs[0][1]);
    assert.ok(t.startsWith('~'));
    assert.deepEqual(await decodeDoc(t), docs[0][1]);
  } finally { forceNoStreams(false); }
});

test('text outside ASCII and odd numbers survive', async () => {
  const d = { bsc: 1, name: 'Ω µF 日本語 \u{1F50C}', sim: { dt: 1e-12, speed: 0.1 + 0.2 }, parts: [{ id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 4.7e3, t: -0, big: 1.7976931348623157e308 } }], wires: [], labels: [], probes: [] };
  const back = await decodeDoc(await encodeDoc(d));
  assert.deepEqual(back, JSON.parse(JSON.stringify(d)));
});

async function msg(t) {
  try { await decodeDoc(t); } catch (e) { assert.ok(e instanceof ShareError, 'ShareError, got ' + e); return e.message; }
  assert.fail('decoded without an error');
}

test('cut, changed or empty links give a message, never a crash or a wrong circuit', async () => {
  const d = docs.find(([f]) => f.includes('buck-12v-to-5v'))[1];
  const t = await encodeDoc(d);
  assert.match(await msg(''), /no circuit/);
  assert.match(await msg('   '), /no circuit/);
  assert.match(await msg('abc'), /too short|cut/);
  assert.match(await msg(t + '!'), /characters that are not part/);
  assert.match(await msg(t + '%20'), /characters that are not part/);
  // truncated at many lengths
  for (const keep of [5, 6, 10, 40, Math.floor(t.length / 3), Math.floor(t.length / 2), t.length - 20, t.length - 8, t.length - 2, t.length - 1]) {
    const m = await msg(t.slice(0, keep));
    assert.match(m, /cut|short|damaged|checksum/, 'keep ' + keep + ': ' + m);
  }
  // one changed character at many places
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let bad = 0;
  for (let i = 0; i < t.length; i += Math.max(1, Math.floor(t.length / 60))) {
    const c = alpha[(alpha.indexOf(t[i]) + 7) % 64];
    const x = t.slice(0, i) + c + t.slice(i + 1);
    try { const r = await decodeDoc(x); assert.deepEqual(r, d, 'a changed link opened a different circuit at ' + i); } catch (e) { assert.ok(e instanceof ShareError, 'at ' + i + ': ' + e); bad++; }
  }
  assert.ok(bad > 50);
  // the same with the built-in inflate
  forceNoStreams(true);
  try { assert.match(await msg(t.slice(0, 200)), /cut|short|damaged|checksum/); assert.match(await msg(t.slice(0, 5) + 'AAAA' + t.slice(9)), /damaged|checksum|cut/); } finally { forceNoStreams(false); }
});

test('good data that is not a circuit is refused with a message', async () => {
  const wrap = (buf) => {
    const crc = crc32(buf);
    return Buffer.concat([Buffer.from([crc >>> 24, (crc >>> 16) & 255, (crc >>> 8) & 255, crc & 255]), zlib.deflateRawSync(buf)]).toString('base64url');
  };
  for (const v of [[], 5, 'x', null, {}, { bsc: 2, parts: [], wires: [] }, { bsc: 1, parts: 'no', wires: [] }]) {
    assert.match(await msg(wrap(Buffer.from(JSON.stringify(v)))), /not hold a BetterSPICE circuit/, JSON.stringify(v));
  }
  assert.match(await msg(wrap(Buffer.from('this is not json'))), /not a circuit/);
  assert.match(await msg(wrap(Buffer.from([0xff, 0xfe, 0xfd]))), /not valid/);
});

test('the fragment and the link', () => {
  assert.deepEqual(parseFragment('#c=abc_-'), { kind: 'c', payload: 'abc_-' });
  assert.deepEqual(parseFragment('c=abc'), { kind: 'c', payload: 'abc' });
  assert.deepEqual(parseFragment('#u=https%3A%2F%2Fx.org%2Fa.bsc'), { kind: 'u', url: 'https://x.org/a.bsc' });
  assert.equal(parseFragment(''), null);
  assert.equal(parseFragment('#other'), null);
  assert.equal(linkFor('https://x.org/view', 'AAA'), 'https://x.org/view#c=AAA');
  assert.equal(linkFor('https://x.org/view/#old', 'AAA'), 'https://x.org/view/#c=AAA');
  assert.equal(linkSize(LINK_SHORT), 'short');
  assert.equal(linkSize(LINK_SHORT + 1), 'long');
  assert.equal(linkSize(LINK_MAX + 1), 'toobig');
});

test('a big random circuit is far over the limit and says so', async () => {
  let s = 12345; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const parts = Array.from({ length: 6000 }, (_, i) => ({ id: 'R' + i, type: 'res', pins: [[i, rnd() * 1e3], [i + 1, rnd() * 1e3]], p: { r: rnd() * 1e6 } }));
  const d = { bsc: 1, name: 'big', sim: {}, parts, wires: [], labels: [], probes: [] };
  const t = await encodeDoc(d);
  assert.deepEqual(await decodeDoc(t), d);
  assert.equal(linkSize(t.length + 40), 'toobig');
});

test('a link that swells to hundreds of megabytes is refused, with and without the browser stream', async () => {
  const big = Buffer.alloc(120 * 1024 * 1024, 0x20);
  const crc = crc32(big);
  const t = Buffer.concat([Buffer.from([crc >>> 24, (crc >>> 16) & 255, (crc >>> 8) & 255, crc & 255]), zlib.deflateRawSync(big, { level: 9 })]).toString('base64url');
  assert.ok(t.length < 400000, 'the bomb is small: ' + t.length);
  assert.match(await msg(t), /more than 32 MB/);
  forceNoStreams(true);
  try { assert.match(await msg(t), /more than 32 MB/); } finally { forceNoStreams(false); }
});

test('a viewer address typed without a scheme becomes a web address', () => {
  assert.equal(normalizeViewerUrl('example.org/view'), 'https://example.org/view');
  assert.equal(normalizeViewerUrl('  example.org  '), 'https://example.org');
  assert.equal(normalizeViewerUrl('//example.org/view'), 'https://example.org/view');
  assert.equal(normalizeViewerUrl('https://example.org/view'), 'https://example.org/view');
  assert.equal(normalizeViewerUrl('HTTP://Example.org/view'), 'HTTP://Example.org/view');
  assert.equal(normalizeViewerUrl('localhost:5174/viewer.html'), 'http://localhost:5174/viewer.html');
  assert.equal(normalizeViewerUrl('192.168.1.20:8080/v'), 'http://192.168.1.20:8080/v');
  assert.equal(normalizeViewerUrl('localhost.example.org/v'), 'https://localhost.example.org/v');
  assert.equal(normalizeViewerUrl(''), '');
  assert.equal(normalizeViewerUrl('   '), '');
  assert.equal(linkFor(normalizeViewerUrl('example.org/view'), 'AbC'), 'https://example.org/view#c=AbC');
});
