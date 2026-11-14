// Calculator window, bug hunt HF (0.7.0): typing in a field (a field left alone keeps its exact value, the automatic unit does
// not change under the digits being typed), the window at laptop and narrow widths (the result tiles stay readable, nothing
// is cut off at the right) and the buck circuit's measurements all passing in the Analysis view.
//   cd ui && npx vite --port 5461 --strictPort &   then   node tools/qa/calc-hunt-hf.mjs --url http://localhost:5461/
import { launch, sleep, URL0 } from './lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { page, boot, ev, shot, takeErrors } = await launch({ width: 1600, height: 1000 });
await boot('', URL0);
await ev(() => sessionStorage.removeItem('bs.calc.session'));
await ev(() => window.__bs.run('calc.filter'));
await page.waitForSelector('.calc-view', { timeout: 20000 });
await sleep(600);
const stored = key => ev(k => JSON.parse(sessionStorage.getItem('bs.calc.session')).states.filter.v[k], key);

// 1. focus and leave a field: its exact value stays (the text shows 4 digits)
await page.click('#calc-f-filter-r', { clickCount: 3 });
await page.keyboard.type('1.23456k');
await page.keyboard.press('Tab');
await sleep(300);
check(Math.abs(await stored('r') - 1234.56) < 1e-9, 'typed 1.23456k is stored exactly', String(await stored('r')));
await page.click('#calc-f-filter-r');
await sleep(150);
await page.keyboard.press('Tab');
await sleep(300);
check(Math.abs(await stored('r') - 1234.56) < 1e-9, 'focus and leave without typing keeps 1234.56 (not 1235)', String(await stored('r')));

// 2. the automatic unit follows the value: 2000 typed in a kHz field is 2000 kHz, not 2000 MHz
await ev(() => window.__bs.run('calc.filter'));
await ev(() => { const f = [...document.querySelectorAll('.calc-field')].find(x => /Resistance/i.test(x.textContent)); f.querySelector('.calc-solve').click(); });
await sleep(300);
await page.click('#calc-f-filter-f', { clickCount: 3 });
await page.keyboard.type('2000');
await page.keyboard.press('Tab');
await sleep(400);
check(Math.abs(await stored('f') - 2e6) < 1, 'typing 2000 in the kHz field gives 2 MHz', String(await stored('f')));

// 3. laptop and narrow windows
const probe = () => ev(() => {
  const main = document.querySelector('.calc-main'), tiles = [...document.querySelectorAll('.calc-res > div:not([aria-hidden])')];
  const narrowTile = tiles.some(t => t.getBoundingClientRect().width < 110);
  const cut = [...document.querySelectorAll('.calc-view, .calc-head, .calc-grid, .calc-card')].some(e => e.getBoundingClientRect().right > main.getBoundingClientRect().right + 2);
  return { overflow: main.scrollWidth - main.clientWidth, narrowTile, cut, rail: getComputedStyle(document.querySelector('.calc-rail')).display, side: getComputedStyle(document.querySelector('.calc-side')).display };
});
for (const [w, h] of [[1280, 800], [1100, 760], [760, 640]]) {
  await page.setViewport({ width: w, height: h });
  for (const id of ['trace', 'filter', 'db']) {
    await ev(i => window.__bs.run('calc.' + i), id);
    await sleep(500);
    const p = await probe();
    check(p.overflow <= 2 && !p.narrowTile && !p.cut, `${id} at ${w} px: no sideways overflow, readable result tiles`, JSON.stringify(p));
  }
  await shot(`hf-calc-${w}`);
}
await page.setViewport({ width: 1600, height: 1000 });

// 3b. a capital micro sign is a Greek M: the dBµV tile keeps a real micro sign
await ev(() => window.__bs.run('calc.db'));
await sleep(500);
check(await ev(() => { const m = document.querySelector('.calc-res .k .mu'); return !!m && getComputedStyle(m).textTransform === 'none' && /µ/.test(m.textContent); }), 'the dBµV result label keeps its micro sign (not DBMV)');

// 4. the buck stage: Place and run, every measurement passes
await ev(() => { const { C } = window.__bsState; C.openDoc({ bsc: 1, name: 't', sim: {}, parts: [], wires: [], labels: [], probes: [] }); });
await sleep(500);
await ev(() => window.__bs.run('calc.buck'));
await sleep(800);
await ev(() => [...document.querySelectorAll('.calc-actions button')].find(b => b.textContent.startsWith('Place and run'))?.click());
const t0 = Date.now(); let res = null;
while (Date.now() - t0 < 60000 && !res) { res = await ev(() => (document.body.innerText.match(/ALL PASS|All pass|FAIL/i) ?? [])[0] ?? null); await sleep(400); }
check(/pass/i.test(res ?? ''), 'buck stage: all measurements pass (ripple, mean, inductor ripple current)', String(res));
const errs = takeErrors();
check(errs.length === 0, 'no page errors', errs.join(' | '));
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
