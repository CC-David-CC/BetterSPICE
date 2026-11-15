// The voltage divider calculator in the real exe, every mode: Solve for Vout, R1, R2 and Vs (SOLVE chip, values typed as
// 4k7 and 3V3), with a load, an impossible input (the message), Pick from a series, and the place button in each.
// Screenshots go to target/qa/calc-divider-*.png.
//   python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> [--identifier ID --port N] -- node tools/qa/calc-divider-exe.mjs
import { mkdirSync } from 'node:fs';
import { connect, sleep } from './real-exe-lib.mjs';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
mkdirSync('target/qa', { recursive: true });
const { page, ev } = await connect();
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 });
await sleep(1500);
const blank = () => ev(() => { const { C } = window.__bsState; C.openDoc({ bsc: 1, name: 'calc', sim: {}, parts: [], wires: [], labels: [], probes: [] }); });
const waitFor = async (fn, ms = 8000, ...a) => { const t0 = Date.now(); let v; while (Date.now() - t0 < ms) { v = await ev(fn, ...a); if (v) return v; await sleep(100); } return v; };
const shot = n => page.screenshot({ path: `target/qa/calc-divider-${n}.png` });
const click = t => ev(t => { const b = [...document.querySelectorAll('.calc-view button')].find(b => b.textContent.trim() === t || b.getAttribute('aria-label') === t); b?.click(); return !!b; }, t);
const type = async (key, text) => { await page.click(`#calc-f-divider-${key}`); await page.keyboard.type(text); await page.keyboard.press('Enter'); await sleep(250); };
const solveChip = key => ev(key => { const f = document.querySelector(`#calc-f-divider-${key}`)?.closest('.calc-field'); const b = f?.querySelector('.calc-solve'); b?.click(); return !!b; }, key);
const field = key => ev(key => document.querySelector(`#calc-f-divider-${key}`)?.value ?? null, key);
const tiles = () => ev(() => Object.fromEntries([...document.querySelectorAll('.calc-res > div')].filter(d => d.querySelector('.k')).map(d => [d.querySelector('.k').textContent.trim(), d.querySelector('.v').textContent.replace(/[⁠  \s]+/g, ' ').trim()])));
const warn = () => ev(() => [...document.querySelectorAll('.calc-warn')].map(w => w.textContent).join(' | '));
const solved = () => ev(() => document.querySelector('.calc-field.solved .calc-lbl')?.textContent.trim() ?? null);

await blank(); await sleep(300);
// sessionStorage keeps a state from an earlier run: start from the defaults
await ev(() => { try { sessionStorage.removeItem('bs.calc.session'); } catch { /* none */ } });
await ev(() => window.__bs.run('calc.divider')); await waitFor(() => !!document.querySelector('.calc-view'));
await click('Reset to the defaults'); await sleep(300);

// 1. Solve for Vout, the default: 5 V over 4.7k and 9.1k
check(await solved() === 'OUTPUT VOLTAGE (VOUT)' || /output voltage/i.test(await solved() ?? ''), 'Vout is the solved field when the calculator opens', await solved());
let t = await tiles();
check(/3\.2971 V/.test(t['Output (Vout)'] ?? ''), 'Vout = 3.297 V for 5 V over 4k7 and 9k1', JSON.stringify(t));
check(Object.keys(t).some(k => /Power in R1/.test(k)) && Object.keys(t).some(k => /Output resistance/.test(k)) && Object.keys(t).some(k => /Divider current/.test(k)), 'the result tiles show the current, the power in each resistor and the output resistance');
await shot('1-solve-vout');

// 2. Solve R1 from Vs 5 V, R2 10k and Vout 3.3 V, typed as 3V3 and 10k
await solveChip('r1'); await type('vs', '5'); await type('r2', '10k'); await type('vo', '3V3'); await sleep(300);
check(await field('vo') === '3.3', 'typing 3V3 gives 3.3 V', await field('vo'));
check(await field('r2') === '10' && true, 'typing 10k gives 10 kΩ', await field('r2'));
t = await tiles();
check(/R1/.test(Object.keys(t)[0]) && /5\.15\d* kΩ/.test(t[Object.keys(t)[0]]), 'R1 worked out: 5.15 kΩ', JSON.stringify(t));
check(/E24/.test(await ev(() => document.querySelector('.calc-out')?.innerText ?? '')), 'the nearest standard values are named');
await shot('2-solve-r1');

// 3. Solve R2 from R1 4.7k typed as 4k7
await solveChip('r2'); await type('r1', '4k7'); await sleep(300);
t = await tiles();
check(/R2/.test(Object.keys(t)[0]) && /9\.12\d* kΩ/.test(t[Object.keys(t)[0]]), 'R2 worked out: 9.12 kΩ', JSON.stringify(t));
await shot('3-solve-r2');

// 4. Solve Vs: R1 4.7k, R2 9.1k, Vout 3.3 V
await solveChip('vs'); await type('r2', '9k1'); await type('vo', '3.3'); await sleep(300);
t = await tiles();
check(/Input/.test(Object.keys(t)[0]) && /5\.00\d* V/.test(t[Object.keys(t)[0]]), 'Vs worked out: 5.004 V', JSON.stringify(t));
await shot('4-solve-vs');

// 5. back to Vout with a load: 12 V, 10k, 10k and 10k load = 4 V
await solveChip('vo'); await type('vs', '12'); await type('r1', '10k'); await type('r2', '10k');
await click('Resistor'); await sleep(300); await type('rl', '10k'); await sleep(300);
t = await tiles();
check(/^4(\.0+)? V$/.test(t['Output (Vout)'] ?? ''), 'a 10k load on 10k over 10k gives 4 V', JSON.stringify(t));
check(Object.keys(t).some(k => /load/i.test(k)), 'the load adds its own power and the unloaded output');
await shot('5-solve-load');
// the place button in solve mode with a load reads the calculated output in the live view
await click('Place and run live');
const vo = await waitFor(() => { const d = window.__bsState.C.doc.peek(), l = d.labels.find(x => x.name === 'OUT'); const v = l ? window.__bsState.S.pointV(l.at) : NaN; return isFinite(v) && v > 0.1 ? v : null; }, 20000);
check(vo !== null && Math.abs(vo - 4) < 0.01, 'the placed divider with the load reads 4 V on OUT in the live view', String(vo));
await shot('5b-placed-live');

// 6. an impossible input: R2 for 11 V out of 5 V
await ev(() => window.__bs.run('calc.divider')); await waitFor(() => !!document.querySelector('.calc-view'));
await click('None'); await solveChip('r2'); await type('vs', '5'); await type('r1', '4k7'); await type('vo', '11'); await sleep(300);
const w = await warn();
check(/above Vs/.test(w) && !Object.keys(await tiles()).length, 'Vout above Vs gives a message and no results', w);
await shot('6-error');
await type('vo', '-3'); await sleep(200);
check(/cannot be negative/.test(await warn()), 'a negative value gives a message', await warn());

// 7. Pick from a series is kept
await click('Pick from a series'); await sleep(400);
t = await tiles();
check(/4\.7 kΩ/.test(t['R1 (top)'] ?? '') || Object.keys(t).includes('R1 (top)'), 'Pick from a series lists R1 and R2 pairs', JSON.stringify(t));
await shot('7-pick');
check(await click('Place and check the operating point'), 'the place buttons are offered in Pick mode');
await sleep(500);

console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
