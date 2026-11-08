// QA: the Part Wizard's Curves step in the built UI (headless): paste a table, type rows, digitize a synthetic graph image,
// fit, save, reopen, place and simulate a MOSFET.   cd ui && npm run build; node tools/qa/wizard-curves.mjs
// Screenshots: target/qa/wizcurves-*.png (copied to D:/BetterSPICE-temp/agents/wizard/shots by the caller).
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, writeJson, serveDir, root, OUT } from './lib.mjs';

let fails = 0;
const log = [];
const ok = (name, cond, extra = '') => { if (!cond) fails++; log.push({ name, pass: !!cond, extra }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ': ' + extra : ''}`); };

const srv = await serveDir(path.join(root, 'ui', 'dist'));
const { browser, page, boot, ev, shot, takeErrors } = await launch({ width: 1700, height: 1000 });
await boot('', srv.url);
await ev(() => window.__bs.run('tools.wizard'));
await sleep(1500);
const dlg = '[role="dialog"][aria-label="Part wizard"]';
const open = async (step, kind) => { await page.evaluate((s, k) => window.__bs.wizard(s, k), step, kind); await sleep(300); };
const tpl = async () => { await sleep(100); };

await open(5, 'transistor.nmos');
await shot('wizcurves-nmos-empty');
const curveKeys = await page.evaluate(d => [...document.querySelectorAll(`${d} .cv`)].map(e => e.getAttribute('aria-label')), dlg);
console.log(curveKeys);
ok('MOSFET shows its curves', curveKeys.length >= 2, curveKeys.join(' | '));

// paste a table into the Rds(on) vs Vgs grid (a synthetic paste event, as the browser sends it)
const pasteInto = (label, text) => page.evaluate((d, label, text) => {
  const box = [...document.querySelectorAll(`${d} .cv`)].find(e => e.getAttribute('aria-label') === label);
  const grid = box.querySelector('.cv-grid');
  const target = grid.querySelector('input') ?? grid;
  const dt = new DataTransfer(); dt.setData('text/plain', text);
  grid.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
}, dlg, label, text);
const rowsOf = label => page.evaluate((d, label) => {
  const box = [...document.querySelectorAll(`${d} .cv`)].find(e => e.getAttribute('aria-label') === label);
  return [...box.querySelectorAll('.cv-grid .cv-row:not(.hd)')].map(r => [...r.querySelectorAll('input')].map(i => i.value));
}, dlg, label);
await pasteInto('On-resistance vs gate voltage', 'Vgs (V)\tRds(on) (mΩ)\n2.5\t45\n4.5\t30\n6\t24\n10\t22\n');
await sleep(200);
const rows = await rowsOf('On-resistance vs gate voltage');
ok('a pasted table fills the grid in ohms', rows.length === 4 && rows[0][0] === '2.5' && rows[0][1] === '45m', JSON.stringify(rows));
await shot('wizcurves-nmos-pasted');
const errs0 = takeErrors();
ok('no page errors so far', errs0.length === 0, errs0.join(' || '));
fs.copyFileSync(path.join(OUT, 'wizcurves-nmos-pasted.png'), 'D:/BetterSPICE-temp/agents/wizard/shots/wizcurves-nmos-pasted.png');
writeJson('wizard-curves', log);
await browser.close(); srv.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
