// Web app: the update check and the short share links (ui/src/web). Run: node --test ui/tests/web-links.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVersionInfo, isOutdated, isLoadFailure } from '../src/web/versionCheck.ts';
import { createShortLink, fetchShortLink, shortLinkUrl, parseWebHash, ShortLinkError } from '../src/web/shortLink.ts';

test('version.json is read, anything else is not a version', () => {
  const v = parseVersionInfo('{"version":"0.8.4","commit":"abc","date":"2026-11-20T00:00:00Z","notes":"https://bspicesim.com/whats-new"}');
  assert.deepEqual(v, { version: '0.8.4', commit: 'abc', date: '2026-11-20T00:00:00Z', notes: 'https://bspicesim.com/whats-new' });
  // the What's new link may only go to the BetterSPICE website (a tampered version.json cannot send people elsewhere)
  assert.equal(parseVersionInfo('{"version":"1.0.0","notes":"https://example.org/n"}').notes, '');
  assert.equal(parseVersionInfo('{"version":"1.0.0","notes":"https://bspicesim.com.evil.example/n"}').notes, '');
  assert.equal(parseVersionInfo('<!doctype html>'), null);
  assert.equal(parseVersionInfo('{"version":"x"}'), null);
  assert.equal(parseVersionInfo('{"version":"1.0.0","notes":"javascript:alert(1)"}').notes, '');
});

test('a different version or commit is outdated, the same build is not', () => {
  assert.equal(isOutdated({ version: '0.8.3', commit: 'a' }, { version: '0.8.3', commit: 'a' }), false);
  assert.equal(isOutdated({ version: '0.8.3', commit: 'a' }, { version: '0.8.3', commit: 'b' }), true);
  assert.equal(isOutdated({ version: '0.8.3', commit: 'a' }, { version: '0.8.4', commit: 'a' }), true);
  assert.equal(isOutdated({ version: '0.8.3', commit: '' }, { version: '0.8.3', commit: 'b' }), false);
  assert.equal(isOutdated({ version: '0.8.3', commit: '' }, { version: '0.8.4', commit: 'b' }), true);
});

test('only a file that did not load is a load failure, an error of the code is not', () => {
  // what import() of a gone chunk rejects with (Chrome 158 and Firefox 162 measured, Safari from WebKit's texts)
  assert.equal(isLoadFailure(new TypeError('Failed to fetch dynamically imported module: https://app.bspicesim.com/assets/wasm-B1a2.js')), true);
  assert.equal(isLoadFailure(new TypeError('error loading dynamically imported module: https://app.bspicesim.com/assets/wasm-B1a2.js')), true);
  assert.equal(isLoadFailure(new TypeError('Importing a module script failed.')), true);
  assert.equal(isLoadFailure(new TypeError("'text/html' is not a valid JavaScript MIME type.")), true);
  // Vite's preload helper, a stylesheet
  assert.equal(isLoadFailure(new Error('Unable to preload CSS for https://app.bspicesim.com/assets/ExportFaust-C3d4.css')), true);
  // thrown in the callback of import(x).then(m => m.f()), which Vite runs inside its preload helper
  assert.equal(isLoadFailure(new Error("The circuit's matrix is singular at the sample rate: a node nothing sets, or a loop of voltage sources.")), false);
  assert.equal(isLoadFailure(new TypeError("Cannot read properties of undefined (reading 'inputs')")), false);
  assert.equal(isLoadFailure(new TypeError('can\'t access property "inputs", i is undefined')), false);
  assert.equal(isLoadFailure(new Error('Failed to fetch dynamically imported module, said a plain Error')), false);
  assert.equal(isLoadFailure('Failed to fetch dynamically imported module'), false);
  assert.equal(isLoadFailure(undefined), false);
});

const res = (status, body, json = true) => new Response(json ? JSON.stringify(body) : body, { status });
test('createShortLink posts the text and returns the id (and the delete key when the server gives one)', async () => {
  let seen;
  const { id, key } = await createShortLink('abcdefghijkl', async (u, i) => { seen = [u, i]; return res(201, { id: 'Ab3dEf9h' }); });
  assert.equal(id, 'Ab3dEf9h');
  assert.equal(key, '', 'an older server gives no key');
  assert.deepEqual(await createShortLink('abcdefghijkl', async () => res(201, { id: 'Ab3dEf9h', key: 'k'.repeat(32) })), { id: 'Ab3dEf9h', key: 'k'.repeat(32) });
  assert.equal((await createShortLink('abcdefghijkl', async () => res(201, { id: 'Ab3dEf9h', key: '<script>' }))).key, '', 'an odd key is not kept');
  assert.equal(seen[0], '/api/s'); assert.equal(seen[1].method, 'POST'); assert.equal(seen[1].body, 'abcdefghijkl');
});
test('createShortLink reports the server message, a dead network and a odd answer', async () => {
  await assert.rejects(createShortLink('x', async () => res(429, { error: { code: 'ip_limit', message: 'Only 30 a day.' } })), e => e instanceof ShortLinkError && e.code === 'ip_limit' && e.message === 'Only 30 a day.');
  await assert.rejects(createShortLink('x', async () => { throw new TypeError('fail'); }), e => e.code === 'network');
  await assert.rejects(createShortLink('x', async () => res(201, { id: '../x' })), e => e.code === 'bad_answer');
  await assert.rejects(createShortLink('x', async () => res(502, 'bad gateway', false)), e => e.code === 'http');
});
test('fetchShortLink', async () => {
  assert.equal(await fetchShortLink('Ab3dEf9h', async u => { assert.equal(u, '/api/s/Ab3dEf9h'); return res(200, ' payload \n', false); }), 'payload');
  await assert.rejects(fetchShortLink('nope'), e => e.code === 'not_found');
  await assert.rejects(fetchShortLink('Ab3dEf9h', async () => res(404, { error: { code: 'not_found', message: 'gone' } })), e => e.code === 'not_found');
});
test('short link address and hash', () => {
  assert.equal(shortLinkUrl('https://app.bspicesim.com/', 'Ab3dEf9h'), 'https://app.bspicesim.com/s/Ab3dEf9h');
  assert.deepEqual(parseWebHash('#s=Ab3dEf9h'), { kind: 's', value: 'Ab3dEf9h' });
  assert.deepEqual(parseWebHash('#c=~abc'), { kind: 'c', value: '~abc' });
  assert.equal(parseWebHash('#u=http://x'), null);
  assert.equal(parseWebHash(''), null);
});
