// A plot squeezed to no height must not stop the window's updates (beta hunt RS1, ui/src/panels/analysis/WaveView.tsx).
//   python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> --examples <examples dir> -- node tools/qa/plot-zero-height-exe.mjs
// In run-stream-exe's long ngspice run the run notice and the memory warning took the Analysis pane's height and the live
// plot's canvas became 0 high. WaveView's paint effect then threw (drawImage of a 0-high canvas), every later render threw
// again, and the window stopped updating: the In progress chip and Cancel stayed after the run had ended.
// Checks: with the plot at 0 height, (1) no page error, (2) the Analysis view still follows the run state (Cancel shown
// while busy, gone after), (3) the plot draws again at its height afterwards.
import { connect, sleep } from './real-exe-lib.mjs';

let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { browser, page, ev, log } = await connect();
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState, { timeout: 60000 });
await sleep(1500);
await ev(async () => { window.__bsState.S.pause(); await window.__bs.openExamplePath('basics/rc-charge.bsc'); });
await sleep(800);
await ev(async () => {
  const A = window.__bs.A;
  A.analysisKind.value = 'tran';
  await A.runCurrentAnalysis();
});
await page.waitForFunction(() => !window.__bs.A.analysisBusy.value && !!window.__bs.A.analysisResult.value, { timeout: 60000 });
// the Analysis view on screen (Split)
await ev(() => [...document.querySelectorAll('.viewsw button')].find(b => b.textContent.trim() === 'Split')?.click());
await sleep(800);
const before = await ev(() => [...document.querySelectorAll('.wave-plot canvas')].map(c => `${c.width}x${c.height}`));
console.log('plot canvases', JSON.stringify(before));
const stop = 'button[title="Stop the running simulation"]';
const shots = process.env.BS_SCRATCH;
const runState = async shot => {
  await ev(() => { window.__bs.A.analysisBusy.value = true; });
  await sleep(800);
  if (shots) await page.screenshot({ path: `${shots}/zero-height-${shot}.png` });
  const during = await ev(s => !!document.querySelector(s), stop);
  await ev(() => { window.__bs.A.analysisBusy.value = false; });
  await sleep(800);
  return { during, after: await ev(s => !!document.querySelector(s), stop) };
};
const ctl = await runState('control');
check(ctl.during && !ctl.after, 'at its height the Analysis view follows the run state (control)', JSON.stringify(ctl));
// squeeze every plot to 0 height (what the notices above it did in a short pane)
await ev(() => { for (const el of document.querySelectorAll('.wave-plot')) { el.style.height = '0px'; el.style.minHeight = '0px'; el.style.flex = '0 0 0px'; el.style.overflow = 'hidden'; } });
await sleep(1000);
const errs0 = log.errors.length;
// the run state as a run sets it: Cancel shows while busy and goes after
const { during, after } = await runState('squeezed');
const zero = await ev(() => [...document.querySelectorAll('.wave-plot canvas')].map(c => `${c.width}x${c.height}`));
console.log('squeezed', JSON.stringify(zero));
check(during && !after, 'the Analysis view follows the run state with the plot at 0 height', `Cancel while busy ${during}, after ${after}`);
check(!log.errors.some(e => /drawImage/.test(e)), 'no drawImage error', log.errors.filter(e => /drawImage/.test(e)).slice(0, 1).join(''));
// back to its height: the plot draws again
await ev(() => { for (const el of document.querySelectorAll('.wave-plot')) el.removeAttribute('style'); });
await sleep(1000);
const again = await ev(() => [...document.querySelectorAll('.wave-plot canvas')].map(c => c.height));
check(again.length > 0 && again.every(h => h > 0), 'the plot draws again at its height', JSON.stringify(again));
if (log.errors.length > errs0 || log.errors.length) console.log('page errors:', log.errors.slice(0, 5).join(' | '));
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await browser.disconnect?.();
process.exit(fails ? 1 : 0);
