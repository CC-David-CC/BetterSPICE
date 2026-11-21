// Calculator Advanced views at laptop sizes and the 1024 x 640 minimum window (bug hunt HX3-1): in the window and in full
// screen no table runs out of its card unless the card scrolls it, and in full screen no card cuts off its content
// (the fixed 3 x 3 grid clipped the Result values of the LED and the trace at 1280 x 800).
//   cd ui && npx vite --port 4403 --strictPort &   then   node tools/qa/hx3-calc-narrow.mjs --url http://localhost:4403/
import { launch, sleep, URL0 } from './lib.mjs';
const IDS = ['atten', 'buck', 'crystal', 'db', 'divider', 'filter', 'impedance', 'lc', 'led', 'opamp', 'reactance', 'tau', 'thermal', 'timer555', 'trace', 'via', 'wire'];
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const clipped = () => {
  const res = [];
  for (const c of document.querySelectorAll('.adv-panels > .adv-card')) {
    const cr = c.getBoundingClientRect(); if (!cr.width) continue;
    const cs = getComputedStyle(c), sx = /auto|scroll/.test(cs.overflowX), sy = /auto|scroll/.test(cs.overflowY);
    for (const t of c.querySelectorAll('table')) {
      const r = t.getBoundingClientRect(); if (!r.width) continue;
      if (r.right > cr.right + 1 && !sx) res.push('wide: ' + t.innerText.split('\n')[0].slice(0, 40));
    }
    // content cut at the bottom of a card that does not scroll it
    if (c.scrollHeight > c.clientHeight + 2 && !sy) res.push('cut: ' + (c.querySelector('.adv-ct')?.textContent || '').slice(0, 30));
  }
  return res;
};
for (const [w, h, full] of [[1024, 640, false], [1024, 640, true], [1280, 800, true]]) {
  const { browser, page, boot, ev } = await launch({ width: w, height: h });
  await boot('', URL0);
  for (const id of IDS) {
    // (a dev server reloads the page when a source file changes: wait for the app again)
    for (let k = 0; k < 3; k++) { try { await page.waitForFunction(() => !!window.__bs, { timeout: 30000 }); await ev(i => window.__bs.run('calc.' + i), id); break; } catch (e) { if (k === 2) throw e; await sleep(2000); } }
    await page.waitForFunction(() => [...document.querySelectorAll('.calc-win button')].some(x => x.textContent.trim() === 'Advanced'), { timeout: 30000 });
    await ev(() => [...document.querySelectorAll('.calc-win button')].find(x => x.textContent.trim() === 'Advanced').click());
    await page.waitForSelector('.adv-panels', { timeout: 30000 });
    await sleep(400);
    if (full) await ev(() => { if (!document.querySelector('.calc-win.full')) [...document.querySelectorAll('.calc-win button')].find(x => /Full screen/.test(x.textContent))?.click(); });
    else await ev(() => { if (document.querySelector('.calc-win.full')) [...document.querySelectorAll('.calc-win button')].find(x => /^Window/.test(x.textContent.trim()))?.click(); });
    await sleep(400);
    const tabs = await ev(() => document.querySelectorAll('.calc-win .adv-tabs button').length);
    const bad = [];
    for (let t = 0; t < Math.max(1, tabs); t++) {
      if (tabs) { await ev(i => document.querySelectorAll('.calc-win .adv-tabs button')[i]?.click(), t); await sleep(250); }
      bad.push(...await ev(clipped));
    }
    check(bad.length === 0, `${id} Advanced, ${full ? 'full screen' : 'window'} at ${w} x ${h}: nothing cut off`, [...new Set(bad)].join('; '));
  }
  await browser.close();
}
console.log(fails ? `${fails} FAILED` : 'All PASS');
process.exit(fails ? 1 : 0);
