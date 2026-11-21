// LO1, the web app against the Worker run locally (never the live service):
//   npx wrangler@4 d1 execute bspice-app-links --local --config web/wrangler.dev.jsonc --file=web/schema.sql
//   npx wrangler@4 dev --local --config web/wrangler.dev.jsonc --port 8796          (serves ui/dist-web: npm run build:web)
//   node tools/qa/lo1-web-checks.mjs --url http://127.0.0.1:8796/ --out <folder for screenshots>
// 1. Share link makes a short link; "Your short links" lists it; Delete (and confirm) deletes it: the link no longer opens and
//    the dialog shows the long link instead.
// 2. The crash prompt: a tab that stopped without closing (its heartbeat left behind) with an unsaved circuit: the next start
//    asks; Reopen brings the circuit back. A tab that closed the normal way: no question.
// Prints PASS / FAIL lines, ends with ALL PASS or "n FAILED" (exit code 1).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(new URL('../../ui/package.json', import.meta.url));
const puppeteer = require('puppeteer-core');
const opt = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };
const url = opt('--url', 'http://127.0.0.1:8796/');
const OUT = opt('--out', 'D:/BetterSPICE-temp/agents/lo1/web-shots');
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let bad = 0;
const check = (ok, m, extra = '') => { console.log((ok ? 'PASS  ' : 'FAIL  ') + m + (extra ? '  ' + extra : '')); if (!ok) bad++; };
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-first-run'] });
const errs = [];
const open = async (q = '?session=1') => {
  const p = await browser.newPage();
  await p.setViewport({ width: 1400, height: 900 });
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(url + q, { waitUntil: 'load' });
  await p.waitForFunction(() => !!window.__bs?.run && document.body.innerText.length > 200, { timeout: 60000 });
  await sleep(1500);
  return p;
};
const toasts = p => p.evaluate(() => [...document.querySelectorAll('.toast')].map(e => e.textContent).join(' | '));

// ---- 1. short link: make, list, delete
let p = await open();
await p.evaluate(() => window.__bs.run('file.share'));
await p.waitForFunction(() => /\/s\/[A-Za-z0-9]{8}$/.test(document.querySelector('#share-link')?.value ?? ''), { timeout: 30000 }).catch(() => {});
const link = await p.evaluate(() => document.querySelector('#share-link')?.value ?? '');
check(/\/s\/[A-Za-z0-9]{8}$/.test(link), 'Share link made a short link', link);
const id = link.split('/s/')[1];
const opens = async () => p.evaluate(async i => (await fetch('/api/s/' + i)).status, id);
check(await opens() === 200, 'the short link opens (GET /api/s/<id> 200)');
const stored = await p.evaluate(() => JSON.parse(localStorage.getItem('bspice.mylinks.v1') || '[]'));
check(stored.length === 1 && stored[0].id === id && /^[A-Za-z0-9_-]{32}$/.test(stored[0].key), 'this browser keeps the link with its delete key', JSON.stringify(stored.map(s => s.id)));
await p.waitForSelector('[data-testid="my-links"] summary', { timeout: 5000 }).catch(() => {});
await p.click('[data-testid="my-links"] summary');
await sleep(400);
const listText = await p.evaluate(() => document.querySelector('[data-testid="my-links"]')?.innerText ?? '');
check(/Your short links \(1\)/.test(listText) && listText.includes(id), 'Your short links lists it', JSON.stringify(listText.slice(0, 200)));
await p.screenshot({ path: OUT + '/share-my-links.png' });
await p.click(`[data-link="${id}"] [data-testid="link-delete"]`);
await sleep(300);
await p.screenshot({ path: OUT + '/share-delete-ask.png' });
check(await p.evaluate(() => /Delete it for everyone\?/.test(document.querySelector('[data-testid="my-links"]')?.innerText ?? '')), 'Delete asks first');
await p.click('[data-testid="link-delete-yes"]');
await sleep(1500);
check(/The short link is deleted/.test(await toasts(p)), 'it says the link is deleted', JSON.stringify((await toasts(p)).slice(0, 200)));
check(await opens() === 404, 'the link no longer opens (404)');
const after = await p.evaluate(() => ({ link: document.querySelector('#share-link')?.value ?? '', text: document.querySelector('.share-b')?.innerText ?? '', mine: localStorage.getItem('bspice.mylinks.v1') }));
check(/#c=/.test(after.link) && /The short link is deleted\. This is the long link instead/.test(after.text), 'the dialog shows the long link instead', after.link.slice(0, 60));
check(after.mine === '[]', 'and the browser forgot the link', String(after.mine));
await p.screenshot({ path: OUT + '/share-deleted.png' });
await p.close();

// ---- 2. the crash prompt in a browser tab
const circuit = r => JSON.stringify({ bsc: 1, name: 'web crash test', parts: [
  { id: 'V1', type: 'vdc', pins: [[10, 10], [10, 14]], p: { v: 5 } }, { id: 'R1', type: 'res', pins: [[10, 10], [16, 10]], p: { r } }, { id: 'G1', type: 'gnd', pins: [[10, 14]] }],
  wires: [[16, 10, 16, 14], [16, 14, 10, 14]], labels: [], probes: [] });
/** A new tab whose storage, before the app starts, holds what an earlier tab left: its session with an unsaved circuit and
 *  its autosave copy, and (crashed) its heartbeat. Every other tab's storage is cleared first. */
async function startAfter(crashed, r) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  page.on('pageerror', e => errs.push(e.message));
  await page.evaluateOnNewDocument((text, crashed) => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('bspice.')) localStorage.removeItem(k);
    const t = Date.now() - 60_000;
    localStorage.setItem('bspice.session.v1', JSON.stringify({ v: 1, time: t, active: 0, tab: 'deadtab1', tabs: [{ kind: 'copy', title: 'web crash test', path: null, dirty: true, text }] }));
    localStorage.setItem('bspice.autosave.v1.deadtab1', JSON.stringify({ time: t - 5, docs: [{ title: 'web crash test', path: null, text }] }));
    // a tab that crashed leaves its heartbeat behind, one that closed removes it
    if (crashed) localStorage.setItem('bspice.alive.deadtab1', `${Date.now() - 10 * 60_000}:v`);
  }, circuit(r), crashed);
  await page.goto(url + '?session=1', { waitUntil: 'load' });
  return page;
}
p = await startAfter(true, 4321);
await p.waitForSelector('[data-testid="crash-prompt"]', { timeout: 30000 }).catch(() => {});
const q = await p.evaluate(() => document.querySelector('[data-testid="crash-prompt"]')?.innerText ?? '');
check(/did not close properly/.test(q) && /web crash test/.test(q), 'a tab that crashed: the next start asks', JSON.stringify(q.slice(0, 300)));
await p.screenshot({ path: OUT + '/web-crash-prompt.png' });
// the answer: clicked as a user does (again if the first click came while the dialog was still being laid out)
for (let i = 0; i < 5 && await p.evaluate(() => !!document.querySelector('[data-testid="crash-prompt"]')); i++) { await sleep(800); await p.click('[data-testid="crash-reopen"]').catch(() => {}); }
await sleep(2500);
check(await p.evaluate(() => !document.querySelector('[data-testid="crash-prompt"]')), 'the question closes');
const tabsText = await p.evaluate(() => document.querySelector('.center-sch')?.innerText ?? document.body.innerText);
check(/web crash test/.test(tabsText), 'Reopen brings the circuit back');
await p.screenshot({ path: OUT + '/web-crash-reopened.png' });
await p.close();
p = await startAfter(false, 5555);
await sleep(6000);
check(await p.evaluate(() => !document.querySelector('[data-testid="crash-prompt"]')), 'a tab that closed the normal way: no question');
check(/web crash test/.test(await p.evaluate(() => document.querySelector('.center-sch')?.innerText ?? document.body.innerText)), 'and its unsaved circuit comes back as before');
await p.screenshot({ path: OUT + '/web-normal-start.png' });
await p.close();
check(errs.length === 0, `no page errors (${errs.slice(0, 3).join(' | ')})`);
await browser.close();
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exit(bad ? 1 : 0);
