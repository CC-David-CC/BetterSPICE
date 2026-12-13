// End-to-end against local mocks: node test-e2e.mjs   (GitHub API, signup admin API and a plain SMTP server are all on 127.0.0.1)
// The SMTP part needs nodemailer installed (npm install); without it only the dry-run cases run.
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { smtpTransportOptions } from './send.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const rels = JSON.parse(fs.readFileSync(path.join(here, 'fixtures-releases.json'), 'utf8'));
// 1.2.0 has a design folder (releases/1.2.0); the mock serves it as a complete release unless its tag is in state.hidden
rels.push({ ...rels[0], tag_name: 'betterspice-v1.2.0', html_url: 'https://github.com/arwidcool/BetterSPICE/releases/tag/betterspice-v1.2.0' });
const IMAGES_120 = fs.readdirSync(path.join(here, 'releases', '1.2.0', 'img')).sort();
const TOKEN = 'test-admin-token';
const state = { hidden: new Set(), sent: {}, ghCalls: 0, missingFor: 0, subs: [{ email: 'ann@example.test', token: 'A'.repeat(32) }, { email: 'bob@example.test', token: 'B'.repeat(32) }], posts: [] };

const api = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'), j = (o, c = 200) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  let m;
  if ((m = /^\/repos\/[^/]+\/[^/]+\/releases\/tags\/(.+)$/.exec(u.pathname))) {
    const r = rels.find(x => x.tag_name === m[1]); if (!r || state.hidden.has(m[1])) return j({}, 404);
    state.ghCalls++;
    const rr = { ...r }; if (state.missingFor-- > 0) rr.assets = rr.assets.filter(a => !a.name.startsWith('app.json'));
    return j(rr);
  }
  if (u.pathname.startsWith('/api/admin/')) {
    if (req.headers.authorization !== 'Bearer ' + TOKEN) return j({ error: 'unauthorized' }, 401);
    if (u.pathname === '/api/admin/list') return j({ subscribers: state.subs });
    if (u.pathname === '/api/admin/sent' && req.method === 'GET') { const v = u.searchParams.get('version'); return j(state.sent[v] ? { sent: true, count: state.sent[v] } : { sent: false }); }
    if (u.pathname === '/api/admin/sent' && req.method === 'POST') { let b = ''; req.on('data', c => b += c); req.on('end', () => { const o = JSON.parse(b); state.posts.push(o); state.sent[o.version] = o.count; j({ ok: true }); }); return; }
  }
  j({}, 404);
});

const mails = [];
const smtp = net.createServer(sock => {
  let data = '', buf = '';
  sock.write('220 mock ESMTP\r\n');
  sock.on('data', c => {
    buf += c;
    for (;;) {
      if (data !== null && state.inData) { const i = buf.indexOf('\r\n.\r\n'); if (i < 0) return; mails.push(buf.slice(0, i)); buf = buf.slice(i + 5); state.inData = false; sock.write('250 queued\r\n'); continue; }
      const i = buf.indexOf('\r\n'); if (i < 0) return;
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (/^EHLO/i.test(line)) sock.write('250-mock\r\n250 AUTH PLAIN LOGIN\r\n');
      else if (/^AUTH/i.test(line)) sock.write('235 ok\r\n');
      else if (/^DATA/i.test(line)) { state.inData = true; sock.write('354 go\r\n'); }
      else if (/^QUIT/i.test(line)) { sock.write('221 bye\r\n'); sock.end(); }
      else sock.write('250 ok\r\n');
    }
  });
});
const listen = (s) => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const apiPort = await listen(api), smtpPort = await listen(smtp);

function run(env, args = ['--version', '1.0.0']) {
  return new Promise(res => {
    const p = spawn(process.execPath, [path.join(here, 'send.mjs'), ...args], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GITHUB_API: `http://127.0.0.1:${apiPort}`, SIGNUP_BASE: `http://127.0.0.1:${apiPort}`, RETRY_SEC: '0.2', SEND_DELAY_MS: '20', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let o = ''; p.stdout.on('data', c => o += c); p.stderr.on('data', c => o += c);
    p.on('close', code => res({ code, out: o }));
  });
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relmail-'));
const out = path.join(tmp, 'mail.html');
let n = 0; const ok = (m) => { n++; console.log('ok  ' + m); };
// A raw SMTP message as its leaf parts: { type, cid, body (decoded Buffer) }
function mimeParts(raw) {
  raw = raw.replace(/\r\n\.\./g, '\r\n.');
  const k = raw.search(/\r?\n\r?\n/), head = raw.slice(0, k), body = raw.slice(k).replace(/^\r?\n\r?\n/, '');
  const type = ((/^content-type:\s*([^;\r\n]+)/im.exec(head) || [])[1] || 'text/plain').trim().toLowerCase();
  const bd = /boundary="?([^";\r\n]+)"?/i.exec(head);
  if (type.startsWith('multipart/') && bd) return body.split('--' + bd[1]).slice(1, -1).flatMap(p => mimeParts(p.replace(/^\r?\n/, '')));
  const enc = ((/^content-transfer-encoding:\s*(\S+)/im.exec(head) || [])[1] || '').toLowerCase();
  const buf = enc === 'base64' ? Buffer.from(body.replace(/\s+/g, ''), 'base64')
    : enc === 'quoted-printable' ? Buffer.from(body.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1')
    : Buffer.from(body, 'latin1');
  return [{ type, cid: (/^content-id:\s*<([^>]+)>/im.exec(head) || [])[1], body: buf }];
}
const cidSrcs = h => [...h.matchAll(/<img\b[^>]*\bsrc="([^"]*)"/g)].map(m => m[1]);
const REL120 = 'https://github.com/arwidcool/BetterSPICE/releases/tag/betterspice-v1.2.0';
const hasNodemailer = fs.existsSync(path.join(here, 'node_modules', 'nodemailer'));
try {
  let r = await run({ DRY_RUN: '1', OUT_FILE: out });
  assert.equal(r.code, 1); assert.match(r.out, /SIGNUP_ADMIN_TOKEN is not set/); ok('no admin token fails');

  state.missingFor = 2;
  r = await run({ DRY_RUN: '1', OUT_FILE: out, SIGNUP_ADMIN_TOKEN: TOKEN });
  assert.equal(r.code, 0, r.out); assert.match(r.out, /app\.json or app\.json\.sig is not on the release yet/); assert.ok(state.ghCalls >= 3);
  const html = fs.readFileSync(out, 'utf8');
  assert.ok(html.includes('BetterSPICE 1.0.0 is out') && html.includes('unsubscribe?t=' + 'A'.repeat(32)) && !/\{\{/.test(html));
  assert.ok(html.includes('https://bspicesim.com/assets/email/wordmark-on-dark.png') && html.includes('Report a problem to the developer'));
  assert.equal(state.posts.length, 0); ok('dry run waits for app.json, renders the first mail, records nothing');

  state.missingFor = 1e9;
  r = await run({ DRY_RUN: '1', OUT_FILE: out, SIGNUP_ADMIN_TOKEN: TOKEN, WAIT_MIN: '0.004' });
  assert.equal(r.code, 1); assert.match(r.out, /gave up after/); ok('no app.json: gives up, sends nothing');
  state.missingFor = 0;

  state.sent['1.0.0'] = 2; fs.rmSync(out, { force: true });
  r = await run({ OUT_FILE: out, SIGNUP_ADMIN_TOKEN: TOKEN, SMTP_USER: 'u', SMTP_PASS: 'p' });
  assert.equal(r.code, 0); assert.match(r.out, /already mailed/); assert.ok(!fs.existsSync(out)); ok('already mailed: nothing to do');
  delete state.sent['1.0.0'];

  r = await run({ OUT_FILE: out, SIGNUP_ADMIN_TOKEN: TOKEN }, ['--version', 'betterspice-v1.0.0']); // real mode, no SMTP creds
  assert.equal(r.code, 1); assert.match(r.out, /SMTP_USER is not set/); assert.equal(state.posts.length, 0); ok('missing SMTP creds fail before sending or recording');

  // 1.2.0: the designed mail from releases/1.2.0, images embedded
  const v120 = ['--version', '1.2.0'];
  r = await run({ DRY_RUN: '1', OUT_FILE: out, SIGNUP_ADMIN_TOKEN: TOKEN }, v120);
  assert.equal(r.code, 0, r.out); assert.match(r.out, /releases\/1\.2\.0\/email\.html/);
  let h = fs.readFileSync(out, 'utf8'), txt = fs.readFileSync(out.replace(/\.html$/, '.txt'), 'utf8');
  assert.deepEqual(cidSrcs(h).map(s => s.replace(/^cid:/, '')).sort(), IMAGES_120); assert.ok(cidSrcs(h).every(s => s.startsWith('cid:')));
  assert.ok(h.includes(`<a href="http://127.0.0.1:${apiPort}/api/unsubscribe?t=${'A'.repeat(32)}"`) && h.includes(`href="${REL120}"`) && !/\{\{/.test(h));
  assert.ok(txt.includes(`Unsubscribe: http://127.0.0.1:${apiPort}/api/unsubscribe?t=${'A'.repeat(32)}`) && txt.startsWith('BetterSPICE 1.2.0 is out'));
  assert.match(r.out, /14 images embedded/); assert.equal(state.posts.length, 0);
  ok('1.2.0 dry run: the designed mail, 14 images as cid:, first person\'s unsubscribe link, records nothing');

  state.hidden.add('betterspice-v1.2.0');
  r = await run({ DRY_RUN: '1', OUT_FILE: out, SIGNUP_ADMIN_TOKEN: TOKEN, WAIT_MIN: '0.004' }, v120);
  assert.equal(r.code, 0, r.out); assert.match(r.out, /no complete release/); assert.doesNotMatch(r.out, /trying again|gave up/);
  h = fs.readFileSync(out, 'utf8'); assert.ok(h.includes(`href="${REL120}"`) && cidSrcs(h).length === 14 && !/\{\{/.test(h)); assert.equal(state.posts.length, 0);
  ok('1.2.0 dry run before the release exists: no wait, release link built from the version');

  r = await run({ OUT_FILE: out, SIGNUP_ADMIN_TOKEN: TOKEN, SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), WAIT_MIN: '0.004' }, v120);
  assert.equal(r.code, 1); assert.match(r.out, /gave up after/); assert.equal(mails.length, 0); assert.equal(state.posts.length, 0);
  ok('1.2.0 real send before the release exists: waits for it as before, sends nothing');

  const relDir = path.join(tmp, 'releases', '1.0.0'); fs.mkdirSync(path.join(relDir, 'img'), { recursive: true });
  fs.writeFileSync(path.join(relDir, 'email.html'), '<p>x</p><img src="img/logo.png"><img src="cid:gone.jpg"><a href="{{UNSUB_URL}}">Unsubscribe</a>');
  fs.writeFileSync(path.join(relDir, 'img', 'logo.png'), 'png');
  r = await run({ OUT_FILE: out, SIGNUP_ADMIN_TOKEN: TOKEN, SMTP_USER: 'u', SMTP_PASS: 'p', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), RELEASES_DIR: path.join(tmp, 'releases') });
  assert.equal(r.code, 1, r.out); assert.match(r.out, /relative URL: img\/logo\.png/); assert.match(r.out, /no image file for cid:gone\.jpg/); assert.match(r.out, /Nothing was sent/);
  assert.equal(mails.length, 0); assert.equal(state.posts.length, 0);
  ok('guard: a design with a relative src or a cid with no file is refused, nothing sent or recorded');

  if (hasNodemailer) {
    const smtpEnv = { SIGNUP_ADMIN_TOKEN: TOKEN, SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), SMTP_USER: 'u', SMTP_PASS: 'p', FROM: 'Arwid at BetterSPICE <arwid@example.test>' };
    r = await run({ ...smtpEnv, TEST_TO: 'me@example.test' });
    assert.equal(r.code, 0, r.out); assert.equal(mails.length, 1); assert.match(mails[0], /To: me@example\.test/); assert.equal(state.posts.length, 0); ok('TEST_TO: one mail, nothing recorded');
    mails.length = 0;
    r = await run(smtpEnv);
    assert.equal(r.code, 0, r.out); assert.equal(mails.length, 2, r.out);
    for (const [i, m] of mails.entries()) {
      const who = ['ann', 'bob'][i], tok = (who === 'ann' ? 'A' : 'B').repeat(32);
      assert.match(m, new RegExp(`To: ${who}@example\\.test`)); assert.ok(!/bob@/.test(m) || who === 'bob'); assert.ok(!/ann@/.test(m) || who === 'ann');
      assert.match(m, /List-Unsubscribe:\s*<[^>]*unsubscribe\?t=/); assert.match(m, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
      assert.ok(m.includes('unsubscribe?t=' + tok) || m.replace(/=\r\n/g, '').includes('unsubscribe?t=' + tok)); assert.match(m, /Subject: BetterSPICE 1\.0\.0 is out/); assert.match(m, /multipart\/alternative/); assert.match(m, /text\/plain/); assert.match(m, /text\/html/);
    }
    assert.deepEqual(state.posts, [{ version: '1.0.0', count: 2 }]); ok('real send: one mail per recipient, headers, text+html, recorded {1.0.0, 2}');
    const check120 = (m, tok) => {
      const parts = mimeParts(m), html = parts.find(p => p.type === 'text/html').body.toString('utf8'), text = parts.find(p => p.type === 'text/plain').body.toString('utf8');
      assert.ok(html.includes(`<a href="http://127.0.0.1:${apiPort}/api/unsubscribe?t=${tok}"`) && text.includes(`/api/unsubscribe?t=${tok}`));
      assert.deepEqual(cidSrcs(html).map(s => s.replace(/^cid:/, '')).sort(), IMAGES_120);
      const imgs = parts.filter(p => p.cid);
      assert.deepEqual(imgs.map(p => p.cid).sort(), IMAGES_120);
      for (const p of imgs) assert.ok(p.body.equals(fs.readFileSync(path.join(here, 'releases', '1.2.0', 'img', p.cid))), p.cid);
      assert.match(m, /multipart\/related/); assert.match(m, /Subject: BetterSPICE 1\.2\.0 is out/);
    };
    mails.length = 0;
    r = await run({ ...smtpEnv, TEST_TO: 'me@example.test', WAIT_MIN: '0.004' }, v120);   // 1.2.0 is still hidden: the owner's test before the release
    assert.equal(r.code, 0, r.out); assert.match(r.out, /no complete release/); assert.doesNotMatch(r.out, /trying again/);
    assert.equal(mails.length, 1); check120(mails[0], 'T'.repeat(32)); assert.equal(state.posts.length, 1);
    ok('1.2.0 TEST_TO before the release exists: one mail, 14 inline images with their cids, nothing recorded');
    state.hidden.delete('betterspice-v1.2.0'); mails.length = 0;
    r = await run(smtpEnv, v120);
    assert.equal(r.code, 0, r.out); assert.equal(mails.length, 2, r.out);
    check120(mails[0], 'A'.repeat(32)); check120(mails[1], 'B'.repeat(32));
    assert.deepEqual(state.posts.at(-1), { version: '1.2.0', count: 2 }); ok('1.2.0 real send: the designed mail with inline images, each person their own link, recorded');
    mails.length = 0;
    r = await run(smtpEnv);
    assert.match(r.out, /already mailed/); assert.equal(mails.length, 0); ok('second run: no duplicate');

    const opts = smtpTransportOptions({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), SMTP_USER: 'u', SMTP_PASS: 'p' });
    assert.equal(opts.disableFileAccess, true); assert.equal(opts.disableUrlAccess, true);
    const tx = (await import('nodemailer')).default.createTransport(opts), policyMail = { from: 'Arwid at BetterSPICE <arwid@example.test>', to: 'me@example.test', subject: 'access policy' };
    await assert.rejects(tx.sendMail({ ...policyMail, html: { path: path.join(here, 'template.html') } }), /File access rejected/);
    await assert.rejects(tx.sendMail({ ...policyMail, text: { href: 'https://example.test/notes.txt' } }), /Url access rejected/);
    assert.equal(mails.length, 0, 'a message with file or URL content must not reach SMTP');
    ok('the transport refuses file and URL content (disableFileAccess/disableUrlAccess)');
  } else console.log('skip SMTP cases (nodemailer not installed)');
  console.log(`${n} e2e cases passed`);
} catch (e) { console.error('FAILED', e); process.exitCode = 1; } finally { api.close(); smtp.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(process.exitCode || 0); }
