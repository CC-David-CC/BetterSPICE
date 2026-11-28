// V3 bench: a PNG of each schematic as the app draws it (real symbols, the editor's own renderer), for the scorer
// tools/qa/v3-mcp-bench-score.py. Serves a web build of the app from this script, opens each .bsc in it, zooms to fit
// and screenshots the editor. The simulation is paused so the picture is the drawing, not a moment of the live view.
//   node tools/qa/v3-mcp-bench-render.mjs --dist <web build folder> --list <file with one "in.bsc|out.png" per line>
import fs from 'node:fs';
import { launch, opt, serveDir, sleep } from './lib.mjs';

const dist = opt('--dist', 'D:/BetterSPICE-temp/agents/v3/dist-web');
const list = fs.readFileSync(opt('--list'), 'utf8').split(/\r?\n/).filter(Boolean).map(l => l.split('|'));
const srv = await serveDir(dist);
const { browser, page, boot, ev } = await launch({ width: 1600, height: 1000 });
try {
  await boot('', srv.url);
  for (const [inp, out] of list) {
    try {
      const doc = JSON.parse(fs.readFileSync(inp, 'utf8'));
      await ev((d, n) => window.__bs.openDocJson(d, n), doc, doc.name || 'bench');
      await sleep(1200);
      await ev(() => { try { window.__bs.pause(); } catch { /* not running */ } });
      await ev(() => { const e = window.__bsEditor; if (e && e.zoomFit) e.zoomFit(); else window.__bs.run('view.fit'); });
      await sleep(800);
      const el = await page.$('.bs-editor');
      await (el ?? page).screenshot({ path: out });
      console.log('rendered ' + out);
    } catch (e) {
      console.log('failed ' + inp + ': ' + (e?.message || e));
    }
  }
} finally {
  await browser.close();
  srv.close();
}
