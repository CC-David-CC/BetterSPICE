// LO1: the crash-restart prompt in the real desktop app. The harness ends every run with a job kill (tools/qa/real-exe.py),
// which is what a crash or a killed process does to the app; a phase that ends with close_now closes the window the normal
// way first. Run the four phases one after the other with the same scratch folder (its browser storage and settings folder
// are what the next start finds):
//
//   rm -rf D:/BetterSPICE-temp/agents/lo1/crash-scratch
//   for p in 1 2 3 4; do python tools/qa/real-exe.py --exe <harness>.exe --scratch D:/BetterSPICE-temp/agents/lo1/crash-scratch \
//       --identifier <harness identifier> --port <debug port> -- node tools/qa/lo1-crash-prompt-exe.mjs --phase $p; done
//
//   phase 1  an unsaved edit (R1 = 4321 in a circuit never saved), then the process is killed mid-edit
//   phase 2  the start asks (the prompt names the circuit); Reopen brings the edit back, marked unsaved. Then a second edit
//            (R1 = 5432) and the window is closed the normal way (close_now: no prompt, the unsaved copy stays)
//   phase 3  after the normal close: no question, the session reopens the unsaved edit as before. Then killed again
//   phase 4  the start asks again; Start fresh opens one blank sheet; File > Recover unsaved circuits brings R1 = 5432 back
// Screenshots: <scratch>/crash-phase-<n>*.png. Prints PASS / FAIL lines, ends with ALL PASS or "n FAILED" (exit code 1).
import path from 'node:path';
import { connect, sleep, SCRATCH } from './real-exe-lib.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };
const phase = Number(arg('--phase', '0'));
if (!SCRATCH || !(phase >= 1 && phase <= 4)) { console.log('usage: python tools/qa/real-exe.py --exe <exe> --scratch <dir> -- node tools/qa/lo1-crash-prompt-exe.mjs --phase 1|2|3|4'); process.exit(2); }
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const shot = (page, name) => page.screenshot({ path: path.join(SCRATCH, `crash-phase-${phase}${name ? '-' + name : ''}.png`) }).catch(() => {});

const { browser, page, ev } = await connect();
const prompt = () => ev(() => { const d = document.querySelector('[data-testid="crash-prompt"]'); return d ? d.innerText : null; });
/** The prompt within `ms` of the real start (null: none came). */
async function waitPrompt(ms) { for (let t = 0; t < ms; t += 250) { const p = await prompt(); if (p) return p; await sleep(250); } return null; }
/** Answer as a user does: a click on the button, again while the start's splash screen still lies over the dialog. */
async function answer(sel) { for (let i = 0; i < 8 && await prompt() !== null; i++) { await page.click(sel).catch(() => {}); await sleep(700); } }
const tabTitles = () => ev(() => [...document.querySelectorAll('.doc-tabs [role="tab"], .doctabs [role="tab"], [data-doc-tab]')].map(e => e.textContent.trim()));
// the test hooks (window.__bsState) exist only with ?e2e=1; session=1 keeps the start-up restore on (as a real start)
async function hooks() {
  await page.goto(page.url().split('?')[0] + '?e2e=1&session=1', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bsState?.C && document.body.innerText.length > 200, { timeout: 90000 });
  let last = '', same = 0;
  for (let i = 0; i < 40 && same < 6; i++) { await sleep(500); const s = JSON.stringify(await ev(() => window.__bsState.C.docs.peek().map(t => t.title))); same = s === last ? same + 1 : 0; last = s; }
}
const state = () => ev(() => window.__bsState.C.sessionDocs().map(d => {
  let r = null; try { r = (JSON.parse(d.text).parts ?? []).find(p => p.id === 'R1')?.p?.r ?? null; } catch { /* a file on disk */ }
  return { title: d.title, dirty: d.dirty, r };
}));
const circuit = r => JSON.stringify({ bsc: 1, name: 'crash test', parts: [
  { id: 'V1', type: 'vdc', pins: [[10, 10], [10, 14]], p: { v: 5 } }, { id: 'R1', type: 'res', pins: [[10, 10], [16, 10]], p: { r } }, { id: 'G1', type: 'gnd', pins: [[10, 14]] }],
  wires: [[16, 10, 16, 14], [16, 14, 10, 14]], labels: [], probes: [] });
// a hard kill loses browser storage WebView2 has not written to disk yet: give it the time a user's work would have had
const settle = () => sleep(75000);

await page.waitForFunction(() => document.body.innerText.length > 200, { timeout: 90000 });
if (phase === 1) {
  await sleep(3000);
  check(await prompt() === null, 'first start: no question');
  await hooks();
  await ev(text => { const C = window.__bsState.C; C.openTab(text, null); C.applyOps([{ op: 'set', id: 'R1', key: 'r', value: 4321 }], 'user'); }, circuit(1000));
  await sleep(3000);
  const s = await state();
  check(s.some(d => d.dirty && d.r === 4321), 'an unsaved edit (R1 = 4321)', JSON.stringify(s));
  await shot(page);
  await settle(); // then the harness kills the process: a run that never closed
} else if (phase === 2) {
  const p = await waitPrompt(20000);
  check(!!p, 'after the kill the start asks', JSON.stringify((p ?? '').slice(0, 400)));
  check(/did not close properly/.test(p ?? '') && /crash.test/i.test(p ?? ''), 'the question names what happened and the circuit');
  check(/Reopen/.test(p ?? '') && /Start fresh/.test(p ?? '') && /7 days/.test(p ?? ''), 'Reopen and Start fresh, and how long the copies are kept');
  await shot(page, 'prompt');
  await answer('[data-testid="crash-reopen"]');
  await sleep(3000);
  check(await prompt() === null, 'the question closes');
  await shot(page, 'reopened');
  await hooks(); // the reopened circuits are in the session and the autosave copy now: the hooks page restores them
  const s = await state();
  check(s.some(d => d.dirty && d.r === 4321), 'Reopen brought the edit back, marked unsaved', JSON.stringify(s));
  await ev(() => { const C = window.__bsState.C; const t = C.sessionDocs().find(d => d.dirty); C.switchTab(t.id); C.applyOps([{ op: 'set', id: 'R1', key: 'r', value: 5432 }], 'user'); });
  await sleep(3000);
  check((await state()).some(d => d.dirty && d.r === 5432), 'a second edit (R1 = 5432)');
  await settle();
  // the window's own normal close after its unsaved work was taken care of (the path Save takes); the copy stays
  await ev(() => window.__TAURI_INTERNALS__.invoke('close_now')).catch(() => { /* the page goes away while it answers */ });
  await sleep(4000);
} else if (phase === 3) {
  await sleep(8000);
  check(await prompt() === null, 'after a normal close the start asks nothing');
  await shot(page);
  await hooks();
  const s = await state();
  check(s.some(d => d.dirty && d.r === 5432), 'and the session reopens the unsaved edit as before', JSON.stringify(s));
  await settle(); // killed again
} else {
  const p = await waitPrompt(20000);
  check(!!p, 'after the second kill the start asks again');
  await answer('[data-testid="crash-fresh"]');
  await sleep(3000);
  const toast = await ev(() => [...document.querySelectorAll('.toast')].map(e => e.textContent).join(' | '));
  check(/Started fresh/.test(toast) && /7 days/.test(toast) && /Recover unsaved circuits/.test(toast), 'Start fresh says where the copies are', JSON.stringify(toast.slice(0, 300)));
  await shot(page, 'fresh');
  // no hooks needed: File > Recover unsaved circuits through the command registry (window.__bs, on every page)
  const before = await ev(() => document.querySelectorAll('.toast').length);
  await ev(() => window.__bs.run('file.recoverKept'));
  await sleep(2500);
  const t2 = await ev(() => [...document.querySelectorAll('.toast')].map(e => e.textContent).join(' | '));
  check(/Reopened 1 unsaved circuit/.test(t2), 'File > Recover unsaved circuits reopens it', JSON.stringify(t2.slice(0, 300)) + ` (${before} toasts before)`);
  await shot(page, 'recovered');
  await hooks();
  const s = await state();
  check(s.some(d => d.dirty && d.r === 5432), 'the kept edit is back (R1 = 5432), marked unsaved', JSON.stringify(s));
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await browser.disconnect?.();
process.exit(fails ? 1 : 0);
