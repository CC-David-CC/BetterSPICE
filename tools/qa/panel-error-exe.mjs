// A panel that throws must not stop the rest of the window (0.8.0 UB, ui/src/shell/ErrorBoundary.tsx).
//   python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> --examples <examples dir> -- node tools/qa/panel-error-exe.mjs
// Before the boundaries one exception in a render or an effect left Preact's queues stuck and nothing in the window
// updated again (beta hunt RS1). The test hook window.__bsPanelThrow (?e2e=1 only) makes a panel throw: `<panel>` in its
// render, `<panel>:effect` in an effect. Checks: the panel shows its message with Reload panel, the error reaches the
// console (the scripts' page errors) and the Console panel, the other panels keep updating, Reload panel brings it back.
// Also RV4-2: the held-keys notice is hidden while What's new is open (screenshot rv42-whatsnew.png).
import { connect, sleep } from './real-exe-lib.mjs';

let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { browser, page, ev, log } = await connect();
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsPanelThrow, { timeout: 60000 });
await sleep(1500);
const shots = process.env.BS_SCRATCH;
const shot = async n => { if (shots) await page.screenshot({ path: `${shots}/${n}.png` }); };
await ev(async () => { window.__bsState.S.pause(); await window.__bs.openExamplePath('basics/rc-charge.bsc'); });
await sleep(800);
await ev(async () => { const A = window.__bs.A; A.analysisKind.value = 'tran'; await A.runCurrentAnalysis(); });
await page.waitForFunction(() => !window.__bs.A.analysisBusy.value && !!window.__bs.A.analysisResult.value, { timeout: 60000 });
await ev(() => [...document.querySelectorAll('.viewsw button')].find(b => b.textContent.trim() === 'Split')?.click());
await sleep(800);
const parts = await ev(() => window.__bsState.C.doc.value.parts.filter(p => p.type !== 'gnd').map(p => p.id));
console.log('parts', JSON.stringify(parts));
const inspText = () => ev(() => document.querySelector('.insp-panel')?.textContent ?? '');
const errorPanels = () => ev(() => [...document.querySelectorAll('[data-testid="panel-error"]')].map(e => e.dataset.panel));
const stop = 'button[title="Stop the running simulation"]';
const runState = async () => {
  await ev(() => { window.__bs.A.analysisBusy.value = true; });
  await sleep(600);
  const during = await ev(s => !!document.querySelector(s), stop);
  await ev(() => { window.__bs.A.analysisBusy.value = false; });
  await sleep(600);
  return during && !(await ev(s => !!document.querySelector(s), stop));
};
const selectShows = async id => { await ev(i => window.__bs.select([i]), id); await sleep(500); return (await inspText()).includes(id); };

check(await runState(), 'control: the Analysis view follows the run state');
check(await selectShows(parts[0]), 'control: the Inspector follows the selection', parts[0]);

// 1. the Inspector throws in its render
const e0 = log.errors.length;
await ev(() => { window.__bsPanelThrow.value = 'inspector'; });
await sleep(800);
await shot('panel-error-inspector');
check(JSON.stringify(await errorPanels()) === '["inspector"]', 'the Inspector shows its error message, no other panel does', JSON.stringify(await errorPanels()));
const msg = await ev(() => document.querySelector('[data-panel="inspector"]')?.textContent ?? '');
check(/The Inspector stopped after an error/.test(msg) && /Reload panel/.test(msg), 'the message and Reload panel', msg.slice(0, 120));
check(log.errors.slice(e0).some(e => /\[inspector\] test error in inspector/.test(e)), 'the error reaches the console (page errors of the scripts)');
const cons = await ev(() => window.__bsState.consoleLog.value.slice(-5).map(c => c.text));
check(cons.some(t => /inspector panel stopped after an error/.test(t)), 'the error is in the Console panel', JSON.stringify(cons.slice(-1)));
check(await runState(), 'with the Inspector broken the Analysis view still follows the run state');
await ev(() => { window.__bs.A.analysisKind.value = 'ac'; });
await sleep(500);
const kindNow = await ev(() => document.querySelector('.split-an')?.textContent ?? '');
await ev(() => { window.__bs.A.analysisKind.value = 'tran'; });
check(kindNow.length > 0, 'the Analysis view redraws on a change of analysis');
// Reload panel
await ev(() => { window.__bsPanelThrow.value = null; });
await ev(() => [...document.querySelectorAll('[data-panel="inspector"] button')].find(b => b.textContent.trim() === 'Reload panel')?.click());
await sleep(800);
check((await errorPanels()).length === 0, 'Reload panel brings the Inspector back');
check(await selectShows(parts[1] ?? parts[0]), 'the reloaded Inspector follows the selection', parts[1] ?? parts[0]);

// 2. the Analysis view throws in an effect (what WaveView's paint effect did in RS1)
await ev(() => { window.__bsPanelThrow.value = 'analysis:effect'; });
await sleep(1000);
await shot('panel-error-analysis');
check(JSON.stringify(await errorPanels()) === '["analysis"]', 'the Analysis view shows its error message after an effect threw', JSON.stringify(await errorPanels()));
check(await selectShows(parts[0]), 'with the Analysis view broken the Inspector still follows the selection', parts[0]);
await ev(() => { window.__bsPanelThrow.value = null; });
await ev(() => [...document.querySelectorAll('[data-panel="analysis"] button')].find(b => b.textContent.trim() === 'Reload panel')?.click());
await sleep(1000);
check((await errorPanels()).length === 0, 'Reload panel brings the Analysis view back');
check(await runState(), 'the reloaded Analysis view follows the run state');
const h = await ev(() => [...document.querySelectorAll('.wave-plot canvas')].map(c => c.height));
check(h.length > 0 && h.every(x => x > 0), 'the reloaded Analysis view plots again', JSON.stringify(h));
await shot('panel-error-reloaded');
// only the test errors were reported
const other = log.errors.filter(e => !/test error in (inspector|analysis)/.test(e));
check(other.length === 0, 'no other page errors', other.slice(0, 3).join(' | '));

// RV4-2: the held-keys notice waits while a dialog or a menu is open (run with --env BSPICE_TEST_HELD_KEYS=Ctrl+Shift+C
// where no program holds that key: automated runs skip the start-up check unless ?heldkeys)
await page.goto(page.url().split('?')[0] + '?e2e=1&heldkeys=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs, { timeout: 60000 });
const waitFor = async (fn, ms = 10000) => { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await ev(fn); if (v) return v; await sleep(150); } return v; };
const noteOn = () => ev(() => !!document.querySelector('[data-testid="held-keys-notice"]'));
if (!(await waitFor(() => !!document.querySelector('[data-testid="held-keys-notice"]')))) console.log('INFO no held keys on this PC: the RV4-2 checks are skipped (run with --env BSPICE_TEST_HELD_KEYS=Ctrl+Shift+C)');
else {
  await shot('rv42-notice');
  await ev(() => window.__bs.run('help.whatsnew'));
  await sleep(800);
  await shot('rv42-whatsnew');
  check(await ev(() => !!document.querySelector('[role="dialog"]')), 'What is new is open (a dialog)');
  check(!(await noteOn()), 'RV4-2: the notice is not over the What is new dialog');
  await ev(() => { const b = [...document.querySelectorAll('[data-testid="whatsnew"] button')].find(x => /close/i.test(x.textContent + ' ' + (x.getAttribute('aria-label') ?? ''))); b?.click(); });
  await sleep(300);
  if (await ev(() => !!document.querySelector('[data-testid="whatsnew"]'))) await page.keyboard.press('Escape');
  await sleep(600);
  check(await noteOn(), 'RV4-2: the notice is back when the dialog closes');
  await ev(() => [...document.querySelectorAll('.menu button')].find(b => b.textContent.trim() === 'View')?.click());
  await sleep(600);
  await shot('rv42-viewmenu');
  check(!(await noteOn()), 'RV4-2: the notice is not over the View menu');
  await page.keyboard.press('Escape');
  await sleep(400);
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await browser.disconnect?.();
process.exit(fails ? 1 : 0);
