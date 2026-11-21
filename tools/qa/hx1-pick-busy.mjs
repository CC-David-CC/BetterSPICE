// Hunt HX1-16: picking a vendor model from the library takes 0.5 to 2 s (its data is read first) and nothing showed it.
// The row now says "Reading the model…" (aria-busy) and the pointer is busy until the part is on the pointer.
//   node tools/qa/hx1-pick-busy.mjs --url http://localhost:4401/ [--shot file.png]   (exit 1 on a failure)
import { launch, sleep, opt } from './lib.mjs';

const { browser, page, boot, ev, errors } = await launch({ width: 1600, height: 1000 });
await boot();
await ev(() => window.__bs.pause());
let bad = 0;
const check = (ok, what, extra = '') => { if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
await page.click('#lib-search'); await page.keyboard.type('bat54', { delay: 5 });
for (let i = 0; i < 100 && await ev(() => /loading catalog/i.test(document.querySelector('.results')?.textContent ?? '')); i++) await sleep(200);
await sleep(600);
const find = () => ev(() => { const r = [...document.querySelectorAll('.results .mrow')].find(x => x.querySelector('[data-ds-mark]') && /^BAT54\b/.test(x.innerText)); if (!r) return null; r.scrollIntoView({ block: 'center' }); const b = r.getBoundingClientRect(); return [b.x + 40, b.y + 14]; });
await find(); await sleep(300);
const xy = await find();
if (!xy) { console.log('FAIL no BAT54 row'); process.exit(1); }
// sample the row and the tool every frame from the click on
await ev(() => {
  window.__pb = []; const t0 = performance.now(); window.__pbT0 = t0;
  const tick = () => {
    const row = [...document.querySelectorAll('.results .mrow')].find(x => /^BAT54\b/.test(x.innerText) && x.querySelector('[data-ds-mark]'));
    window.__pb.push({ t: performance.now() - t0, busy: row?.getAttribute('aria-busy') === 'true', text: row?.querySelector('.mrow-busy')?.textContent ?? '', cursor: getComputedStyle(document.querySelector('.bs-editor canvas')).cursor, place: window.__bsState.C.tool.peek().kind === 'place' });
    if (performance.now() - t0 < 8000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
await page.mouse.click(xy[0], xy[1]);
await sleep(250);
if (opt('--shot')) await page.screenshot({ path: opt('--shot'), clip: { x: 0, y: Math.max(0, xy[1] - 120), width: 600, height: 240 } });
await sleep(7800);
const s = await ev(() => window.__pb);
const firstBusy = s.find(x => x.busy), placed = s.find(x => x.place);
const busyAfterPlaced = placed ? s.filter(x => x.t > placed.t + 50 && x.busy).length : -1;
console.log(`busy from ${firstBusy?.t.toFixed(0)} ms ("${firstBusy?.text}", canvas cursor ${firstBusy?.cursor}); the part on the pointer at ${placed?.t.toFixed(0)} ms`);
check(!!firstBusy && firstBusy.t <= 100, 'the row shows that the model is being read within 100 ms of the click', String(firstBusy?.t));
check(!!firstBusy && /Reading the model/.test(firstBusy.text) && firstBusy.cursor === 'progress', 'it says so in words and the pointer is busy');
check(!!placed && busyAfterPlaced === 0, 'the busy state goes once the part is on the pointer', `busy frames after: ${busyAfterPlaced}`);
const after = s.at(-1);
check(after && !after.busy && after.cursor !== 'progress', 'nothing stays busy', JSON.stringify(after));
if (errors.length) { bad++; console.log('page errors', errors); }
console.log(bad ? `${bad} failed` : 'ALL PASS');
await browser.close();
process.exit(bad ? 1 : 0);
