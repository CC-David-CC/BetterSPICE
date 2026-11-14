// Calculators in the real exe (0.7.0): Ctrl+Shift+C opens the picker, a search and Enter open a calculator, its button
// places the circuit as one undo step and runs the analysis with the calculator's limits (all PASS), the divider's live
// view reads the calculated output, the transient check of the time constant passes, and right-click a part > Calculate
// opens the picker with that part's suggestions first.
//   python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> -- node tools/qa/calculators-exe.mjs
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
const hotkey = async () => { await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyC'); await page.keyboard.up('Shift'); await page.keyboard.up('Control'); };
const clickAction = t => ev(t => { const b = [...document.querySelectorAll('.calc-actions button')].find(b => b.textContent.startsWith(t)); b?.click(); return !!b; }, t);
const measRows = () => ev(() => [...document.querySelectorAll('tr, .ms-row, [class*="ms-"]')].map(r => r.textContent).filter(t => /PASS|FAIL/.test(t)).join(' | '));
const allPass = () => waitFor(() => /all pass/i.test(document.body.innerText) || null, 60000);

// 1. Ctrl+Shift+C on the canvas opens the picker; typing and Enter open the calculator
await blank(); await sleep(400);
const cv = await ev(() => { const r = window.__bsEditor.canvas.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
await page.mouse.click(cv[0], cv[1]);
await hotkey();
check(!!await waitFor(() => !!document.querySelector('.calc-pbox')), 'Ctrl+Shift+C opens the calculator picker');
await page.screenshot({ path: 'target/qa/calc-exe-picker.png' });
await page.keyboard.type('low pass'); await sleep(300);
await page.keyboard.press('Enter');
check(await waitFor(() => document.querySelector('.calc-view h2')?.textContent === 'Low pass / high pass filter'), 'search and Enter open the filter calculator');
await page.screenshot({ path: 'target/qa/calc-exe-filter.png' });

// 2. Place and run AC analysis: one undo step, the analysis runs, the -3 dB point passes against the calculator
check(await clickAction('Place and run AC analysis'), 'the filter offers Place and run AC analysis');
check(!!await allPass(), 'the AC analysis of the placed filter: all measurements PASS', await measRows());
const parts = await ev(() => window.__bsState.C.doc.peek().parts.map(p => p.id).sort().join(','));
check(parts === 'C1,GND1,R1,V1', 'the filter placed V1, R1, C1 and a ground', parts);
await page.screenshot({ path: 'target/qa/calc-exe-filter-ac.png' });
await ev(() => window.__bsState.C.undo());
await sleep(300);
check(await ev(() => window.__bsState.C.doc.peek().parts.length === 0 && !(window.__bsState.C.root.peek().measurements ?? []).length), 'one Undo takes the circuit and its measurements away');

// 3. the divider in the live view reads the calculated output
await blank(); await sleep(300);
await ev(() => window.__bs.run('calc.divider')); await waitFor(() => !!document.querySelector('.calc-view'));
await clickAction('Place and run live');
const vout = await waitFor(() => { const d = window.__bsState.C.doc.peek(), l = d.labels.find(x => x.name === 'OUT'); const v = l ? window.__bsState.S.pointV(l.at) : NaN; return isFinite(v) && v > 0.1 ? v : null; }, 15000);
check(vout !== null && Math.abs(vout - 3.2971) < 0.002, 'the divider reads 3.297 V on OUT in the live view', String(vout));
await page.screenshot({ path: 'target/qa/calc-exe-divider-live.png' });

// 4. the time constant's transient check passes
await blank(); await sleep(300);
await ev(() => window.__bs.run('calc.tau')); await waitFor(() => !!document.querySelector('.calc-view'));
await clickAction('Place and run transient');
check(!!await allPass(), 'the transient of the time constant: rise and settling PASS', await measRows());
await page.screenshot({ path: 'target/qa/calc-exe-tau.png' });

// 5. right-click a part > Calculate opens the picker with its suggestions
await ev(() => { window.__bsState.S.pause(); window.__bs.select(['R1', 'C1']); });
const at = await ev(() => { const p = window.__bsState.C.doc.peek().parts.find(q => q.id === 'R1'); const e = window.__bsEditor, r = e.canvas.getBoundingClientRect(); const m = [(p.pins[0][0] + p.pins[1][0]) / 2, (p.pins[0][1] + p.pins[1][1]) / 2]; return [r.left + e.ox + m[0] * 20 * e.scale, r.top + e.oy + m[1] * 20 * e.scale]; });
await page.mouse.click(at[0], at[1], { button: 'right' });
await sleep(400);
const item = await ev(() => { const b = [...document.querySelectorAll('.bs-menu button')].find(b => /Calculate/.test(b.textContent)); b?.click(); return !!b; });
check(item, 'the part menu offers Calculate');
check(!!await waitFor(() => !!document.querySelector('.calc-pbox')), 'Calculate opens the picker');
const sug = await ev(() => [...document.querySelectorAll('.calc-plist .pg')].map(x => x.textContent));
check(sug[0] === 'From your selection', 'the picker starts with suggestions for the selection', JSON.stringify(sug));
await page.screenshot({ path: 'target/qa/calc-exe-calculate.png' });
await page.keyboard.press('Escape');

console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
