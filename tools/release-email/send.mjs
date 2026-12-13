// Mails the BetterSPICE release-notification list when a release is published. Once per version.
//   node send.mjs [--version 1.0.1]      (or VERSION env, or the release event payload in GITHUB_EVENT_PATH)
// Env: SIGNUP_ADMIN_TOKEN, SMTP_HOST (mailserver.purelymail.com), SMTP_PORT (465), SMTP_USER, SMTP_PASS,
//      FROM, DRY_RUN=1 (render, write the first mail to OUT_FILE, send nothing), TEST_TO=<one address> (send only there, record nothing)
//      Optional: GITHUB_TOKEN, REPO, GITHUB_API, SIGNUP_BASE, ASSET_BASE, WAIT_MIN (20), RETRY_SEC (60), SEND_DELAY_MS (1000), OUT_FILE,
//      RELEASES_DIR (releases)
// The mail is releases/<version>/email.html (+ email.txt, img/ embedded as cid:) when that folder exists, else template.html.
// DRY_RUN and TEST_TO with a design folder do not need the release yet: no release found, no wait.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNotes } from './notes.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const E = process.env;
const REPO = E.REPO || 'arwidcool/BetterSPICE';
const GITHUB_API = E.GITHUB_API || 'https://api.github.com';
const SIGNUP = (E.SIGNUP_BASE || 'https://signup.bspicesim.com').replace(/\/$/, '');
const ASSET_BASE = (E.ASSET_BASE || 'https://bspicesim.com/assets/email').replace(/\/$/, '');
const FROM = E.FROM || 'Arwid at BetterSPICE <arwid@bspicesim.com>';
const DRY = /^(1|true|yes)$/i.test(E.DRY_RUN || '');
const TEST_TO = (E.TEST_TO || '').trim();
const WAIT_MIN = Number(E.WAIT_MIN ?? 20), RETRY_SEC = Number(E.RETRY_SEC ?? 60), DELAY = Number(E.SEND_DELAY_MS ?? 1000);
const RELEASES = path.resolve(E.RELEASES_DIR || path.join(here, 'releases'));
const TAG_PREFIX = 'betterspice-v';
const PREHEADER = 'Fixes and a few new things. Your app will offer the update.';
const INTRO = 'A new version is out. If you have the app installed, it will offer the update the next time you open it. Help > Check for updates gets it right away. The update only downloads what changed, and your circuits and settings stay as they are.';

const log = (...a) => console.log(...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mask = a => a.replace(/^(.).*(@.*)$/, '$1***$2');       // never log whole addresses
function fail(msg, code = 1) { console.error('release-email: ' + msg); process.exit(code); }

// The body carries text taken from the release, and nodemailer reads a file or fetches a URL for any
// content field it is given. Both are closed on the transport: nodemailer copies these two options
// from the transport over the message data, so a message can not switch them back off.
export function smtpTransportOptions(env = E) {
  return {
    host: env.SMTP_HOST || 'mailserver.purelymail.com', port: Number(env.SMTP_PORT || 465), secure: Number(env.SMTP_PORT || 465) === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS }, disableFileAccess: true, disableUrlAccess: true,
  };
}

export function render(template, v) {
  const items = v.items.map(t => `        <li style="margin:0 0 6px 0;">${esc(t)}</li>`).join('\n');
  const map = { VERSION: esc(v.version), PREHEADER: esc(PREHEADER), INTRO: esc(INTRO), ITEMS: items, ASSET_BASE, RELEASE_URL: esc(v.releaseUrl), UNSUB_URL: esc(v.unsubUrl) };
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in map ? map[k] : m));
}
// The text part of a design (email.txt): the same placeholders, nothing escaped.
export function renderTextFrom(template, v) {
  const map = { VERSION: v.version, PREHEADER, INTRO, ITEMS: v.items.map(t => '- ' + t).join('\n'), ASSET_BASE, RELEASE_URL: v.releaseUrl, UNSUB_URL: v.unsubUrl };
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in map ? map[k] : m));
}

// The version's own design, or template.html. A design's images are read from its img/ folder only.
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif' };
export function designFor(version, dir = RELEASES) {
  const d = path.join(dir, version), html = path.join(d, 'email.html');
  if (!fs.existsSync(html)) return { source: 'template.html', html: fs.readFileSync(path.join(here, 'template.html'), 'utf8'), text: null, images: {}, embed: false };
  const txt = path.join(d, 'email.txt'), img = path.join(d, 'img'), images = {};
  if (fs.existsSync(img)) for (const f of fs.readdirSync(img)) {
    const p = path.join(img, f);
    if (IMAGE_TYPES[path.extname(f).toLowerCase()] && fs.statSync(p).isFile()) images[f] = fs.readFileSync(p);
  }
  return { source: `releases/${version}/email.html`, html: fs.readFileSync(html, 'utf8'), text: fs.existsSync(txt) ? fs.readFileSync(txt, 'utf8') : null, images, embed: true };
}
// html, text and the inline attachments for every cid: the html names (once each, in order). A cid with no file gets none: the guard refuses it.
export function renderMail(design, v) {
  const html = render(design.html, v), attachments = [], seen = new Set();
  for (const [, cid] of html.matchAll(/["'(]cid:([^"')\s]+)/g)) {
    if (seen.has(cid) || !Object.hasOwn(design.images, cid)) continue;
    seen.add(cid);
    attachments.push({ filename: cid, content: design.images[cid], cid, contentType: IMAGE_TYPES[path.extname(cid).toLowerCase()], contentDisposition: 'inline' });
  }
  return { html, text: design.text == null ? renderText(v) : renderTextFrom(design.text, v), attachments, embed: design.embed };
}

// Problems that stop the send. A design (embed) carries all its images; template.html may load hosted ones.
export function checkMail(mail, unsubUrl) {
  const p = [], { html, text } = mail, cids = new Set((mail.attachments || []).map(a => a.cid));
  for (const m of new Set([...`${html}\n${text}`.matchAll(/\{\{[^{}]*\}\}/g)].map(m => m[0]))) p.push(`placeholder left: ${m}`);
  if (/<script\b|javascript:/i.test(html)) p.push('script in the mail');
  const refs = [...html.matchAll(/\b(src|href|background|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)].map(m => [m[1].toLowerCase(), (m[2] ?? m[3] ?? m[4]).trim()]);
  for (const m of html.matchAll(/url\(\s*['"]?([^'")]*)['"]?\s*\)/gi)) refs.push(['url', m[1].trim()]);
  for (const [attr, u] of refs) {
    if (/^cid:/i.test(u)) { if (!cids.has(u.slice(4))) p.push(`no image file for ${u}`); continue; }
    if (!/^(https?:\/\/[^/]|mailto:)/i.test(u)) { p.push(`relative URL: ${u}`); continue; }
    if (mail.embed && /^https?:/i.test(u) && (attr === 'src' || attr === 'background' || attr === 'poster')) p.push(`image not embedded: ${u}`);
  }
  if (!html.includes(`href="${esc(unsubUrl)}"`)) p.push('no unsubscribe link in the html');
  if (!text.includes(unsubUrl)) p.push('no unsubscribe link in the text');
  return p;
}
export function renderText(v) {
  return [`BetterSPICE ${v.version} is out`, '', 'Hi,', '', INTRO, '', "What's new", ...v.items.map(t => '- ' + t), '',
    `Download ${v.version}: https://bspicesim.com/#download`, 'Try it in your browser: https://app.bspicesim.com', '',
    `Full notes on GitHub: ${v.releaseUrl}`, 'Found a bug? Help > Report a problem in the app, or just reply to this email.', '', 'Arwid', '',
    '--', 'You get this because you asked for release emails on bspicesim.com. One email per release, nothing else.', `Unsubscribe: ${v.unsubUrl}`, ''].join('\n');
}

function versionFromInputs() {
  const i = process.argv.indexOf('--version');
  let v = i > 0 ? process.argv[i + 1] : E.VERSION || '';
  if (!v && E.GITHUB_EVENT_PATH && fs.existsSync(E.GITHUB_EVENT_PATH)) {
    const ev = JSON.parse(fs.readFileSync(E.GITHUB_EVENT_PATH, 'utf8'));
    if (ev.release) {
      if (ev.release.draft || ev.release.prerelease) { log('draft or pre-release: nothing to send'); process.exit(0); }
      v = ev.release.tag_name || '';
      // only app releases are mailed: another release on the repo (kicad-plugin-1.0.0) is not a version of the app
      if (!v.startsWith(TAG_PREFIX)) { log(`${v}: not an app release (${TAG_PREFIX}...), nothing to send`); process.exit(0); }
    }
  }
  v = v.trim().replace(new RegExp('^' + TAG_PREFIX), '').replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+([.-][0-9A-Za-z.]+)?$/.test(v)) fail(`no usable version (got "${v}"); give --version 1.2.3 or a release event`);
  return v;
}

async function gh(url) {
  const h = { accept: 'application/vnd.github+json', 'user-agent': 'bspice-release-email' };
  if (E.GITHUB_TOKEN) h.authorization = 'Bearer ' + E.GITHUB_TOKEN;
  return fetch(url, { headers: h, signal: AbortSignal.timeout(30000) });
}
async function admin(method, p, body) {
  const r = await fetch(SIGNUP + p, { method, headers: { authorization: 'Bearer ' + E.SIGNUP_ADMIN_TOKEN, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  if (!r.ok) fail(`admin ${method} ${p.split('?')[0]} answered ${r.status}`);
  return r.json();
}

async function getRelease(version) {
  const tag = TAG_PREFIX + version, deadline = Date.now() + WAIT_MIN * 60000;
  for (;;) {
    const r = await gh(`${GITHUB_API}/repos/${REPO}/releases/tags/${tag}`);
    let why;
    if (r.status === 200) {
      const rel = await r.json();
      if (rel.draft || rel.prerelease) { log(`${tag} is a ${rel.draft ? 'draft' : 'pre-release'}: nothing to send`); process.exit(0); }
      const names = new Set((rel.assets || []).map(a => a.name));
      if (names.has('app.json') && names.has('app.json.sig')) return rel;
      why = 'app.json or app.json.sig is not on the release yet';
    } else why = `GitHub answered ${r.status} for ${tag}`;
    if (Date.now() >= deadline) fail(`${why}; gave up after ${WAIT_MIN} minutes. Nothing was sent. Run the workflow again by hand when the release is complete.`);
    log(`${why}; trying again in ${RETRY_SEC} s`);
    await sleep(RETRY_SEC * 1000);
  }
}

// One look, no wait: the published release with app.json, or null.
async function findRelease(version) {
  try {
    const r = await gh(`${GITHUB_API}/repos/${REPO}/releases/tags/${TAG_PREFIX + version}`);
    if (r.status !== 200) return null;
    const rel = await r.json(), names = new Set((rel.assets || []).map(a => a.name));
    return !rel.draft && !rel.prerelease && names.has('app.json') && names.has('app.json.sig') ? rel : null;
  } catch { return null; }
}

async function main() {
  const version = versionFromInputs();
  if (!E.SIGNUP_ADMIN_TOKEN) fail('SIGNUP_ADMIN_TOKEN is not set');
  const design = designFor(version);
  log(`mail: ${design.source}`);
  // A test or dry run of a designed mail may come before the release: then no wait, and the release link is built from the version.
  let rel;
  if ((TEST_TO || DRY) && design.embed) {
    rel = await findRelease(version);
    if (!rel) log(`no complete release ${TAG_PREFIX + version} yet: test or dry run from ${design.source}`);
  } else rel = await getRelease(version);
  if (rel) log(`release ${rel.tag_name}: published, app.json present`);

  if (!TEST_TO && !DRY) {
    const s = await admin('GET', '/api/admin/sent?version=' + encodeURIComponent(version));
    if (s.sent) { log(`${version} was already mailed (${s.count} messages). Nothing to do.`); return; }
  }
  const items = parseNotes(rel ? rel.body : '');
  const releaseUrl = (rel && rel.html_url) || `https://github.com/${REPO}/releases/tag/${TAG_PREFIX + version}`;

  let subs;
  if (TEST_TO) subs = [{ email: TEST_TO, token: 'T'.repeat(32) }];
  else subs = (await admin('GET', '/api/admin/list')).subscribers;
  log(`${subs.length} recipient(s)${TEST_TO ? ' (test: one address, nothing recorded)' : ''}${DRY ? ' (dry run: nothing sent)' : ''}`);
  if (!subs.length) { log('The list is empty: nothing to send, nothing recorded.'); return; }

  const unsubFor = s => `${SIGNUP}/api/unsubscribe?t=${encodeURIComponent(s.token)}`;
  const build = s => {
    const unsubUrl = unsubFor(s), { html, text, attachments } = renderMail(design, { version, items, releaseUrl, unsubUrl });
    return { to: s.email, from: FROM, subject: `BetterSPICE ${version} is out`, html, text, attachments,
      headers: { 'List-Unsubscribe': `<${unsubUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
  };

  // Every mail is checked before the first one goes.
  for (const s of subs) {
    const m = build(s), p = checkMail({ ...m, embed: design.embed }, unsubFor(s));
    if (p.length) fail(`${design.source} can not be sent: ${p.join('; ')}. Nothing was sent.`);
  }

  if (DRY) {
    const m = build(subs[0]), out = E.OUT_FILE || path.join(process.cwd(), `release-email-${version}.html`);
    fs.writeFileSync(out, m.html);
    fs.writeFileSync(out.replace(/\.html$/, '') + '.txt', m.text);
    const kb = n => Math.round(n / 1024);
    const bytes = Buffer.byteLength(m.html) + Buffer.byteLength(m.text) + m.attachments.reduce((a, x) => a + Math.ceil(x.content.length / 3) * 4 * 78 / 76, 0);
    log(`items: ${JSON.stringify(items)}`);
    log(`${m.attachments.length} images embedded; mail about ${kb(bytes)} KB`);
    log(`dry run: first mail rendered to ${out} (and .txt). Headers: ${JSON.stringify(m.headers).replace(/t=[^>"]+/, 't=...')}`);
    return;
  }

  for (const k of ['SMTP_USER', 'SMTP_PASS']) if (!E[k]) fail(k + ' is not set');
  const { default: nodemailer } = await import('nodemailer');
  const tx = nodemailer.createTransport(smtpTransportOptions());
  await tx.verify();
  let ok = 0, bad = 0;
  for (const [i, s] of subs.entries()) {
    if (i) await sleep(DELAY);
    try { await tx.sendMail(build(s)); ok++; }
    catch (e) { bad++; console.error(`failed for ${mask(s.email)}: ${String(e.message).slice(0, 160)}`); }
    if ((i + 1) % 25 === 0) log(`${i + 1}/${subs.length} done`);
  }
  log(`sent ${ok}, failed ${bad}`);
  if (!TEST_TO && ok > 0) {
    await admin('POST', '/api/admin/sent', { version, count: ok });
    log(`recorded ${version} as mailed (${ok})`);
  }
  if (bad) fail(`${bad} message(s) failed. ${TEST_TO ? '' : 'The version is recorded as mailed, so a re-run will not mail anyone again; look at the log above for the failed addresses.'}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch(e => fail(String(e && e.stack || e)));
