// Hunt HX1-12: the Full tour's "Choose the timebase" Try-it ("press 2 for 10 ms per second, then 3") showed Done before a
// key was pressed when the timebase was already 10 or 100 ms/s. It now waits for a change to one of them.
//   node tools/qa/hx1-tour-timebase.mjs --url http://localhost:4401/   (exit 1 on a failure)
import { launch, sleep } from './lib.mjs';

const { browser, page, boot, ev, errors } = await launch({ width: 1600, height: 1000 });
await boot();
let bad = 0;
const check = (ok, what, extra = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const card = () => ev(() => ({ pill: document.querySelector('.tut-card .tut-pill, .tut-card [class*=pill]')?.textContent?.trim(), next: !!document.querySelector('.tut-card [data-next]') }));
for (const sp of [0.001, 0.01, 0.1]) {
  await ev(s => window.__bsState.S.setSpeed(s), sp);
  await ev(() => window.__bsTour.at('full', 4, 2)); // chapter 5 "Live simulation", step 3 "Choose the timebase"
  await sleep(1500);
  const c0 = await card();
  check(c0.pill === 'Try it' && !c0.next, `entered at ${sp} s/s: the step waits for the user`, JSON.stringify(c0));
  // the keys the step names: 2 (10 ms/s), then 3 (100 ms/s)
  await page.mouse.click(700, 400); await sleep(100);
  await page.keyboard.press('2'); await sleep(300); await page.keyboard.press('3'); await sleep(800);
  const c1 = await card();
  check(c1.pill === 'Done' && c1.next, `entered at ${sp} s/s: the keys the step names finish it`, JSON.stringify(c1));
  await page.keyboard.press('Escape'); await sleep(400);
}
if (errors.length) { bad++; console.log('page errors', errors); }
console.log(bad ? `${bad} failed` : 'ALL PASS');
await browser.close();
process.exit(bad ? 1 : 0);
