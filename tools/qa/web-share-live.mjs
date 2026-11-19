// Live short-link round trip on the hosted web app: open an example, File > Share link makes a short link, a fresh tab
// opens it and shows the same circuit.  node tools/qa/web-share-live.mjs --url https://app.bspicesim.com/ [--out dir]
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { launch, sleep, opt, OUT } from './lib.mjs';
const url = (opt('--url') || 'https://app.bspicesim.com/').replace(/\/?$/, '/');
const shots = opt('--out') || path.join(OUT, 'web-share-live'); mkdirSync(shots, { recursive: true });
const { browser, page, boot, ev, errors } = await launch();
let bad = 0; const check = (c, m) => { console.log((c ? 'PASS  ' : 'FAIL  ') + m); if (!c) bad++; };
await boot('', url);
const ctx = browser.defaultBrowserContext(); await ctx.overridePermissions(new URL(url).origin, ['clipboard-read', 'clipboard-write']);
const before = await ev(() => { const d = window.__bsState.C.doc.peek(); return { n: d.parts.length, ids: d.parts.map(p => p.id).sort().join(',') }; });
check(before.n > 0, `a circuit is open (${before.n} parts)`);
await ev(() => window.__bs.run('file.share'));
await page.waitForFunction(() => /\/s\/[A-Za-z0-9]{8}$/.test(document.querySelector('#share-link')?.value || ''), { timeout: 20000 }).catch(() => {});
const link = await ev(() => document.querySelector('#share-link')?.value || '');
check(/^https:\/\/app\.bspicesim\.com\/s\/[A-Za-z0-9]{8}$/.test(link), 'the share dialog made a short link: ' + link);
await page.screenshot({ path: path.join(shots, 'share-dialog.png') });
const p2 = await browser.newPage(); await p2.setViewport({ width: 1600, height: 1000 });
// /s/<id> answers 302 to /#s=<id> (checked here); the page is then opened at that target with the test hooks on (?e2e=1)
const r = await fetch(link, { redirect: 'manual' });
check(r.status === 302 && r.headers.get('location') === '/#s=' + link.slice(-8), `/s/ redirects to ${r.headers.get('location')}`);
await p2.goto(url + '?e2e=1#s=' + link.slice(-8), { waitUntil: 'load', timeout: 60000 });
await p2.waitForFunction(() => !!window.__bsState, { timeout: 30000 }); await sleep(4000);
const after = await p2.evaluate(() => { const d = window.__bsState.C.doc.peek(); return { n: d.parts.length, ids: d.parts.map(p => p.id).sort().join(','), url: location.href }; });
check(after.n === before.n && after.ids === before.ids, `the short link opens the same circuit (${after.n} parts) at ${after.url}`);
await p2.screenshot({ path: path.join(shots, 'opened-from-short-link.png') });
check(errors.length === 0, 'no console errors ' + JSON.stringify(errors));
await browser.close();
console.log(bad ? `${bad} failed` : 'all passed'); process.exit(bad ? 1 : 0);
