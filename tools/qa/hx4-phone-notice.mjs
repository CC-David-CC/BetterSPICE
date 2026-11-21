// node tools/qa/hx4-phone-notice.mjs --url http://localhost:<web build port>/ [--out <folder for screenshots>]
// HX4-17: the web app at the mobile preset (375 x 812, touch): the notice, the viewer it opens (with the circuit, running),
// and "Continue to the editor" (remembered for the session). Desktop width: no notice.
import { sleep, opt, OUT } from './lib.mjs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../ui/package.json', import.meta.url));
const puppeteer = require('puppeteer-core');
const url = opt('--url', 'http://localhost:4414/');
const SH = opt('--out', OUT) + '/';
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
let bad = 0;
const check = (ok, m) => { console.log((ok ? 'PASS  ' : 'FAIL  ') + m); if (!ok) bad++; };
const phone = async () => { const p = await browser.newPage(); await p.setViewport({ width: 375, height: 812, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }); return p; };
let p = await phone();
const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(url, { waitUntil: 'load' }); await sleep(3500);
check(await p.evaluate(() => !!document.querySelector('[data-phone-notice]')), 'a phone-wide window shows the notice');
await p.screenshot({ path: SH + 'phone-notice.png' });
const t0 = Date.now();
await Promise.all([p.waitForNavigation({ waitUntil: 'load', timeout: 30000 }), p.click('[data-phone-viewer]')]);
await sleep(4000);
const v = await p.evaluate(() => ({ url: location.pathname + location.hash.slice(0, 12), text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 300), canvas: !!document.querySelector('canvas'), sw: document.documentElement.scrollWidth }));
console.log('viewer', Date.now() - t0, 'ms', JSON.stringify(v));
check(/viewer\/single\.html/.test(v.url) && v.url.includes('#c='), 'the viewer opens with the circuit in the address');
check(v.canvas && !/could not|not valid|no circuit/i.test(v.text), 'the viewer draws the circuit, no error message');
check(v.sw <= 376, `the viewer fits the phone width (${v.sw} px)`);
await p.screenshot({ path: SH + 'phone-viewer.png' });
await p.close();
// continue to the editor: remembered for this tab's session
p = await phone();
await p.goto(url, { waitUntil: 'load' }); await sleep(3000);
await p.click('[data-phone-editor]'); await sleep(500);
check(await p.evaluate(() => !document.querySelector('[data-phone-notice]')), 'Continue to the editor closes the notice');
await p.reload({ waitUntil: 'load' }); await sleep(3000);
check(await p.evaluate(() => !document.querySelector('[data-phone-notice]')), 'and it stays closed after a reload of the tab');
await p.close();
const d = await browser.newPage(); await d.setViewport({ width: 1400, height: 850 });
await d.goto(url, { waitUntil: 'load' }); await sleep(3000);
check(await d.evaluate(() => !document.querySelector('[data-phone-notice]')), 'a desktop-wide window shows no notice');
check(errs.length === 0, `no page errors (${errs.join(' | ')})`);
await browser.close();
process.exit(bad ? 1 : 0);
