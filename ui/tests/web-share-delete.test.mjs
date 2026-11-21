// LO1: a short share link can be deleted by the browser that made it. web/worker.js run here offline against a real SQLite
// database built from web/schema.sql (node:sqlite behind a small stand-in for Cloudflare's D1 API) and a stand-in for the
// edge cache. Never the live service. Run: node --test ui/tests/web-share-delete.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../../web/worker.js';
import { encodeDoc } from '../src/share/codec.ts';
import { createShortLink, deleteShortLink, ShortLinkError } from '../src/web/shortLink.ts';

const SCHEMA = fs.readFileSync(new URL('../../web/schema.sql', import.meta.url), 'utf8');

/** Cloudflare D1's prepare / bind / first / run / all / batch over node:sqlite. batch is one transaction, as in D1. */
function d1(schema = SCHEMA) {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  const stmt = (sql, args = []) => ({
    sql, args,
    bind: (...a) => stmt(sql, a),
    first: async () => { const r = db.prepare(sql).get(...args); return r === undefined ? null : { ...r }; },
    all: async () => ({ results: db.prepare(sql).all(...args).map(r => ({ ...r })) }),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: r.changes } }; },
    exec1() { return /\bRETURNING\b/i.test(sql) ? db.prepare(sql).all(...args) : db.prepare(sql).run(...args); },
  });
  return {
    db,
    prepare: sql => stmt(sql),
    async batch(list) {
      db.exec('BEGIN');
      try { const out = list.map(s => s.exec1()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}
// the edge cache (caches.default): a map of URL to response
const cache = new Map();
globalThis.caches = { default: {
  async match(req) { const r = cache.get(req.url); return r ? r.clone() : undefined; },
  async put(req, res) { cache.set(req.url, res); },
  async delete(req) { return cache.delete(req.url); },
} };

const ORIGIN = 'https://app.bspicesim.com';
const ctx = { waitUntil(p) { Promise.resolve(p).catch(() => {}); } };
const envOf = db => ({ DB: db, IP_SALT: 'test-salt', MAX_LINK_BYTES: '65536', MAX_TOTAL_BYTES: '300000000', PER_IP_DAILY: '20', GLOBAL_DAILY: '1000', EXPIRE_DAYS: '365' });
const call = (env, path, init = {}) => worker.fetch(new Request(ORIGIN + path, init), env, ctx);
const app = { 'x-bspice': '1', 'sec-fetch-site': 'same-origin', origin: ORIGIN, 'cf-connecting-ip': '203.0.113.7' };
const payload = await encodeDoc({ bsc: 1, name: 'divider', parts: [{ id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 1000 } }], wires: [], labels: [], probes: [] }, { compress: false });
const make = env => call(env, '/api/s', { method: 'POST', headers: { ...app, 'content-type': 'text/plain' }, body: payload });
const del = (env, id, key, headers = app) => call(env, '/api/s/' + id, { method: 'DELETE', headers: { ...headers, ...(key === undefined ? {} : { 'x-bspice-key': key }) } });
const bytes = db => db.db.prepare("SELECT n FROM meta WHERE k = 'bytes'").get().n;

test('a new link comes with its own delete key; the Worker keeps only a hash of it', async () => {
  const db = d1(), env = envOf(db);
  const r = await make(env);
  assert.equal(r.status, 201);
  const { id, key } = await r.json();
  assert.match(id, /^[A-Za-z0-9]{8}$/);
  assert.match(key, /^[A-Za-z0-9_-]{32}$/);
  const row = db.db.prepare('SELECT key_hash FROM share_keys WHERE id = ?').get(id);
  assert.match(row.key_hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(db.db.prepare('SELECT * FROM share_keys').all()).includes(key), 'the key itself is not stored');
  const k2 = (await (await make(env)).json()).key;
  assert.notEqual(k2, key, 'every link has its own key');
});

test('the right key deletes the link: it is gone, its bytes are counted off, the cached copy is dropped', async () => {
  const db = d1(), env = envOf(db);
  const { id, key } = await (await make(env)).json();
  const before = bytes(db);
  assert.ok(before >= payload.length);
  const g = await call(env, '/api/s/' + id);
  assert.equal(g.status, 200);
  assert.equal(await g.text(), payload);
  await new Promise(r => setTimeout(r, 10)); // the cache write (waitUntil)
  assert.ok(cache.has(ORIGIN + '/api/s/' + id), 'the read was cached');
  const r = await del(env, id, key);
  assert.equal(r.status, 200, await r.clone().text());
  assert.deepEqual(await r.json(), { deleted: id });
  assert.ok(!cache.has(ORIGIN + '/api/s/' + id), 'the cached copy is dropped');
  assert.equal((await call(env, '/api/s/' + id)).status, 404, 'the link no longer opens');
  assert.equal(bytes(db), before - payload.length);
  assert.equal(db.db.prepare('SELECT count(*) AS n FROM share_keys WHERE id = ?').get(id).n, 0);
  const again = await del(env, id, key);
  assert.equal(again.status, 404, 'deleting twice: not found');
});

test('a wrong or missing key, another site, or a plain request cannot delete it', async () => {
  const db = d1(), env = envOf(db);
  const { id, key } = await (await make(env)).json();
  const other = key.slice(0, -1) + (key.endsWith('A') ? 'B' : 'A');
  let r = await del(env, id, other);
  assert.equal(r.status, 403); assert.equal((await r.json()).error.code, 'wrong_key');
  r = await del(env, id, undefined);
  assert.equal(r.status, 403); assert.equal((await r.json()).error.code, 'wrong_key');
  r = await del(env, id, 'short');
  assert.equal(r.status, 403);
  r = await del(env, id, key, { ...app, 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' });
  assert.equal(r.status, 403); assert.equal((await r.json()).error.code, 'forbidden');
  r = await del(env, id, key, { 'cf-connecting-ip': '203.0.113.7' });
  assert.equal(r.status, 403, 'without the app header');
  assert.equal((await call(env, '/api/s/' + id)).status, 200, 'still there');
  assert.equal((await call(env, '/api/s/abc', { method: 'DELETE', headers: app })).status, 404, 'a bad id');
  assert.equal((await call(env, '/api/s/' + id, { method: 'PUT', headers: app })).status, 405);
});

test('a link made before links had keys cannot be deleted from the app: the answer says to ask in an issue', async () => {
  const db = d1(), env = envOf(db);
  db.db.prepare('INSERT INTO shares (id, payload, created) VALUES (?, ?, ?)').run('OldLink1', payload, Math.floor(Date.now() / 1000));
  const r = await del(env, 'OldLink1', 'A'.repeat(32));
  assert.equal(r.status, 403);
  const e = (await r.json()).error;
  assert.equal(e.code, 'no_key');
  assert.match(e.message, /issue/);
  assert.equal((await call(env, '/api/s/OldLink1')).status, 200, 'kept');
});

test('a database without the new table (schema.sql not applied yet) still makes links, without a key', async () => {
  const old = SCHEMA.replace(/CREATE TABLE IF NOT EXISTS share_keys[\s\S]*?\);/, '');
  assert.ok(!/share_keys/.test(old.replace(/--.*$/gm, '')));
  const db = d1(old), env = envOf(db);
  const r = await make(env);
  assert.equal(r.status, 201);
  const j = await r.json();
  assert.match(j.id, /^[A-Za-z0-9]{8}$/);
  assert.equal(j.key, undefined);
  const d = await del(env, j.id, 'A'.repeat(32));
  assert.equal((await d.json()).error.code, 'no_key');
  await worker.scheduled({}, env); // the clean-up does not stop at the missing table
});

test('the daily clean-up drops the keys of expired links with them', async () => {
  const db = d1(), env = envOf(db);
  const { id } = await (await make(env)).json();
  const old = Math.floor(Date.now() / 1000) - 400 * 86400;
  db.db.prepare('UPDATE shares SET created = ? WHERE id = ?').run(old, id);
  db.db.prepare('UPDATE share_keys SET created = ? WHERE id = ?').run(old, id);
  await worker.scheduled({}, env);
  assert.equal(db.db.prepare('SELECT count(*) AS n FROM shares').get().n, 0);
  assert.equal(db.db.prepare('SELECT count(*) AS n FROM share_keys').get().n, 0);
});

test('the app side: createShortLink returns the key, deleteShortLink sends it and reads the answers', async () => {
  const db = d1(), env = envOf(db);
  // the page's fetch, against this Worker (a browser adds Sec-Fetch-Site and Origin itself)
  const f = (u, i = {}) => call(env, u, { ...i, headers: { ...(i.headers || {}), 'sec-fetch-site': 'same-origin', origin: ORIGIN } });
  const made = await createShortLink(payload, f);
  assert.match(made.id, /^[A-Za-z0-9]{8}$/); assert.match(made.key, /^[A-Za-z0-9_-]{32}$/);
  await assert.rejects(deleteShortLink(made.id, 'B'.repeat(32), f), e => e instanceof ShortLinkError && e.code === 'wrong_key');
  assert.equal(await deleteShortLink(made.id, made.key, f), true);
  assert.equal(await deleteShortLink(made.id, made.key, f), false, 'already gone: nothing to delete, no error');
  await assert.rejects(deleteShortLink('../etc', made.key, f), e => e.code === 'not_found');
});

test("the browser's own list of links: kept with their keys, newest first, expired and damaged entries dropped", async () => {
  const { myLinks, rememberLink, forgetLink, LINK_LIFE_MS, MY_LINKS_KEY } = await import('../src/web/myLinks.ts');
  const m = new Map(), s = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
  const now = 2_000_000_000_000, k = c => c.repeat(32);
  assert.equal(rememberLink({ id: 'AAAAaaa1', key: k('a'), title: 'one', created: now - 1000 }, now, s), true);
  assert.equal(rememberLink({ id: 'BBBBbbb2', key: k('b'), title: 'two', created: now }, now, s), true);
  assert.equal(rememberLink({ id: 'CCCCccc3', key: '', title: 'no key', created: now }, now, s), false, 'a link without a key cannot be deleted: not listed');
  assert.deepEqual(myLinks(now, s).map(l => l.id), ['BBBBbbb2', 'AAAAaaa1']);
  assert.equal(myLinks(now - 1000 + LINK_LIFE_MS, s).length, 1, 'expired after a year');
  forgetLink('BBBBbbb2', now, s);
  assert.deepEqual(myLinks(now, s).map(l => l.id), ['AAAAaaa1']);
  m.set(MY_LINKS_KEY, '{oops');
  assert.deepEqual(myLinks(now, s), []);
});
