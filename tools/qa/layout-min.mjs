// The window at its documented minimum and in narrow browser tabs (UX-9, BRK-11): the menu bar and the page never scroll sideways,
// and at 1024 x 640 the canvas is at least 500 px wide.   node tools/qa/layout-min.mjs --url http://localhost:5401/
import { launch, sleep } from './lib.mjs';
let bad = 0;
for (const [w, h] of [[1024, 640], [858, 600], [800, 500], [600, 500]]) {
  const { browser, boot, ev } = await launch({ width: w, height: h });
  await boot(); await sleep(400);
  const r = await ev(() => ({ menu: document.querySelector('.menu').scrollWidth - document.querySelector('.menu').clientWidth, page: document.documentElement.scrollWidth - innerWidth, canvas: Math.round(document.querySelector('.bs-editor canvas').getBoundingClientRect().width) }));
  const ok = r.menu <= 0 && r.page <= 0 && (w !== 1024 || r.canvas >= 500);
  if (!ok) bad++;
  console.log(ok ? 'ok  ' : 'FAIL', w + 'x' + h, JSON.stringify(r));
  await browser.close();
}
process.exit(bad ? 1 : 0);
