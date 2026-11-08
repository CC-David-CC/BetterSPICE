// Shared harness for the QA scripts in tools/qa: launches headless Chrome (puppeteer-core) against a running UI.
// Start the UI first: `cd ui && npx vite build && npx vite preview --port 4390` (or pass --url).
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, existsSync, statSync, createReadStream, readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '../..');
// Files on this PC only (big boards, vendor-model circuits): `key = path` lines in the git-ignored local-tests.txt at
// the repo root. '' when the key is absent, and the checks that need it skip.
export function localFile(key) {
  try {
    const line = readFileSync(path.join(root, 'local-tests.txt'), 'utf8').split(/\r?\n/).find(l => l.split('=')[0].trim() === key);
    const f = line ? line.slice(line.indexOf('=') + 1).trim() : '';
    return f && existsSync(f) ? f : '';
  } catch { return ''; }
}
const require = createRequire(path.join(root, 'ui', 'package.json'));
const puppeteer = require('puppeteer-core');

export const args = process.argv.slice(2);
export const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
export const has = n => args.includes(n);
export const URL0 = opt('--url', 'http://localhost:4390/');
export const OUT = path.join(root, 'target', 'qa');
mkdirSync(OUT, { recursive: true });
export const sleep = ms => new Promise(r => setTimeout(r, ms));
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';

export async function launch({ width = 1600, height = 1000 } = {}) {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: !has('--headful'), args: [`--window-size=${width},${height}`] });
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|WebSocket|ERR_CONNECTION_REFUSED|47800/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss().catch(() => {}); });
  const boot = async (q = '', url = URL0) => {
    await page.goto(url + '?e2e=1' + q, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 30000 });
    await sleep(600);
  };
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const shot = async name => { const p = path.join(OUT, name + '.png'); await page.screenshot({ path: p }); return p; };
  const takeErrors = () => errors.splice(0, errors.length);
  return { browser, page, boot, ev, shot, errors, takeErrors };
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.png': 'image/png' };
/** A built UI folder served from this script: { url, close }. */
export function serveDir(dir) {
  return new Promise(done => {
    const s = http.createServer((q, r) => {
      const f = path.join(dir, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, 'index.html'));
      if (!path.resolve(f).startsWith(path.resolve(dir)) || !existsSync(f) || statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
      r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] ?? 'application/octet-stream' });
      createReadStream(f).pipe(r);
    });
    s.listen(0, '127.0.0.1', () => done({ url: `http://127.0.0.1:${s.address().port}/`, close: () => s.close() }));
  });
}

export function writeJson(name, data) {
  const p = path.join(OUT, name + '.json');
  writeFileSync(p, JSON.stringify(data, null, 2));
  return p;
}

/** Canvas grid point -> page pixel. */
export const gridToScreen = (page, gx, gy) => page.evaluate((gx, gy) => {
  const e = window.__bsEditor, r = e.canvas.getBoundingClientRect();
  return [r.left + e.ox + gx * 20 * e.scale, r.top + e.oy + gy * 20 * e.scale];
}, gx, gy);

/** Visible dialog / overlay state, as text. */
export const uiState = page => page.evaluate(() => {
  const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const dlg = [...document.querySelectorAll('[role="dialog"]')].filter(vis).map(d => d.getAttribute('aria-label') || d.querySelector('h1,h2,h3,.title')?.textContent?.trim() || 'dialog');
  const mode = document.querySelector('.viewsw [aria-selected="true"]')?.textContent?.trim();
  const menu = [...document.querySelectorAll('[role="menu"]')].filter(vis).length;
  const C = window.__bsState.C;
  const d = C.doc.peek();
  return { dlg, mode, menu, parts: d.parts.length, wires: d.wires.length, name: d.name, title: document.title };
});
