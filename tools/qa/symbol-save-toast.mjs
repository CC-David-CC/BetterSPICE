// Saving in the Symbol editor says so (UX-19): a toast "Saved <name> to My parts" with Place now, as the Part wizard has.
//   node tools/qa/symbol-save-toast.mjs --url http://localhost:5401/
import { launch, sleep } from './lib.mjs';
const { browser, page, boot, ev, shot } = await launch({ width: 1600, height: 1000 });
await boot();
await ev(() => window.__bs.run('tools.symbolEditor')); await sleep(1500);
const inputs = await page.$$('[role=dialog] input');
await inputs[0].click({ clickCount: 3 }); await page.keyboard.type('qa-toast-ldo'); await inputs[1].click({ clickCount: 3 }); await page.keyboard.type('QA toast LDO');
const ta = await page.$('[role=dialog] textarea'); await ta.click(); await page.keyboard.type('1 IN in\n2 OUT out\n3 GND gnd'); await sleep(500);
await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find(b => /^Auto-place pins/.test(b.innerText.trim()))?.click()); await sleep(700);
await page.evaluate(() => [...document.querySelectorAll('[role=dialog] button')].find(b => /^Save to My parts/.test(b.innerText.trim()))?.click()); await sleep(1500);
const toasts = await ev(() => [...document.querySelectorAll('.toast')].map(t => t.innerText.replace(/\s+/g, ' ')));
await shot('symbol-save-toast');
const ok = toasts.some(t => /^Saved .* to My parts/.test(t) && /Place now/.test(t));
console.log(ok ? 'ok   ' : 'FAIL ', JSON.stringify(toasts));
await browser.close();
process.exit(ok ? 0 : 1);
