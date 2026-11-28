// V3: Help > Report a problem > Send. The body holds only what the dialog shows (optional items only when ticked), the
// preview names every field, the dialog's optional boxes start off and only the Send button sends, and a report made by
// the dialog's code is taken by the report Worker (web/report/worker.js, run here offline, never the live service).
// Run: node --test ui/tests/report-send.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
register('./ts-hooks.mjs', import.meta.url);
const R = await import('../src/shell/reportSend.ts');
const W = await import('../../web/report/worker.js');
const src = f => fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const input = { description: '  The scope froze.\nSteps: drag R1.  ', version: '1.0.0', build: 'desktop app', os: 'windows x86_64', diagnostics: '### BetterSPICE diagnostics' };

test('the body carries the optional items only when they are given', () => {
  const b = R.reportBody(input);
  assert.deepEqual(Object.keys(b).sort(), ['build', 'description', 'diagnostics', 'os', 'v', 'version']);
  assert.equal(b.description, 'The scope froze.\nSteps: drag R1.');
  const all = R.reportBody({ ...input, contact: ' me@example.com ', circuit: { name: 'rc.bsc', text: '{"bsc":1}' }, screenshot: { type: 'image/png', data: PNG, width: 1, height: 1 } });
  assert.equal(all.contact, 'me@example.com');
  assert.deepEqual(all.circuit, { name: 'rc.bsc', text: '{"bsc":1}' });
  assert.deepEqual(all.screenshot, { type: 'image/png', data: PNG }, 'no width or height in the body');
  assert.equal(R.reportBody({ ...input, contact: '   ' }).contact, undefined, 'an empty address is not sent');
});

test('the preview names every field of the body and says what is not attached', () => {
  const none = R.reportPreview(R.reportBody(input));
  for (const s of ['The scope froze.', 'Version: 1.0.0', 'Build: desktop app', 'System: windows x86_64', 'Contact address: none', 'Circuit file: not attached', 'Screenshot: not attached', '### BetterSPICE diagnostics']) assert.ok(none.includes(s), s);
  const all = R.reportPreview(R.reportBody({ ...input, contact: 'me@example.com', circuit: { name: 'rc.bsc', text: 'x'.repeat(2048) }, screenshot: { type: 'image/png', data: PNG, width: 1, height: 1 } }), { width: 640, height: 400 });
  assert.ok(all.includes('Contact address: me@example.com'));
  assert.ok(all.includes('Circuit file: rc.bsc (2.0 kB)'));
  assert.match(all, /Screenshot: PNG 640 x 400 px, \d+ bytes \(shown below\)/);
  // every value of the body is in the preview, except the attachments' own bytes (shown as the picture and the file view)
  const b = R.reportBody({ ...input, contact: 'me@example.com' });
  for (const [k, v] of Object.entries(b)) if (k !== 'v') assert.ok(all.includes(String(v)) || R.reportPreview(b).includes(String(v)), k);
});

test('Send waits for a description and stays inside the Worker limits', () => {
  assert.equal(R.reportProblem(R.reportBody({ ...input, description: '  ' })), 'Write what happened first.');
  assert.equal(R.reportProblem(R.reportBody(input)), null);
  assert.match(R.reportProblem(R.reportBody({ ...input, circuit: { name: 'a.bsc', text: 'x'.repeat(R.LIMITS.circuit + 1) } })), /bigger than 1 MB/);
  assert.match(R.reportProblem(R.reportBody({ ...input, contact: 'a'.repeat(201) })), /contact address/);
  for (const k of Object.keys(R.LIMITS)) assert.equal(R.LIMITS[k], W.LIMITS[k], `${k}: the dialog and the Worker agree`);
});

test('the answer: 201 with an id is sent, anything else says why', () => {
  assert.deepEqual(R.readAnswer(201, '{"id":"abcdefghij"}'), { ok: true, id: 'abcdefghij' });
  assert.deepEqual(R.readAnswer(429, '{"error":{"code":"ip_limit","message":"Only 10 reports a day from one address."}}'), { ok: false, message: 'Only 10 reports a day from one address.' });
  assert.deepEqual(R.readAnswer(502, '<html>bad gateway</html>'), { ok: false, message: 'The report service answered 502.' });
});

test('only a loopback test address replaces the report Worker', () => {
  assert.equal(R.reportUrl(null), R.REPORT_URL);
  assert.equal(R.reportUrl('http://127.0.0.1:8797/'), 'http://127.0.0.1:8797');
  for (const bad of ['https://evil.example', 'http://127.0.0.1.evil.example', 'http://localhost@evil.example', 'javascript:alert(1)']) assert.equal(R.reportUrl(bad), R.REPORT_URL, bad);
});

test('a report made by the dialog code reaches the Worker and is stored as sent; no answer is a clear failure', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(new URL('../../web/report/schema.sql', import.meta.url), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => { const r = db.prepare(sql).get(...args); return r === undefined ? null : { ...r }; },
    all: async () => ({ results: db.prepare(sql).all(...args).map(r => ({ ...r })) }),
    run: async () => db.prepare(sql).run(...args),
    exec1: () => (/\bRETURNING\b/i.test(sql) ? db.prepare(sql).all(...args) : db.prepare(sql).run(...args)),
  });
  const D1 = { prepare: sql => stmt(sql), async batch(l) { db.exec('BEGIN'); try { const o = l.map(s => s.exec1()); db.exec('COMMIT'); return o; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  const env = { DB: D1, IP_SALT: 's', ALLOWED_ORIGINS: 'https://app.bspicesim.com' };
  // the web app's fetch: the browser adds the page's Origin
  const viaWorker = (url, init) => W.default.fetch(new Request(url, { ...init, headers: { ...init.headers, origin: 'https://app.bspicesim.com' } }), env, { waitUntil() {} });
  const body = R.reportBody({ ...input, contact: 'me@example.com', circuit: { name: 'rc.bsc', text: '{"bsc":1,"name":"rc","parts":[]}' }, screenshot: { type: 'image/png', data: PNG, width: 1, height: 1 } });
  const r = await R.sendWithFetch(R.REPORT_URL, body, viaWorker);
  assert.equal(r.ok, true, JSON.stringify(r));
  const row = db.prepare('SELECT * FROM reports WHERE id = ?').get(r.id);
  assert.equal(row.description, body.description);
  assert.equal(row.diagnostics, body.diagnostics);
  assert.equal(row.contact, 'me@example.com');
  assert.equal(db.prepare("SELECT data FROM report_files WHERE id = ? AND kind = 'screenshot'").get(r.id).data, PNG);
  const down = await R.sendWithFetch(R.REPORT_URL, body, async () => { throw new TypeError('Failed to fetch'); });
  assert.deepEqual(down, { ok: false, message: 'No answer from the report service. Check the internet connection.' });
});

test('the dialog: optional items start off, only the Send button sends, the desktop sends from its own process', () => {
  const d = src('shell/ReportProblem.tsx');
  for (const v of ['withCircuit', 'withShot', 'withContact', 'withParts']) assert.match(d, new RegExp(`const \\[${v}, set\\w+\\] = useState\\(false\\)`), `${v} starts off`);
  assert.equal(d.match(/\bsend\(body\)/g)?.length, 1, 'one place sends');
  assert.match(d, /async function doSend\(\)/);
  assert.match(d, /data-testid="rp-send"[^>]*onClick=\{\(\) => \{ void doSend\(\); \}\}/, 'the Send button calls it');
  assert.equal(d.match(/doSend\(\)/g)?.length, 2, 'doSend is defined once and called only by the button');
  assert.match(d, /tauriInvoke<[^>]+>\('send_report'/);
  const lib = fs.readFileSync(new URL('../../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.ok(lib.includes('bugreport::send_report'), 'the desktop command is registered');
  const headers = fs.readFileSync(new URL('../../web/_headers', import.meta.url), 'utf8');
  assert.match(headers, /connect-src[^\n]*https:\/\/report\.bspicesim\.com/, 'the web app may reach the report Worker');
});
