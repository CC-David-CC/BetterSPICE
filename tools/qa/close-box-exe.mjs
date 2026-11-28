// V5 (1.0.0): the native Save / Don't save / Cancel box that closing the window with unsaved work brings up, on the real
// desktop exe. The box is the system's own (tauri-plugin-dialog). A harness exe (tools/qa/harness-build.sh, cargo feature
// test-dialogs) lets a queue file press its buttons: BSPICE_TEST_MESSAGE_FILE (one button label per line), and the Save As
// dialog that Save opens for a never-saved circuit takes its path from BSPICE_TEST_DIALOG_FILE (src-tauri/src/testdialog.rs).
// tools/qa/close-box-exe.py runs the three phases (python tools/qa/close-box-exe.py --exe <harness exe>). By hand, one after
// the other with the same scratch folder (its settings folder is what the next start finds):
//
//   S=D:/BetterSPICE-temp/agents/v5/close-scratch; rm -rf $S
//   for p in 1 2 3 4; do python tools/qa/real-exe.py --exe <harness exe> --identifier <id> --port <port> --scratch $S \
//       --env BSPICE_TEST_MESSAGE_FILE=$S/msg.txt --env BSPICE_TEST_DIALOG_FILE=$S/dlg.txt --timeout 240 \
//       -- node tools/qa/close-box-exe.mjs --phase $p || break; done
//
//   phase 1  an unsaved edit; File > Quit asks with the box (title, the circuit's name, the three buttons). Cancel: the app
//            stays, the edit is still unsaved. The window's own close button (the window close request) asks the same.
//            Don't save: the app ends within 10 s and leaves the "discarded" marker for the next start.
//   phase 2  the next start: no crash question, the discarded edit is not reopened (tabs as drawn), the marker holds its
//            cutoff (it stays until a start finds nothing of the discarded work left).
//            With nothing unsaved, Quit ends the app without a box.
//   phase 3  one start later the discarded edit is still gone. A new unsaved circuit, Quit, Save, and the Save As dialog
//            answered with "cancel": the close is called off with a note and the app stays. Quit again, Save, Save As
//            answered with a path: the file is written with the edit, the app ends.
//   phase 4  the next start after a Save: no question, nothing unsaved comes back, the saved file holds the edit (R1 = 2468).
// Prints PASS / FAIL lines, ends with ALL PASS or "n FAILED" (exit code 1). Screenshots: <scratch>/close-phase-<n>-*.png
import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep, SCRATCH } from './real-exe-lib.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };
const phase = Number(arg('--phase', '0'));
const MSG = process.env.BSPICE_TEST_MESSAGE_FILE, DLG = process.env.BSPICE_TEST_DIALOG_FILE;
if (!SCRATCH || !MSG || !DLG || !(phase >= 1 && phase <= 4)) {
  console.log('usage: python tools/qa/real-exe.py ... --env BSPICE_TEST_MESSAGE_FILE=<f> --env BSPICE_TEST_DIALOG_FILE=<f> -- node tools/qa/close-box-exe.mjs --phase 1|2|3|4');
  process.exit(2);
}
const PID = Number(process.env.BS_PID);
const CONFIG = path.join(SCRATCH, 'appdata', 'BetterSPICE');
const SAVED = path.join(SCRATCH, 'close-saved.bsc');
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function gone(ms) { for (let t = 0; t < ms; t += 250) { if (!alive(PID)) return true; await sleep(250); } return false; }

const { browser, page, ev } = await connect();
const shot = name => page.screenshot({ path: path.join(SCRATCH, `close-phase-${phase}-${name}.png`) }).catch(() => {});
async function hooks() {
  await page.goto(page.url().split('?')[0] + '?e2e=1&session=1', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bsState?.C && document.body.innerText.length > 200, { timeout: 90000 });
  await sleep(2500);
}
const circuit = (name, r) => JSON.stringify({ bsc: 1, name, parts: [
  { id: 'V1', type: 'vdc', pins: [[10, 10], [10, 14]], p: { v: 5 } }, { id: 'R1', type: 'res', pins: [[10, 10], [16, 10]], p: { r } }, { id: 'G1', type: 'gnd', pins: [[10, 14]] }],
  wires: [[16, 10, 16, 14], [16, 14, 10, 14]], labels: [], probes: [] });
const docs = () => ev(() => window.__bsState.C.sessionDocs().map(d => {
  let r = null; try { r = (JSON.parse(d.text).parts ?? []).find(p => p.id === 'R1')?.p?.r ?? null; } catch { /* on disk */ }
  return { title: d.title, dirty: d.dirty, r };
}));
const boxes = () => read(MSG + '.log').split('\n').filter(Boolean).map(l => { const [title, message, buttons] = l.split('\t'); return { title, message: (message ?? '').replace(/\\n/g, '\n'), buttons }; });
const dialogs = () => read(DLG + '.log').split('\n').filter(Boolean).map(l => { const [kind, title, suggested] = l.split('\t'); return { kind, title, suggested }; });
/** File > Quit as the menu does it (quit_app closes the window the normal way, so the box asks). The page may go away. */
const quit = () => ev(() => window.__TAURI_INTERNALS__.invoke('quit_app')).catch(() => {});
/** The window's own close button: a close request on the main window, the same event the title bar's X sends. */
const closeButton = () => ev(() => window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'main' })).catch(e => `refused: ${e}`);
const tabTitles = () => ev(() => [...document.querySelectorAll('[role="tab"]')].map(e => e.textContent.trim()));
const toasts = () => ev(() => [...document.querySelectorAll('.toast')].map(e => e.textContent).join(' | '));

await page.waitForFunction(() => document.body.innerText.length > 200, { timeout: 90000 });
if (phase === 1) {
  for (const f of [MSG, DLG, MSG + '.log', DLG + '.log', SAVED]) fs.rmSync(f, { force: true });
  await hooks();
  await ev(text => { const C = window.__bsState.C; C.openTab(text, null); C.applyOps([{ op: 'set', id: 'R1', key: 'r', value: 1357 }], 'user'); }, circuit('close box one', 1000));
  await sleep(2500);
  check((await docs()).some(d => d.dirty && d.r === 1357), 'an unsaved edit (R1 = 1357)');
  fs.writeFileSync(MSG, 'Cancel\n');
  await quit();
  await sleep(2500);
  const b = boxes();
  check(b.length === 1, 'File > Quit asks once', JSON.stringify(b));
  check(b[0]?.title === 'Unsaved changes' && b[0]?.buttons === "Save|Don't save|Cancel", 'the box: title "Unsaved changes", buttons Save, Don\'t save, Cancel', JSON.stringify(b[0]));
  check(/close.box.one/.test(b[0]?.message ?? '') && /has unsaved changes\./.test(b[0]?.message ?? '') && /Save before closing BetterSPICE\?/.test(b[0]?.message ?? ''), 'it names the circuit and asks to save', JSON.stringify(b[0]?.message));
  check(alive(PID), 'Cancel: the app is still running');
  check((await docs()).some(d => d.dirty && d.r === 1357), 'Cancel: the edit is still there and unsaved');
  await shot('after-cancel');
  // the title bar's close button raises the same close request
  fs.writeFileSync(MSG, 'Cancel\n');
  const r = await closeButton();
  await sleep(2500);
  const b2 = boxes();
  // the page may not hold the window:close permission (capabilities/default.json): then this step is skipped, since
  // quit_app above raises the same CloseRequested event through the window's close()
  if (typeof r === 'string' && r.startsWith('refused')) { console.log(`SKIP the window's close button from the page: ${r.slice(0, 160)}`); fs.writeFileSync(MSG, ''); }
  else {
    check(b2.length === 2 && b2[1].title === 'Unsaved changes', "the window's close button asks the same box", JSON.stringify(b2[1] ?? null));
    check(alive(PID), 'Cancel again: still running');
  }
  // Don't save
  fs.writeFileSync(MSG, "Don't save\n");
  await quit();
  check(await gone(10000), "Don't save: the app ends within 10 s");
  check(boxes().length === b2.length + 1, 'one box for that close');
  check(fs.existsSync(path.join(CONFIG, 'autosave-discarded')), 'and notes for the next start that the unsaved copy was thrown away', CONFIG);
} else if (phase === 2) {
  // the real start after Don't save, as the user sees it (no test page reload: the desktop app never reloads its page)
  await sleep(6000);
  const crash = await ev(() => document.querySelector('[data-testid="crash-prompt"]')?.innerText ?? null);
  check(crash === null, "the start after Don't save asks nothing", String(crash).slice(0, 200));
  const tabs = await tabTitles();
  check(tabs.length > 0 && !tabs.some(t => /close.box.one/.test(t)), 'the discarded circuit is not reopened', JSON.stringify(tabs));
  const t0 = await toasts();
  check(!/Reopened/.test(t0), 'and no "Reopened ... unsaved" note', JSON.stringify(t0.slice(0, 160)));
  // the marker stays, with this start's time as its cutoff, until a start finds nothing of the discarded work left (V5-1)
  const mk = read(path.join(CONFIG, 'autosave-discarded')).trim().split(/\s+/).map(Number);
  check(mk.length === 2 && mk[1] >= mk[0], 'the marker now holds the discard time and this start as its cutoff', JSON.stringify(mk));
  await shot('after-dont-save');
  // nothing unsaved now: Quit closes without a box. CLOSE_BOX_SETTLE=<s> waits that long first (WebView2 writes its storage
  // to disk later than the page changes it: with 75 s the drop of the discarded copy is surely on disk)
  if (process.env.CLOSE_BOX_SETTLE) await sleep(Number(process.env.CLOSE_BOX_SETTLE) * 1000);
  const n0 = boxes().length;
  await quit();
  check(await gone(10000), 'with nothing unsaved, Quit ends the app at once');
  check(boxes().length === n0, 'and asks nothing');
} else if (phase === 3) {
  await sleep(6000);
  const tabs = await tabTitles();
  check(!tabs.some(t => /close.box.one/.test(t)), 'one start later the discarded circuit is still gone', JSON.stringify(tabs));
  await hooks();
  check(!(await docs()).some(d => d.r === 1357), 'also in the stored session', JSON.stringify(await docs()));
  const nb = boxes().length, nd = dialogs().length;
  await ev(text => { const C = window.__bsState.C; C.openTab(text, null); C.applyOps([{ op: 'set', id: 'R1', key: 'r', value: 2468 }], 'user'); }, circuit('close box two', 1000));
  await sleep(2500);
  // Save, but Save As cancelled: the close is called off and said so
  fs.writeFileSync(MSG, 'Save\n');
  fs.writeFileSync(DLG, 'cancel\n');
  await quit();
  // the note shows for a few seconds: read it while it is there
  let t = '';
  for (let i = 0; i < 25 && !/Close cancelled/.test(t); i++) { await sleep(200); t = await toasts(); }
  await sleep(1500);
  check(alive(PID), 'Save with the Save As dialog cancelled: the app stays');
  check(/Close cancelled: .*close.box.two.* was not saved\./.test(t), 'and says the close was called off', JSON.stringify(t.slice(0, 200)));
  const dl = dialogs().slice(nd);
  check(dl.length === 1 && dl[0].kind === 'save' && /close.box.two/i.test(dl[0].suggested ?? ''), "Save opened Save As with the circuit's name", JSON.stringify(dl));
  check((await docs()).some(d => d.dirty && d.r === 2468), 'the edit is still there, unsaved');
  await shot('save-cancelled');
  // Save with a path
  fs.writeFileSync(MSG, 'Save\n');
  fs.writeFileSync(DLG, SAVED + '\n');
  await quit();
  check(await gone(15000), 'Save with a path: the app ends within 15 s');
  let saved = null; try { saved = JSON.parse(read(SAVED)); } catch { /* none */ }
  check(saved?.parts?.find(p => p.id === 'R1')?.p?.r === 2468, 'the circuit was written with the edit (R1 = 2468)', SAVED);
  check(boxes().length - nb === 2 && dialogs().length - nd === 2, 'one box and one Save As for each close', `${boxes().length - nb} boxes, ${dialogs().length - nd} dialogs`);
} else {
  await sleep(6000);
  const crash = await ev(() => document.querySelector('[data-testid="crash-prompt"]')?.innerText ?? null);
  check(crash === null, 'the start after Save asks nothing');
  check(!fs.existsSync(path.join(CONFIG, 'autosave-discarded')), 'by now the Don’t save marker has done its work and is gone');
  const tabs = await tabTitles();
  check(!tabs.some(t => /•|\*/.test(t)), 'nothing comes back marked unsaved', JSON.stringify(tabs));
  let saved = null; try { saved = JSON.parse(read(SAVED)); } catch { /* none */ }
  check(saved?.parts?.find(p => p.id === 'R1')?.p?.r === 2468, 'the saved file holds the edit');
  await shot('after-save');
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await browser.disconnect?.();
process.exit(fails ? 1 : 0);
