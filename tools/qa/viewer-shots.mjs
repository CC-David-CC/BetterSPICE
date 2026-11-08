// Screenshots for review: the viewer (2 circuits, wide and phone width), a broken link, the Share dialog (2 circuits),
// and an exported interactive HTML file (2 circuits, wide and phone width). Needs ui/dist (with the template) and ui/dist-viewer.
// Run: node tools/qa/viewer-shots.mjs [--out D:/BetterSPICE-temp/agents/viewer/shots2]
import fs from 'node:fs';
import path from 'node:path';
import { opt, root, launch, serveDir, sleep } from './lib.mjs';
import { encodeDoc } from '../../ui/src/share/codec.ts';

const out = opt('--out', 'D:/BetterSPICE-temp/agents/viewer/shots2');
fs.mkdirSync(out, { recursive: true });
const ex = rel => JSON.parse(fs.readFileSync(path.join(root, 'examples', rel), 'utf8'));
const A = ['buck', 'switching-converters/buck-12v-to-5v.bsc'], B = ['logic', 'combinational-logic/ripple-carry-adder-4bit.bsc'];
const view = await serveDir(path.join(root, 'ui', 'dist-viewer')), app = await serveDir(path.join(root, 'ui', 'dist'));
const { browser, page, boot } = await launch({ width: 1500, height: 900 });
const shot = async n => { await sleep(1200); await page.screenshot({ path: path.join(out, n + '.png') }); console.log(n); };
const ready = () => page.waitForFunction(() => window.__bsViewer && ['ready', 'error', 'empty'].includes(window.__bsViewer.status().state), { timeout: 30000 });
const open = async hash => { await page.goto('about:blank'); await page.goto(view.url + 'index.html' + hash, { waitUntil: 'load' }); await ready(); await sleep(1500); };

for (const [w, h, tag] of [[1500, 900, 'wide'], [390, 800, 'phone']]) {
  await page.setViewport({ width: w, height: h });
  for (const [id, rel] of [A, B]) { await open('#c=' + await encodeDoc(ex(rel))); await shot(`viewer-${id}-${tag}`); }
  const good = await encodeDoc(ex(A[1]));
  await open('#c=' + good.slice(0, 300)); await shot(`viewer-brokenlink-${tag}`);
  await open(''); await shot(`viewer-empty-${tag}`);
}
await page.setViewport({ width: 1500, height: 900 });
for (const [id, rel] of [A, B]) {
  await boot('', app.url);
  await page.evaluate(d => window.__bsState.C.openDoc(d, 'x.bsc'), JSON.stringify(ex(rel)));
  await sleep(600);
  await page.click('[data-menu="File"]'); await shot(`app-file-menu-${id}`);
  await page.click('[data-cmd="file.share"]'); await page.waitForSelector('#share-link, .share .share-note'); await sleep(300); await shot(`app-share-${id}`);
  await page.keyboard.press('Escape');
  const dl = path.join(out, 'dl-' + id); fs.mkdirSync(dl, { recursive: true });
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: path.resolve(dl) });
  await page.click('[data-menu="File"]'); await page.click('[data-cmd="file.exportHtml"]');
  let f = null;
  for (let i = 0; i < 80 && !f; i++) { await sleep(250); f = fs.readdirSync(dl).find(x => x.endsWith('.html')) ?? null; }
  await sleep(800);
  const p2 = await browser.newPage();
  for (const [w, h, tag] of [[1500, 900, 'wide'], [390, 800, 'phone']]) {
    await p2.setViewport({ width: w, height: h });
    await p2.goto('file:///' + path.resolve(dl, f).replace(/\\/g, '/'), { waitUntil: 'load' });
    await sleep(3500);
    await p2.screenshot({ path: path.join(out, `export-${id}-${tag}.png`) }); console.log(`export-${id}-${tag}`);
  }
  await p2.close();
}
await browser.close(); view.close(); app.close();
