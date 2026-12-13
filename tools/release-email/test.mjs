// Local tests, no network, no npm install: node test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNotes, stripMarkdown, shorten } from './notes.mjs';
import * as S from './send.mjs';
const { render, renderText } = S;
const here = path.dirname(fileURLToPath(import.meta.url));
const rels = JSON.parse(fs.readFileSync(path.join(here, 'fixtures-releases.json'), 'utf8'));   // the last 3 real releases
let n = 0, failed = 0;
const t = (name, f) => { try { f(); n++; console.log('ok  ' + name); } catch (e) { failed++; console.log('FAIL ' + name + ': ' + String(e.message).split('\n')[0]); } };

for (const r of rels) t(`real body ${r.tag_name}`, () => {
  const items = parseNotes(r.body);
  assert.ok(items.length >= 1 && items.length <= 6, 'count ' + items.length);
  for (const i of items) { assert.ok(i.length <= 131, i); assert.ok(!/[*`\[\]]|https?:/.test(i), 'markdown left: ' + i); assert.ok(!/^BetterSPICE .* built from/.test(i)); }
  assert.notDeepEqual(items, ['See the full notes on GitHub.']);
  console.log('    ' + JSON.stringify(items));
});
t('1.0.0 first item is the Report a problem bullet', () => assert.equal(parseNotes(rels.find(r => r.tag_name.endsWith('1.0.0')).body)[0], 'Report a problem to the developer'));
t('heading then bullets', () => assert.deepEqual(parseNotes('# Notes\n\nintro\n\n- one\n- **two** [x](http://a.b)\n\n## Other\n- no'), ['one', 'two x']));
t('bullets under the first heading only', () => assert.deepEqual(parseNotes('## A\ntext\n## B\n- b1'), ['b1']));
t('cap at 6', () => assert.equal(parseNotes('- 1\n- 2\n- 3\n- 4\n- 5\n- 6\n- 7\n- 8').length, 6));
t('wrapped bullet line joins', () => assert.deepEqual(parseNotes('- first\n  continues here\n- second'), ['first continues here', 'second']));
t('fallback line', () => { assert.deepEqual(parseNotes('Just text, no list.'), ['See the full notes on GitHub.']); assert.deepEqual(parseNotes(''), ['See the full notes on GitHub.']); assert.deepEqual(parseNotes(null), ['See the full notes on GitHub.']); });
t('crlf', () => assert.deepEqual(parseNotes('- a\r\n- b\r\n'), ['a', 'b']));
t('strip markdown', () => assert.equal(stripMarkdown('Use `Ctrl+S`, __bold__ and *em* <b>x</b> see https://x.y/z'), 'Use Ctrl+S, bold and em x see'));
t('shorten: long no label cuts at a sentence or word', () => { const s = shorten('word '.repeat(60)); assert.ok(s.length <= 131 && s.endsWith('…')); });
t('render fills every placeholder and escapes', () => {
  const tpl = fs.readFileSync(path.join(here, 'template.html'), 'utf8');
  const v = { version: '9.9.9', items: ['a <b> & "c"'], releaseUrl: 'https://x/y?a=1&b=2', unsubUrl: 'https://s/api/unsubscribe?t=ABC' };
  const h = render(tpl, v);
  assert.ok(!/\{\{[A-Z_]+\}\}/.test(h)); assert.ok(h.includes('a &lt;b&gt; &amp; &quot;c&quot;')); assert.ok(h.includes('unsubscribe?t=ABC'));
  assert.ok(renderText(v).includes('Unsubscribe: https://s/api/unsubscribe?t=ABC'));
});

// The 1.2.0 release mail is the designed one in releases/1.2.0: its images go in the mail (cid:), each person gets their own unsubscribe link.
const IMAGES_120 = ['wordmark-on-dark.png', 'hero-pinned-values.jpg', 'waveform-math.jpg', 'thd-measurement.jpg', 'failure-estimate.jpg', 'derating-report.jpg',
  'wheel-standard-values.jpg', 'tab-menu.jpg', 'interface-size.jpg', 'faust-export.jpg', 'mcp-app-in-claude.jpg', 'mcp-background-run-in-claude.jpg',
  'mcp-upload-in-claude.jpg', 'mcp-ask-in-claude.jpg'];
const v120 = { version: '1.2.0', items: ['x'], releaseUrl: 'https://github.com/arwidcool/BetterSPICE/releases/tag/betterspice-v1.2.0', unsubUrl: 'https://signup.bspicesim.com/api/unsubscribe?t=PERSON1' };
const srcs = h => [...h.matchAll(/<img\b[^>]*\bsrc="([^"]*)"/g)].map(m => m[1]);
const imgDir = path.join(here, 'releases', '1.2.0', 'img');
// Webmail drops padding on links and paints link text: a button's padding sits on its cell, its text colour on a span.
t('1.2.0 buttons survive webmail: no link has padding, every button text has its own colour', () => {
  const h = S.designFor('1.2.0').html;
  const links = [...h.matchAll(/<a\b[^>]*style="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)];
  assert.deepEqual(links.filter(m => /padding/.test(m[1])).map(m => m[2].replace(/<[^>]+>/g, '')), []);
  const buttons = links.filter(m => /text-transform:uppercase/.test(m[1]));
  assert.ok(buttons.length >= 6, 'buttons found: ' + buttons.length);
  for (const m of buttons) assert.match(m[2], /^<span style="color:#[0-9A-F]{6};">[^<]+<\/span>$/, m[2]);
});
t('1.2.0 uses releases/1.2.0/email.html and email.txt, not template.html', () => {
  const d = S.designFor('1.2.0');
  assert.equal(d.source, 'releases/1.2.0/email.html'); assert.ok(d.text && d.text.startsWith('BetterSPICE 1.2.0 is out'));
});
t('1.2.0 mail: every image is embedded (cid:), one inline attachment per image, bytes from releases/1.2.0/img', () => {
  const m = S.renderMail(S.designFor('1.2.0'), v120);
  assert.deepEqual(srcs(m.html), IMAGES_120.map(f => 'cid:' + f));
  assert.deepEqual(m.attachments.map(a => a.cid), IMAGES_120);
  for (const a of m.attachments) {
    assert.equal(a.filename, a.cid); assert.equal(a.contentDisposition, 'inline'); assert.ok(Buffer.isBuffer(a.content)); assert.ok(!('path' in a) && !('href' in a));
    assert.ok(a.content.equals(fs.readFileSync(path.join(imgDir, a.cid))), a.cid);
    assert.equal(a.contentType, a.cid.endsWith('.png') ? 'image/png' : 'image/jpeg');
  }
});
t("1.2.0 mail: the person's own unsubscribe link, the release link, nothing left to fill", () => {
  const m = S.renderMail(S.designFor('1.2.0'), v120);
  assert.ok(m.html.includes('<a href="https://signup.bspicesim.com/api/unsubscribe?t=PERSON1" style="color:#888888;text-decoration:underline;">Unsubscribe</a>'));
  assert.ok(m.html.includes(`href="${v120.releaseUrl}"`)); assert.ok(!/\{\{/.test(m.html) && !/\{\{/.test(m.text));
  assert.ok(m.text.includes('Unsubscribe: https://signup.bspicesim.com/api/unsubscribe?t=PERSON1') && m.text.includes('Full notes: ' + v120.releaseUrl));
  assert.deepEqual(S.checkMail(m, v120.unsubUrl), []);
});
t('a version with no design folder uses template.html, which passes the guard', () => {
  const d = S.designFor('9.9.9'); assert.equal(d.source, 'template.html'); assert.equal(d.text, null);
  const v = { ...v120, version: '9.9.9' }, m = S.renderMail(d, v);
  assert.ok(m.html.includes('BetterSPICE 9.9.9 is out')); assert.deepEqual(m.attachments, []); assert.deepEqual(S.checkMail(m, v.unsubUrl), []);
});
t('guard refuses a relative or hosted image, a cid with no file, a placeholder, a script, no unsubscribe link', () => {
  const u = 'https://s/api/unsubscribe?t=Q', ok = `<a href="${u}">Unsubscribe</a>`, text = 'Unsubscribe: ' + u;
  const att = [{ cid: 'a.png', filename: 'a.png', content: Buffer.from('x') }];
  const mail = (html, extra = {}) => ({ html, text, attachments: att, embed: true, ...extra });
  assert.deepEqual(S.checkMail(mail(`<img src="cid:a.png">${ok}`), u), []);
  for (const [html, why] of [
    [`<img src="img/hero.jpg">${ok}`, /relative/], [`<img src='hero.jpg'>${ok}`, /relative/], [`<a href="/x">x</a>${ok}`, /relative/],
    [`<td style="background:url(img/a.png)">${ok}`, /relative/], [`<img src="//cdn/a.png">${ok}`, /relative/],
    [`<img src="https://bspicesim.com/assets/email/wordmark-on-dark.png">${ok}`, /not embedded/],
    [`<img src="cid:missing.jpg">${ok}`, /no image file/],
    [`<a href="{{unsubscribe_url}}">Unsubscribe</a>`, /placeholder/], [`{{ITEMS}}${ok}`, /placeholder/],
    [`<script>x()</script>${ok}`, /script/], ['<p>Unsubscribe</p>', /unsubscribe/],
  ]) { const p = S.checkMail(mail(html), u); assert.ok(p.some(x => why.test(x)), `${html} -> ${JSON.stringify(p)}`); }
  assert.ok(S.checkMail(mail(ok, { text: 'no link here' }), u).some(x => /unsubscribe/.test(x)));
  assert.ok(S.checkMail(mail(ok, { text: text + ' {{UNSUB_URL}}' }), u).some(x => /placeholder/.test(x)));
});
t('guard refuses the design as drawn (img/ sources, plain {{unsubscribe_url}})', () => {
  const d = S.designFor('1.2.0');
  const raw = { ...d, html: d.html.replace(/src="cid:/g, 'src="img/').replace('{{UNSUB_URL}}', '{{unsubscribe_url}}') };
  const p = S.checkMail(S.renderMail(raw, v120), v120.unsubUrl);
  assert.ok(p.some(x => /relative/.test(x)) && p.some(x => /placeholder/.test(x)) && p.some(x => /unsubscribe/.test(x)), JSON.stringify(p));
});
console.log(failed ? `${failed} failed, ${n} passed` : `${n} tests passed`);
if (failed) process.exit(1);
