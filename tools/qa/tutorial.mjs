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
  const h = {
    L, page, ev, query,
    st: () => ev(() => window.__bsTour.state()),
    /** window pixels of a grid point */
    grid: (gx, gy) => ev((gx, gy) => { const e = window.__bsEditor, r = e.canvas.getBoundingClientRect(); return [r.left + e.ox + gx * 20 * e.scale, r.top + e.oy + gy * 20 * e.scale]; }, gx, gy),
    doc: () => ev(() => { const d = window.__bsState.C.doc.peek(); return { parts: d.parts.map(p => ({ id: p.id, type: p.type, pins: p.pins, p: p.p })), wires: d.wires, labels: d.labels, probes: d.probes, sheets: (window.__bsState.C.root.peek().sheets ?? []).length }; }),
    click: async (gx, gy, o = {}) => { const [x, y] = await h.grid(gx, gy); await page.mouse.move(x - 30, y - 20); await page.mouse.move(x, y, { steps: 5 }); await sleep(150); await page.mouse.click(x, y, o); },
    drag: async (a, b) => { const [x1, y1] = await h.grid(...a), [x2, y2] = await h.grid(...b); await page.mouse.move(x1, y1, { steps: 3 }); await page.mouse.down(); await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2 - 3, { steps: 6 }); await page.mouse.move(x2, y2, { steps: 8 }); await sleep(60); await page.mouse.up(); },
    key: async k => { const parts = k.split('+'); for (const p of parts.slice(0, -1)) await page.keyboard.down(p); await page.keyboard.press(parts.at(-1)); for (const p of parts.slice(0, -1).reverse()) await page.keyboard.up(p); },
    clickEl: async sel => { const c = await ev(sel => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, sel); if (!c) throw new Error('no element ' + sel); await page.mouse.move(c[0] - 12, c[1] - 6); await page.mouse.move(c[0], c[1], { steps: 4 }); await page.mouse.click(c[0], c[1]); },
    clickText: async (scope, text) => { const c = await ev((scope, text) => { const e = [...document.querySelectorAll(scope)].find(e => (e.textContent || '').includes(text)); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, scope, text); if (!c) throw new Error(`no ${scope} with ${text}`); await page.mouse.move(c[0], c[1], { steps: 4 }); await page.mouse.click(c[0], c[1]); },
    waitStep: async (id, ms = 8000) => { const t0 = Date.now(); for (;;) { const s = await h.st(); if (s.step === id) return s; if (Date.now() - t0 > ms) throw new Error(`waiting for step ${id}, at ${s.step}`); await sleep(100); } },
    waitDone: async (ms = 8000) => { const t0 = Date.now(); for (;;) { const s = await h.st(); if (s.tryState === 'done') return true; if (Date.now() - t0 > ms) return false; await sleep(100); } },
    next: async () => { await h.clickEl('.tut-card [data-next]'); await sleep(450); },
    shot: async name => { await sleep(250); await page.screenshot({ path: path.join(SHOTS, name + '.png') }); },
    close: async () => { errorsAll.push(...L.takeErrors().map(e => `${query}: ${e}`)); await L.browser.close().catch(() => {}); },
  };
  return h;
}

/** what the card says and where it is, and where the targets are (for the layout proofs) */
const cardInfo = h => h.ev(() => {
  const c = document.querySelector('.tut-card'); if (!c) return null;
  const r = c.getBoundingClientRect();
  const rings = [...document.querySelectorAll('.tut-ring')].map(e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
  return { x: r.x, y: r.y, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, rings, title: c.querySelector('.tut-t')?.textContent, count: c.querySelector('.tut-count')?.textContent, back: !!([...c.querySelectorAll('button')].find(b => b.textContent === 'Back')), next: c.querySelector('[data-next]')?.textContent ?? null, pill: c.querySelector('.tut-pill')?.textContent ?? null, body: c.querySelector('.tut-b')?.textContent ?? '', visible: getComputedStyle(c).visibility === 'visible' };
});
const overlaps = (c, pad = 2) => c.rings.filter(r => !(c.x + c.w <= r.x - pad || c.x >= r.x + r.w + pad || c.y + c.h <= r.y - pad || c.y >= r.y + r.h + pad));

/* ------------------------------------------------------------------ the drivers: the real mouse and keyboard for every Try-it */
const sheetCenter = h => h.ev(() => { const s = window.__bsState.C.root.peek().sheets?.[0]; return s ? s : null; });
/** step id -> { do(h): performs it with real input, verify(h): the real state it must have produced } */
const DRIVE = {
  // ---- Quick intro
  'q-place': { do: async h => { await h.key('r'); await h.click(26, 8); }, verify: async h => (await h.doc()).parts.some(p => p.type === 'res') },
  'q-wire-in': { do: async h => { const r = (await h.doc()).parts.find(p => p.type === 'res'); await h.drag([12, 8], r.pins[0]); }, verify: async h => { const d = await h.doc(); return d.wires.some(w => w[0] === 12 && w[1] === 8) || d.wires.length > 2; } },
  'q-wire-out': { do: async h => { const r = (await h.doc()).parts.find(p => p.type === 'res'); await h.drag(r.pins[1], [34, 8]); }, verify: async h => (await h.doc()).wires.length >= 4 },
  'q-probe': { do: async h => { await h.key('p'); await h.click(18, 8); }, verify: async h => (await h.doc()).probes.length > 0 },
  'q-run': { do: async h => { await h.clickEl('button.run'); }, verify: async h => h.ev(() => window.__bsState.S.running.peek()) },
  'q-change': { do: async h => { await h.click(34, 10); await sleep(300); await h.page.click('.insp-panel input[aria-label="Capacitance"]', { clickCount: 3 }); await h.page.keyboard.type('47n'); await h.page.keyboard.press('Enter'); }, verify: async h => { const c = (await h.doc()).parts.find(p => p.id === 'C1'); return Math.abs(c.p.c - 4.7e-8) < 1e-10; } },
  // ---- Full tour
  'w-canvas': { do: async h => { const [x, y] = await h.grid(26, 8); await h.page.mouse.move(x, y, { steps: 3 }); await h.page.mouse.wheel({ deltaY: -500 }); await sleep(300); }, verify: async h => h.ev(() => window.__bsState.C.view.peek().zoom > 0) },
  'w-palette': { do: async h => { await h.key('Control+k'); }, verify: async h => h.ev(() => !!document.querySelector('.pal')) },
  'd-place': { do: async h => { await h.key('l'); await h.click(26, 16); }, verify: async h => (await h.doc()).parts.some(p => p.type === 'ind') },
  'd-move': { do: async h => { const l = (await h.doc()).parts.find(p => p.type === 'ind'); const cx = (l.pins[0][0] + l.pins[1][0]) / 2, cy = (l.pins[0][1] + l.pins[1][1]) / 2; await h.drag([cx, cy], [cx + 6, cy]); }, verify: async h => { const l = (await h.doc()).parts.find(p => p.type === 'ind'); return l.pins[0][0] !== 24; } },
  'd-rotate': { do: async h => { const l = (await h.doc()).parts.find(p => p.type === 'ind'); await h.click((l.pins[0][0] + l.pins[1][0]) / 2, (l.pins[0][1] + l.pins[1][1]) / 2); await sleep(200); await h.key('Control+r'); }, verify: async h => { const l = (await h.doc()).parts.find(p => p.type === 'ind'); return l.pins[0][0] === l.pins[1][0]; } },
  'd-label': { do: async h => { await h.key('n'); await h.click(31, 8); await sleep(400); await h.page.keyboard.type('OUT'); await h.page.keyboard.press('Enter'); await sleep(200); }, verify: async h => (await h.doc()).labels.length > 0 },
  'd-undo': { do: async h => { await h.key('Control+z'); }, verify: async h => h.ev(() => window.__bsState.C.canRedo.peek()) },
  'p-search': { do: async h => { await h.key('/'); await sleep(150); await h.page.keyboard.type('op amp', { delay: 25 }); await sleep(300); }, verify: async h => h.ev(() => document.querySelector('#lib-search').value === 'op amp') },
  'm-search': { do: async h => { await h.key('/'); await sleep(150); await h.page.keyboard.type('bat54', { delay: 25 }); await sleep(900); }, verify: async h => h.ev(() => /bat54/i.test(document.querySelector('#lib-search').value)) },
  'm-place': { do: async h => { await h.clickText('.results .mrow', 'BAT54'); await sleep(300); await h.click(27, 16); }, verify: async h => (await h.doc()).parts.some(p => /bat54/i.test(String(p.p?.model ?? p.p?.modelId ?? ''))) },
  'm-assign': { do: async h => { await h.key('Control+m'); await sleep(600); }, verify: async h => h.ev(() => !!document.querySelector('.mdl')) },
  'l-pause': { do: async h => { await h.key(' '); }, verify: async h => h.ev(() => !window.__bsState.S.running.peek()) },
  'l-step': { do: async h => { for (let i = 0; i < 3; i++) { await h.key('.'); await sleep(150); } }, verify: async h => h.ev(() => window.__bsState.S.time.peek() > 0) },
  'l-timebase': { do: async h => { await h.key('2'); await sleep(300); await h.key('3'); await sleep(300); }, verify: async h => h.ev(() => Math.abs(window.__bsState.S.speed.peek() - 0.1) < 0.01) },
  'l-edit': { do: async h => { await h.click(26, 8); await sleep(300); await h.page.click('.insp-panel input[aria-label="Resistance"]', { clickCount: 3 }); await h.page.keyboard.type('2.2k'); await h.page.keyboard.press('Enter'); }, verify: async h => { const r = (await h.doc()).parts.find(p => p.type === 'res'); return Math.abs(r.p.r - 2200) < 1; } },
  's-probe': { do: async h => { await h.key('p'); await h.click(31, 8); }, verify: async h => (await h.doc()).probes.length > 0 },
  's-add': { do: async h => { await h.clickEl('button[aria-label="Add scope"]'); }, verify: async h => h.ev(() => document.querySelectorAll('.sp').length >= 2) },
  's-bode': { do: async h => { await h.key('Alt+3'); }, verify: async h => h.ev(() => document.querySelector('.stabs button.on')?.textContent === 'FFT') },
  'a-sim': { do: async h => { await h.key('F5'); }, verify: async h => h.ev(() => window.__bs.analysis().kind === 'tran'), wait: 20000 },
  'a-ac': { do: async h => { await h.key('F7'); await sleep(700); if (await h.ev(() => !!document.querySelector('.setup'))) await h.clickEl('.setup .btn2.pri'); }, verify: async h => h.ev(() => window.__bs.analysis().kind === 'ac'), wait: 25000 },
  'a-back': { do: async h => { await h.key('Control+1'); }, verify: async h => h.ev(() => document.querySelector('.viewsw [aria-selected="true"]')?.textContent === 'Schematic') },
  'u-select': { do: async h => { await h.drag([22, 4], [38, 13]); }, verify: async h => h.ev(() => window.__bsState.C.selection.peek().length >= 2) },
  'u-create': { do: async h => { await h.key('Control+g'); await sleep(700); await h.clickEl('.moddlg .btn2.pri'); await sleep(500); }, verify: async h => (await h.doc()).sheets === 1 },
  'u-open': { do: async h => { const sh = await sheetCenter(h); const [x, y] = await h.grid(sh.at[0] + sh.size[0] / 2, sh.at[1] + sh.size[1] / 2); await h.page.mouse.move(x - 20, y - 10); await h.page.mouse.move(x, y, { steps: 4 }); await sleep(150); await h.page.mouse.click(x, y, { count: 2 }); await sleep(500); }, verify: async h => h.ev(() => window.__bsState.C.sheetPath.peek().length > 0) },
  'u-pins': { do: async h => { await h.key('Alt+8'); }, verify: async h => h.ev(() => document.querySelector('.stabs button.on')?.textContent === 'Modules') },
  'u-up': { do: async h => { await h.page.keyboard.press('Backspace'); await sleep(400); }, verify: async h => h.ev(() => window.__bsState.C.sheetPath.peek().length === 0) },
  'g-gates': { do: async h => { await h.key('Alt+g'); await h.click(26, 17); }, verify: async h => (await h.doc()).parts.some(p => p.type === 'gate') },
  'g-logic': { do: async h => { await h.key('Alt+4'); }, verify: async h => h.ev(() => document.querySelector('.stabs button.on')?.textContent === 'Logic') },
  'g-console': { do: async h => { await h.key('Alt+5'); }, verify: async h => h.ev(() => document.querySelector('.stabs button.on')?.textContent === 'Console') },
  'e-image': { do: async h => { await h.key('Control+Shift+P'); }, verify: async h => h.ev(() => !!document.querySelector('.expimg')) },
  'x-examples': { do: async h => { await h.key('e'); }, verify: async h => h.ev(() => !!document.querySelector('.ex')) },
  'x-keys': { do: async h => { await h.page.keyboard.press('?'); }, verify: async h => h.ev(() => !!document.querySelector('.keys')) },
};

/** walk one tour with real input; check each step; screenshots for the review */
async function walk(h, kind, chapters) {
  const tag = kind === 'quick' ? 'q' : 'c';
  for (const ch of chapters) {
    const startAt = kind === 'quick' ? 0 : ch;
    await h.ev((k, c) => window.__bsTour.at(k, c, 0), kind, startAt);
    await sleep(700);
    for (let i = 0; i < 40; i++) {
      const s = await h.st();
      if (!s.pos || s.pos.kind !== kind || (kind === 'full' && s.pos.ch !== ch)) break;
      const id = s.step;
      await sleep(350);
      const ci = await cardInfo(h);
      ok(!!ci && ci.visible, `${id}: the card is on screen`);
      if (ci) {
        ok(ci.x >= 0 && ci.y >= 0 && ci.x + ci.w <= ci.vw && ci.y + ci.h <= ci.vh, `${id}: the card is inside the window`);
        ok(overlaps(ci).length === 0, `${id}: the card covers no target`);
        ok(i > 0 || !ci.back, `${id}: no Back on the first step`);
        ok(i === 0 || ci.back, `${id}: Back is there after the first step`);
        ok(/Step \d+ of \d+/.test(ci.count ?? ''), `${id}: says Step N of M (${ci.count})`);
      }
      const d = DRIVE[id];
      await h.shot(`${tag}${kind === 'quick' ? '' : ch + 1}-${String(i + 1).padStart(2, '0')}-${id}`);
      if (d) {
        ok(ci?.pill === 'Try it', `${id}: marked Try it`);
        ok(ci?.next === null, `${id}: no Next while waiting`);
        await d.do(h);
        const done = await h.waitDone(d.wait ?? 8000);
        ok(done, `${id}: completes from real state`);
        const v = await d.verify(h);
        ok(v, `${id}: the real change is there`);
        if (!v) console.log('  state:', JSON.stringify(await h.doc()), await h.ev(() => document.querySelector('#lib-search')?.value));
        await h.shot(`${tag}${kind === 'quick' ? '' : ch + 1}-${String(i + 1).padStart(2, '0')}-${id}-done`);
        const c2 = await cardInfo(h);
        ok(c2?.pill === 'Done' && !!c2.next, `${id}: shows Done and Next`);
      } else {
        const t = await ev0(h);
        ok(!t, `${id}: a read-only step`);
      }
      await h.next();
    }
  }
}
const ev0 = h => h.ev(() => !!document.querySelector('.tut-st .acts'));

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
      await h.ev(() => window.__bs.run('view.theme')); await sleep(400);
      const light = await h.ev(() => ({ g: document.documentElement.dataset.ground, bg: getComputedStyle(document.querySelector('.tut-card')).backgroundColor, still: !!document.querySelector('.tut-card') }));
      ok(light.g === 'light' && light.still && /255, 255, 255/.test(light.bg), `${id}: switching to the light theme restyles the card (${light.bg})`);
      await h.ev(() => window.__bs.run('view.theme')); await sleep(300);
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
  const stored = await h.ev(() => localStorage.getItem('bspice.autosave.v1'));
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
  ok((await h.ev(() => localStorage.getItem('bspice.autosave.v1'))) === null, 'with only the practice circuit edited there is no autosave copy at all');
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
  await sleep(1200);
  if (light) await h.ev(() => window.__bs.run('view.theme'));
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

const cases = {
  first: scFirst, quick: scQuick, full: scFull, steps: scSteps, user: scUser, resume: scResume, close: scClose, hidden: scHidden,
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
