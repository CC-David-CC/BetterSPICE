// Filter calculator, owner decision 21 Nov (HX3 round 3): the -3 dB point is measured from the passband gain (the gain
// at DC for a low pass, also for a Chebyshev whose ripple rises above it) and the window says so where it shows the
// -3 dB frequency. Also: the Advanced "At <stop>" tile printed "−-0.4 dB" when the stop frequency is in the passband.
//   build the UI, vite preview it, then: node tools/qa/hx3-filter-labels.mjs --url http://localhost:4403/
import { launch, sleep, URL0 } from './lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { browser, page, boot, ev, takeErrors } = await launch({ width: 1400, height: 900 });
await boot('', URL0);
const pick = l => ev(l => { const b = [...document.querySelectorAll('.calc-win button')].find(x => x.textContent.trim() === l); b?.click(); return !!b; }, l);
await ev(() => window.__bs.run('calc.filter')); await sleep(600);
await pick('Simple'); await sleep(300); await pick('Low pass'); await pick('LC Pi'); await sleep(200); await pick('Chebyshev 0.5 dB'); await sleep(500);
const txt = () => ev(() => document.querySelector('.calc-main').innerText);
let t = await txt();
check(/−3 dB from the DC gain/i.test(t), 'Simple low pass: the -3 dB tile says it is measured from the DC gain');
check(/Measured from the gain at DC, the gain is 3 dB down at/.test(t), 'Simple Chebyshev note names the DC reference');
await pick('High pass'); await sleep(400);
check(/−3 dB from passband gain/i.test(await txt()), 'Simple high pass: from the passband gain');
await pick('Advanced'); await sleep(1200); await pick('Chebyshev'); await sleep(400); await pick('High pass'); await sleep(400);
t = await txt();
check(/from passband gain/.test(t) && /−3 dB from passband gain/.test(t), 'Advanced: the -3 dB tile and the cutoff choice name the reference');
check(!/−-|-−|−−/.test(t), 'Advanced: no double minus (stop frequency in the passband)', (t.match(/.{0,20}(−-|-−|−−).{0,10}/) || [''])[0]);
await pick('Low pass'); await sleep(400);
check(/from DC gain/.test(await txt()), 'Advanced low pass: from DC gain');
const e = takeErrors(); check(e.length === 0, 'no console errors', e.join(' | ').slice(0, 200));
await browser.close();
console.log(fails ? `${fails} FAILED` : 'All PASS');
process.exit(fails ? 1 : 0);
