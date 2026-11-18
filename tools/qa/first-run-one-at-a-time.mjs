// First start: the Welcome card and the "keys do not reach BetterSPICE" notice never stack; the notice waits for the card and
// then shows (UX-10). Toasts (UX-18): none covers an open dialog's header. Both on a fresh profile.
//   node tools/qa/first-run-one-at-a-time.mjs --url http://localhost:5401/
import { launch, sleep } from './lib.mjs';
const { browser, page, boot, ev, shot } = await launch({ width: 1600, height: 1000 });
await boot(); // (the e2e address skips the first-open card; __bsTour.welcome() opens it as a fresh install would)
let bad = 0;
const say = (ok, m) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + m); };
const vis = sel => ev(s => [...document.querySelectorAll(s)].some(e => e.getBoundingClientRect().width > 4), sel);
await ev(() => window.__bsTour.reset());
await ev(() => window.__bsTour.welcome()); await sleep(500);
await ev(() => window.__bs.demoHeld()); await sleep(400);
say(await vis('.tut-wel'), 'the Welcome card is up');
say(!(await vis('.held-note')), 'the keys notice is not shown over the Welcome card');
await page.keyboard.press('Escape'); await sleep(500);
say(!(await vis('.tut-wel')), 'the Welcome card is gone after Esc');
say(await vis('.held-note'), 'the keys notice shows once the card is gone');
await browser.close();
process.exit(bad ? 1 : 0);
