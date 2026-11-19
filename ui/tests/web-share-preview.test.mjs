// Web app share preview: bot detection and the /s/<id> page in web/worker.js, and the tags in the web build's head.
// Run: node --test ui/tests/web-share-preview.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../../web/worker.js';
import { isPreviewBot, shareTags, sharePage, DESCRIPTION } from '../../web/share-tags.js';

const BOTS = [
  'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)', 'Twitterbot/1.0', 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)', 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
  'WhatsApp/2.23.20.0 A', 'TelegramBot (like TwitterBot)', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)', 'Mozilla/5.0 (compatible; redditbot/1.0)',
];
const BROWSERS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0', '', null,
];
const get = (path, ua, method = 'GET') => worker.fetch(new Request('https://app.bspicesim.com' + path, { method, headers: ua ? { 'user-agent': ua } : {} }), {}, { waitUntil() {} });

test('preview bots are recognised, browsers are not', () => {
  for (const ua of BOTS) assert.ok(isPreviewBot(ua), ua);
  for (const ua of BROWSERS) assert.ok(!isPreviewBot(ua), String(ua));
});

test('/s/<id> from a bot: HTML with the shared-circuit tags and the /s/ address', async () => {
  for (const ua of BOTS) {
    const r = await get('/s/abcd1234', ua);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /^text\/html/);
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
    const t = await r.text();
    assert.ok(t.includes('<meta property="og:title" content="A circuit shared in BetterSPICE">'));
    assert.ok(t.includes('<meta property="og:url" content="https://app.bspicesim.com/s/abcd1234">'));
    assert.ok(t.includes('<meta property="og:image" content="https://app.bspicesim.com/og-app.png">'));
    assert.ok(t.includes('<meta name="twitter:card" content="summary_large_image">'));
    assert.ok(t.includes('<meta name="twitter:title" content="A circuit shared in BetterSPICE">'));
  }
});

test('/s/<id> from a browser keeps the redirect; bad ids and methods unchanged; the page holds no stored data', async () => {
  for (const ua of BROWSERS) { const r = await get('/s/abcd1234', ua); assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/#s=abcd1234'); }
  assert.equal((await get('/s/abcd1234/', BOTS[0])).status, 200);
  assert.equal((await get('/s/short', BOTS[0])).status, 404);
  assert.equal((await get('/s/abcd1234', BOTS[0], 'POST')).status, 405);
  const h = await get('/s/abcd1234', BOTS[0], 'HEAD'); assert.equal(h.status, 200); assert.equal(await h.text(), '');
  // the id is validated, so nothing from the address can reach the HTML unescaped; the page never touches env.DB
  assert.ok(!sharePage('abcd1234').includes('<script'));
});

test('the description says generic models here and the desktop app for vendor models', () => {
  assert.match(DESCRIPTION, /generic model/); assert.match(DESCRIPTION, /vendor SPICE models need the desktop app/i); assert.match(DESCRIPTION, /full experience/);
  assert.ok(shareTags().includes('rel="canonical" href="https://app.bspicesim.com/"'));
});

test('the built web index.html carries the tags and /og-app.png is in the build (skipped when ui/dist-web is not built)', { skip: !fs.existsSync(new URL('../dist-web/index.html', import.meta.url)) }, () => {
  const html = fs.readFileSync(new URL('../dist-web/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes(shareTags()));
  assert.equal(fs.statSync(new URL('../dist-web/og-app.png', import.meta.url)).size, fs.statSync(new URL('../../web/og-app.png', import.meta.url)).size);
});
test('the desktop index.html has no share tags', () => {
  assert.ok(!fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8').includes('og:'));
});
