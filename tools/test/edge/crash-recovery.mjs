// F07 inside the real app (started by crash_recovery.py through tools/qa/real-exe.py). The app is killed after each phase
// (a crash: no close handler runs) and started again on the same scratch folder. One JSON line per check on stdout.
//
// The app has two start-up paths for unsaved work (ui/src/state/autosave.ts installAutosave, state/session.ts):
//  - File > Reopen last session on start ON (the default): the stored session (bspice.session.v1) reopens every tab, the
//    unsaved ones from their kept text, marked unsaved; a tab whose text cannot be opened is named in a note and kept
//    under bspice.autosave.failed (session.ts reopen). The autosave copy is not read on this path.
//  - the setting OFF: no session is kept, and the autosave copy (bspice.autosave.v1) is recovered with the toast
//    "Recovered N unsaved circuit(s)"; a copy that cannot be reopened is named and kept under bspice.autosave.failed.
//
//   phase 1  default setting: an unsaved edit in a new tab, then a damaged copy beside it in the session and in autosave
//   phase 2  session path: the edit is back marked unsaved, the damaged copy named and kept. Then the setting is switched
//            off (unsaved tab still open, so autosave keeps it) and a damaged copy is put beside it in autosave
//   phase 3  recovery path: the toast, the damaged copy named and kept, the edit back and marked unsaved
import { connect, sleep, storedOnDisk } from '../../qa/real-exe-lib.mjs';
const phase = Number(process.argv[process.argv.indexOf('--phase') + 1]);
const say = (id, ok, msg) => console.log(JSON.stringify({ id, ok: !!ok, skip: false, ms: 0, msg }));
const { browser, page, ev } = await connect();
const AUTOSAVE = 'bspice.autosave.v1', FAILED = 'bspice.autosave.failed', SESSION = 'bspice.session.v1';
const DAMAGED = '{"bsc": 99, "parts": []}';
// the harness stops the app with a hard kill, which loses browser storage WebView2 has not written to disk yet: give it time
const FLUSH_MS = 85000;
// the autosave copy is kept per window since FR2 F5 (f0ed40b12): bspice.autosave.v1.<tab id>, the plain key only in older
// stores. This test read the plain key and found nothing ("no autosave copy with the edit after 20 s", T1)
const akey = () => ev(p => { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(p + '.')) return k; } return p; }, AUTOSAVE);
// since LO1 (068820561) a start after a crash first asks: Reopen or Start fresh (data-testid crash-prompt). This test
// waited for the old automatic reopen's note and found none ("no note within 60 s", T1). Answer as a user who wants the
// work back: Reopen, then the start goes on as before (tools/qa/lo1-crash-prompt-exe.mjs covers the prompt itself)
const crashPrompt = () => ev(() => !!document.querySelector('[data-testid="crash-prompt"]'));
async function reopenIfAsked() {
  for (let t = 0; t < 20000 && !(await crashPrompt()); t += 250) await sleep(250);
  const asked = await crashPrompt();
  for (let i = 0; i < 8 && await crashPrompt(); i++) { await ev(() => document.querySelector('[data-testid="crash-reopen"]')?.click()); await sleep(700); }
  console.log(`crash question: ${asked ? 'asked, answered Reopen' : 'not asked within 20 s'}${await crashPrompt() ? ', STILL OPEN' : ''}`);
}
const toasts = () => ev(() => [...document.querySelectorAll('.toast')].map(e => e.textContent).join(' | '));
const waitToast = async re => {
  let t = '';
  for (let i = 0; i < 120 && !re.test(t); i++) { await sleep(500); t = await toasts(); }
  return t;
};
const addDamagedToAutosave = async () => ev((k, text) => {
  const s = JSON.parse(localStorage.getItem(k));
  s.docs.push({ title: 'damaged copy', path: null, text });
  localStorage.setItem(k, JSON.stringify(s));
}, await akey(), DAMAGED);
// the kept copy: its title and its text as it was (the store is JSON, so the text is inside a JSON string)
const keptDamaged = s => { try { return JSON.parse(s).docs.some(d => d.title === 'damaged copy' && d.text === DAMAGED); } catch { return false; } };
const unsavedTabs = () => ev(() => window.__bsState.C.docs.peek().filter(t => t.dirty).map(t => t.id));
const editBack = async () => ev(k => { const s = localStorage.getItem(k); return s ? JSON.parse(s).docs.filter(d => d.text.includes('RCRASH')).length : 0; }, await akey());

if (phase === 1) {
  // hooks (window.__bsState) exist only with ?e2e=1; the session restore is on as in a real start
  await page.goto(page.url().split('?')[0] + '?e2e=1&session=1', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bsState?.C && document.body.innerText.length > 200, { timeout: 90000 });
  await ev(() => { const C = window.__bsState.C; C.newTab(); C.applyOps({ op: 'add', part: { type: 'res', id: 'RCRASH', at: [8, 8] } }); });
  // the copy is written 1.5 s after the edit
  let saved = null;
  for (let i = 0; i < 40 && !saved; i++) {
    await sleep(500);
    saved = await ev(k => { const s = localStorage.getItem(k); return s && s.includes('RCRASH') ? s : null; }, await akey());
  }
  say('F07-autosave-written', !!saved, saved ? 'the unsaved circuit is in browser storage 1.5 s after the edit' : 'no autosave copy with the edit after 20 s');
  const inSession = await ev(k => (localStorage.getItem(k) ?? '').includes('RCRASH'), SESSION);
  say('F07-session-written', inSession, inSession ? 'the unsaved tab is in the stored session' : 'the stored session has no tab with the edit');
  // a tab that cannot reopen (a format version the app refuses), next to the good one, in both stores
  await addDamagedToAutosave();
  const addDamagedToSession = () => ev((k, text) => {
    const s = JSON.parse(localStorage.getItem(k));
    if (s.tabs.some(t => t.title === 'damaged copy')) return false;
    s.tabs.push({ kind: 'copy', title: 'damaged copy', path: null, dirty: true, text });
    localStorage.setItem(k, JSON.stringify(s));
    return true;
  }, SESSION, DAMAGED);
  await addDamagedToSession();
  // the app writes the session again after tab changes (session.ts watchSession): keep the damaged tab in it until the
  // kill, and say how often it had to be put back
  let again = 0;
  // until the stores as they are now are in WebView2's files (they were given a fixed 85 s; T1): put the damaged tab back
  // when the app wrote it out, wait for the files, and stop once they hold both stores and the app has not written again
  const t0 = Date.now();
  while (Date.now() - t0 < FLUSH_MS) {
    if (await addDamagedToSession()) again++;
    const vals = await ev((a, b) => [localStorage.getItem(a), localStorage.getItem(b)], SESSION, await akey());
    if (await storedOnDisk(vals, Math.min(10000, FLUSH_MS - (Date.now() - t0))) >= 0 && !(await addDamagedToSession())) break;
  }
  say('F07-session-damaged-stored', true, `the damaged tab was put back ${again} times while the storage reached the disk`);
} else if (phase === 2) {
  // the real start (no test hooks): what it reopened, its note and the stores
  await reopenIfAsked();
  const note = await waitToast(/damaged copy/);
  say('F07-session-damaged-named', /damaged copy was not reopened/.test(note), note.slice(0, 200) || 'no note within 60 s');
  // USER_GUIDE (Autosave): the next start reopens the unsaved circuits "and says so", on this path too (FX5)
  say('F07-session-said', /Reopened 1 unsaved circuit from .*Save to keep it/.test(note), note.slice(0, 200) || 'no note within 60 s');
  // BS_SHOTS=<dir>: a picture of the note, to look at
  if (process.env.BS_SHOTS) await page.screenshot({ path: `${process.env.BS_SHOTS}/f07-session-note.png` }).catch(() => {});
  const failed = await ev(k => localStorage.getItem(k), FAILED);
  say('F07-session-failed-copy-kept', keptDamaged(failed), (failed ?? 'nothing under ' + FAILED).slice(0, 160));
  await sleep(2500); // autosave writes the reopened unsaved tab again
  const back = await editBack();
  const dirtyTabs = await ev(k => { const s = JSON.parse(localStorage.getItem(k) ?? '{"tabs":[]}'); return s.tabs.filter(t => t.dirty).map(t => (t.text ?? '').includes('RCRASH')); }, SESSION);
  console.log('session tabs: ' + await ev(k => JSON.stringify(JSON.parse(localStorage.getItem(k) ?? '{"tabs":[]}').tabs.map(t => [t.kind, t.title, t.dirty, (t.text ?? '').slice(0, 30)])), SESSION) + ' | open: ' + await ev(() => JSON.stringify(window.__bsState?.C?.docs.peek().map(d => [d.title, d.dirty]) ?? 'no hooks')) + ' | toasts: ' + await toasts());
  say('F07-session-edit-back-and-marked-unsaved', back === 1 && dirtyTabs.length === 1 && dirtyTabs[0], `${dirtyTabs.length} unsaved tabs in the session (the edit ${dirtyTabs[0] ? 'is' : 'is not'} in the first), ${back} autosave copies with the edit`);
  // now the other path: Reopen last session on start off, the unsaved tab still open (autosave keeps it). On this plain
  // page (a page with ?e2e=1 never writes preferences) through the command registry, as the menu item does
  await ev(k => localStorage.removeItem(k), FAILED);
  await ev(() => window.__bs.run('file.restoreSession'));
  await sleep(1500);
  const pref = await ev(() => localStorage.getItem('bs.prefs'));
  const noSession = await ev(k => localStorage.getItem(k) === null, SESSION);
  say('F07-session-off', /"restoreSession":false/.test(pref ?? '') && noSession, `prefs ${(pref ?? '').slice(0, 80)}, session ${noSession ? 'dropped' : 'still stored'}`);
  await addDamagedToAutosave();
  // the autosave copy and the preference on disk (the session's removal is written before them), at most FLUSH_MS (T1)
  await storedOnDisk(await ev((a, b) => [localStorage.getItem(a), localStorage.getItem(b)], await akey(), 'bs.prefs'), FLUSH_MS);
} else {
  await reopenIfAsked();
  const toast = await waitToast(/Recovered/);
  say('F07-recovered-toast', /Recovered 1 unsaved circuit/.test(toast), toast.slice(0, 200) || 'no toast within 60 s');
  say('F07-damaged-copy-named', /damaged copy could not be reopened/.test(toast), toast.slice(0, 200));
  const failed = await ev(k => localStorage.getItem(k), FAILED);
  say('F07-failed-copy-kept', keptDamaged(failed), (failed ?? 'nothing under ' + FAILED).slice(0, 160));
  const again = await ev(k => localStorage.getItem(k), await akey());
  const docs = again ? JSON.parse(again).docs : [];
  say('F07-edit-back-and-marked-unsaved', docs.length === 1 && docs[0].text.includes('RCRASH'), `${docs.length} unsaved documents, the edit ${docs[0]?.text?.includes('RCRASH') ? 'is' : 'is not'} in the first`);
}
await browser.disconnect?.();
process.exit(0);
