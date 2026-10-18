// Quick screenshot helper: node tools/ui-audit/shot.mjs <url> <out.png> [width] [height]
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../ui/package.json', import.meta.url));
const puppeteer = require('puppeteer-core');
const [url, out, w = '1920', h = '1080'] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: +w, height: +h, deviceScaleFactor: 1 });
page.on('console', m => { if (m.type() === 'error') console.log('console error:', m.text()); });
page.on('pageerror', e => console.log('page error:', e.message));
await page.goto(url, { waitUntil: 'networkidle0' });
await page.evaluate(() => document.fonts.ready);
await new Promise(r => setTimeout(r, 600));
await page.screenshot({ path: out });
await browser.close();
