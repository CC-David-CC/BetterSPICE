#!/usr/bin/env node
// F1 help proof: real mouse and real F1 over every mapped region of the window, every part type on a real sheet, wires,
// labels, modules and diagnostic markers on the canvas, every dialog, the guide's own links, search, find, pictures,
// both themes, a small window, a pop-out, a modal dialog open, a text field with focus, a run in progress.
//   Browser (dev server or preview):  node tools/qa/gb-help.mjs --url http://localhost:5421/
//   Real desktop exe (hidden desktop): python tools/qa/real-exe.py --exe <exe> --scratch <dir> -- node tools/qa/gb-help.mjs
// Env: GB_SHOTS = folder for screenshots (default target/qa). GB_ONLY = comma list of sections to run.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { launch, sleep, OUT, opt, URL0, root } from './lib.mjs';

const REAL = !!process.env.BS_CDP;
const SHOTS = process.env.GB_SHOTS || OUT;
mkdirSync(SHOTS, { recursive: true });
const ONLY = (process.env.GB_ONLY || '').split(',').filter(Boolean);
const M = await import(pathToFileURL(path.join(root, 'ui/src/guide/helpMap.ts')).href);
const guide = JSON.parse(readFileSync(path.join(root, 'ui/public/guide/guide.json'), 'utf8'));
// the map and this script name a section as "chapter-key#title" (the manual's chapter numbers move): resolve to the id
const R = id => (id.includes('#') ? guide.anchors[id.toLowerCase()] ?? id.split('#')[0] : id);
const unitOf = new Map();
for (const u of guide.units) { unitOf.set(u.key, u); for (const m of u.html.matchAll(/\sid="([^"]+)"/g)) if (!unitOf.has(m[1])) unitOf.set(m[1], u); }
const plain = h => h.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const titleOf = id0 => { const id = R(id0); const u = guide.units.find(x => x.key === id); if (u) return u.title; for (const x of guide.units) { const s = x.subs.find(s => s.id === id); if (s) return plain(s.title); } return id; };

// ---------------------------------------------------------------- connect
let browser, page, takeErrors;
if (REAL) {
  const { connect } = await import('./real-exe-lib.mjs');
  const c = await connect();
  browser = c.browser; page = c.page;
  takeErrors = () => c.log.errors.splice(0);
  await page.setViewport({ width: 1600, height: 1000 }).catch(() => {});
} else {
  const L = await launch({ width: 1600, height: 1000 });
  browser = L.browser; page = L.page; takeErrors = L.takeErrors;
  await page.evaluateOnNewDocument(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} blocked ${String(e.blockedURI).slice(0, 100)}`)); });
  await page.goto(URL0 + '?e2e=1', { waitUntil: 'load', timeout: 60000 });
}
await page.waitForFunction(() => !!window.__bs && !!window.__bsHelp, { timeout: 90000 });
await sleep(2500);
// the map is a chunk of its own (the first F1 loads it); the checks that ask for a section without pressing F1 need it now
await page.evaluate(() => window.__bsHelp.load());

// ---------------------------------------------------------------- checks
const results = [];
let section = '';
const check = (name, ok, detail = '') => { results.push({ section, name, ok: !!ok, detail: String(detail) }); if (!ok) console.log(`  FAIL ${section}: ${name} ${detail}`); return !!ok; };
const run = async (name, fn) => {
  if (ONLY.length && !ONLY.includes(name)) return;
  section = name; const t0 = Date.now(); console.log(`== ${name}`);
  try { await fn(); } catch (e) { check('section ran without throwing', false, e.stack?.split('\n').slice(0, 3).join(' | ')); }
  console.log(`   (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
};
const ev = (fn, ...a) => page.evaluate(fn, ...a);
const shot = async name => { const p = path.join(SHOTS, name + '.png'); await page.screenshot({ path: p }); return p; };

/** the guide as the page shows it */
const probe = async (pg = page) => { const nav = await page.evaluate(() => window.__bsHelp.nav()); return pg.evaluate(nav => {
  const root = document.querySelector('.guide-root');
  const art = document.querySelector('.gd-article'), main = document.querySelector('.gd-main');
  let vis = false, target = '';
  if (art && main) {
    const tid = art.dataset.target;
    const el = tid !== art.dataset.unit ? art.querySelector(`[id="${CSS.escape(tid)}"]`) : null;
    const mr = main.getBoundingClientRect();
    if (el) { const r = (el.closest('td') ? el.closest('tr') : el).getBoundingClientRect(); vis = r.bottom > mr.top && r.top < mr.bottom && r.width > 0; target = (el.textContent || '').trim().slice(0, 50); }
    else vis = (art.textContent || '').length > 100;
  }
  const rr = root?.getBoundingClientRect();
  return { open: !!root, nav, unit: art?.dataset.unit ?? '', textLen: (art?.textContent || '').length, vis, target, place: root?.dataset.guide ?? '', flash: !!document.querySelector('.gd-flash'), w: rr?.width ?? 0, h: rr?.height ?? 0 };
}, nav); };
const closeGuide = async () => { await ev(() => window.__bsHelp.close()); await sleep(60); };
const waitGuide = async (id, ms = 6000) => {
  const u = unitOf.get(R(id));
  const t0 = Date.now();
  let s;
  while (Date.now() - t0 < ms) {
    s = await probe();
    if (s.open && s.nav === id && u && s.unit === u.key && s.textLen > 50) { await sleep(120); return await probe(); }
    await sleep(60);
  }
  return s;
};
/** hover (x, y), press F1, and expect the guide at `id` */
async function f1At(x, y, id, label, { keep = false, pg = page } = {}) {
  if (!keep) await closeGuide();
  await pg.mouse.move(x - 3, y - 1); await pg.mouse.move(x, y, { steps: 2 });
  await sleep(REAL ? 160 : 40); // the desktop webview hands mouse events to the page a little later than a browser does
  await pg.keyboard.press('F1');
  const s = await waitGuide(id);
  const ok = s && s.open && s.nav === id && s.unit === unitOf.get(R(id))?.key && s.vis;
  check(`${label} -> ${id}`, ok, ok ? '' : JSON.stringify(s) + ' | at the time: ' + JSON.stringify(await pg.evaluate(() => { try { const c = window.__bsHelp.current(); return { help: c.help, self: c.self }; } catch (e) { return String(e); } })));
  return s;
}
const centre = async sel => ev(sel => {
  const el = typeof sel === 'string' ? document.querySelector(sel) : null;
  if (!el) return null;
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return [r.left + r.width / 2, r.top + r.height / 2];
}, sel);
/** hover the element matching sel and expect `id` */
async function f1On(sel, id, label = sel, opts) {
  const c = await centre(sel);
  if (!c) { check(`${label}: element present`, false, sel); return null; }
  const got = await ev(sel => window.__bsHelp.forElement(document.querySelector(sel))?.id ?? null, sel);
  if (id === undefined) id = got;
  return f1At(c[0], c[1], id, label, opts);
}
const press = k => page.keyboard.press(k);
const click = async sel => { const c = await centre(sel); if (!c) return false; await page.mouse.click(c[0], c[1]); await sleep(150); return true; };
const openDoc = async (doc, name = 'F1 help test') => { await ev((d, n) => window.__bs.openDocJson(d, n), doc, name); await sleep(500); await ev(() => window.__bs.run('view.fit')); await sleep(400); };
/** the pop-out window's page: the window is written to after it opens, which can detach the first frame: ask again */
/** a page-like handle for a window puppeteer cannot make a Page of (the desktop webview's pop-out): CDP evaluate, key, mouse, screenshot */
const cdpWrap = new WeakMap();
function cdpPage(session) {
  const call = (m, prm) => session.send(m, prm);
  const evaluate = async (fn, ...args) => { const r = await call('Runtime.evaluate', { expression: `(${fn.toString()}).apply(null, ${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  const KEY = { F1: { key: 'F1', code: 'F1', windowsVirtualKeyCode: 112 }, Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 } };
  return {
    evaluate, url: () => '',
    mouse: { move: (x, y) => call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }) },
    keyboard: { press: async k => { const d = KEY[k] ?? { key: k, code: k }; await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...d }); await call('Input.dispatchKeyEvent', { type: 'keyUp', ...d }); } },
    screenshot: async ({ path: f }) => { const r = await call('Page.captureScreenshot', { format: 'png' }); writeFileSync(f, Buffer.from(r.data, 'base64')); },
    bringToFront: () => call('Page.bringToFront').catch(() => {}),
    close: () => call('Runtime.evaluate', { expression: 'window.close()' }),
  };
}
const findPop = async () => {
  for (const t of browser.targets()) {
    if (t.type() !== 'page') continue;
    let p = null;
    try { p = await t.page(); } catch { /* not attachable as a Page */ }
    if (p === page) continue;
    if (!p) { try { p = cdpWrap.get(t) ?? cdpPage(await t.createCDPSession()); cdpWrap.set(t, p); } catch { continue; } }
    try { if (await p.evaluate(() => !!document.querySelector('.popout-root'))) return p; } catch (e) { if (process.env.GB_DEBUG) console.log('findPop', e.message.slice(0, 100)); }
  }
  return null;
};
const popRetry = async fn => { let err; for (let i = 0; i < 6; i++) { try { const pg = await findPop(); if (pg) return await fn(pg); } catch (e) { err = e; if (!/detached|closed|Target|context/i.test(e.message)) throw e; } await sleep(400); } throw err ?? new Error('no pop-out window'); };
const closeExtra = async () => { for (const p of await browser.pages()) if (p !== page) await p.close().catch(() => {}); };
const resetUi = async () => { await ev(() => window.__bsHelp.close()); for (let i = 0; i < 3; i++) await press('Escape'); await sleep(100); };

// ---------------------------------------------------------------- sections
await run('first start', async () => {
  // a fresh profile shows the guided tours' welcome card over the dimmed window: F1 works there, the guide is in front
  // of it, and the card is still there afterwards
  await sleep(500);
  if (!(await ev(() => !!document.querySelector('.tut-wel')))) { console.log('   (no welcome card in this profile)'); return; }
  const c = await centre('.tut-wel h1');
  await f1At(c[0], c[1], 'tours#Start a tour', 'welcome card');
  const front = await ev(() => { const g = document.querySelector('.guide-root').getBoundingClientRect(); const e = document.elementFromPoint(g.left + g.width / 2, g.top + 140); return { guideOnTop: !!e?.closest('.guide-root'), card: !!document.querySelector('.tut-wel') }; });
  check('the guide is in front of the welcome card, which stays', front.guideOnTop && front.card, JSON.stringify(front));
  await f1At(40, 500, 'tours', 'the dimmed window behind the card');
  await ev(() => window.__bsHelp.close());
  await click('.tut-quiet');
  check('Not now dismisses the welcome card', !(await ev(() => !!document.querySelector('.tut-wel'))));
});

await run('map', async () => {
  // every region of the window has a rule: hover it and see what F1 would open
  for (const r of M.REGIONS) {
    const got = await ev(sel => { const el = document.querySelector(sel); return el ? (window.__bsHelp.forElement(el) ?? (el.tagName === 'CANVAS' ? { id: 'canvas' } : null)) : 'absent'; }, r.sel);
    check(`region "${r.name}" has a mapping`, got && got !== 'absent', `${r.sel} -> ${JSON.stringify(got)}`);
  }
});

await run('menus', async () => {
  const MENU = { File: 'menus#File', Edit: 'menus#Edit', View: 'menus#View', Place: 'menus#Place', Simulate: 'menus#Simulate', Analysis: 'menus#Analysis', Tools: 'menus#Tools', Examples: 'menus#Examples', Help: 'menus#Help' };
  for (const [m, id] of Object.entries(MENU)) await f1On(`.menu .mbtn[data-menu="${m}"]`, id, `menu ${m}`);
  await f1On('.menu .viewsw', 'window#Views', 'view switch');
  // every entry of every menu, with the menu open (F1 must not close it)
  const EXPECT = { 'file.save': 'files#Saving', 'file.exportPng': 'export#Export image', 'edit.rotate': 'drawing#Editing', 'view.theme': 'window#Themes and colours', 'view.hideDock': 'window#Resizing panes', 'tool.wire': 'drawing#Wires', 'place.res': 'dev-passive#Resistor', 'place.opamp': 'dev-ics#Op-amp', 'place.nmos': 'dev-semis#MOSFET (N, P)', 'sim.simulate': 'accurate#Running Simulate', 'sim.setup': 'analyses#The setup dialog', 'analysis.ac': 'analyses#AC sweep', 'tools.wizard': 'wizard', 'examples.open': 'examples#The example browser', 'help.shortcuts': 'shortcuts', 'help.about': 'menus#About', 'help.guide': 'menus#The user guide', 'sim.toggle': 'live#Run, pause, step and reset', 'analysis.fft': 'analyses#FFT', 'tool.probe': 'scope#Adding probes' };
  let n = 0;
  for (const m of Object.keys(MENU)) {
    await resetUi();
    await click(`.menu .mbtn[data-menu="${m}"]`);
    const items = await ev(() => [...document.querySelectorAll('.menu .drop [data-cmd]')].map(b => b.getAttribute('data-cmd')));
    for (const cmd of items) {
      const c = await centre(`.menu .drop [data-cmd="${cmd}"]`);
      if (!c) continue;
      const want = EXPECT[cmd] ?? await ev(cmd => { const el = document.querySelector(`.menu .drop [data-cmd="${cmd}"]`); return window.__bsHelp.forElement(el)?.id ?? null; }, cmd);
      if (!want) { check(`menu ${m} > ${cmd} has a mapping`, false); continue; }
      const s = await f1At(c[0], c[1], want, `menu ${m} > ${cmd}`, { keep: true });
      n++;
      const still = await ev(() => !!document.querySelector('.menu .drop'));
      if (!still) { check(`menu ${m} stays open after F1 on ${cmd}`, false); await click(`.menu .mbtn[data-menu="${m}"]`); }
    }
  }
  check('menu entries tried', n > 150, n);
  await resetUi();
});

await run('toolbar', async () => {
  await ev(() => window.__bs.run('view.schematic'));
  const T = [['.tool .run', 'live#Run, pause, step and reset'], ['.tool button[aria-label="Undo"]', 'drawing#Editing'], ['.tool button[aria-label="Wire"]', 'drawing#Wires'], ['.tool button[aria-label="Probe"]', 'scope#Adding probes'], ['.tool button[aria-label^="Meter probe"]', 'scope#Probe tags and meter probes'],
    ['.tool button[aria-label^="Step one"]', 'live#Run, pause, step and reset'], ['.tool button[aria-label^="Reset to"]', 'live#Run, pause, step and reset'], ['.tool .speed-range:not(.short)', 'live#Timebase and speed'], ['.tool .speed-unitsel', 'live#Timebase and speed'], ['.tool .speedgrp[aria-label="Current dot speed"] input', 'live#Current dots'],
    ['.tool .mini-btn', 'live#Current dots'], ['.tool .simbtn', 'accurate#Running Simulate'], ['.tool .simgrp input', 'analyses#Transient'], ['.tool button[aria-label="More tools"]', 'window#The toolbar in detail'], ['.tool .read', 'live#Run, pause, step and reset']];
  for (const [sel, id] of T) await f1On(sel, id, `toolbar ${sel}`);
  // every visible toolbar control resolves
  const unmapped = await ev(() => [...document.querySelectorAll('.tool button, .tool input, .tool select')].filter(e => e.getBoundingClientRect().width > 0 && !window.__bsHelp.forElement(e)).map(e => e.className + ':' + (e.getAttribute('aria-label') || '')));
  check('every visible toolbar control has a mapping', unmapped.length === 0, unmapped.join(' | '));
});

await run('library', async () => {
  await f1On('.lib #lib-search', 'library#Searching', 'library search');
  await f1On('.lib .chips .chip', 'library#Source filters', 'source chip');
  await f1On('.lib .cat', 'library#Families and subcategories', 'library category');
  await f1On('.lib .rsz', 'window#Resizing panes', 'library resize handle');
  // every part tile of the open groups resolves, and a resistor tile opens the Resistor entry
  const c = await centre('.lib button.var[aria-label^="Place Resistor ("]');
  if (c) await f1At(c[0], c[1], 'dev-passive#Resistor', 'library tile Resistor');
  const tiles = await ev(() => [...document.querySelectorAll('.lib button.var')].filter(e => e.getBoundingClientRect().width > 0).map(e => [e.getAttribute('aria-label'), window.__bsHelp.forElement(e)?.id ?? null]));
  check('every library tile shown resolves', tiles.length > 20 && tiles.every(t => t[1]), JSON.stringify(tiles.filter(t => !t[1]).slice(0, 5)) + ' of ' + tiles.length);
});

await run('inspector', async () => {
  await openDoc(guideDocSimple());
  await ev(() => window.__bs.select(['R1'])); await sleep(500);
  await f1On('.insp-panel > h2', 'inspector', 'inspector title');
  await f1On('.insp-panel .insp-sec-h', 'inspector#Layout', 'Parameters header');
  await f1On('.insp-panel .insp-field input', 'dev-passive#Resistor', 'resistance field -> Resistor entry');
  await f1On('.insp-panel [data-sec="model"] .insp-sec-h', 'inspector#Where parameter values come from', 'Model header');
  await f1On('.insp-panel .insp-live-h', 'inspector#Live values', 'Live values');
  await f1On('.meas-panel', 'inspector#Measurements', 'Measurements');
  await f1On('.meas-panel h2', 'inspector#Measurements', 'Measurements title');
  await ev(() => window.__bs.select(['C1'])); await sleep(400);
  await f1On('.insp-panel .insp-field input', 'dev-passive#Capacitor', 'capacitance field -> Capacitor entry');
  const sl = await centre('.insp-panel .insp-sl');
  if (sl) { await click('.insp-panel .insp-sl'); await f1On('.insp-panel .ps-range', 'inspector#Sliders', 'slider'); }
  await ev(() => window.__bs.select([]));
});

await run('dock', async () => {
  const TABS = [['Scope', 'scope#The scope'], ['Bode', 'scope#Bode tab'], ['FFT', 'scope#FFT tab'], ['Logic', 'scope#Logic analyzer'], ['Console', 'scope#Console'], ['Diagnostics', 'diagnostics#Where diagnostics appear'], ['Activity', 'scope#Activity'], ['Modules', 'sheets#The module pin window']];
  for (const [t, id] of TABS) {
    await ev(t => [...document.querySelectorAll('.scope .stabs button')].find(b => b.textContent.trim().startsWith(t))?.click(), t); await sleep(400);
    await ev(t => { document.querySelectorAll('[data-gbtab]').forEach(e => e.removeAttribute('data-gbtab')); [...document.querySelectorAll('.scope .stabs button')].find(b => b.textContent.trim().startsWith(t))?.setAttribute('data-gbtab', '1'); }, t);
    await f1On('[data-gbtab]', id, `dock tab ${t}`);
    // the body of the tab explains the same thing
    const body = await centre('.scope .dock-body');
    if (body) await f1At(body[0], body[1], id === 'scope#The scope' ? 'scope#The scope' : id, `dock body (${t})`);
  }
  await ev(() => [...document.querySelectorAll('.scope .stabs button')].find(b => b.textContent.trim().startsWith('Scope'))?.click()); await sleep(300);
  for (const [sel, id] of [['.scope .scope-h button[aria-label="Cursors"]', 'scope#Cursors'], ['.scope .scope-h button[aria-label="Zoom in"]', 'scope#The scope'], ['.scope .scope-h button[aria-label="Add scope"]', 'scope#Several scopes'], ['.scope .scope-h button[aria-label="Pop out the dock"]', 'window#Pop-out windows'], ['.scope .sp-btn', 'scope#Several scopes'], ['.scope .rsz', 'window#Resizing panes']])
    await f1On(sel, id, `dock ${sel}`);
  await f1On('.status .diag', 'diagnostics#Where diagnostics appear', 'status diagnostics button');
  await f1On('.status .f1-hint', 'menus#The user guide', 'status F1 hint');
  const unm = await ev(() => [...document.querySelectorAll('.scope button, .scope input, .scope select, .scope canvas')].filter(e => e.getBoundingClientRect().width > 0 && !window.__bsHelp.forElement(e) && e.tagName !== 'CANVAS').map(e => e.className + ':' + (e.getAttribute('aria-label') || '')));
  check('every visible dock control has a mapping', unm.length === 0, unm.join(' | '));
});

await run('analysis view', async () => {
  await ev(() => window.__bs.run('view.analysis')); await sleep(600);
  const tabs = await ev(() => [...document.querySelectorAll('.an-bar .stabs button')].map(b => b.textContent.trim()));
  check('Analysis view has its tabs', tabs.length >= 5, tabs.join(','));
  await f1On('.an-bar .stabs button:nth-of-type(2)', 'analyses#AC sweep', 'Analysis view: AC sweep tab');
  await f1On('.an-tools .tb', 'analysis-view#The tools', 'Analysis view: tools');
  await f1On('.an-body .an-empty b', 'accurate#Running Simulate', 'Analysis view: no result yet');
  const unm = await ev(() => [...document.querySelectorAll('.center-an button, .center-an input, .center-an select')].filter(e => e.getBoundingClientRect().width > 0 && !window.__bsHelp.forElement(e)).map(e => e.className + ':' + (e.textContent || '').trim().slice(0, 20)));
  check('every visible Analysis view control has a mapping', unm.length === 0, unm.join(' | '));
  await ev(() => window.__bs.run('view.schematic'));
});

await run('dialogs', async () => {
  await openDoc(guideDocSimple());
  const D = [
    ['sim.setup', '.dlg.setup', 'analyses#The setup dialog', '.dlg.setup .tabs button:nth-child(2)', 'analyses#AC sweep'],
    ['tools.wizard', '.dlg.wiz', 'wizard#Step 1: Part type', '.dlg.wiz .steps .step:nth-child(3)', 'wizard#Step 3: Electrical'],
    ['examples.open', '.ex[role="dialog"]', 'examples#The example browser', null, null],
    ['help.shortcuts', '.dlg.keys', 'shortcuts', null, null],
    ['help.about', '.dlg.about', 'menus#About', null, null],
    ['file.exportPng', '.dlg.expimg', 'export#Export image', null, null],
    ['palette', '.pal', 'menus#Command palette', null, null],
  ];
  for (const [cmd, sel, id, sel2, id2] of D) {
    await resetUi();
    await ev(cmd => window.__bs.run(cmd), cmd); await sleep(900);
    const here = await ev(sel => !!document.querySelector(sel), sel);
    if (!check(`dialog ${cmd} opened`, here)) continue;
    // a dialog title, its body, and its tab or step
    const c = await centre(`${sel} h2, ${sel} .dlg-h`) ?? await centre(sel);
    if (c) await f1At(c[0], c[1], id, `dialog ${cmd}: header`);
    // the dialog is still open, and the guide is above it
    const st = await ev(sel => { const g = document.querySelector('.guide-root'); const r = g.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + 120); return { dlg: !!document.querySelector(sel), onTop: !!top?.closest('.guide-root') }; }, sel);
    check(`dialog ${cmd} stays open and the guide is in front`, st.dlg && st.onTop, JSON.stringify(st));
    if (sel2) { const c2 = await centre(sel2); if (c2) await f1At(c2[0], c2[1], id2, `dialog ${cmd}: ${sel2}`, { keep: true }); }
    // Esc in the guide closes only the guide
    await ev(() => document.querySelector('.guide-root .gd-main')?.focus());
    await press('Escape'); await sleep(200);
    const after = await ev(sel => ({ guide: !!document.querySelector('.guide-root'), dlg: !!document.querySelector(sel) }), sel);
    check(`dialog ${cmd}: Esc in the guide closes the guide, not the dialog`, !after.guide && after.dlg, JSON.stringify(after));
  }
  await resetUi();
  // model dialog and module dialog need a selection
  await ev(() => window.__bs.select(['R1'])); await ev(() => window.__bs.run('part.assignModel')); await sleep(900);
  if (await ev(() => !!document.querySelector('.dlg.mdl'))) {
    const t = await centre('.dlg.mdl .tabs button'); if (t) await f1At(t[0], t[1], 'models#Library tab', 'model dialog: Library tab');
    const t2 = await centre('.dlg.mdl .tabs button:nth-child(3)'); if (t2) await f1At(t2[0], t2[1], await ev(() => window.__bsHelp.forElement(document.querySelector('.dlg.mdl .tabs button:nth-child(3)'))?.id), 'model dialog: third tab');
  } else check('model dialog opened', false);
  await resetUi();
  await ev(() => window.__bs.select(['R1', 'C1'])); await ev(() => window.__bs.run('edit.subcircuit')); await sleep(900);
  if (await ev(() => !!document.querySelector('.dlg.moddlg'))) { const t = await centre('.dlg.moddlg .dlg-h'); if (t) await f1At(t[0], t[1], 'sheets#The Create module dialog', 'Create module dialog'); }
  else check('create module dialog opened', false);
  await resetUi();
  await ev(() => window.__bs.select([]));
});

await run('canvas', async () => {
  await openDoc(guideDocCanvas());
  await ev(() => window.__bs.run('sim.toggle')); await sleep(200);
  await ev(() => window.__bsHelp.close());
  const pts = await ev(() => window.__bsHelp.points());
  check('canvas points found', pts && pts.parts.length >= 5, JSON.stringify(pts && pts.parts.length));
  const typeId = t => M.TYPE_HELP[t];
  for (const p of pts.parts) {
    if (p.type === 'gnd') continue; // a ground flag is the 'Ground' device: below
    await f1At(p.at[0], p.at[1], typeId(p.type), `canvas part ${p.id} (${p.type})`);
  }
  for (const w of pts.wires.slice(0, 3)) await f1At(w.at[0], w.at[1], M.CANVAS_HELP.wire, 'canvas wire');
  for (const l of pts.labels) await f1At(l.at[0], l.at[1], M.CANVAS_HELP.label, `canvas net label ${l.name}`);
  for (const q of pts.power) await f1At(q.at[0], q.at[1], M.CANVAS_HELP.power, `canvas power flag ${q.net}`);
  for (const q of pts.sheets) await f1At(q.at[0], q.at[1], M.CANVAS_HELP.sheet, `canvas module box ${q.id}`);
  const gnd = pts.parts.find(p => p.type === 'gnd'); if (gnd) await f1At(gnd.at[0], gnd.at[1], M.TYPE_HELP.gnd, 'canvas ground');
  // empty canvas
  const cc = await centre('.bs-editor canvas:not(.bs-gl)');
  if (cc) await f1At(cc[0] - 380, cc[1] + 150, M.CANVAS_HELP.empty, 'empty canvas');
  // diagnostic markers: an unconnected pin and a floating net
  const dpts = await ev(() => window.__bsHelp.points().diags);
  check('the circuit shows diagnostic markers', dpts.length >= 1, JSON.stringify(dpts));
  for (const d of dpts) { const s = await f1At(d.at[0], d.at[1], `code-${d.code}`, `diagnostic marker ${d.code}`); check(`marker ${d.code}: the row is marked`, s && s.flash, ''); const ov = await ev(() => { const m = document.querySelector('.gd-main'); return m.scrollWidth - m.clientWidth; }); check(`marker ${d.code}: the table fits the panel (no sideways scrolling)`, ov <= 1, ov); }
  await shot('gb-canvas-diag');
});

await run('part types', async () => {
  const types = await ev(() => window.__bsHelp.types());
  check('type list', types.length > 150, types.length);
  const names = {};
  const BATCH = 6;
  const report = [];
  for (let i = 0; i < types.length; i += BATCH) {
    const chunk = types.slice(i, i + BATCH).map(t => t.type);
    await ev(chunk => window.__bs.openDocJson(window.__bsHelp.sheetOf(chunk, 3), 'F1 types'), chunk);
    await sleep(450); await ev(() => window.__bs.run('view.fit')); await sleep(450);
    await ev(() => window.__bsHelp.close());
    const pts = await ev(() => window.__bsHelp.points());
    for (const p of pts.parts) {
      const want = M.TYPE_HELP[p.type] ?? M.FAMILY_HELP[types.find(t => t.type === p.type).family];
      // the middle of the pins, or the pin nearest to it when the body is not under it
      const mid = await ev((x, y) => window.__bsHelp.canvasAt(x, y).what === 'empty canvas', p.at[0], p.at[1]);
      const at = mid ? p.pin : p.at;
      const s = await f1At(at[0], at[1], want, `part type ${p.type}`);
      report.push([p.type, types.find(t => t.type === p.type).name, want, titleOf(want), !!(s && s.vis)]);
    }
  }
  writeFileSync(path.join(SHOTS, 'gb-part-types.json'), JSON.stringify(report, null, 1));
  console.log(`   ${report.length} part types hovered`);
  check('every part type was hovered', report.length === types.length, `${report.length}/${types.length}`);
});

await run('coverage', async () => {
  // every control the window shows in a long list of states resolves to a section: report what does not, and what only
  // reaches the region it sits in
  const BROAD = new Set(['the toolbar', 'the dock', 'a dialog', 'the library', 'the inspector', 'the menu bar', 'status bar', 'the Analysis view', 'inspector section', 'library header', 'library tree', 'empty inspector', 'canvas', 'the side column', 'dock body', 'plot in the dock', 'scope', 'inspector buttons']);
  const walk = () => ev(() => {
    const out = [];
    const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
    for (const el of document.querySelectorAll('button, input, select, textarea, [role=tab], [role=menuitem], a[href], summary, th, .vrow, .doctab, .diag-row, .act-row')) {
      if (!vis(el) || el.closest('.guide-root, .toasts')) continue;
      const h = window.__bsHelp.forElement(el);
      const lab = (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || (el.textContent || '').trim()).replace(/\s+/g, ' ').slice(0, 36);
      out.push([`${el.tagName.toLowerCase()}${[...el.classList].slice(0, 3).map(c => '.' + c).join('')} [${lab}]`, h ? h.id : null, h ? h.what : null]);
    }
    return out;
  });
  const seen = new Set(), gaps = [], broad = [];
  let total = 0;
  const visit = async (name, setup) => {
    try { if (setup) await setup(); } catch (e) { check(`coverage state ${name} set up`, false, e.message); return; }
    await sleep(700);
    const list = await walk();
    let n = 0;
    for (const [k, id, what] of list) {
      const kk = k.replace(/[-\d.\u2060 ]+[a-zµΩ%]*/g, '#') + '|' + id;
      if (seen.has(kk)) continue; seen.add(kk); n++; total++;
      if (!id) gaps.push(`${name}: ${k}`); else if (BROAD.has(what)) broad.push(`${name}: ${k} -> ${id} (${what})`);
      else if (!unitOf.has(R(id))) gaps.push(`${name}: ${k} -> ${id} is not a section`);
    }
    console.log(`   ${name}: ${list.length} controls, ${n} new`);
  };
  const dock = t => ev(t => [...document.querySelectorAll('.scope .stabs button')].find(b => b.textContent.trim().startsWith(t))?.click(), t);
  await ev(() => window.__bs.run('view.schematic'));
  await openDoc(guideDocCanvas());
  await visit('window');
  for (const t of ['Bode', 'FFT', 'Logic', 'Console', 'Diagnostics', 'Activity', 'Modules']) await visit('dock ' + t, async () => { if (t === 'Console') await ev(() => window.__bs.demoConsole()); else if (t === 'Diagnostics') await ev(() => window.__bs.demoDiags()); else if (t === 'Activity') await ev(() => window.__bs.demoActivity()); else await dock(t); });
  await dock('Scope');
  for (const id of ['R1', 'V1', 'D1', 'U1', 'C1']) await visit('inspector ' + id, async () => { await ev(id => window.__bs.select([id]), id); });
  await visit('inspector ctrl (Code tab)', async () => { await ev(() => window.__bs.addCtrl()); await sleep(300); await ev(() => [...document.querySelectorAll('.insp-tabs button')].find(b => b.textContent.trim() === 'Code')?.click()); });
  await visit('inspector ctrl (Parameters)', async () => { await ev(() => [...document.querySelectorAll('.insp-tabs button')].find(b => b.textContent.trim() === 'Parameters')?.click()); });
  await ev(() => window.__bs.select([]));
  await visit('library all open', async () => { await ev(() => window.__bs.openAllCategories?.()); });
  await visit('analysis view', async () => { await ev(() => window.__bs.run('view.analysis')); });
  await visit('analysis result', async () => { await ev(() => window.__bs.runAnalysis('tran')); await sleep(2500); });
  await ev(() => window.__bs.run('view.schematic'));
  for (const [cmd, nm] of [['sim.setup', 'setup'], ['tools.wizard', 'wizard'], ['examples.open', 'examples'], ['help.shortcuts', 'shortcuts'], ['help.about', 'about'], ['file.exportPng', 'export'], ['palette', 'palette'], ['file.import', 'import']]) {
    await visit('dialog ' + nm, async () => { await resetUi(); await ev(c => window.__bs.run(c), cmd); await sleep(600); });
    if (nm === 'setup') for (let i = 2; i <= 6; i++) await visit(`dialog setup tab ${i}`, async () => { await click(`.dlg.setup .tabs button:nth-child(${i})`); });
    if (nm === 'wizard') for (let i = 2; i <= 8; i++) await visit(`dialog wizard step ${i}`, async () => { await ev(i => window.__bs.wizard(i - 1), i); await sleep(300); });
    await resetUi();
  }
  await visit('dialog import report', async () => { await ev(() => window.__bs.importDemo()); });
  await resetUi();
  await visit('dialog model', async () => { await ev(() => { window.__bs.select(['R1']); window.__bs.run('part.assignModel'); }); });
  for (let i = 2; i <= 4; i++) await visit(`dialog model tab ${i}`, async () => { await click(`.dlg.mdl .tabs button:nth-child(${i})`); });
  await resetUi();
  await visit('dialog create module', async () => { await ev(() => { window.__bs.select(['R1', 'C1']); window.__bs.run('edit.subcircuit'); }); });
  await resetUi();
  await visit('module pins', async () => { await ev(() => { window.__bs.select(['R1', 'C1']); window.__bs.run('edit.subcircuit'); }); await sleep(700); await click('.dlg.moddlg .btn2.pri'); await sleep(900); await dock('Modules'); });
  await ev(() => window.__bs.select([])); await resetUi();
  const names = gaps.length ? gaps : [];
  check(`every control in ${seen.size} states resolves to a section (${total} distinct controls)`, gaps.length === 0, gaps.slice(0, 40).join(' | '));
  writeFileSync(path.join(SHOTS, 'gb-coverage.json'), JSON.stringify({ total, gaps, broad }, null, 1));
  console.log(`   ${total} distinct controls, ${gaps.length} without a mapping, ${broad.length} reaching only their region`);
  for (const g of gaps.slice(0, 60)) console.log('   GAP  ' + g);
  for (const g of broad.slice(0, 60)) console.log('   BROAD ' + g);
});

await run('symbol editor', async () => {
  // the symbol editor owns the keyboard (every other key is off while it is open): F1 still opens the guide there, and
  // Esc / Delete in the guide must not reach the drawing
  await resetUi();
  await ev(() => window.__bs.run('tools.symbolEditor')); await sleep(1200);
  if (!check('symbol editor opened', await ev(() => !!document.querySelector('.dlg.symed')))) return;
  await f1On('.dlg.symed .se-tools', 'symbols#Tools', 'symbol editor: tools');
  await f1On('.dlg.symed .se-props', 'symbols#Properties', 'symbol editor: properties');
  await f1On('.dlg.symed .se-audit', 'symbols#Audit', 'symbol editor: audit');
  await f1On('.dlg.symed .se-start', 'symbols#Start from an existing symbol', 'symbol editor: start from');
  await f1On('.dlg.symed .se-canvas, .dlg.symed .se-sym', 'symbols#The layout', 'symbol editor: canvas');
  const still = await ev(() => !!document.querySelector('.dlg.symed'));
  check('the symbol editor is still open after F1', still);
  // keys typed in the guide do not reach the editor behind it: Esc closes the guide only
  await ev(() => document.querySelector('.guide-root .gd-main')?.focus());
  await press('Escape'); await sleep(250);
  const after = await ev(() => ({ guide: !!document.querySelector('.guide-root'), ed: !!document.querySelector('.dlg.symed') }));
  check('Esc in the guide closes the guide, not the symbol editor', !after.guide && after.ed, JSON.stringify(after));
  await press('Escape'); await sleep(300);
  await ev(() => { document.querySelectorAll('.dlg.symed button').forEach(b => { if (/discard|close/i.test(b.textContent)) b.click(); }); });
  await sleep(300);
  await resetUi();
});

await run('behaviour', async () => {
  await openDoc(guideDocSimple());
  await ev(() => window.__bsHelp.close());
  // links, back and forward
  await ev(() => window.__bsHelp.key());
  await sleep(300);
  await ev(() => window.__bsHelp.close());
  { const r = await ev(() => { const b = document.querySelector('.tool').getBoundingClientRect(); return [b.left + 2, b.top + b.height / 2]; }); await f1At(r[0], r[1], 'window#The toolbar in detail', 'toolbar edge -> toolbar section'); }
  const link = await ev(() => { const m = document.querySelector('.gd-main').getBoundingClientRect(); for (const a of document.querySelectorAll('.gd-article a.m-xref')) { const r = a.getBoundingClientRect(); if (r.top > m.top + 30 && r.bottom < m.bottom - 30 && r.width > 8) return { href: a.getAttribute('href'), x: r.left + 4, y: r.top + r.height / 2 }; } return null; });
  check('the section has a cross-reference link', !!link);
  if (link) {
    const id = link.href.slice(1);
    await page.mouse.click(link.x, link.y); await sleep(500);
    const s = await probe();
    check('clicking a link goes to its section', s.nav === id && s.unit === unitOf.get(R(id))?.key && s.vis, JSON.stringify(s) + ' want ' + id);
    await click('.guide-root button[aria-label="Back"]'); await sleep(300);
    check('Back returns', (await probe()).nav === 'window#The toolbar in detail', JSON.stringify(await ev(() => ({ nav: window.__bsHelp.nav(), back: document.querySelector('.guide-root button[aria-label="Back"]')?.disabled, hist: window.__bsHelp.history() }))));
    await click('.guide-root button[aria-label="Forward"]'); await sleep(300);
    check('Forward goes on', (await probe()).nav === id);
    await page.keyboard.down('Alt'); await press('ArrowLeft'); await page.keyboard.up('Alt'); await sleep(300);
    check('Alt+Left goes back', (await probe()).nav === 'window#The toolbar in detail');
  }
  // contents
  await click('.guide-root .gd-btn'); await sleep(300);
  check('Contents page lists the chapters', await ev(() => document.querySelectorAll('.gd-chs button').length > 50));
  const ch = await ev(() => { const b = [...document.querySelectorAll('.gd-chs button')].find(b => b.querySelector('span:nth-child(2)')?.textContent === 'Part Wizard'); if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return [r.left + 10, r.top + 8]; });
  if (ch) { await page.mouse.click(ch[0], ch[1]); await sleep(400); check('a chapter opens from the contents', (await probe()).unit === 'wizard', JSON.stringify(await probe())); }
  // search
  await click('.guide-root .gd-search input');
  await page.keyboard.type('bode phase margin', { delay: 15 }); await sleep(500);
  const hits = await ev(() => [...document.querySelectorAll('.gd-hit b')].map(b => b.textContent));
  check('search finds sections', hits.length >= 1, JSON.stringify(hits.slice(0, 4)));
  await press('Enter'); await sleep(500);
  const s2 = await probe();
  check('Enter opens the best match', s2.open && unitOf.get(R(s2.nav)) && s2.vis && !(await ev(() => !!document.querySelector('.gd-hits'))), JSON.stringify(s2));
  console.log('   search "bode phase margin" opened', s2.nav, titleOf(s2.nav));
  // find
  await ev(() => document.querySelector('.gd-main').focus());
  await page.keyboard.down('Control'); await press('f'); await page.keyboard.up('Control'); await sleep(200);
  await page.keyboard.type('phase', { delay: 15 }); await sleep(300);
  const cnt = await ev(() => document.querySelector('.gd-count')?.textContent ?? '');
  check('Ctrl+F finds in the section and counts', /of \d+/.test(cnt), cnt);
  await press('Enter'); await sleep(150);
  check('Enter steps to the next match', /2 of|1 of/.test(await ev(() => document.querySelector('.gd-count')?.textContent ?? '')));
  await press('Escape'); await sleep(150);
  check('Esc closes find', !(await ev(() => !!document.querySelector('.gd-find'))));
  // images
  const imgs = await ev(async () => {
    const base = document.querySelector('.guide-root') ? new URL('guide/img/', document.baseURI).href : '';
    const res = await fetch(new URL('guide/guide.json', document.baseURI).href).then(r => r.json());
    const srcs = new Set();
    for (const u of res.units) for (const m of u.html.matchAll(/<img[^>]* src="img\/([^"]+)"/g)) srcs.add(m[1]);
    const bad = [];
    await Promise.all([...srcs].map(async s => { try { const r = await fetch(base + s); if (!r.ok) { bad.push(s + ' ' + r.status); return; } const b = await createImageBitmap(await r.blob()); if (!b.width) bad.push(s + ' empty'); } catch (e) { bad.push(s + ' ' + e.message); } }));
    return { n: srcs.size, bad };
  });
  check(`all ${imgs.n} pictures load and decode`, imgs.bad.length === 0 && imgs.n > 100, imgs.bad.slice(0, 5).join('; '));
  // pictures in a chapter really show (lazy loading)
  { const r = await ev(() => { const b = document.querySelector('.tool').getBoundingClientRect(); return [b.left + 2, b.top + b.height / 2]; }); await f1At(r[0], r[1], 'window#The toolbar in detail', 'toolbar edge again (pictures)'); }
  await ev(() => { const m = document.querySelector('.gd-main'); m.scrollTop = 0; });
  await sleep(700);
  const shown = await ev(() => [...document.querySelectorAll('.gd-article img')].filter(i => i.getBoundingClientRect().top < innerHeight && i.getBoundingClientRect().bottom > 0).map(i => [i.complete, i.naturalWidth]));
  check('pictures on screen are loaded', shown.length >= 1 && shown.every(s => s[0] && s[1] > 0), JSON.stringify(shown));
  await shot('gb-toolbar-section');
});

await run('typing', async () => {
  await resetUi();
  await openDoc(guideDocSimple());
  // a number field: F1 must not type, commit, blur or lose the text
  await ev(() => window.__bs.select(['R1'])); await sleep(400);
  const fld = await centre('.insp-panel .insp-field input');
  await page.mouse.click(fld[0], fld[1]); await sleep(100);
  await page.keyboard.down('Control'); await press('a'); await page.keyboard.up('Control');
  await page.keyboard.type('4k7', { delay: 20 });
  const before = await ev(() => ({ v: document.activeElement.value, r: window.__bsHelp.param('R1', 'r') }));
  await press('F1'); await sleep(900);
  const st = await ev(() => ({ v: document.activeElement.value, tag: document.activeElement.tagName, guide: !!document.querySelector('.guide-root'), r: window.__bsHelp.param('R1', 'r'), sel: [document.activeElement.selectionStart, document.activeElement.selectionEnd] }));
  check('F1 in a number field opens the guide', st.guide, JSON.stringify(st));
  check('F1 leaves the typed text and the focus alone', st.v === '4k7' && st.tag === 'INPUT', JSON.stringify(st));
  if (!REAL) check('F1 does not commit the edit (the circuit value is unchanged)', st.r === before.r, JSON.stringify([before, st]));
  await page.keyboard.type('0', { delay: 20 });
  check('typing goes on in the field after F1', (await ev(() => document.activeElement.value)) === '4k70', await ev(() => document.activeElement.value));
  const s = await probe();
  check('the guide opened at the field\'s section (Resistor entry)', s.nav === 'dev-passive#Resistor', JSON.stringify(s));
  await press('Escape'); await sleep(100);
  // the library search field
  await ev(() => window.__bsHelp.close());
  const ls = await centre('.lib #lib-search'); await page.mouse.click(ls[0], ls[1]); await page.keyboard.type('tlv', { delay: 15 });
  await page.mouse.move(ls[0] + 20, ls[1]); await press('F1'); await sleep(700);
  const v = await ev(() => ({ v: document.querySelector('.lib #lib-search').value, f: document.activeElement.id }));
  check('F1 in the library search keeps the text and the focus', v.v === 'tlv' && v.f === 'lib-search', JSON.stringify(v));
  check('and opens the search section', (await probe()).nav === 'library#Searching');
  await ev(() => { const i = document.querySelector('.lib #lib-search'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); });
  await resetUi();
  // F1 from the keyboard: focus moves to a button, the pointer is elsewhere
  await page.mouse.move(40, 600); await sleep(50);
  await ev(() => document.querySelector('.tool button[aria-label="Wire"]').focus());
  await press('Shift'); await sleep(50);
  await press('F1'); await sleep(600);
  check('F1 follows the keyboard focus (Wire button)', (await probe()).nav === 'drawing#Wires', JSON.stringify(await probe()));
  await resetUi();
  // other hotkeys are unchanged: R places a resistor, Esc leaves it
  await ev(() => document.querySelector('.bs-editor canvas:not(.bs-gl)').focus());
  await press('r'); await sleep(200);
  check('hotkey R still starts placing a resistor', await ev(() => window.__bsHelp.state().tool === 'place'));
  await press('Escape'); await sleep(100);
});

await run('running', async () => {
  await resetUi();
  await ev(() => window.__bs.openExamplePath('basics/rc-low-pass.bsc').catch(() => {}));
  await sleep(500);
  await ev(() => { window.__bs.run('view.schematic'); });
  const t0 = await ev(() => window.__bsHelp.state().time);
  // live run: F1 over the canvas part, the clock keeps advancing
  if (await ev(() => window.__bs.run('sim.toggle') && false)) {}
  await sleep(300);
  const running = await ev(() => window.__bsHelp.state().running);
  if (!running) await ev(() => window.__bs.run('sim.toggle'));
  await sleep(500);
  const a = await ev(() => window.__bsHelp.state().time);
  const pts = await ev(() => window.__bsHelp.points());
  const p = pts.parts.find(q => q.type !== 'gnd');
  await f1At(p.at[0], p.at[1], M.TYPE_HELP[p.type], `live run: F1 over ${p.id}`);
  await sleep(600);
  const b = await ev(() => window.__bsHelp.state().time);
  check('the live simulation keeps running after F1', b > a, `${a} -> ${b}`);
  // a Simulate run in progress
  await ev(() => window.__bs.run('sim.simulate'));
  await sleep(150);
  await f1On('.tool .simbtn, .tool .simgrp .simbtn', 'accurate#Running Simulate', 'F1 while Simulate runs');
  await sleep(2500);
  const res = await ev(() => ({ err: window.__bs.analysis().error, kind: window.__bs.analysis().kind }));
  check('the Simulate run finished normally', !res.err, JSON.stringify(res));
  await ev(() => window.__bs.run('view.schematic'));
});

await run('themes', async () => {
  await resetUi();
  for (const th of ['dark', 'light']) {
    await ev(th => { const want = th === 'light'; const cur = document.documentElement.dataset.ground === 'light'; if (want !== cur) window.__bs.run(want ? 'view.theme.light' : 'view.theme.dark'); }, th); await sleep(300);
    await f1On('.menu .mbtn[data-menu="File"]', 'menus#File', `theme ${th}: open at File menu`);
    await ev(() => { document.querySelector('.gd-main').scrollTop += 0; });
    const c = await ev(() => {
      const lum = c => { const m = c.match(/[\d.]+/g).map(Number); const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
      const cr = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const bg = getComputedStyle(document.querySelector('.guide-root')).backgroundColor;
      const out = {};
      for (const [k, sel] of [['text', '.gd-article p'], ['link', '.gd-article a.m-xref, .gd-article a'], ['muted', '.gd-count, .gd-crumb, .gd-article .m-dim, .gd-article figcaption'], ['th', '.gd-article th'], ['bar', '.gd-btn']]) {
        const el = document.querySelector(sel); if (!el) { out[k] = null; continue; }
        out[k] = Math.round(cr(getComputedStyle(el).color, bg) * 10) / 10;
      }
      return out;
    });
    check(`theme ${th}: body text contrast >= 4.5`, c.text >= 4.5, JSON.stringify(c));
    check(`theme ${th}: links contrast >= 4.5`, c.link === null || c.link >= 4.5, JSON.stringify(c));
    check(`theme ${th}: muted text contrast >= 4.5`, c.muted === null || c.muted >= 4.5, JSON.stringify(c));
    await shot(`gb-guide-${th}`);
  }
  await ev(() => { if (document.documentElement.dataset.ground === 'light') window.__bs.run('view.theme.dark'); }); await sleep(200);
});

await run('small window', async () => {
  await resetUi();
  const orig = page.viewport();
  await page.setViewport({ width: 900, height: 620 }); await sleep(500);
  await f1On('.menu .mbtn[data-menu="Edit"]', 'menus#Edit', 'small window: open at Edit menu');
  const s = await ev(() => { const g = document.querySelector('.guide-float').getBoundingClientRect(); const m = document.querySelector('.gd-main'); return { w: Math.round(g.width), vw: innerWidth, right: Math.round(g.right), over: m.scrollWidth - m.clientWidth, toc: getComputedStyle(document.querySelector('.gd-toc')).display }; });
  check('small window: the panel fits the window', s.w <= s.vw && s.right <= s.vw + 1, JSON.stringify(s));
  check('small window: no sideways scrolling in the text', s.over <= 1, JSON.stringify(s));
  await shot('gb-guide-small');
  await page.setViewport({ width: 480, height: 700 }); await sleep(400);
  const t = await ev(() => { const g = document.querySelector('.guide-float')?.getBoundingClientRect(); const m = document.querySelector('.gd-main'); return { w: Math.round(g?.width ?? 0), vw: innerWidth, over: m ? m.scrollWidth - m.clientWidth : -1 }; });
  check('very narrow window (480): the panel fits, text does not scroll sideways', t.w <= t.vw && t.over <= 1, JSON.stringify(t));
  await shot('gb-guide-narrow');
  await page.setViewport(orig ?? { width: 1600, height: 1000 }); await sleep(400);
});

await run('places', async () => {
  await closeExtra(); await resetUi();
  await f1On('.menu .mbtn[data-menu="Tools"]', 'menus#Tools', 'float: open at Tools menu');
  check('default place is the floating panel', (await probe()).place === 'float');
  // dock tab
  await click('.guide-root button[aria-label="Dock tab"]'); await sleep(500);
  let s = await probe();
  check('Dock puts the guide in a tab of the dock', s.place === 'dock' && await ev(() => !!document.querySelector('.scope .stabs button.on') && document.querySelector('.scope .stabs button.on').textContent.includes('Guide')), JSON.stringify(s));
  await shot('gb-guide-dock');
  await ev(() => window.__bsHelp.close());
  await f1On('.menu .mbtn[data-menu="View"]', 'menus#View', 'dock: F1 opens the Guide tab at View menu');
  check('dock: F1 uses the dock tab', (await probe()).place === 'dock');
  // back to float
  await click('.guide-root button[aria-label="Floating panel"]'); await sleep(400);
  check('Float moves it back to a panel', (await probe()).place === 'float' && !(await ev(() => [...document.querySelectorAll('.scope .stabs button')].some(b => b.textContent.includes('Guide')))));
  // pop-out
  const before = (await browser.pages()).length;
  await click('.guide-root button[aria-label="Pop out"]'); await sleep(1500);
  let pages = await browser.pages();
  const pop = await findPop();
  check('Pop out opens a second window', !!pop, `${before} -> ${pages.length}`);
  if (pop) {
    await sleep(800);
    const ps = await popRetry(pg => probe(pg));
    check('the pop-out shows the guide with text', ps.open && ps.textLen > 100 && ps.place === 'popout', JSON.stringify(ps));
    const ok = await popRetry(pg => pg.evaluate(() => ({ styled: getComputedStyle(document.querySelector('.guide-root')).display === 'flex', bg: getComputedStyle(document.body).backgroundColor, imgs: [...document.querySelectorAll('.gd-article img')].map(i => i.src.slice(0, 40)) })));
    check('the pop-out is styled like the app', ok.styled && ok.bg !== 'rgba(0, 0, 0, 0)', JSON.stringify(ok));
    // F1 in the main window with the guide popped out: brings it forward and navigates it
    const c = await centre('.menu .mbtn[data-menu="Analysis"]');
    await page.mouse.move(c[0], c[1]); await sleep(60); await page.keyboard.press('F1'); await sleep(800);
    check('F1 with the guide popped out navigates the pop-out window', (await popRetry(pg => probe(pg))).nav === 'menus#Analysis', JSON.stringify(await popRetry(pg => probe(pg))));
    await pop.screenshot({ path: path.join(SHOTS, 'gb-guide-popout.png') }).catch(() => {});
    // search works there too
    // close it: the guide goes back to the panel next time
    await pop.close().catch(() => {}); await sleep(600);
    check('closing the pop-out leaves no guide behind', !(await probe()).open || (await probe()).place !== 'popout');
  }
  await resetUi();
});

await run('pop-out window F1', async () => {
  await closeExtra(); await resetUi();
  // the whole dock in its own window: F1 over its Bode tab opens the guide in that window
  const before = (await browser.pages()).length;
  await click('.scope .scope-h button[aria-label="Pop out the dock"]'); await sleep(1500);
  const pages = await browser.pages();
  const pop = await findPop();
  check('the dock pops out', !!pop);
  if (pop) {
    const bode = await pop.evaluate(() => { const b = [...document.querySelectorAll('.scope .stabs button')].find(b => b.textContent.trim().startsWith('Bode')); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    check('Bode tab found in the pop-out', !!bode);
    if (bode) {
      await pop.bringToFront().catch(() => {});
      await pop.mouse.move(bode[0], bode[1], { steps: 2 }); await sleep(60);
      await pop.keyboard.press('F1'); await sleep(1500);
      const s = await pop.evaluate(() => ({ guide: !!document.querySelector('.guide-root'), nav: window.opener ? null : null, article: document.querySelector('.gd-article')?.dataset.unit ?? '' }));
      const nav = await ev(() => window.__bsHelp.nav());
      check('F1 in a pop-out opens the guide in that window, at the Bode section', s.guide && nav === 'scope#Bode tab' && s.article === 'scope', JSON.stringify({ s, nav }));
      await pop.screenshot({ path: path.join(SHOTS, 'gb-guide-in-popout.png') }).catch(() => {});
      // Esc closes it there
      await pop.evaluate(() => document.querySelector('.gd-main')?.focus());
      await pop.keyboard.press('Escape'); await sleep(300);
      check('Esc in the pop-out closes the guide panel', !(await pop.evaluate(() => !!document.querySelector('.guide-root'))));
    }
    await ev(() => { const b = document.querySelector('.scope button[aria-label="Dock back"]'); b?.click(); });
    await pop.evaluate(() => [...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Dock back')?.click()).catch(() => {});
    await sleep(700);
  }
  await resetUi();
});

await run('webview2 F1', async () => {
  // a Win32 WM_KEYDOWN / WM_KEYUP for F1 posted to the WebView2 widget: it goes through the browser's own key and
  // accelerator handling, which CDP key events skip. Only the real exe has a WebView2 to test.
  if (!REAL) { console.log('   (real exe only)'); return; }
  await resetUi();
  const c = await centre('.tool .run');
  await page.mouse.move(c[0] - 3, c[1]); await page.mouse.move(c[0], c[1], { steps: 2 }); await sleep(100);
  const r = spawnSync('python', [path.join(root, 'tools/qa/post-key.py'), '--desktop', process.env.BS_DESKTOP, '--key', 'F1'], { encoding: 'utf8' });
  console.log('   post-key:', (r.stdout || r.stderr || '').trim().slice(0, 200));
  await sleep(1500);
  const s = await probe();
  check('an OS-level F1 (posted to WebView2) opens the guide at the Run section', s.open && s.nav === 'live#Run, pause, step and reset', JSON.stringify(s) + ' ' + (r.stdout || '').trim());
  const url = page.url();
  check('the window is still the app (F1 did not open a browser help page or navigate)', /tauri|localhost/.test(url), url);
});

// ---------------------------------------------------------------- end
await resetUi();
const errs = takeErrors();
const csp = await ev(() => window.__csp ?? []).catch(() => []);
check('no page errors', errs.length === 0, errs.slice(0, 4).join(' | '));
check('no CSP violations', csp.length === 0, csp.slice(0, 4).join(' | '));
const fail = results.filter(r => !r.ok);
const bySection = {};
for (const r of results) { const s = bySection[r.section] ??= { pass: 0, fail: 0 }; r.ok ? s.pass++ : s.fail++; }
console.log('\nsection results:');
for (const [k, v] of Object.entries(bySection)) console.log(`  ${k.padEnd(20)} ${v.pass} pass, ${v.fail} fail`);
console.log(`\n${results.length - fail.length} of ${results.length} checks passed${fail.length ? `, ${fail.length} FAILED` : ''} (${REAL ? 'real desktop exe' : 'browser'})`);
writeFileSync(path.join(SHOTS, 'gb-help-results.json'), JSON.stringify({ real: REAL, results }, null, 1));
await browser.close().catch(() => {});
process.exit(fail.length ? 1 : 0);

// ---------------------------------------------------------------- test circuits
function guideDocSimple() {
  return { bsc: 1, name: 'F1 help: RC', sim: { dt: 2e-6, speed: 0.05, vRange: 6 }, parts: [
    { id: 'V1', type: 'vsin', pins: [[6, 6], [6, 12]], p: { amp: 5, freq: 1000 } },
    { id: 'R1', type: 'res', pins: [[6, 6], [14, 6]], p: { r: 1000 } },
    { id: 'C1', type: 'cap', pins: [[14, 6], [14, 12]], p: { c: 1e-7 } },
    { id: 'G1', type: 'gnd', pins: [[10, 12]] }],
  wires: [[6, 12, 14, 12], [10, 12, 10, 12]], labels: [{ name: 'OUT', at: [14, 6] }], probes: [] };
}
function guideDocCanvas() {
  // a source, two resistors, a diode, a cap, a ground, a net label, a power flag, an unconnected pin and a floating net
  return { bsc: 1, name: 'F1 help: canvas', sim: { dt: 2e-6, speed: 0.05, vRange: 6 }, parts: [
    { id: 'V1', type: 'vdc', pins: [[6, 6], [6, 14]], p: { v: 5 } },
    { id: 'R1', type: 'res', pins: [[6, 6], [14, 6]], p: { r: 1000 } },
    { id: 'D1', type: 'diode', pins: [[14, 6], [14, 14]], p: {} },
    { id: 'C1', type: 'cap', pins: [[22, 6], [22, 14]], p: { c: 1e-7 } },
    { id: 'R2', type: 'res', pins: [[26, 6], [34, 6]], p: { r: 2200 } },
    { id: 'U1', type: 'opamp', variant: '3pin', pins: [[40, 6], [40, 10], [48, 8]], p: {} },
    { id: 'G1', type: 'gnd', pins: [[10, 14]] }],
  wires: [[6, 14, 14, 14], [14, 6, 22, 6], [22, 14, 14, 14]], labels: [{ name: 'MID', at: [18, 6] }], power: [{ net: 'VCC', at: [6, 2] }], probes: [] };
}
