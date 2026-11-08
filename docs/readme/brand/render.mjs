// Render an SVG file to a PNG of an exact size with the QA browser (make_brand.py turns it into the installer BMPs).
//   node docs/readme/brand/render.mjs <in.svg> <width> <height> <out.png>
import fs from 'node:fs';
import { launch } from '../../../tools/qa/lib.mjs';
const [inp, w, h, out] = process.argv.slice(2);
const { browser, page } = await launch({ width: Number(w), height: Number(h) });
await page.setContent(`<!doctype html><body style="margin:0;background:#0D0D0D">${fs.readFileSync(inp, 'utf8')}</body>`);
await page.screenshot({ path: out, clip: { x: 0, y: 0, width: Number(w), height: Number(h) } });
await browser.close();
