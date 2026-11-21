// Hunt HX1-15: in the library, a row whose model is read first (a vendor subcircuit, about a second) clicked, then at once
// another row: the first one put itself on the pointer when it finished, over the one clicked last. The last pick wins now.
//   node tools/qa/hx1-pick-race.mjs --url http://localhost:4401/   (exit 1 on a failure)
import { launch, sleep, opt } from './lib.mjs';
const { browser, page, boot, ev, errors } = await launch({ width: 1600, height: 1000 });
await boot();
await ev(() => window.__bs.pause());
await page.click('#lib-search'); await page.keyboard.type(opt('--q', 'bat54'), { delay: 5 });
for (let i = 0; i < 80 && await ev(() => /loading catalog/i.test(document.querySelector('.results')?.textContent ?? '')); i++) await sleep(200);
await sleep(800);
const rows = await ev(() => [...document.querySelectorAll('.results .mrow')].slice(0, 12).map((m, i) => { const b = m.getBoundingClientRect(); return { i, t: m.innerText.replace(/\s+/g, ' ').slice(0, 50), x: b.x + 40, y: b.y + 14 }; }));
const slow = rows.find(r => new RegExp(opt('--slow', '^BAT54≠')).test(r.t)), fast = rows.find(r => new RegExp(opt('--fast', '^BAT54S')).test(r.t));
console.log('slow', slow?.t, '| then', fast?.t);
await page.mouse.click(slow.x, slow.y);
await sleep(Number(opt('--gap', 150)));
await page.mouse.click(fast.x, fast.y);
const trace = [];
for (let i = 0; i < 120; i++) { await sleep(100); const t = await ev(() => { const x = window.__bsState.C.tool.peek(); return x.kind === 'place' ? (x.label || x.params?.model || x.type) : x.kind; }); if (trace.at(-1) !== t) trace.push(t); }
console.log('on the pointer, in order:', JSON.stringify(trace));
const ok = trace.at(-1) === 'BAT54S';
console.log((ok ? 'PASS ' : 'FAIL ') + 'the row clicked last is the part on the pointer', trace.at(-1));
if (errors.length) console.log('page errors', errors);
await browser.close();
process.exit(ok && !errors.length ? 0 : 1);
