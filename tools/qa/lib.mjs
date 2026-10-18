// Shared harness for the QA scripts in tools/qa: launches headless Chrome (puppeteer-core) against a running UI.
// Start the UI first: `cd ui && npx vite build && npx vite preview --port 4390` (or pass --url).
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '../..');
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
  const boot = async (q = '') => {
    await page.goto(URL0 + '?e2e=1' + q, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 30000 });
    await sleep(600);
  };
  const ev = (fn, ...a) => page.evaluate(fn, ...a);
  const shot = async name => { const p = path.join(OUT, name + '.png'); await page.screenshot({ path: p }); return p; };
  const takeErrors = () => errors.splice(0, errors.length);
  return { browser, page, boot, ev, shot, errors, takeErrors };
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
