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

// 6. keep as reference: a transient, keep it, change C1, run again, the old traces come back dashed
await click('main.analysis [role=tab]', 'Transient');
await click('main.analysis button', 'Run transient');
check(await idle(), 'the transient runs');
await sleep(400);
await click('main.analysis button', 'Keep as reference');
await sleep(200);
check(await page.evaluate(() => !!window.__bs.A.reference.value), 'the result is kept as the reference');
await page.evaluate(() => window.__bsState.C.applyOps({ op: 'set', id: 'C1', key: 'c', value: 3.3e-7 }, 'user', { summary: 'C1' }));
await click('main.analysis button', 'Run transient');
check(await idle(), 'the second transient runs');
await sleep(500);
const names = await page.evaluate(() => (window.__bs.A.analysisResult.value?.waves.series ?? []).map(x => x.name));
const legend = await page.evaluate(() => [...document.querySelectorAll('main.analysis .tr-chip, main.analysis .wave-legend .lg, main.analysis .an-legend *')].map(e => e.textContent).join('|'));
console.log('series', names.join(','), '| legend has ref:', /ref/.test(legend));
check(/ref/.test(await page.evaluate(() => document.querySelector('main.analysis').innerText)), 'the reference traces are listed on the plot');
check(await page.evaluate(() => !!document.querySelector('main.analysis button.on')), 'a Clear reference button shows');
await page.mouse.move(700, 450); await sleep(300);
const tip = await page.evaluate(() => document.querySelector('.wave-tip')?.innerText ?? '');
console.log('tip', tip.replace(/\s+/g, ' '));
check(/Δ/.test(tip), 'the readout shows the difference to the reference');
await shot('6-reference');
await click('main.analysis button', 'Clear reference');
await sleep(200);
check(await page.evaluate(() => !window.__bs.A.reference.value), 'Clear reference removes it');

// 7. a parameter step shows the measurement for every value
await page.evaluate(() => window.__bsState.C.applyOps({ op: 'doc', key: 'measurements', value: [{ name: 'Vout max', kind: 'max', signal: 'V out', min: 0.5, max: 1.2 }] }, 'user', { summary: 'm' }));
await click('main.analysis [role=tab]', 'Parameter step');
await page.evaluate(() => { const A = window.__bs.A; });
await page.keyboard.press('F6');
await sleep(250);
await type('#s-param', 'R1.r');
await type('#s-values', '100, 1k, 10k');
await sleep(100);
await click('.setup .dlg-f button', 'Run parameter step');
check(await idle(), 'the parameter step runs');
await sleep(600);
const stepTbl = await page.evaluate(() => document.querySelector('.ms-tab')?.innerText ?? '');
console.log(stepTbl.replace(/\s+/g, ' '));
check((stepTbl.match(/PASS|FAIL/g) ?? []).length === 3, 'the measurement has a verdict for each of the 3 values');
await shot('7-step-measurements');

// 8. old files: open 20 examples, none gains a tolerance or measurements key, and they load without errors
const dir = path.join(root, 'examples');
const files = fs.readdirSync(dir).filter(d => fs.statSync(path.join(dir, d)).isDirectory() && !d.startsWith('_')).flatMap(d => fs.readdirSync(path.join(dir, d)).filter(f => f.endsWith('.bsc')).slice(0, 1).map(f => path.join(dir, d, f))).slice(0, 20);
let same = 0;
for (const f of files) {
  const orig = JSON.parse(fs.readFileSync(f, 'utf8'));
  await page.evaluate(d => window.__bs.openDocJson(d, 'x.bsc'), orig);
  await sleep(150);
  const out = await page.evaluate(() => JSON.parse(window.__bsState.C.serialize()));
  const strip = d => d.parts.map(q => JSON.stringify(q.p ?? {})).join('|');
  const keys = JSON.stringify(out).match(/"tol(Dist)?"|"measurements"/g);
  const same1 = !keys && out.parts.length === orig.parts.length && out.parts.every((q, i) => JSON.stringify(q.p ?? {}) === JSON.stringify(orig.parts[i].p ?? {}));
  if (same1) same++; else console.log('changed', path.basename(f), keys);
}
check(same === files.length, `${same} of ${files.length} examples load and save with every part parameter unchanged and no tolerance key`);

// 9. the agent API in app mode: simulate, measure with limits, get_measurements named, tolerance (same seed, same result)
await page.evaluate(d => window.__bs.openDocJson(d, 'rc-low-pass.bsc'), rc);
await sleep(300);
const agent = (m, p) => page.evaluate((m, p) => window.__bs.agent(m, p).then(r => ({ ok: r?.result ?? r, error: r?.error })).catch(e => ({ err: String(e?.message ?? e) })), m, p);
const sim = await agent('simulate', { analysis: 'tran', stop: '20m', maxStep: '5u' });
check(!!sim.ok, 'agent simulate ' + (sim.err ?? ''));
const ms = await agent('measure', { measurements: [{ name: 'final of OUT', kind: 'final', signal: 'V(OUT)', min: -2, max: 2 }, { name: 'ripple of OUT', kind: 'ripple', signal: 'V(OUT)', from: 0.01, max: 1e-9 }, { name: 'nothing', kind: 'max', signal: 'V(NOPE)' }] });
console.log('measure ->', JSON.stringify(ms).slice(0, 600));
check(ms.ok?.results?.[0]?.pass === true && ms.ok?.results?.[1]?.pass === false && ms.ok?.results?.[2]?.value === null && ms.ok?.allPass === false, 'measure gives PASS, FAIL and a missing signal with a reason');
await agent('measure', { measurements: [{ name: 'final of OUT', kind: 'final', signal: 'V(OUT)', min: -2, max: 2 }], save: true });
const gm = await agent('get_measurements', {});
check(Array.isArray(gm.ok?.named) && gm.ok.named[0]?.pass === true && gm.ok.allPass === true, 'get_measurements returns the saved ones as named with PASS');
const t1 = await agent('tolerance', { analysis: 'ac', source: 'V1', fStart: 10, fStop: 1e6, ptsPerDec: 20, runs: 20, seed: 5, measurements: [{ name: 'fc', kind: 'bw3db', signal: 'V out', min: 1500, max: 1700 }] });
const t2 = await agent('tolerance', { analysis: 'ac', source: 'V1', fStart: 10, fStop: 1e6, ptsPerDec: 20, runs: 20, seed: 5, measurements: [{ name: 'fc', kind: 'bw3db', signal: 'V out', min: 1500, max: 1700 }] });
console.log('tolerance ->', JSON.stringify(t1).slice(0, 600));
check(t1.ok?.runs === 20 && t1.ok?.measurements?.[0]?.name === 'fc' && t1.ok?.tolMode === 'mc', 'agent tolerance runs 20 Monte Carlo runs');
check(t1.ok && t2.ok && t1.ok.measurements[0].mean === t2.ok.measurements[0].mean && t1.ok.measurements[0].sigma === t2.ok.measurements[0].sigma, 'the same seed gives the same result twice');
const t3 = await agent('tolerance', { analysis: 'ac', source: 'V1', mode: 'worst', measurements: [{ name: 'fc', kind: 'bw3db', signal: 'V out' }] });
check(t3.ok?.runs === 4 && Math.abs(t3.ok.measurements[0].max / (1591.5494 / (0.99 * 0.9)) - 1) < 0.01, 'agent worst case: 4 corners, the maximum is 1/(2 pi R C) at R and C both low');
const bad = await agent('tolerance', { analysis: 'ac', runs: 0 });
const badMsg = bad.err ?? bad.error?.message ?? bad.ok?.error?.message ?? JSON.stringify(bad).slice(0, 200);
check(/runs must be between/.test(badMsg), 'a bad request is refused: ' + badMsg.slice(0, 80));

// (the manual PDF is not part of the built UI folder: the Help menu probes for it)
const errs = takeErrors().filter(e => !/Failed to load resource.*404/.test(e));
check(!missing.some(u => !/BetterSPICE-User-Manual\.pdf/.test(u)), `no missing files${missing.length ? ': ' + missing.join(' ') : ''}`);
check(errs.length === 0, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
await browser.close();
srv.close();
console.log(failed ? `${failed} FAILED` : 'ALL OK');
process.exit(failed ? 1 : 0);
