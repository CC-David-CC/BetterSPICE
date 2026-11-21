// Calculator Advanced views (bug hunt HX3-8): with their own default values, under every head choice, no field is marked
// wrong; and the op-amp's input common-mode limits take a negative value (an input range that goes past the rail, as
// datasheets give it: "V- - 0.1 V"). Before the fix the op-amp opened with "Input to V− cannot be negative." on its own
// default of -0.1 V, and typing -0.2 was refused.
//   build the UI, vite preview it, then: node tools/qa/hx3-calc-defaults-valid.mjs --url http://localhost:4403/
import { launch, sleep, URL0 } from './lib.mjs';
const IDS = ['atten', 'buck', 'crystal', 'db', 'divider', 'filter', 'impedance', 'lc', 'led', 'opamp', 'reactance', 'tau', 'thermal', 'timer555', 'trace', 'via', 'wire'];
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { browser, page, boot, ev, takeErrors } = await launch({ width: 1920, height: 1080 });
await boot('', URL0);
const open = async id => {
  await ev(i => window.__bs.run('calc.' + i), id); await sleep(400);
  await page.waitForFunction(() => [...document.querySelectorAll('.calc-win button')].some(x => x.textContent.trim() === 'Advanced'));
  await ev(() => [...document.querySelectorAll('.calc-win button')].find(x => x.textContent.trim() === 'Advanced').click());
  await page.waitForSelector('.adv-inputs', { timeout: 20000 }); await sleep(300);
  await ev(() => { if (!document.querySelector('.calc-win.full')) [...document.querySelectorAll('.calc-win button')].find(x => /Full screen/.test(x.textContent))?.click(); }); await sleep(300);
};
for (const id of IDS) {
  await open(id);
  const bad = new Set();
  const look = async () => (await ev(() => [...document.querySelectorAll('.adv-fld.bad')].map(f => f.innerText.replace(/\s+/g, ' ').slice(0, 80)))).forEach(x => bad.add(x));
  await look();
  const n = await ev(() => document.querySelectorAll('.adv-headpills button').length);
  for (let i = 0; i < n; i++) { await ev(i => document.querySelectorAll('.adv-headpills button')[i]?.click(), i); await sleep(200); await look(); }
  check(bad.size === 0, `${id}: no field marked wrong with the default values`, [...bad].join(' | '));
}
await open('opamp');
const h = await page.evaluateHandle(() => document.querySelector('.adv-inputs input[aria-label="Input to V−"]'));
await h.click({ clickCount: 3 }); await page.keyboard.press('Backspace'); await page.keyboard.type('-0.2'); await page.keyboard.press('Tab'); await sleep(400);
const st = await ev(() => { const el = document.querySelector('.adv-inputs input[aria-label="Input to V−"]'); return { v: el.value, msg: el.closest('.adv-fld').innerText.replace(/\s+/g, ' ') }; });
check(st.v === '-0.2' && !/cannot be negative/.test(st.msg), 'op-amp Input to V− takes -0.2 V', JSON.stringify(st));
const e = takeErrors();
check(e.length === 0, 'no console errors', e.join(' | ').slice(0, 200));
await browser.close();
console.log(fails ? `${fails} FAILED` : 'All PASS');
process.exit(fails ? 1 : 0);
