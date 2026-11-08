// QA: the schematic must not go blank while its window or pane is resized.
// A frame runs requestAnimationFrame callbacks, then ResizeObserver callbacks, then paints. Setting canvas.width in
// the observer clears the canvas after that frame's draw, so every frame of a drag-resize painted an empty canvas
// unless the editor redraws inside resize(). This reads the canvas at the moment the observers have run (what the
// next paint shows), for a series of sizes.
//   cd ui && npm run build; node tools/qa/resize-blank.mjs
import path from 'node:path';
import { launch, sleep, serveDir, root } from './lib.mjs';

let fails = 0;
const ok = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ': ' + extra : ''}`); };
const srv = await serveDir(path.join(root, 'ui', 'dist'));
const { browser, page, boot, shot, takeErrors } = await launch({ width: 1600, height: 1000 });
await boot('', srv.url);
await page.evaluate(async () => { await window.__bs.openExamplePath('filters/rc-low-pass.bsc'); });
await sleep(1200);

const sample = await page.evaluate(async () => {
  const ed = window.__bsEditor;
  const host = ed.host ?? ed.canvas.parentElement;
  // the share of canvas pixels that differ from the corner (background) colour
  const ink = () => {
    const c = ed.canvas, x = c.getContext('2d');
    const d = x.getImageData(0, 0, c.width, c.height).data;
    const bg = [d[0], d[1], d[2]];
    let n = 0, tot = 0;
    for (let i = 0; i < d.length; i += 4 * 97) { tot++; if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 24) n++; }
    return n / tot;
  };
  const before = ink();
  const out = [];
  const w0 = host.getBoundingClientRect().width;
  for (const dw of [-40, -120, -260, -60, 0]) {
    host.style.width = (w0 + dw) + 'px';
    // an observer registered after the editor's runs after it, before the paint: what it sees is what is painted
    const seen = await new Promise(res => { const ro = new ResizeObserver(() => { ro.disconnect(); res(ink()); }); ro.observe(host); });
    out.push(seen);
  }
  host.style.width = '';
  return { before, out };
});
ok('the schematic has ink before the resize', sample.before > 0.002, sample.before.toFixed(4));
sample.out.forEach((v, i) => ok(`resize step ${i + 1}: the canvas painted after the resize is not blank`, v > 0.5 * sample.before, `${v.toFixed(4)} of pixels drawn (before ${sample.before.toFixed(4)})`));
await sleep(300);
await shot('resize-blank');
const errs = (takeErrors?.() ?? []).filter(e => !/404/.test(e));
ok('no page errors', !errs.length, errs.slice(0, 3).join(' | '));
await browser.close();
srv.close?.();
console.log(`${fails} failed`);
process.exit(fails ? 1 : 0);
