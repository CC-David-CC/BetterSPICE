// Download size of the viewer: what the browser fetches for the first paint of a share link (every request, measured in
// a real page), as raw, gzip and brotli bytes (a static host compresses text files; the .wasm is compressed too).
// Also the size of the whole folder and of the single-file template.
// Run: node tools/qa/viewer-size.mjs [--dir ui/dist-viewer]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { opt, root, launch, serveDir, sleep } from './lib.mjs';
import { encodeDoc } from '../../ui/src/share/codec.ts';

const dir = path.resolve(opt('--dir', path.join(root, 'ui', 'dist-viewer')));
const srv = await serveDir(dir);
const { browser, page } = await launch({ width: 1500, height: 900 });
const urls = new Map();
page.on('response', r => { if (r.url().startsWith(srv.url)) urls.set(r.url(), r.status()); });
const doc = JSON.parse(fs.readFileSync(path.join(root, 'examples', 'switching-converters', 'buck-12v-to-5v.bsc'), 'utf8'));
let mark = 'firstpaint';
const phases = {};
await page.goto(srv.url + 'index.html#c=' + await encodeDoc(doc), { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__bsViewer && window.__bsViewer.status().state === 'ready' && window.__bsViewer.status().time > 0, { timeout: 30000 });
await sleep(1500);
phases[mark] = [...urls.keys()];
// the Inspector loads on first paint too (lazy); open a part to be sure
await page.evaluate(() => { window.__bsState?.C.selection; });
await browser.close(); srv.close();

const sizes = u => {
  const f = path.join(dir, decodeURIComponent(new URL(u).pathname));
  const b = fs.readFileSync(f);
  return { raw: b.length, gz: zlib.gzipSync(b, { level: 9 }).length, br: zlib.brotliCompressSync(b).length };
};
const rows = phases.firstpaint.map(u => ({ file: new URL(u).pathname.replace(/^\//, ''), ...sizes(u) })).sort((a, b) => b.raw - a.raw);
const tot = rows.reduce((t, r) => ({ raw: t.raw + r.raw, gz: t.gz + r.gz, br: t.br + r.br }), { raw: 0, gz: 0, br: 0 });
const kb = n => (n / 1024).toFixed(0).padStart(6) + ' kB';
console.log('first paint of a share link, every file the page fetched (shown by size):');
for (const r of rows) console.log(`  ${kb(r.raw)} raw ${kb(r.gz)} gzip ${kb(r.br)} brotli  ${r.file}`);
console.log(`  ${kb(tot.raw)} raw ${kb(tot.gz)} gzip ${kb(tot.br)} brotli  TOTAL (${rows.length} files)`);
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const all = walk(dir).filter(f => !/viewer-single\.html$/.test(f));
console.log(`whole site folder (without the single-file template): ${all.length} files, ${(all.reduce((t, f) => t + fs.statSync(f).size, 0) / 1e6).toFixed(2)} MB`);
const single = path.join(dir, 'viewer-single.html');
if (fs.existsSync(single)) {
  const b = fs.readFileSync(single);
  console.log(`viewer-single.html: ${(b.length / 1e6).toFixed(2)} MB raw, ${(zlib.gzipSync(b, { level: 9 }).length / 1e6).toFixed(2)} MB gzip, ${(zlib.brotliCompressSync(b).length / 1e6).toFixed(2)} MB brotli`);
}
