// Node side of tools/qa/real-exe.py: connect puppeteer-core to the real desktop webview (WebView2 remote debugging).
//   python tools/qa/real-exe.py --exe <exe> --scratch <dir> -- node tools/qa/cg-csp.mjs
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '../..');
const require = createRequire(path.join(root, 'ui', 'package.json'));
const puppeteer = require('puppeteer-core');
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const CDP = process.env.BS_CDP;
export const SCRATCH = process.env.BS_SCRATCH;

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
