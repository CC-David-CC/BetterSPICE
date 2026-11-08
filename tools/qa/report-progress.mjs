// File > Generate report in the desktop app shows the report being made: a panel with the step, a bar, the time and
// Cancel, then "Report ready" while the Save dialog is open. Before 0.3.1 the dialog closed and nothing showed for the
// 26 s to minutes the builder needed when it ran the analyses, so it looked like Generate did nothing.
// The desktop commands (report, report_progress, report_cancel, save_file) are stood in for here; the real ones are
// tested in src-tauri/src/tests.rs (report_progress_follows_the_build_and_cancel_stops_it).
// Run: node tools/qa/report-progress.mjs [--app ui/dist] [--shots DIR]
import fs from 'node:fs';
import path from 'node:path';
import { opt, root, launch, serveDir, sleep } from './lib.mjs';

const app = await serveDir(path.resolve(opt('--app', path.join(root, 'ui', 'dist'))));
const shots = opt('--shots', '');
if (shots) fs.mkdirSync(shots, { recursive: true });
const shot = async n => { if (shots) await page.screenshot({ path: path.join(shots, n + '.png') }); };
const { browser, page, boot } = await launch({ width: 1400, height: 900 });
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); };
await boot('', app.url);
await page.evaluate(d => window.__bsState.C.openDoc(d, 'buck.bsc'), fs.readFileSync(path.join(root, 'examples', 'switching-converters/buck-12v-to-5v.bsc'), 'utf8'));
await sleep(800);

// the desktop app's commands: a build of four steps, the third with 50 runs, about 3 s in all
await page.evaluate(() => {
  const st = { busy: false, stage: '', step: 0, steps: 0, runsDone: 0, runs: 0, fraction: 0, cancelling: false };
  const plan = ['Operating point', 'Transient', 'Tolerance analysis', 'Writing the report'];
  window.__mock = { st, saved: [], saveDelay: 1500 };
  window.__TAURI_INTERNALS__ = {
    transformCallback: () => 0,
    invoke: async (cmd, args) => {
      if (cmd === 'report') {
        Object.assign(st, { busy: true, cancelling: false, steps: plan.length });
        try {
          for (let i = 0; i < plan.length; i++) {
            Object.assign(st, { step: i + 1, stage: plan[i], runsDone: 0, runs: i === 2 ? 50 : 0, fraction: i / plan.length });
            const n = i === 2 ? 50 : 1;
            for (let k = 0; k < n; k++) {
              if (st.cancelling) throw 'The report was cancelled.';
              await new Promise(r => setTimeout(r, i === 2 ? 40 : 300));
              if (i === 2) { st.runsDone = k + 1; st.fraction = (i + (k + 1) / n) / plan.length; }
            }
          }
          return '<!doctype html><html><body>report</body></html>';
        } finally { st.busy = false; }
      }
      if (cmd === 'report_progress') return { ...st };
      if (cmd === 'report_cancel') { if (!st.busy) return false; st.cancelling = true; return true; }
      if (cmd === 'save_file') { await new Promise(r => setTimeout(r, window.__mock.saveDelay)); window.__mock.saved.push(args.suggestedName); return 'D:/reports/' + args.suggestedName; }
      return null;
    },
  };
});
const panel = () => page.evaluate(() => document.querySelector('[data-testid="report-progress"]')?.innerText ?? null);
const toast = () => page.evaluate(() => document.getElementById('toast')?.textContent ?? '');
const openAndGenerate = async () => {
  await page.evaluate(() => window.__bs.run('file.report'));
  await page.waitForSelector('.dlg.report');
  check('the desktop dialog offers all ten sections', (await page.$$eval('.report-sec input', els => els.filter(e => !e.disabled).length)) === 10);
  await page.click('.dlg-f .pri');
};

// 1. Generate: the panel follows the steps, then says the Save dialog is open, then goes
await openAndGenerate();
await sleep(150);
let t = await panel();
check('the panel shows at once', !!t && /Generating report/.test(t), JSON.stringify(t));
await sleep(500);
t = await panel();
check('it names the step and its number', !!t && /Step [12] of 4: (Operating point|Transient)/.test(t), JSON.stringify(t));
await shot('report-progress-step');
let sawRuns = '';
for (let i = 0; i < 40 && !sawRuns; i++) { const x = await panel(); if (x && /run \d+ of 50/.test(x)) sawRuns = x; await sleep(50); }
check('the tolerance step counts its runs', !!sawRuns, JSON.stringify(sawRuns));
await shot('report-progress-runs');
const w = await page.evaluate(() => parseFloat(document.querySelector('.rep-prog-bar i')?.style.width ?? '0'));
check('the bar has moved', w > 40, `${w}%`);
let ready = '';
for (let i = 0; i < 60 && !ready; i++) { const x = await panel(); if (x && /Report ready/.test(x)) ready = x; await sleep(50); }
check('while the Save dialog is open the panel says so', /Choose where to save it/.test(ready), JSON.stringify(ready));
check('no Cancel while saving', !(await page.evaluate(() => [...document.querySelectorAll('[data-testid="report-progress"] button')].some(b => b.textContent === 'Cancel'))));
await shot('report-progress-ready');
await sleep(1800);
check('after saving the panel goes', (await panel()) === null);
check('the toast names where it went', /Report saved: D:\/reports\/.*report\.html/.test(await toast()), await toast());
check('the save dialog was asked once', (await page.evaluate(() => window.__mock.saved.length)) === 1);

// 2. a second Generate while one runs is refused with a reason, not run twice
await openAndGenerate();
await sleep(200);
await page.evaluate(() => window.__bs.run('file.reportAll'));
await sleep(150);
check('a second report while one runs says so', /already being made/.test(await toast()), await toast());

// 3. Cancel
await page.evaluate(() => [...document.querySelectorAll('[data-testid="report-progress"] button')].find(b => b.textContent === 'Cancel')?.click());
await sleep(60);
t = await panel();
check('Cancel says it stops after the current step', !!t && /Cancelling the report/.test(t) && /after the current step/.test(t), JSON.stringify(t));
await shot('report-progress-cancelling');
for (let i = 0; i < 40 && (await panel()); i++) await sleep(100);
check('the panel goes after Cancel', (await panel()) === null);
check('the toast says it was cancelled, not failed', /Report cancelled/.test(await toast()), await toast());
check('nothing was saved', (await page.evaluate(() => window.__mock.saved.length)) === 1);

// 4. a failure is said, and the panel goes
await page.evaluate(() => { const inv = window.__TAURI_INTERNALS__.invoke; window.__TAURI_INTERNALS__.invoke = async (c, a) => { if (c === 'report') throw 'The FFT probe `x` is not in the circuit; probes: out.'; return inv(c, a); }; });
await openAndGenerate();
await sleep(400);
check('a failed report says why', /Report failed: The FFT probe/.test(await toast()), await toast());
check('and the panel goes', (await panel()) === null);

await browser.close();
app.close();
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
