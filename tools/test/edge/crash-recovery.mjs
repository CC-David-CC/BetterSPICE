// F07 inside the real app (started by crash_recovery.py through tools/qa/real-exe.py): phase 1 makes an unsaved edit and a damaged
// autosave copy, phase 2 (a new start after the app was killed) checks what came back. One JSON line per check on stdout.
import { connect, sleep } from '../../qa/real-exe-lib.mjs';
const phase = Number(process.argv[process.argv.indexOf('--phase') + 1]);
const say = (id, ok, msg) => console.log(JSON.stringify({ id, ok: !!ok, skip: false, ms: 0, msg }));
const { browser, page, ev } = await connect();
const AUTOSAVE = 'bspice.autosave.v1', FAILED = 'bspice.autosave.failed';
if (phase === 1) {
  // hooks (window.__bsState) exist only with ?e2e=1; the session restore is on as in a real start
  await page.goto(page.url().split('?')[0] + '?e2e=1&session=1', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bsState?.C && document.body.innerText.length > 200, { timeout: 90000 });
  await ev(() => { const C = window.__bsState.C; C.newTab(); C.applyOps({ op: 'add', part: { type: 'res', id: 'RCRASH', at: [8, 8] } }); });
  // the copy is written 1.5 s after the edit
  let saved = null;
  for (let i = 0; i < 40 && !saved; i++) {
    await sleep(500);
    saved = await ev(k => { const s = localStorage.getItem(k); return s && s.includes('RCRASH') ? s : null; }, AUTOSAVE);
  }
  say('F07-autosave-written', !!saved, saved ? 'the unsaved circuit is in browser storage 1.5 s after the edit' : 'no autosave copy with the edit after 20 s');
  // a second copy that cannot reopen (a format version the app refuses), next to the good one
  await ev(k => { const s = JSON.parse(localStorage.getItem(k)); s.docs.push({ title: 'damaged copy', path: null, text: '{"bsc": 99, "parts": []}' }); localStorage.setItem(k, JSON.stringify(s)); }, AUTOSAVE);
  // the harness stops the app with a hard kill, which loses browser storage WebView2 has not written to disk yet: give it time
  await sleep(85000);
} else {
  let toast = '';
  for (let i = 0; i < 120 && !/Recovered/.test(toast); i++) {
    await sleep(500);
    toast = await ev(() => [...document.querySelectorAll('.toast')].map(e => e.textContent).join(' | '));
  }
  say('F07-recovered-toast', /Recovered 1 unsaved circuit/.test(toast), toast.slice(0, 200) || 'no toast within 60 s');
  say('F07-damaged-copy-named', /damaged copy could not be reopened/.test(toast), toast.slice(0, 200));
  const failed = await ev(k => localStorage.getItem(k), FAILED);
  say('F07-failed-copy-kept', !!failed && failed.includes('damaged copy') && failed.includes('"bsc": 99'), (failed ?? 'nothing under ' + FAILED).slice(0, 160));
  const again = await ev(k => localStorage.getItem(k), AUTOSAVE);
  const docs = again ? JSON.parse(again).docs : [];
  say('F07-edit-back-and-marked-unsaved', docs.length === 1 && docs[0].text.includes('RCRASH'), `${docs.length} unsaved documents, the edit ${docs[0]?.text?.includes('RCRASH') ? 'is' : 'is not'} in the first`);
}
await browser.disconnect?.();
process.exit(0);
