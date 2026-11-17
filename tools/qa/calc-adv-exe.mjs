// The 0.8.1 calculators in the real exe: every calculator's Advanced view opens from the Simple | Advanced switch with
// no error, full screen (F11) takes the whole window with no page scroll and F11 goes back, the switch returns to
// Simple, and the Verify in simulation button of several calculators places its circuit, runs it and every
// measurement passes, then one Undo removes it.
//   python tools/qa/real-exe.py --exe <harness cg-app.exe> --scratch <dir> -- node tools/qa/calc-adv-exe.mjs
import { mkdirSync } from 'node:fs';
import { connect, sleep } from './real-exe-lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const OUT = process.env.BS_SCRATCH ? `${process.env.BS_SCRATCH}/shots` : 'target/qa/adv';
mkdirSync(OUT, { recursive: true });
const { page, ev } = await connect();
const errs = [];
page.on('pageerror', e => errs.push(String(e)));
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 });
await sleep(1500);
const blank = () => ev(() => { const { C } = window.__bsState; C.openDoc({ bsc: 1, name: 'calc', sim: {}, parts: [], wires: [], labels: [], probes: [] }); });
const waitFor = async (fn, ms = 8000, ...a) => { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await ev(fn, ...a); if (v) return v; await sleep(100); } return v; };
const clickText = (sel, re) => ev((sel, src) => { const r = new RegExp(src); const b = [...document.querySelectorAll(sel)].find(b => r.test(b.textContent.trim())); b?.click(); return !!b; }, sel, re.source);
const broken = () => ev(() => /could not load|stopped|Cannot work this out/i.test(document.querySelector('.calc-main')?.innerText ?? ''));

const IDS = ['buck', 'opamp', 'filter', 'divider', 'atten', 'timer555', 'tau', 'lc', 'crystal', 'reactance', 'trace', 'via', 'impedance', 'wire', 'led', 'thermal', 'db'];
await blank(); await sleep(300);
for (const id of IDS) {
  await ev(id => window.__bs.run('calc.' + id), id);
  await waitFor(() => !!document.querySelector('.calc-view, .calc-main .calc-head'));
  check(await clickText('.calc-viewsw button', /^Advanced$/), `${id}: the Advanced button`);
  const ok = await waitFor(() => !!document.querySelector('.calc-main .adv') || null, 15000);
  check(!!ok && !(await broken()), `${id}: the Advanced view opens with no error`);
  await page.screenshot({ path: `${OUT}/${id}-win.png` });
  await page.keyboard.press('F11'); await sleep(700);
  const full = await ev(() => ({ full: !!document.querySelector('.calc-win.full'), scroll: document.documentElement.scrollHeight <= window.innerHeight + 1 && document.body.scrollHeight <= window.innerHeight + 1 }));
  check(full.full && full.scroll, `${id}: F11 gives full screen with no page scroll`, JSON.stringify(full));
  await page.screenshot({ path: `${OUT}/${id}-full.png` });
  await page.keyboard.press('F11'); await sleep(400);
  check(!(await ev(() => !!document.querySelector('.calc-win.full'))), `${id}: F11 goes back to the window`);
  check(await clickText('.calc-viewsw button', /^Simple$/), `${id}: the Simple button`);
  check(!!await waitFor(() => !!document.querySelector('.calc-view') && !document.querySelector('.calc-main .adv')), `${id}: back in the Simple view`);
}

// Verify in simulation: place, run, all measurements pass, one Undo removes it
const VERIFY = [['buck', /^Place circuit and run$/], ['filter', /^Place and run AC$/], ['divider', /^Place and run operating point$/], ['tau', /^Place circuit and run transient$/], ['lc', /^Place circuit and run AC$/], ['led', /^Place and run$/], ['opamp', /^Place and run AC$/],
  // 0.8.1 PCB and parts: the button that places the circuit AND runs its analysis with measurements (Insert in wire needs a selected wire, so it is not clicked here)
  ['trace', /^Place line and run AC$/], ['via', /^Place stub test and run AC$/], ['impedance', /^Place TDR test and run$/], ['wire', /^Place fault test$/], ['thermal', /^Place thermal network$/], ['db', /^Place chain, run AC$/]];
for (const [id, re] of VERIFY) {
  await blank(); await sleep(300);
  await ev(id => window.__bs.run('calc.' + id), id);
  await waitFor(() => !!document.querySelector('.calc-main .calc-head'));
  await clickText('.calc-viewsw button', /^Advanced$/);
  await waitFor(() => !!document.querySelector('.calc-main .adv'), 15000);
  check(await clickText('.adv-tabs button', /Verify in simulation/), `${id}: the Verify in simulation tab`);
  await sleep(400);
  const clicked = await ev(src => { const r = new RegExp(src); const bs = [...document.querySelectorAll('.calc-main .adv-btn.pri, .calc-main .adv-btn')]; const b = bs.find(b => r.test(b.textContent.trim())); b?.click(); return b?.textContent ?? ''; }, re.source);
  check(!!clicked, `${id}: the place-and-run button ${re}`, clicked);
  const pass = await waitFor(() => /all pass/i.test(document.body.innerText) || (/FAIL/.test([...document.querySelectorAll('tr')].map(r => r.textContent).join(' ')) ? 'fail' : null), 120000);
  const rows = await ev(() => [...document.querySelectorAll('tr')].map(r => r.textContent).filter(t => /PASS|FAIL/.test(t)).slice(0, 12).join(' | '));
  check(pass === true, `${id}: the placed circuit runs and every measurement passes`, rows.slice(0, 600));
  await page.screenshot({ path: `${OUT}/${id}-verify.png` });
  const n = await ev(() => window.__bsState.C.doc.peek().parts.length);
  await ev(() => { window.__bsState.S.pause?.(); window.__bsState.C.undo(); });
  await sleep(400);
  check(n > 0 && await ev(() => window.__bsState.C.doc.peek().parts.length === 0), `${id}: one Undo takes the placed circuit away`, `${n} parts placed`);
}
check(errs.length === 0, 'no page errors', errs.slice(0, 5).join(' | '));
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
