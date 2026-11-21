// From the full app to the viewer, end to end: open an example, File > Share link, put the link into the viewer and
// check it runs; File > Export interactive HTML, open the file from file:// and check it runs. Needs ui/dist built
// with ui/dist-viewer present (npm run build:viewer, then npm run build).
// Run: node tools/qa/viewer-app-share.mjs [--app ui/dist] [--viewer ui/dist-viewer] [--shots <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { opt, root, launch, serveDir, sleep } from './lib.mjs';

const appDir = path.resolve(opt('--app', path.join(root, 'ui', 'dist')));
const viewerDir = path.resolve(opt('--viewer', path.join(root, 'ui', 'dist-viewer')));
const shots = opt('--shots', 'D:/BetterSPICE-temp/agents/viewer/shots');
const dl = opt('--downloads', 'D:/BetterSPICE-temp/agents/viewer/html');
fs.mkdirSync(shots, { recursive: true }); fs.mkdirSync(dl, { recursive: true });
const CASES = [
  ['rc', 'basics/rc-charge.bsc'],
  ['buck', 'switching-converters/buck-12v-to-5v.bsc'],
  ['opamp', 'op-amp-circuits/antilog-amplifier.bsc'],
  ['logic', 'combinational-logic/ripple-carry-adder-4bit.bsc'],
  ['mcu', 'digital-control/mcu-blink.bsc'],
];
let failed = 0, total = 0;
const check = (name, ok, detail = '') => { total++; if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); };

async function runs(page, label) {
  await page.waitForFunction(() => window.__bsViewer && ['ready', 'error'].includes(window.__bsViewer.status().state), { timeout: 30000 });
  const st = await page.evaluate(() => window.__bsViewer.status());
  if (st.state !== 'ready') return { ok: false, detail: `${label}: ${st.state} ${st.message}` };
  await page.waitForFunction(() => window.__bsViewer.status().time > 0, { timeout: 30000 }).catch(() => {});
  await sleep(1500);
  const a = await page.evaluate(() => ({ st: window.__bsViewer.status(), sc: window.__bsViewer.scope() }));
  await sleep(1500);
  const b = await page.evaluate(() => ({ st: window.__bsViewer.status(), sc: window.__bsViewer.scope() }));
  const changing = b.sc.traces.some(t => isFinite(t.min) && isFinite(t.max) && t.max - t.min > 1e-9);
  return { ok: b.st.time > a.st.time && changing && !b.st.halted, detail: `${label}: ${b.st.engine}/${b.st.thread}, t ${a.st.time.toExponential(2)} -> ${b.st.time.toExponential(2)}, traces ${b.sc.traces.length}, changing ${changing}` };
}

const app = await serveDir(appDir), view = await serveDir(viewerDir);
const { browser, page, boot, takeErrors } = await launch({ width: 1500, height: 900 });
const ctx = browser.defaultBrowserContext();
await ctx.overridePermissions(app.url.replace(/\/$/, ''), ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']).catch(() => {});
const cdp = await page.createCDPSession();
await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: path.resolve(dl), eventsEnabled: true });
// the manual PDF is not part of a plain `vite build` output: its 404 is not about sharing
const notFound = [];
page.on('response', r => { if (r.status() === 404 && !r.url().includes('/manual/')) notFound.push(r.url()); });
const appErrors = () => takeErrors().filter(e => !/Failed to load resource.*404/.test(e)).concat(notFound.splice(0).map(u => '404 ' + u));
const viewPage = await browser.newPage();
await viewPage.setViewport({ width: 1500, height: 900 });
const viewErrors = [];
viewPage.on('pageerror', e => viewErrors.push('pageerror: ' + e.message));
viewPage.on('console', m => { if (m.type() === 'error') viewErrors.push('console: ' + m.text()); });
const filePage = await browser.newPage();
await filePage.setViewport({ width: 1500, height: 900 });
const fileErrors = [];
filePage.on('pageerror', e => fileErrors.push('pageerror: ' + e.message));
filePage.on('console', m => { if (m.type() === 'error') fileErrors.push('console: ' + m.text()); });

try {
  await page.bringToFront();
  await boot('', app.url);
  const links = {};
  for (const [id, rel] of CASES) {
    const doc = fs.readFileSync(path.join(root, 'examples', rel), 'utf8');
    await page.evaluate((d, f) => window.__bsState.C.openDoc(d, f), doc, `${id}.bsc`);
    await sleep(500);
    await page.click('[data-menu="File"]');
    await page.click('[data-cmd="file.share"]');
    await page.waitForSelector('#share-link', { timeout: 15000 });
    let clip = null;
    try { clip = await page.evaluate(() => navigator.clipboard.readText()); } catch { /* no permission in this harness */ }
    if (clip !== null && id === 'rc') check('the link was copied to the clipboard when the dialog opened', clip.startsWith('https://bspicesim.com/view/#c='), clip.slice(0, 60));
    // the viewer address is the one setting: point it at the local viewer
    await page.$eval('#share-base', el => { el.value = ''; });
    await page.type('#share-base', view.url + 'index.html');
    await page.keyboard.press('Enter');
    await page.waitForFunction(u => document.querySelector('#share-link')?.value.startsWith(u + '#c='), { timeout: 15000 }, view.url + 'index.html');
    const link = await page.$eval('#share-link', el => el.value);
    links[id] = link;
    const info = await page.$eval('#share-state', el => el.textContent);
    check(`share dialog gives a link: ${id}`, /^http.*#c=[A-Za-z0-9_~-]+$/.test(link), `${link.length} chars; ${info}`);
    if (id === 'buck') await page.screenshot({ path: path.join(shots, 'app-share-dialog.png') });
    await page.keyboard.press('Escape');
    await viewPage.bringToFront();
    await viewPage.goto('about:blank');
    await viewPage.goto(link, { waitUntil: 'load', timeout: 60000 });
    const r = await runs(viewPage, id);
    check(`the link from the app runs in the viewer: ${id}`, r.ok, r.detail);
    await viewPage.screenshot({ path: path.join(shots, `app-link-viewer-${id}.png`) });
    check(`no console errors in the viewer: ${id}`, viewErrors.length === 0, viewErrors.splice(0).join(' | ').slice(0, 300));
    await page.bringToFront();
  }
  { const e = appErrors(); check('no console errors in the app while sharing', e.length === 0, e.join(' | ').slice(0, 400)); }

  // Export interactive HTML
  for (const [id, rel] of CASES) {
    const doc = fs.readFileSync(path.join(root, 'examples', rel), 'utf8');
    // the file is named after the circuit's file (state/circuit.ts exportBase), here <id>.bsc
    const name = `${id}.html`;
    try { fs.unlinkSync(path.join(dl, name)); } catch { /* none yet */ }
    await page.bringToFront();
    await page.evaluate((d, f) => window.__bsState.C.openDoc(d, f), doc, `${id}.bsc`);
    await sleep(500);
    await page.click('[data-menu="File"]');
    await page.click('[data-cmd="file.exportHtml"]');
    const file = path.join(dl, name);
    let ok = false;
    for (let i = 0; i < 80 && !ok; i++) { await sleep(250); ok = fs.existsSync(file) && fs.statSync(file).size > 3e6 && !fs.existsSync(file + '.crdownload'); }
    check(`Export interactive HTML writes a file: ${id}`, ok, ok ? `${name} ${(fs.statSync(file).size / 1e6).toFixed(2)} MB` : 'no file');
    if (!ok) continue;
    await filePage.bringToFront();
    await filePage.goto('about:blank');
    await filePage.goto('file:///' + file.replace(/\\/g, '/'), { waitUntil: 'load', timeout: 60000 });
    const r = await runs(filePage, id);
    check(`the exported HTML runs from file://: ${id}`, r.ok, r.detail);
    await filePage.screenshot({ path: path.join(shots, `app-export-file-${id}.png`) });
    check(`no console errors in the exported file: ${id}`, fileErrors.length === 0, fileErrors.splice(0).join(' | ').slice(0, 300));
  }
  await page.bringToFront();
  { const e = appErrors(); check('no console errors in the app while exporting', e.length === 0, e.join(' | ').slice(0, 400)); }

  // a circuit too big for a link
  const parts = []; const wires = [];
  let s = 4242; const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 6000; i++) parts.push({ id: 'R' + i, type: 'res', pins: [[i * 3, 2], [i * 3 + 2, 2]], p: { r: rnd() * 1e6, tol: rnd(), note: rnd().toString(36) } });
  const big = JSON.stringify({ bsc: 1, name: 'Too big', sim: {}, parts, wires, labels: [], probes: [] });
  await page.evaluate(d => window.__bsState.C.openDoc(d, 'big.bsc'), big);
  await sleep(800);
  await page.click('[data-menu="File"]');
  await page.click('[data-cmd="file.share"]');
  await page.waitForSelector('.share-note.bad', { timeout: 15000 });
  const msg = await page.$eval('.share-b', el => el.textContent);
  check('a circuit too big for a link says so and offers the other ways', /too big for a link/.test(msg) && /Interactive HTML/.test(msg) && !(await page.$('#share-link')), msg.slice(0, 160));
  await page.screenshot({ path: path.join(shots, 'app-share-toobig.png') });
  await page.keyboard.press('Escape');
} finally {
  await browser.close(); app.close(); view.close();
}
console.log(`\n${total - failed} of ${total} checks passed`);
process.exit(failed ? 1 : 0);
