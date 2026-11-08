// Viewer at many window widths: nothing in the bar or the page runs off the right edge, for a running circuit, an empty
// page and a bad link. Found by a hunt in 2026-11: at 768 px (a tablet held upright) Fit, Inspector, Open file and the
// theme button were beyond the edge with no scroll bar to reach them.
// Run: node tools/qa/viewer-widths.mjs [--dir ui/dist-viewer] [--shots DIR] [--widths 320,375,768,900,1100,1920]
import fs from 'node:fs';
import path from 'node:path';
import { opt, root, launch, serveDir, sleep } from './lib.mjs';
import { encodeDoc } from '../../ui/src/share/codec.ts';

const dir = path.resolve(opt('--dir', path.join(root, 'ui', 'dist-viewer')));
const shots = opt('--shots', '');
const widths = opt('--widths', '320,375,600,761,768,900,1000,1100,1400,1920').split(',').map(Number);
const ex = n => JSON.parse(fs.readFileSync(path.join(root, 'examples', n), 'utf8'));
const hashes = { buck: '#c=' + await encodeDoc(ex('switching-converters/buck-12v-to-5v.bsc')), empty: '', broken: '#c=abcdefgh' };
const srv = await serveDir(dir);
const { browser, page, takeErrors } = await launch({ width: 1200, height: 800 });
let failed = 0;
for (const w of widths) {
  await page.setViewport({ width: w, height: w < 700 ? 700 : 900 });
  for (const [id, hash] of Object.entries(hashes)) {
    await page.goto(srv.url + 'index.html' + hash, { waitUntil: 'load' });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__bsViewer && ['ready', 'error', 'empty'].includes(window.__bsViewer.status().state), { timeout: 30000 });
    await sleep(1000);
    const m = await page.evaluate(() => {
      const vw = innerWidth, off = [];
      for (const e of document.querySelectorAll('button, input, select, a, [role=tab]')) {
        const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
        if (!r.width || !r.height || cs.visibility === 'hidden' || cs.display === 'none') continue;
        if (r.right > vw + 1 || r.left < -1) off.push(`${(e.textContent || e.title || e.className).trim().slice(0, 16)}@${Math.round(r.left)}-${Math.round(r.right)}`);
      }
      return { scroll: document.documentElement.scrollWidth, vw, off };
    });
    const bad = m.scroll > m.vw + 1 || m.off.length > 0;
    if (bad) failed++;
    console.log(`${bad ? 'FAIL' : 'PASS'} ${w}px ${id}${bad ? ' ' + JSON.stringify(m) : ''}`);
    if (shots && id === 'buck') { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `viewer-width-${w}.png`) }); }
  }
}
const errs = takeErrors();
if (errs.length) { failed++; console.log('FAIL console errors', errs.slice(0, 3)); }
await browser.close();
srv.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
