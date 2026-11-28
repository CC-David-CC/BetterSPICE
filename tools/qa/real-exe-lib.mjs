// Node side of tools/qa/real-exe.py: connect puppeteer-core to the real desktop webview (WebView2 remote debugging).
//   python tools/qa/real-exe.py --exe <exe> --scratch <dir> -- node tools/qa/cg-csp.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '../..');
const require = createRequire(path.join(root, 'ui', 'package.json'));
const puppeteer = require('puppeteer-core');
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const CDP = process.env.BS_CDP;
export const SCRATCH = process.env.BS_SCRATCH;
/** Wait until the app's browser storage holds `values` (strings as localStorage has them now) in its files on disk, polled
 *  every 0.5 s, at most `limitMs`. A hard kill of the app loses what WebView2 has not written yet, so the restart tests waited
 *  a fixed 70 to 85 s for it; the write usually lands within seconds (T1). Returns the ms waited, or -1 at the limit (the
 *  caller then goes on as after its old fixed wait, and its checks say what was lost). */
export async function storedOnDisk(values, limitMs) {
  const dir = path.join(SCRATCH, 'webview2_user_data_folder', 'EBWebView', 'Default', 'Local Storage', 'leveldb');
  const needles = values.filter(v => typeof v === 'string' && v).map(v => [Buffer.from(v, 'latin1'), Buffer.from(v, 'utf16le')]);
  const t0 = Date.now();
  while (Date.now() - t0 < limitMs) {
    let all = '';
    try { all = fs.readdirSync(dir).filter(f => /\.(log|ldb)$/.test(f)).map(f => fs.readFileSync(path.join(dir, f))); } catch { all = []; }
    if (needles.every(([a, b]) => all.some(buf => buf.includes(a) || buf.includes(b)))) { await sleep(1000); return Date.now() - t0; }
    await sleep(500);
  }
  return -1;
}


/** Connect and return the main app page. `onNewDoc` is installed before any reload so it sees the very first load. */
export async function connect({ onNewDoc } = {}) {
  if (!CDP) throw new Error('BS_CDP not set: run this through tools/qa/real-exe.py');
  const browser = await puppeteer.connect({ browserURL: CDP, defaultViewport: null });
  let page;
  for (let i = 0; i < 60 && !page; i++) {
    const pages = await browser.pages();
    page = pages.find(p => /tauri\.localhost|^tauri:/.test(p.url())) ?? pages.find(p => p.url() && p.url() !== 'about:blank' && !/^(devtools|chrome)/.test(p.url()));
    if (!page) await sleep(500);
  }
  if (!page) throw new Error('no app page found');
  const log = { errors: [], console: [] };
  page.on('pageerror', e => log.errors.push('pageerror: ' + e.message));
  page.on('console', m => { log.console.push(`${m.type()}: ${m.text()}`); if (m.type() === 'error') log.errors.push('console: ' + m.text()); });
  page.on('dialog', d => { log.errors.push('native dialog: ' + d.message()); d.dismiss().catch(() => {}); });
  // a request cut off by the script's own reload (page.goto) is net::ERR_ABORTED: not an error of the app
  page.on('requestfailed', r => { const why = r.failure()?.errorText ?? ''; if (/ERR_ABORTED/.test(why)) { log.console.push(`aborted: ${r.url().slice(0, 120)}`); return; } log.errors.push(`requestfailed: ${r.url().slice(0, 120)} ${why}`); });
  await page.evaluateOnNewDocument(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} blocked ${String(e.blockedURI).slice(0, 100)} (${String(e.sourceFile || '').split('/').pop()}:${e.lineNumber})`));
  });
  if (onNewDoc) await page.evaluateOnNewDocument(onNewDoc);
  return { browser, page, log, ev: (fn, ...a) => page.evaluate(fn, ...a) };
}
