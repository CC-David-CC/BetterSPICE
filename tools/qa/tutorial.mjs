// Proof of the guided tours (Quick intro, Full tour): every step is done with the real mouse and keyboard on the real
// elements of the built UI, and every Try-it must complete from the real app state (not from the tour's own button).
//   node tools/qa/tutorial.mjs [--url http://localhost:5420/] [--only first,quick,full,steps,user,resume,close,small,light,hidden]
//        [--shots DIR] [--no-build]
// With no --url it builds the UI into D:/BetterSPICE-temp/agents/GA/dist, serves it with `vite preview` on port 5420
// (a built copy: another agent's edits cannot reload the page under the test) and stops the server by PID at the end.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const PORT = 5420;
const DIST = process.env.QA_DIST ?? 'D:/BetterSPICE-temp/agents/GA/dist';
const url0 = opt('--url', `http://localhost:${PORT}/`);
process.argv.push('--url', url0);
const lib = await import('./lib.mjs');
const { makeSuite } = await import('./tutorial-lib.mjs');
const { launch, sleep, root } = lib;
const SHOTS = opt('--shots', path.join(root, 'review', '2026-11-07', 'GA-shots'));
fs.mkdirSync(SHOTS, { recursive: true });
const only = (opt('--only', '') || '').split(',').filter(Boolean);
const want = n => !only.length || only.includes(n);

/* ------------------------------------------------------------------ server */
const busy = () => new Promise(r => { const s = net.connect(PORT, 'localhost'); s.on('connect', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });
let srv = null;
const stopServer = () => { if (srv) { try { execFileSync('taskkill', ['/PID', String(srv.pid), '/T', '/F'], { stdio: 'ignore', timeout: 15000 }); } catch { /* gone */ } srv = null; } };
if (!argv.includes('--url')) {
  if (await busy()) { console.error(`port ${PORT} is in use; not starting`); process.exit(2); }
  const env = { ...process.env, TEMP: 'D:/BetterSPICE-temp/agents/GA', TMP: 'D:/BetterSPICE-temp/agents/GA' };
  if (!argv.includes('--no-build')) execFileSync('npx', ['vite', 'build', '--outDir', DIST, '--emptyOutDir'], { cwd: path.join(root, 'ui'), shell: true, stdio: 'ignore', env, timeout: 600000 });
  srv = spawn('npx', ['vite', 'preview', '--outDir', DIST, '--port', String(PORT), '--strictPort'], { cwd: path.join(root, 'ui'), shell: true, stdio: 'ignore', windowsHide: true, env });
  process.on('exit', stopServer);
  for (let i = 0; i < 60 && !(await busy()); i++) await sleep(500);
  if (!(await busy())) { stopServer(); console.error('preview server did not start'); process.exit(3); }
}

/* ------------------------------------------------------------------ bookkeeping */
const fails = [], notes = [];
let nPass = 0;
const ok = (c, m) => { if (c) nPass++; else { fails.push(m); console.log('FAIL', m); } };
const info = m => { notes.push(m); console.log(m); };
const errorsAll = [];

/* ------------------------------------------------------------------ session helpers */
async function open(query = '', size = { width: 1600, height: 1000 }) {
  const L = await launch(size);
  const { page, ev } = L;
  await L.boot(query);
  const h = suite.makeH(page, ev, { L, query });
  h.close = async () => { errorsAll.push(...L.takeErrors().map(e => `${query}: ${e}`)); await L.browser.close().catch(() => {}); };
  return h;
}

const suite = makeSuite({ ok, shots: SHOTS });
const { cardInfo, overlaps, DRIVE, walk } = suite;

/* ------------------------------------------------------------------ scenarios */
async function scFirst() {
  info('== first open');
  let h = await open('&tour=first');
  await sleep(1800);
  let s = await h.st();
  ok(s.chooser === 'welcome', 'first open: the welcome shows');
  ok(s.saved.seen === true, 'first open: remembered at once');
  const txt = await h.ev(() => document.querySelector('.tut-card')?.textContent ?? '');
  ok(/Quick intro/.test(txt) && /Full tour/.test(txt) && /Not now/.test(txt) && /Help/.test(txt), 'welcome offers both tours, Not now, and says they are under Help');
  ok(/about \d+ minutes/.test(txt) && /\d+ chapters/.test(txt) && /8 steps/.test(txt), 'welcome counts come from the tour data: ' + (txt.match(/about \d+ minutes|\d+ chapters|\d+ steps/g) || []).join(', '));
  await h.shot('first-welcome');
  await h.page.reload({ waitUntil: 'load' });
  await h.page.waitForFunction(() => !!window.__bsTour, { timeout: 20000 });
  await sleep(2200);
  s = await h.st();
  ok(s.chooser === null && s.saved.seen === true, 'second open (reload): no welcome');
  // reopen from Help
  await h.ev(() => window.__bs.run('help.tour.quick'));
  await sleep(700);
  s = await h.st();
  ok(s.pos?.kind === 'quick', 'Help > Quick intro starts it');
  await h.ev(() => window.__bsTour.exit());
  await h.ev(() => window.__bs.run('help.tour.full'));
  await sleep(500);
  s = await h.st();
  ok(s.chooser === 'chapters', 'Help > Full tour opens the chapter list');
  await h.shot('first-chapters');
  await h.ev(() => window.__bsTour.exit());
  await h.close();

  h = await open('&tour=first');
  await sleep(1800);
  await h.clickText('.tut-card .tut-quiet', 'Not now');
  await sleep(500);
  s = await h.st();
  ok(s.chooser === null && !s.pos, 'Not now: closes quietly');
  const toast = await h.ev(() => document.querySelector('#toast')?.textContent ?? '');
  ok(/Help/.test(toast), 'Not now: a note says the tours are under Help (' + toast + ')');
  await h.page.reload({ waitUntil: 'load' });
  await h.page.waitForFunction(() => !!window.__bsTour, { timeout: 20000 });
  await sleep(2200);
  ok((await h.st()).chooser === null, 'after Not now, the next open shows nothing');
  await h.close();

  h = await open('');
  await sleep(2000);
  ok((await h.st()).chooser === null, 'automated runs (no ?tour=first) never meet the welcome');
  await h.close();

  // Escape on the welcome is Not now
  h = await open('&tour=first');
  await sleep(1800);
  await h.page.keyboard.press('Escape');
  await sleep(400);
  ok((await h.st()).chooser === null, 'Esc on the welcome = Not now');
  await h.close();
}

async function scQuick() {
  info('== Quick intro, every step with the real mouse and keyboard');
  const h = await open('&tour=first');
  await sleep(1800);
  await h.clickText('.tut-opt.rec button', 'Start Quick intro');
  await sleep(900);
  await walk(h, 'quick', [0]);
  const s = await h.st();
  ok(!s.pos && s.saved.quick === true && s.practice === null, 'Quick intro: finished, remembered, practice tab gone');
  const tabs = await h.ev(() => window.__bsState.C.docs.peek().map(t => t.title));
  ok(tabs.length === 1, 'Quick intro: only the user\'s tab is left (' + tabs.join(', ') + ')');
  await h.close();
}

async function scFull() {
  info('== Full tour, every chapter with the real mouse and keyboard');
  const h = await open('&tour=first');
  await sleep(1500);
  const only = (opt('--ch', '') || '').split(',').filter(Boolean).map(x => Number(x) - 1);
  await walk(h, 'full', only.length ? only : [...Array(11).keys()]);
  const s = await h.st();
  if (!only.length) ok(s.chooser === 'chapters' && s.saved.full?.done?.length === 11, 'Full tour: all eleven chapters ticked (' + JSON.stringify(s.saved.full) + ')');
  await h.shot('full-chapters-done');
  await h.ev(() => window.__bsTour.exit());
  await h.close();
}

async function scSteps() {
  info('== every step: Esc, Leave, Back, Skip step, blocked clicks, resize, theme');
  const h = await open('');
  await sleep(1200);
  const plan = [['quick', 0, 8], ...Array.from({ length: 11 }, (_, c) => ['full', c, null])];
  const candidates = [[55, 325], [170, 18], [33, 59], [1507, 18], [1400, 420], [640, 940], [800, 500]];
  const twoEsc = [];
  for (const [kind, ch, n0] of plan) {
    await h.ev((k, c) => window.__bsTour.at(k, c, 0), kind, ch);
    await sleep(600);
    const total = n0 ?? await h.ev(() => Number((document.querySelector('.tut-count')?.textContent.match(/of (\d+)/) || [])[1]));
    for (let i = 0; i < total; i++) {
      await h.ev((k, c, i) => window.__bsTour.at(k, c, i), kind, ch, i);
      await sleep(500);
      let s = await h.st();
      const id = s.step;
      const isTry = await h.ev(() => !!document.querySelector('.tut-st .acts'));
      // ---- a click on a locked area is blocked, and nothing of the app changes
      const snapshot = () => h.ev(() => { const C = window.__bsState.C; return JSON.stringify({ parts: C.doc.peek().parts.length, wires: C.doc.peek().wires.length, tool: C.tool.peek().kind, sel: C.selection.peek(), dlg: document.querySelectorAll('[role=dialog]:not(.tut-card)').length, menu: !!document.querySelector('.drop'), view: document.querySelector('.viewsw [aria-selected=true]')?.textContent, undo: C.canUndo.peek() }); });
      const ci0 = await cardInfo(h);
      let pt = null;
      for (const [x, y] of candidates) {
        const hit = await h.ev((x, y) => { const e = document.elementFromPoint(x, y); return !!e && e.classList.contains('tut-dim'); }, x, y);
        const inCard = ci0 && x >= ci0.x - 6 && x <= ci0.x + ci0.w + 6 && y >= ci0.y - 6 && y <= ci0.y + ci0.h + 6;
        if (hit && !inCard) { pt = [x, y]; break; }
      }
      if (pt) {
        const before = await snapshot();
        await h.page.mouse.move(pt[0], pt[1], { steps: 3 }); await h.page.mouse.click(pt[0], pt[1]); await sleep(250);
        ok((await snapshot()) === before, `${id}: a click on a locked area (${pt}) changes nothing`);
        ok((await h.st()).step === id, `${id}: ... and the tour stays on the step`);
      } else info(`${id}: no locked point to click`);
      // ---- Esc asks, Esc again keeps going
      await h.page.keyboard.press('Escape'); await sleep(250);
      s = await h.st();
      if (!s.asking) { twoEsc.push(id); await h.page.keyboard.press('Escape'); await sleep(250); s = await h.st(); }
      ok(s.asking === true, `${id}: Esc asks "Leave the tour?"`);
      const cardTxt = await h.ev(() => document.querySelector('.tut-card')?.textContent ?? '');
      ok(/Leave the tour\?/.test(cardTxt) && /Keep going/.test(cardTxt), `${id}: the question has both answers`);
      await h.page.keyboard.press('Escape'); await sleep(250);
      s = await h.st();
      ok(s.asking === false && s.step === id, `${id}: Esc again keeps going`);
      // ---- resize mid-step: the card and the spotlight follow the window
      await h.page.setViewport({ width: 1000, height: 640 }); await sleep(500);
      let c = await cardInfo(h);
      ok(!!c && c.visible && c.x >= 0 && c.y >= 0 && c.x + c.w <= c.vw + 1 && c.y + c.h <= c.vh + 1, `${id}: after a resize to 1000x640 the card is inside the window`);
      ok(!c || overlaps(c).length === 0, `${id}: ... and covers no target`);
      ok(c && c.rings.every(r => r.x >= -1 && r.y >= -1 && r.x + r.w <= c.vw + 1 && r.y + r.h <= c.vh + 1), `${id}: ... and the spotlights are inside the window`);
      await h.page.setViewport({ width: 1600, height: 1000 }); await sleep(450);
      c = await cardInfo(h);
      ok(!!c && c.vw === 1600 && overlaps(c).length === 0, `${id}: back at 1600x1000 the card is clear of the targets`);
      // ---- theme switch mid-step
      await h.ev(() => window.__bs.run('view.theme.light')); await sleep(400);
      const light = await h.ev(() => ({ g: document.documentElement.dataset.ground, bg: getComputedStyle(document.querySelector('.tut-card')).backgroundColor, still: !!document.querySelector('.tut-card') }));
      ok(light.g === 'light' && light.still && /255, 255, 255/.test(light.bg), `${id}: switching to the light theme restyles the card (${light.bg})`);
      await h.ev(() => window.__bs.run('view.theme.dark')); await sleep(300);
      ok((await h.st()).step === id, `${id}: ... and the tour is still on the step after both switches`);
      // ---- Skip step (a Try-it)
      if (isTry) {
        await h.clickText('.tut-st .acts button', 'Skip step'); await sleep(500);
        s = await h.st();
        const lastStep = i === total - 1;
        ok(lastStep ? (s.chooser === 'chapters' || !s.pos) : s.pos?.i === i + 1, `${id}: Skip step goes on`);
        await h.ev((k, c, i) => window.__bsTour.at(k, c, i), kind, ch, i); await sleep(400);
      }
      // ---- Back
      if (i > 0) { await h.clickText('.tut-card button', 'Back'); await sleep(450); s = await h.st(); ok(s.pos?.i === i - 1, `${id}: Back goes to the step before`); await h.ev((k, c, i) => window.__bsTour.at(k, c, i), kind, ch, i); await sleep(400); }
      else { const hasBack = await h.ev(() => [...document.querySelectorAll('.tut-card button')].some(b => b.textContent === 'Back')); ok(!hasBack, `${id}: the first step has no Back`); }
      // ---- Skip tutorial / Leave: everything is put back
      await h.clickText('.tut-card button', 'Skip tutorial'); await sleep(250);
      ok((await h.st()).asking === true, `${id}: Skip tutorial asks`);
      await h.clickText('.tut-card button', 'Leave the tour'); await sleep(500);
      s = await h.st();
      ok(!s.pos && !s.chooser && s.practice === null, `${id}: Leave closes the tour and the practice tab`);
      ok((await h.ev(() => window.__bsState.C.docs.peek().length)) === 1, `${id}: only the user's tab is left`);
    }
  }
  info('steps where the app\'s own Esc came first (a tool being placed, a menu): ' + twoEsc.join(', '));
  await h.close();
}

/** open two "user" circuits with unsaved edits and settings */
async function userSetup(h, running) {
  await h.ev(running => {
    const C = window.__bsState.C, S = window.__bsState.S;
    const mk = (name, r) => ({ bsc: 1, name, sim: { dt: 1e-6, speed: 1e-3, vRange: 6, start: 'rest' }, parts: [{ id: 'V1', type: 'vdc', pins: [[10, 6], [10, 10]], p: { v: 5 } }, { id: 'R1', type: 'res', pins: [[10, 6], [18, 6]], p: { r } }, { id: 'GND1', type: 'gnd', pins: [[10, 10]] }], wires: [[10, 10, 18, 10]], labels: [], probes: [] });
    C.openTab(mk('mine A', 330), null);
    C.applyOps({ op: 'set', id: 'R1', key: 'r', value: 470 }, 'user', { summary: 'edit A' });
    C.selection.value = ['R1'];
    C.openTab(mk('mine B', 1000), null);
    C.applyOps({ op: 'set', id: 'R1', key: 'r', value: 2200 }, 'user', { summary: 'edit B' });
    C.applyOps({ op: 'set', id: 'R1', key: 'r', value: 3300 }, 'user', { summary: 'edit B2' });
    if (running) S.play(); else S.pause();
  }, running);
  // settings: the view, panes, dock tab, speed, dot speed, library search
  await h.key('Control+3'); await sleep(300);
  await h.key('Control+Shift+B'); await sleep(200);
  await h.key('Alt+5'); await sleep(200);
  await h.key('3'); await sleep(200);
  await h.key(']'); await sleep(200);
  await h.key('/'); await sleep(150); await h.page.keyboard.type('mine', { delay: 20 }); await h.page.keyboard.press('Escape'); await sleep(200);
  await h.ev(() => window.__bsState.C.switchTab(window.__bsState.C.docs.peek().find(t => /mine B/i.test(t.name || t.title)).id)); await sleep(300);
}
const userState = h => h.ev(async () => {
  const C = window.__bsState.C, S = window.__bsState.S;
  const out = { tabs: C.docs.peek().map(t => `${t.title}|${t.dirty}`), active: C.activeDoc.peek(), view: document.querySelector('.viewsw [aria-selected=true]')?.textContent, panes: [...document.querySelector('.app').classList].filter(c => c.startsWith('hide-')).sort(), dock: document.querySelector('.stabs button.on')?.textContent, speed: S.speed.peek(), running: S.running.peek(), search: document.querySelector('#lib-search').value, scopes: document.querySelectorAll('.sp').length, recent: localStorage.getItem('bs.libRecent'), tool: C.tool.peek().kind, undo: C.canUndo.peek(), redo: C.canRedo.peek(), sel: C.selection.peek(), name: C.root.peek().name, dirty: C.dirty.peek(), mode: document.querySelector('.app').className.split(' ').find(c => c.startsWith('m-')) };
  const docs = {};
  const active = out.active;
  for (const t of C.docs.peek()) { C.switchTab(t.id); await new Promise(r => setTimeout(r, 120)); docs[t.title] = { text: C.serialize(), dirty: C.dirty.peek(), undo: C.canUndo.peek(), sel: C.selection.peek() }; }
  C.switchTab(active);
  await new Promise(r => setTimeout(r, 150));
  return { out, docs };
});

async function scUser() {
  for (const running of [true, false]) {
    const tag = running ? 'live' : 'paused';
    info(`== the user's circuits and settings are untouched (${tag})`);
    const h = await open('');
    await sleep(1200);
    await userSetup(h, running);
    const before = await userState(h);
    await h.ev(() => window.__bsTour.at('quick', 0, 0)); await sleep(700);
    await walk(h, 'quick', [0]);
    await walk(h, 'full', [1, 4, 5, 6, 7, 10]);
    await h.ev(() => window.__bsTour.exit()); await sleep(600);
    const after = await userState(h);
    const cmp = (a, b, what) => { const same = JSON.stringify(a) === JSON.stringify(b); ok(same, `(${tag}) ${what} unchanged` + (same ? '' : `: before ${JSON.stringify(a).slice(0, 240)} after ${JSON.stringify(b).slice(0, 240)}`)); };
    for (const k of Object.keys(before.out)) cmp(before.out[k], after.out[k], k);
    for (const k of Object.keys(before.docs)) { cmp(before.docs[k].text, after.docs[k].text, `circuit "${k}" bytes`); cmp([before.docs[k].dirty, before.docs[k].undo, before.docs[k].sel], [after.docs[k].dirty, after.docs[k].undo, after.docs[k].sel], `"${k}" dirty, undo and selection`); }
    await h.close();
  }
}

async function scResume() {
  info('== the Full tour remembers progress and resumes');
  const h = await open('&tour=first');
  await sleep(1800);
  await h.clickText('.tut-opt button', 'Start Full tour'); await sleep(500);
  ok((await h.st()).chooser === 'chapters', 'Start Full tour opens the chapter list');
  const lbl0 = await h.ev(() => document.querySelector('.tut-chap .btn2.pri')?.textContent);
  ok(/Start: 1\./.test(lbl0 ?? ''), `fresh: the button says Start: 1. ... (${lbl0})`);
  await h.shot('resume-1-fresh');
  await h.clickText('.tut-chap li .row', '3. Parts and the library'); await sleep(700);
  let s = await h.st();
  ok(s.pos?.ch === 2 && s.pos.i === 0, 'a chapter row starts that chapter');
  await h.clickText('.tut-st .acts button', 'Skip step'); await sleep(500);
  s = await h.st();
  ok(s.pos?.i === 1, 'step 2 of chapter 3');
  await h.page.keyboard.press('Escape'); await sleep(250);
  await h.clickText('.tut-card button', 'Leave the tour'); await sleep(500);
  const saved = (await h.st()).saved.full;
  ok(saved?.ch === 2 && saved.i === 1, 'progress saved: chapter 3, step 2 (' + JSON.stringify(saved) + ')');
  await h.page.reload({ waitUntil: 'load' });
  await h.page.waitForFunction(() => !!window.__bsTour, { timeout: 20000 });
  await sleep(1500);
  await h.ev(() => window.__bs.run('help.tour.full')); await sleep(600);
  const lbl = await h.ev(() => document.querySelector('.tut-chap .btn2.pri')?.textContent);
  ok(/Continue: 3\./.test(lbl ?? ''), `after a reload the button says Continue: 3. (${lbl})`);
  await h.shot('resume-2-continue');
  await h.clickEl('.tut-chap .btn2.pri'); await sleep(700);
  s = await h.st();
  ok(s.pos?.ch === 2 && s.pos.i === 1, `Continue resumes at chapter 3, step 2 (${JSON.stringify(s.pos)})`);
  for (let k = 0; k < 8 && (await h.st()).pos; k++) {
    const skip = await h.ev(() => [...document.querySelectorAll('.tut-st .acts button')].some(b => b.textContent === 'Skip step'));
    if (skip) await h.clickText('.tut-st .acts button', 'Skip step'); else await h.next();
    await sleep(400);
  }
  s = await h.st();
  ok(s.chooser === 'chapters' && s.saved.full.done.includes(2), 'finishing a chapter ticks it and returns to the list (' + JSON.stringify(s.saved.full) + ')');
  const lbl2 = await h.ev(() => document.querySelector('.tut-chap .btn2.pri')?.textContent);
  ok(/: 4\./.test(lbl2 ?? ''), `the list offers chapter 4 (${lbl2})`);
  await h.shot('resume-3-ticked');
  await h.ev(() => window.__bsTour.exit());
  await h.close();
}

async function scClose() {
  info('== closing the window mid-tour is harmless');
  // A: a user circuit with unsaved edits, and the tour with an edited practice circuit: autosave keeps the first only
  let h = await open('&autosave=1');
  await sleep(1200);
  await h.ev(() => { const C = window.__bsState.C; C.openTab({ bsc: 1, name: 'mine', sim: { dt: 1e-6, speed: 1e-3, vRange: 6, start: 'rest' }, parts: [{ id: 'V1', type: 'vdc', pins: [[10, 6], [10, 10]], p: { v: 5 } }, { id: 'GND1', type: 'gnd', pins: [[10, 10]] }], wires: [], labels: [], probes: [] }, null); C.applyOps({ op: 'set', id: 'V1', key: 'v', value: 9 }, 'user'); });
  await h.ev(() => window.__bsTour.at('quick', 0, 1)); await sleep(700);
  await DRIVE['q-place'].do(h);
  await h.waitDone();
  await sleep(2400);
  // each browser tab keeps its own copy now (bspice.autosave.v1.<tab id>, state/autosave.ts); the bare key is the old one
  const autosaved = () => h.ev(() => { const k = Object.keys(localStorage).filter(x => /^bspice\.autosave\.v1(\.|$)/.test(x)); return k.length ? k.map(x => localStorage.getItem(x)).find(v => v && /"docs"/.test(v)) ?? null : null; });
  const stored = await autosaved();
  const parsed = stored ? JSON.parse(stored) : { docs: [] };
  ok(parsed.docs.length === 1 && /"name":\s*"mine"/.test(parsed.docs[0].text), 'autosave keeps the user\'s unsaved circuit and nothing else (' + parsed.docs.map(d => d.title).join(', ') + ')');
  ok(!/Practice circuit/.test(stored ?? ''), 'autosave never holds the practice circuit');
  const unsaved = await h.ev(() => window.__bsState.C.docs.peek().filter(t => t.dirty).map(t => t.title));
  ok(unsaved.length === 1 && /mine/.test(unsaved[0]), 'the tab bar counts only the user\'s circuit as unsaved (' + unsaved.join(', ') + ')');
  await h.ev(() => window.__bsTour.exit());
  await h.close();
  // B: nothing of the user's is unsaved: closing the window in the middle of a tour asks nothing and leaves nothing
  h = await open('&autosave=1');
  await sleep(1200);
  let dialogs = 0;
  h.page.on('dialog', () => { dialogs++; });
  await h.ev(() => window.__bsTour.at('quick', 0, 1)); await sleep(700);
  await DRIVE['q-place'].do(h);
  await h.waitDone();
  await sleep(2200);
  ok((await h.ev(() => { const k = Object.keys(localStorage).filter(x => /^bspice\.autosave\.v1(\.|$)/.test(x)); return k.map(x => localStorage.getItem(x)).find(v => v && /"docs":\s*\[\s*\{/.test(v)) ?? null; })) === null, 'with only the practice circuit edited there is no autosave copy at all');
  await h.page.reload({ waitUntil: 'load' }).catch(() => {});
  await h.page.waitForFunction(() => !!window.__bsTour, { timeout: 20000 }).catch(() => {});
  await sleep(1800);
  ok(dialogs === 0, 'closing the window mid-tour asks no "leave this page?" question');
  const s = await h.st();
  ok(!s.pos && s.chooser === null, 'after the reload no tour is showing and no welcome comes back');
  const docs = await h.ev(() => window.__bsState.C.docs.peek().map(t => t.title));
  ok(docs.length === 1 && !docs.some(t => /practice/i.test(t)), 'after the reload only the usual tab is there (' + docs.join(', ') + ')');
  ok(!(await h.ev(() => document.body.textContent)).includes('Recovered'), 'and no "Recovered unsaved circuits" message');
  await h.close();
}

async function scSmallLight(name, size, light) {
  info(`== ${name}: Quick intro and every chapter`);
  const h = await open('', size);
  h.prefix = light ? 'light-' : 'small-';
  await sleep(1200);
  if (light) await h.ev(() => window.__bs.run('view.theme.light'));
  await sleep(300);
  await h.ev(() => window.__bsTour.at('quick', 0, 0)); await sleep(500);
  await walk(h, 'quick', [0]);
  await walk(h, 'full', [...Array(11).keys()]);
  await h.close();
}

async function scHidden() {
  info('== panes hidden: the tour opens what a step points at, and hides it again');
  const h = await open('');
  await sleep(1200);
  await h.key('Control+b'); await sleep(200); await h.key('Control+Shift+B'); await sleep(200); await h.key('Control+j'); await sleep(300);
  const hidden0 = await h.ev(() => [...document.querySelector('.app').classList].filter(c => c.startsWith('hide-')).sort());
  ok(hidden0.length === 3, 'the three panes are hidden before the tour (' + hidden0.join(',') + ')');
  await h.ev(() => window.__bsTour.at('quick', 0, 0)); await sleep(700);
  const ringsLib = await cardInfo(h);
  ok(ringsLib?.rings.length === 1 && ringsLib.rings[0].w > 100, 'step 1 opened the library to point at it');
  await walk(h, 'quick', [0]);
  const hidden1 = await h.ev(() => [...document.querySelector('.app').classList].filter(c => c.startsWith('hide-')).sort());
  ok(JSON.stringify(hidden1) === JSON.stringify(hidden0), 'afterwards the panes are hidden again (' + hidden1.join(',') + ')');
  await h.close();
}

/** every key the tour text names, against the running app (docs/HOTKEYS.md is the registry: the same names) */
async function scKeys() {
  info('== the keys the steps name do what the steps say');
  const h = await open('');
  await sleep(1500);
  // 1. the registry: label -> key as the steps print it
  const reg = await h.ev(() => ({ cmds: window.__bs.commands(), ekeys: window.__bs.editorKeys() }));
  const has = (rx, key) => reg.cmds.some(c => rx.test(c.label) && c.hotkey.split(' / ').includes(key)) || reg.ekeys.some(e => rx.test(e.action) && e.keys.split(' / ').includes(key));
  const table = [
    [/^Resistor$/, 'R'], [/^Capacitor$/, 'C'], [/^Inductor$/, 'L'], [/^Diode$/, 'D'], [/^DC voltage source/, 'V'], [/^Ground$/, 'G'], [/^Probe$/, 'P'], [/^Net label$/, 'N'], [/^Wire$/, 'W'],
    [/Run \/ pause live/, 'Ctrl+R'], [/Step one timestep/, '.'], [/Timebase 10 ms/, '2'], [/Timebase 100 ms/, '3'], [/Timebase 1 ms/, '1'], [/real time/, '4'],
    [/Current dots slower/, '['], [/Current dots faster/, ']'], [/Orange and blue/, 'Ctrl+Shift+K'], [/Reset to t = 0/, 'Ctrl+Shift+Backspace'],
    [/^Rotate$/, 'Space'], [/^Mirror$/, 'Ctrl+E'], [/^Undo$/, 'Ctrl+Z'], [/^Redo$/, 'Ctrl+Y'], [/^Delete$/, 'Del'], [/^Duplicate$/, 'Ctrl+D'], [/^Copy$/, 'Ctrl+C'], [/^Paste$/, 'Ctrl+V'], [/Zoom to fit/, 'F'],
    [/Command palette/, 'Ctrl+K'], [/Search models and parts/, '/'], [/Assign model/, 'Ctrl+M'], [/Quick model from datasheet/, 'Ctrl+Shift+M'], [/Part Wizard/, 'Ctrl+Shift+N'], [/Symbol editor/, 'Ctrl+Alt+B'],
    [/^Scope$/, 'Alt+1'], [/^Bode plot$/, 'Alt+2'], [/^FFT$/, 'Alt+3'], [/Logic analyzer/, 'Alt+4'], [/^Console$/, 'Alt+5'], [/^Diagnostics$/, 'Alt+6'], [/^Activity$/, 'Alt+7'], [/^Modules$/, 'Alt+8'],
    [/Schematic view/, 'Ctrl+1'], [/Analysis view/, 'Ctrl+2'], [/Split view/, 'Ctrl+3'],
    [/Simulate \(transient, accurate\)/, 'F5'], [/Simulation setup/, 'F6'], [/AC sweep/, 'F7'], [/DC sweep/, 'F8'], [/Operating point/, 'F9'], [/Parameter step/, 'Shift+F7'], [/^FFT$/, 'Shift+F8'], [/Run last analysis again/, 'Ctrl+F5'],
    [/Create module from selection/, 'Ctrl+G'], [/Generate report/, 'Ctrl+Shift+G'], [/Export image/, 'Ctrl+Shift+P'], [/Export SPICE netlist/, 'Ctrl+Alt+N'], [/Import KiCad/, 'Ctrl+I'], [/Browse examples/, 'E'], [/Keyboard shortcuts/, '?'], [/Follow AI/, 'Ctrl+Shift+F'],
    [/Gates and inverters/, 'Alt+G'], [/Classic 74xx/, 'Alt+L'], [/Crystals/, 'Y'], [/Headers, terminals/, 'H'], [/Optocouplers/, 'Shift+O'], [/Sheet port/, 'Alt+P'],
  ];
  for (const [rx, key] of table) ok(has(rx, key), `the registry has ${rx} on ${key}`);
  // 2. press them
  const st = () => h.ev(() => { const C = window.__bsState.C; return { tool: C.tool.peek(), dock: document.querySelector('.stabs button.on')?.textContent, view: document.querySelector('.viewsw [aria-selected=true]')?.textContent, dlg: [...document.querySelectorAll('[role=dialog]')].map(d => d.getAttribute('aria-label')), speed: window.__bsState.S.speed.peek(), an: window.__bs.analysis().kind, vc: document.documentElement.dataset.vcolor, zoom: C.view.peek().zoom }; });
  await h.ev(() => window.__bs.openDocJson({ bsc: 1, name: 'k', sim: { dt: 1e-6, speed: 1e-3, vRange: 2, start: 'rest' }, parts: [{ id: 'V1', type: 'vsin', pins: [[12, 8], [12, 12]], p: { amp: 1, freq: 1000 } }, { id: 'R1', type: 'res', pins: [[24, 8], [28, 8]], p: { r: 1000 } }, { id: 'C1', type: 'cap', pins: [[34, 8], [34, 12]], p: { c: 1e-7 } }, { id: 'GND1', type: 'gnd', pins: [[12, 14]] }, { id: 'GND2', type: 'gnd', pins: [[34, 14]] }], wires: [[12, 12, 12, 14], [34, 12, 34, 14], [12, 8, 24, 8], [28, 8, 34, 8]], labels: [], probes: [{ label: 'V OUT', kind: 'v', at: [31, 8] }] }, 'k'));
  await sleep(900);
  await h.ev(() => document.querySelector('.bs-editor canvas').focus());
  const press = async k => { await h.key(k); await sleep(350); return st(); };
  for (const [k, t] of [['c', 'cap'], ['d', 'diode'], ['v', 'vdc'], ['g', 'gnd'], ['l', 'ind'], ['r', 'res'], ['h', 'conn'], ['y', 'xtal'], ['Shift+O', 'opto'], ['Alt+g', 'gate']]) { const r = await press(k); ok(r.tool.kind === 'place' && r.tool.type === t, `${k} picks up a part (${r.tool.type})`); await h.page.keyboard.press('Escape'); await sleep(150); }
  { const r = await press('Alt+l'); ok(r.tool.kind === 'place', `Alt+L picks up a classic package (${r.tool.type})`); await h.page.keyboard.press('Escape'); await sleep(150); }
  for (const [k, kind] of [['p', 'probe'], ['n', 'label'], ['w', 'wire']]) { const r = await press(k); ok(r.tool.kind === kind, `${k} picks the ${kind} tool (${r.tool.kind})`); await h.page.keyboard.press('Escape'); await sleep(150); }
  const dock = ['Scope', 'Bode', 'FFT', 'Logic', 'Console', 'Diagnostics', 'Activity', 'Modules'];
  for (let i = 0; i < 8; i++) { const r = await press('Alt+' + (i + 1)); ok(r.dock === dock[i], `Alt+${i + 1} opens ${dock[i]} (${r.dock})`); }
  await press('Alt+1');
  for (const [k, v] of [['Control+1', 'Schematic'], ['Control+2', 'Analysis'], ['Control+3', 'Split'], ['Control+1', 'Schematic']]) { const r = await press(k); ok(r.view === v, `${k} shows ${v} (${r.view})`); }
  for (const [k, sp] of [['1', 0.001], ['2', 0.01], ['3', 0.1], ['4', 1]]) { const r = await press(k); ok(Math.abs(r.speed - sp) / sp < 0.05, `${k} sets the timebase to ${sp} s per s (${r.speed})`); }
  await press('1');
  let r = await press('F9'); await sleep(1500); r = await st(); ok(r.an === 'op', `F9 runs the operating point (${r.an})`);
  r = await press('Control+1');
  for (const k of ['F6', 'F8', 'Shift+F7', 'Shift+F8']) { r = await press(k); ok(r.dlg.includes('Simulation setup'), `${k} opens the setup (${r.dlg})`); await h.page.keyboard.press('Escape'); await sleep(300); }
  r = await press('Control+Shift+K'); const vc1 = r.vc; r = await press('Control+Shift+K'); ok(vc1 !== r.vc, `Ctrl+Shift+K swaps the voltage colours (${vc1} / ${r.vc})`);
  // the dot speed itself (the toolbar folds its slider below about 1700 px, so the slider is not always there to read)
  const dots = () => h.ev(() => window.__bs.uiState().dots);
  const d0 = await dots(); await press(']'); const d1 = await dots(); await press('['); await press('['); const d2 = await dots(); ok(Number(d1) > Number(d0) && Number(d2) < Number(d1), `] speeds the dots up and [ slows them (${d0} ${d1} ${d2})`); await press(']');
  await h.click(26, 8); await sleep(200);
  const n = async () => (await h.doc()).parts.length;
  const n0 = await n();
  await h.key('Control+d'); await sleep(300); ok((await n()) === n0 + 1, 'Ctrl+D duplicates the selection');
  await h.key('Control+z'); await sleep(300); ok((await n()) === n0, 'Ctrl+Z undoes it');
  await h.key('Control+y'); await sleep(300); ok((await n()) === n0 + 1, 'Ctrl+Y puts it back');
  await h.click(26, 8); await sleep(200);
  await h.page.keyboard.press('Delete'); await sleep(300); ok((await n()) === n0, 'Del deletes the selection');
  await h.key('Control+z'); await sleep(300);
  await h.click(26, 8); await sleep(200);
  const x0 = (await h.doc()).parts.find(p => p.id === 'R1').pins[0][0];
  await h.page.keyboard.press('ArrowRight'); await sleep(250);
  ok((await h.doc()).parts.find(p => p.id === 'R1').pins[0][0] === x0 + 1, 'an arrow key nudges the selection one grid square');
  await h.key('Control+z'); await sleep(250);
  await h.page.keyboard.press('Space'); await sleep(250);
  const rp = (await h.doc()).parts.find(p => p.id === 'R1').pins; ok(rp[0][0] === rp[1][0], 'Space rotates the selection');
  await h.key('Control+z'); await sleep(250);
  r = await press('Control+Shift+N'); ok(r.dlg.some(x => /Part wizard/i.test(x)), `Ctrl+Shift+N opens the Part Wizard (${r.dlg})`); await h.page.keyboard.press('Escape'); await sleep(300);
  await h.click(26, 8); await sleep(200);
  r = await press('Control+m'); ok(r.dlg.includes('Assign model'), `Ctrl+M opens Assign model (${r.dlg})`); await h.page.keyboard.press('Escape'); await sleep(300);
  r = await press('Control+Shift+M'); ok(r.dlg.includes('Assign model'), `Ctrl+Shift+M opens the model window (${r.dlg})`); await h.page.keyboard.press('Escape'); await sleep(300);
  r = await press('Control+k'); ok(r.dlg.includes('Command palette'), 'Ctrl+K opens the palette'); await h.page.keyboard.type('tour', { delay: 30 }); await sleep(400);
  const pal = await h.ev(() => document.querySelector('.pal')?.innerText ?? ''); ok(/Quick intro/.test(pal) && /Full tour/.test(pal), 'typing "tour" in the palette finds both tours (' + pal.replace(/\s+/g, ' ').slice(0, 120) + ')');
  await h.page.keyboard.press('Escape'); await sleep(300);
  r = await press('e'); ok(r.dlg.includes('Examples'), 'E opens the examples'); await h.page.keyboard.press('Escape'); await sleep(300);
  await h.page.keyboard.press('?'); await sleep(400); r = await st(); ok(r.dlg.includes('Keyboard shortcuts'), '? opens the shortcut list'); await h.page.keyboard.press('Escape'); await sleep(300);
  r = await press('Control+Shift+P'); ok(r.dlg.includes('Export image'), 'Ctrl+Shift+P opens Export image'); await h.page.keyboard.press('Escape'); await sleep(300);
  await h.key('/'); await sleep(200); ok(await h.ev(() => document.activeElement.id === 'lib-search'), '/ jumps to the library search');
  await h.close();
}

/** the user does something else during a Try-it: gently steered back, never stuck */
async function scWrong() {
  info('== wrong actions during a Try-it');
  const h = await open('');
  await sleep(1200);
  await h.ev(() => window.__bsTour.at('quick', 0, 1)); await sleep(800);
  const hint = () => h.ev(() => document.querySelector('.tut-st.hint .s')?.textContent ?? '');
  // a capacitor instead of the resistor
  await h.key('c'); await h.click(26, 8); await sleep(500);
  let t = await hint();
  ok(/capacitor|cap/i.test(t) && !(await h.st()).tryState.includes('done'), 'a capacitor in the resistor step: "Not quite" says what was placed (' + t.slice(0, 90) + ')');
  await h.page.keyboard.press('Escape'); await sleep(200);
  await h.key('Control+z'); await sleep(500);
  ok((await hint()) === '', 'after Ctrl+Z the correction goes away');
  // closing the practice tab, a new tab, switching tab: the tour brings the user back
  const active = () => h.ev(() => ({ a: window.__bsState.C.activeDoc.peek(), p: window.__bsTour.state().practice, n: window.__bsState.C.docs.peek().length }));
  await h.key('Control+w'); await sleep(900);
  let a = await active();
  ok(a.a === a.p && a.p !== null, 'Ctrl+W on the practice tab: the tour opens it again (' + JSON.stringify(a) + ')');
  ok(/practice circuit was closed/i.test(await hint()), 'and says so (' + (await hint()).slice(0, 80) + ')');
  await h.key('Control+n'); await sleep(900);
  a = await active();
  ok(a.a === a.p, 'Ctrl+N (a new circuit): the tour returns to the practice tab (' + JSON.stringify(a) + ')');
  await h.key('Control+Tab'); await sleep(900);
  a = await active();
  ok(a.a === a.p, 'Ctrl+Tab to another tab: the tour returns to the practice tab (' + JSON.stringify(a) + ')');
  // an unrelated dialog and an open menu are closed
  await h.page.keyboard.press('?'); await sleep(900);
  ok(await h.ev(() => !document.querySelector('.keys')), 'the shortcut window opened during a step is closed again');
  await h.clickEl('.mbtn'); await sleep(200);
  // blocked by the dimmed window: the click above hit the dim, so no menu
  ok(await h.ev(() => !document.querySelector('.drop')), 'a click on the menu bar during a step opens no menu');
  // and the step still works
  await DRIVE['q-place'].do(h);
  ok(await h.waitDone(), 'the step still completes after all of that');
  await h.next();
  // leaving puts the user back; the extra tab made by Ctrl+N is theirs and stays
  await h.ev(() => window.__bsTour.exit()); await sleep(600);
  a = await active();
  ok(a.p === null && !(await h.ev(() => window.__bsState.C.docs.peek().some(t => /practice/i.test(t.title)))), 'leaving: no practice tab (' + JSON.stringify(a) + ')');
  await h.close();
}

const cases = {
  first: scFirst, keys: scKeys, wrong: scWrong, quick: scQuick, full: scFull, steps: scSteps, user: scUser, resume: scResume, close: scClose, hidden: scHidden,
  small: () => scSmallLight('small window 1000x640', { width: 1000, height: 640 }, false),
  light: () => scSmallLight('light theme', { width: 1600, height: 1000 }, true),
};
try {
  for (const k of Object.keys(cases)) if (want(k)) await cases[k]();
} catch (e) { fails.push('script error: ' + (e.stack || e)); console.log(e.stack || e); }
errorsAll.forEach(e => fails.push('page error: ' + e));
console.log(`\n${nPass} checks passed, ${fails.length} failed`);
fs.writeFileSync(path.join(SHOTS, 'results.txt'), `${nPass} passed\n${fails.map(f => 'FAIL ' + f).join('\n')}\n${notes.join('\n')}\n`);
stopServer();
process.exit(fails.length ? 1 : 0);
