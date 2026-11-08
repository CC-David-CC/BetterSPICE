// QA: Tolerance analysis and named measurements in the built UI, through the whole interaction: open an RC filter, add a
// measurement with limits in the Measurements editor, run a Tolerance analysis of the AC sweep (50 runs) from the setup
// dialog, read the histogram, the yield and the sensitivity on screen, change the limits, and take screenshots.
//   cd ui && npm run build, then: node tools/qa/tolerance.mjs [--shots <dir>] [--n 50]
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, opt, root, serveDir } from './lib.mjs';

const shots = opt('--shots', 'D:/BetterSPICE-temp/agents/tolerance/shots');
fs.mkdirSync(shots, { recursive: true });
const N = opt('--n', '50');
const srv = await serveDir(path.join(root, 'ui', 'dist'));
const { browser, page, boot, takeErrors } = await launch({ width: 1600, height: 1000 });
const missing = [];
page.on('response', r => { if (r.status() === 404) missing.push(r.url()); });
await boot('', srv.url);
let failed = 0;
const check = (cond, msg) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) failed++; };
const shot = async n => { await page.screenshot({ path: path.join(shots, n + '.png') }); };

const rc = JSON.parse(fs.readFileSync(path.join(root, 'examples', 'filters', 'rc-low-pass.bsc'), 'utf8'));
await page.evaluate(d => window.__bs.openDocJson(d, 'rc-low-pass.bsc'), rc);
await sleep(300);
await page.evaluate(() => window.__bs.run('analysis.view'));
await sleep(300);

const click = async (sel, text) => page.evaluate((s, t) => {
  const el = [...document.querySelectorAll(s)].find(e => !t || e.textContent.trim().startsWith(t));
  if (!el) throw new Error(`no ${s} ${t ?? ''}`);
  el.click();
}, sel, text);
const setSelect = (sel, v) => page.evaluate((s, val) => { const e = document.querySelector(s); e.value = val; e.dispatchEvent(new Event('change', { bubbles: true })); }, sel, v);
const idle = async () => { for (let i = 0; i < 600; i++) { if (!(await page.evaluate(() => window.__bs.A?.analysisBusy.value))) return true; await sleep(100); } return false; };
const type = async (sel, text) => { await page.focus(sel); await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control'); await page.keyboard.press('Backspace'); await page.type(sel, text); };

// 1. the Inspector shows the tolerance of a part: the circuit's own parts, nothing set, so the default applies
await page.evaluate(() => window.__bs.select(['R1']));
await page.evaluate(() => window.__bs.run('view.schematic'));
await sleep(300);
const insp = await page.evaluate(() => document.body.innerText);
check(/Tolerance/.test(insp), 'the Inspector lists a Tolerance field for the resistor');

// 2. a normal AC run, then a measurement with limits through the editor
await page.evaluate(() => window.__bs.run('analysis.view'));
await click('main.analysis [role=tab]', 'AC sweep');
await click('main.analysis button', 'Run AC sweep');
await idle(); await sleep(300);
await click('.ms-h button', 'Add measurement');
await sleep(200);
await setSelect('.ms-ed select', 'bw3db');
await sleep(150);
const inputs = await page.$$('.ms-ed input.input');
check(inputs.length >= 4, `the editor shows ${inputs.length} fields`);
await page.evaluate(() => { const l = [...document.querySelectorAll('.ms-ed label')]; const set = (name, v) => { const i = l.find(x => x.textContent.startsWith(name))?.querySelector('input'); if (i) { i.focus(); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); } }; set('Signal', 'V out'); set('Lowest allowed', '1.5k'); set('Highest allowed', '1.7k'); });
await sleep(150);
await click('.ms-ed button', 'Add');
await sleep(300);
const tbl = await page.evaluate(() => document.querySelector('.ms-tab')?.innerText ?? '');
console.log(tbl.replace(/\s+/g, ' '));
check(/PASS/.test(tbl), 'the -3 dB frequency of V out is 1.59 kHz and passes 1.5k to 1.7k');
check(await page.evaluate(() => (window.__bsState.C.root.peek().measurements ?? []).length === 1), 'the measurement is saved in the circuit');
await shot('1-ac-measurement');

// 3. Tolerance: setup dialog, AC, 50 runs
await click('main.analysis [role=tab]', 'Tolerance');
await page.keyboard.press('F6');
await sleep(300);
await setSelect('#s-base', 'ac');
await type('#s-runs', N);
await sleep(150);
await shot('2-setup');
const run0 = Date.now();
await click('.setup .dlg-f button', 'Run tolerance');
check(await idle(), 'the tolerance run finishes');
await sleep(500);
console.log(`ran in ${Date.now() - run0} ms`);
const txt = await page.evaluate(() => document.querySelector('.tol')?.innerText ?? '');
console.log(txt.replace(/\s+/g, ' ').slice(0, 900));
check(/Monte Carlo/.test(txt) && new RegExp(`${N} runs`).test(txt), 'the summary says Monte Carlo and the number of runs');
check(await page.evaluate(() => !!document.querySelector('.tol-hist rect')), 'the histogram has bars');
check(await page.evaluate(() => !!document.querySelector('.tol-sens rect')), 'the sensitivity chart has bars');
const yld = await page.evaluate(() => document.querySelector('.tol-yield')?.textContent ?? '');
check(/Yield/.test(yld), `the yield shows on screen: "${yld}"`);
const stats = await page.evaluate(() => document.querySelector('.tol-stats')?.innerText ?? '');
check(/Mean/.test(stats) && /Sigma/.test(stats), 'mean and sigma show');
// the capacitor (10 %) matters more than the resistor (1 %)
const bars = await page.evaluate(() => [...document.querySelectorAll('.tol-sens text')].map(t => t.textContent));
console.log(bars.join(' | '));
check(bars.findIndex(t => t.startsWith('C1')) >= 0 && bars.findIndex(t => t.startsWith('C1')) < bars.findIndex(t => t.startsWith('R1')), 'C1 is listed before R1 in "which parts matter"');
check(await page.evaluate(() => { const c = document.querySelector('canvas.tol-cloud'); return !!c && c.width > 100; }), 'the cloud canvas is drawn');
await shot('3-tolerance-ac');

// 4. limits typed after the run change the yield
await type('input[aria-label="Lowest allowed value"]', '1.58k');
await type('input[aria-label="Highest allowed value"]', '1.60k');
await sleep(300);
const y2 = await page.evaluate(() => document.querySelector('.tol-lim .res')?.textContent ?? '');
console.log(y2);
check(/Yield \d/.test(y2), 'a typed limit gives a yield');
await shot('4-tolerance-limits');

// 5. worst case, transient, then CSV
await click('main.analysis [role=tab]', 'Tolerance');
await page.keyboard.press('F6');
await sleep(250);
await setSelect('#s-base', 'tran');
await setSelect('#s-mode', 'worst');
await sleep(100);
await click('.setup .dlg-f button', 'Run tolerance');
check(await idle(), 'the worst case run finishes');
await sleep(500);
const wc = await page.evaluate(() => document.querySelector('.tol')?.innerText ?? '');
console.log(wc.replace(/\s+/g, ' ').slice(0, 500));
check(/Worst case/.test(wc) && /4 runs/.test(wc), 'worst case of the two-resistor-and-capacitor circuit runs the corners');
await shot('5-worst-case');

// (the manual PDF is not part of the built UI folder: the Help menu probes for it)
const errs = takeErrors().filter(e => !/Failed to load resource.*404/.test(e));
check(!missing.some(u => !/BetterSPICE-User-Manual\.pdf/.test(u)), `no missing files${missing.length ? ': ' + missing.join(' ') : ''}`);
check(errs.length === 0, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
await browser.close();
srv.close();
console.log(failed ? `${failed} FAILED` : 'ALL OK');
process.exit(failed ? 1 : 0);
