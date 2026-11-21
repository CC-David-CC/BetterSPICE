// Hunt HX1-13: Save to My parts in the symbol editor overwrote another symbol of the same id without a word: two new
// symbols both left at the default id "new-symbol" kept only the second. Now the first press says so and the second replaces.
//   node tools/qa/hx1-symbol-replace.mjs --url http://localhost:4401/   (exit 1 on a failure)
import { launch, sleep } from './lib.mjs';

const { browser, page, boot, ev, errors } = await launch({ width: 1600, height: 1000 });
await boot();
let bad = 0;
const check = (ok, what, extra = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const dlg = '[role="dialog"][aria-label="Symbol editor"]';
const pressSave = async () => { await ev(s => [...document.querySelectorAll(s + ' button')].find(b => b.textContent.trim() === 'Save to My parts')?.click(), dlg); await sleep(1200); };
const state = () => ev(s => ({ open: !!document.querySelector(s), text: document.querySelector(s)?.innerText.replace(/\s+/g, ' ') ?? '', toasts: [...document.querySelectorAll('.toast')].map(t => t.innerText.replace(/\s+/g, ' ')) }), dlg);
const newSymbol = async pins => {
  await ev(() => window.__bs.run('tools.symbolEditor')); await sleep(1500);
  const cv = await ev(s => { const c = [...document.querySelectorAll(s + ' svg')].map(e => e.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]; return { x: c.x + c.width / 2, y: c.y + c.height / 2, w: c.width }; }, dlg);
  await page.mouse.click(cv.x + cv.w * 0.4, cv.y + 300); await page.keyboard.press('p'); await sleep(200);
  for (let j = 0; j < pins; j++) { await page.mouse.click(cv.x - cv.w * (0.3 + 0.05 * j), cv.y); await sleep(200); }
  await page.keyboard.press('Escape'); await sleep(200);
};
const items = () => ev(async () => (await import('/src/editor/userlib.ts')).userParts.peek().filter(u => u.source === 'user' && u.kind === 'symbol').map(u => ({ symbol: u.symbol, file: u.file, pins: u.pins?.length })));
await newSymbol(1); await pressSave();
let s = await state();
check(!s.open && s.toasts.some(t => /Saved new-symbol/.test(t)), 'the first new symbol saves at once', JSON.stringify(s.toasts));
await newSymbol(2); await pressSave();
s = await state();
check(s.open && /already has a symbol "new-symbol"/.test(s.text), 'the second, same id: the first press says My parts has one and saves nothing', s.text.match(/My parts already[^.]*\./)?.[0] ?? 'no notice');
await pressSave();
s = await state();
check(!s.open && s.toasts.some(t => /Saved new-symbol/.test(t)), 'the second press replaces it');
if (errors.filter(e => !/404/.test(e)).length) { bad++; console.log('page errors', errors); }
console.log(bad ? `${bad} failed` : 'ALL PASS');
await browser.close();
process.exit(bad ? 1 : 0);
