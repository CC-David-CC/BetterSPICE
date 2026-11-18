// Esc closes the F1 guide panel, the Symbol editor and the Full-tour chapter list, and keyboard focus is back on the schematic
// canvas afterwards (UX-6: the guide ignored Esc, the other two left focus on BODY).
//   node tools/qa/dialog-esc.mjs --url http://localhost:5401/
import { launch, sleep } from './lib.mjs';
const { browser, page, boot, ev } = await launch({ width: 1600, height: 1000 });
await boot();
let bad = 0;
const open = () => ev(() => [...document.querySelectorAll('.guide-root,.dlg.symed,.tut-card')].filter(e => e.getBoundingClientRect().width > 4).length);
const focus = () => ev(() => { const a = document.activeElement; return a ? a.tagName + (a.closest('.bs-editor') ? ' (canvas)' : '') : ''; });
for (const cmd of ['help.guide', 'tools.symbolEditor', 'help.tour.full']) {
  await ev(() => document.activeElement?.blur?.());
  await ev(c => window.__bs.run(c), cmd); await sleep(1500);
  const n0 = await open();
  await page.keyboard.press('Escape'); await sleep(600);
  const n1 = await open(), f = await focus();
  const ok = n0 > 0 && n1 === 0 && /canvas/.test(f);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${cmd}: open ${n0}, after Esc ${n1}, focus ${f}`);
  await ev(() => window.__bs.run('escape')); await sleep(200);
}
await browser.close();
process.exit(bad ? 1 : 0);
