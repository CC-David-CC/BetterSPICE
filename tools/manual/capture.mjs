#!/usr/bin/env node
// User-manual screenshots: every feature, headless, against a running UI (vite preview).
// Writes docs/manual/img/<scene>.jpg (1600x1000 window, deviceScaleFactor 1.5) and docs/manual/img/meta.json
// (window regions for the callout figure, the command list, failed scenes).
//   node tools/manual/capture.mjs [--url http://localhost:4410/] [--only=<substring>]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const require = createRequire(path.join(root, 'ui', 'package.json'));
const puppeteer = require('puppeteer-core');
const args = process.argv.slice(2);
const val = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const URL0 = val('--url') ?? 'http://localhost:4410/';
const only = args.find(a => a.startsWith('--only='))?.split('=')[1];
const outDir = path.join(root, 'docs', 'manual', 'img');
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const W = 1600, H = 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
mkdirSync(outDir, { recursive: true });

// ---- step helpers (each returns page => Promise)
const ev = (fn, ...a) => page => page.evaluate(fn, ...a);
const wait = ms => () => sleep(ms);
const ex = file => [ev(f => window.__bs.openExamplePath(f), file), wait(900)];
const warm = s => ev(s => window.__bs.warm(s), s);
const pause = ev(() => window.__bs.pause());
const run = id => ev(id => window.__bs.run(id), id);
const key = (k, mod) => async page => { if (mod) await page.keyboard.down(mod); await page.keyboard.press(k); if (mod) await page.keyboard.up(mod); await sleep(400); };
const dock = t => ev(t => window.__bs.dock(t), t);
const select = ids => ev(ids => window.__bs.select(ids), ids);
const view = m => run('view.' + m);
const clickText = (src, sel = 'button, [role=tab], [role=menuitem], a, label, .cat') => async page => {
  const ok = await page.evaluate((src, sel) => {
    const re = new RegExp(src);
    const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const el = [...document.querySelectorAll(sel)].filter(vis).find(b => re.test((b.innerText || b.getAttribute('aria-label') || '').trim()));
    if (el) el.click();
    return !!el;
  }, src, sel);
  if (!ok) throw new Error('nothing to click matching ' + src);
  await sleep(400);
};
/** page pixel of a part's centre (mean of its pins) */
const partXY = (page, id) => page.evaluate(id => {
  const e = window.__bsEditor, r = e.canvas.getBoundingClientRect();
  const p = window.__bsState.C.doc.peek().parts.find(x => x.id === id);
  if (!p) return null;
  const pins = p.pins ?? [p.at];
  const gx = pins.reduce((a, q) => a + q[0], 0) / pins.length, gy = pins.reduce((a, q) => a + q[1], 0) / pins.length;
  return [r.left + e.ox + gx * 20 * e.scale, r.top + e.oy + gy * 20 * e.scale];
}, id);
const rightClickPart = id => async page => { const xy = await partXY(page, id); if (!xy) throw new Error('no part ' + id); await page.mouse.click(xy[0], xy[1], { button: 'right' }); await sleep(500); };
const firstOf = types => ev(t => window.__bs.firstPartOfType(t), types);
const analysis = (k, params = {}) => [...Object.entries(params).map(([p, v]) => ev((k, p, v) => window.__bs.setAnalysisParam(k, p, v), k, p, v)), ev(k => window.__bs.runAnalysis(k), k), wait(1800)];
const setup = k => [ev(k => window.__bs.setup(k), k), wait(700)];
const menu = name => [async page => { const b = await page.$(`nav.menu button[data-menu="${name}"]`); if (!b) throw new Error('no menu ' + name); await b.click(); await sleep(500); }];

// clip helpers: a CSS selector, or a function returning a rect
const clipSel = (sel, pad = 0, maxH = 0) => page => page.evaluate((sel, pad, maxH) => {
  const els = [...document.querySelectorAll(sel)].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  if (!els.length) return null;
  const rs = els.map(e => e.getBoundingClientRect());
  const x = Math.max(0, Math.min(...rs.map(r => r.left)) - pad), y = Math.max(0, Math.min(...rs.map(r => r.top)) - pad);
  const height = Math.min(innerHeight - y, Math.max(...rs.map(r => r.bottom)) - y + pad);
  return { x, y, width: Math.min(innerWidth - x, Math.max(...rs.map(r => r.right)) - x + pad), height: maxH ? Math.min(maxH, height) : height };
}, sel, pad, maxH);
const clipBox = (x, y, width, height) => () => ({ x, y, width, height });

const BROKEN = {
  bsc: 1, name: 'Broken divider', description: 'C2 leaves the middle node without a DC path to ground.', sim: { dt: 1e-5, speed: 0.01, vRange: 10 },
  parts: [
    { id: 'V1', type: 'vdc', pins: [[4, 4], [4, 12]], p: { v: 10 } }, { id: 'R1', type: 'res', pins: [[8, 2], [14, 2]], p: { r: 1000 } },
    { id: 'R2', type: 'res', pins: [[16, 6], [16, 12]], p: { r: 2200 } }, { id: 'C1', type: 'cap', pins: [[18, 2], [24, 2]], p: { c: 1e-6 } },
    { id: 'C2', type: 'cap', pins: [[24, 6], [24, 12]], p: { c: 1e-6 } }, { id: 'GND', type: 'gnd', pins: [[4, 12]] },
  ],
  wires: [[4, 4, 4, 2], [4, 2, 8, 2], [14, 2, 16, 2], [16, 2, 18, 2], [16, 2, 16, 6], [24, 2, 24, 6], [4, 12, 16, 12], [16, 12, 24, 12]],
  labels: [], probes: [],
};
const HP = 'filters/active-high-pass.bsc';

const SCENES = [
  // ---- the window
  { name: 'window', steps: [warm(0.12), select(['U1']), wait(1500)], regions: true },
  { name: 'window-light', steps: [run('view.theme'), warm(0.12), select(['C1']), wait(1500)] },
  ...['File', 'Edit', 'View', 'Place', 'Simulate', 'Analysis', 'Tools', 'Examples', 'Help'].map(m => ({ name: 'menu-' + m.toLowerCase(), steps: [pause, ...menu(m)], clip: clipSel('nav.menu .drop, nav.menu .mbtn[aria-expanded=true]', 10) })),
  { name: 'palette', steps: [pause, key('k', 'Control'), wait(500)] },
  { name: 'shortcuts', steps: [pause, key('?'), wait(600)] },
  { name: 'about', steps: [pause, run('help.about'), wait(600)] },
  { name: 'toolbar', steps: [warm(0.05), wait(300)], clip: clipSel('div.tool') },
  { name: 'statusbar', steps: [warm(0.05), wait(300)], clip: page => page.evaluate(() => ({ x: 0, y: innerHeight - 30, width: innerWidth, height: 30 })) },
  // ---- library and placing
  { name: 'library', steps: [pause, wait(300)], clip: clipSel('aside.lib', 0, 600) },
  { name: 'library-search', steps: [pause, async page => { await page.click('aside.lib input'); await page.keyboard.type('TLV9062'); await sleep(1500); }], clip: clipSel('aside.lib', 0, 600) },
  { name: 'library-search-mosfet', steps: [pause, async page => { await page.click('aside.lib input'); await page.keyboard.type('IRLZ44'); await sleep(1500); }], clip: clipSel('aside.lib', 0, 600) },
  { name: 'placing', steps: [pause, async page => { await page.mouse.move(760, 420); await page.keyboard.press('r'); await page.mouse.move(800, 430); await sleep(300); await page.mouse.move(820, 440); await sleep(500); }] },
  { name: 'context-menu', steps: [pause, rightClickPart('U1'), wait(400)] },
  { name: 'inspector', steps: [warm(0.12), select(['U1']), wait(1200)], clip: clipSel('aside.side', 0, 560) },
  { name: 'inspector-resistor', steps: [...ex(HP), warm(0.01), ev(() => { const r = window.__bs.firstPartOfType(['res']); window.__bs.select([r]); }), wait(1200)], clip: clipSel('aside.side', 0, 560) },
  { name: 'measurements', steps: [warm(0.12), wait(1000)], clip: clipSel('.meas-panel', 0, 470) },
  { name: 'overview', steps: [warm(0.05), clickText('^Overview$'), wait(800)] },
  { name: 'hierarchy', steps: [warm(0.05), ev(() => window.__bs.sheetDemo()), wait(1500)] },
  { name: 'voltage-colours', steps: [run('view.vcolor'), warm(0.12), wait(1200)] },
  // ---- live simulation
  { name: 'live-run', steps: [...ex(HP), warm(0.02), wait(1500)] },
  { name: 'scope', steps: [...ex(HP), warm(0.02), dock('none'), run('view.scope'), wait(1500)], clip: page => page.evaluate(() => ({ x: 280, y: Math.round(innerHeight * 0.68), width: 1000, height: Math.round(innerHeight * 0.32) - 26 })) },
  { name: 'scope-menu', steps: [...ex(HP), warm(0.02), run('view.scope'), wait(800), async page => { await page.mouse.click(780, Math.round(H * 0.84), { button: 'right' }); await sleep(600); }] },
  { name: 'bode-dock', steps: [...ex(HP), warm(0.02), run('view.bode'), wait(1500)] },
  { name: 'fft-dock', steps: [...ex('oscillators/wien-bridge-diode-limited.bsc'), warm(0.05), run('view.fft'), wait(1500)] },
  { name: 'logic', steps: [...ex('digital-and-mixed/binary-counter-leds.bsc'), warm(0.02), dock('logic'), wait(2000)] },
  { name: 'diagnostics', steps: [ev(d => window.__bs.openDocJson(d, 'broken-divider.bsc'), BROKEN), wait(900), dock('diagnostics'), wait(600), ev(() => window.__bs.clickDiag()), run('view.fit'), wait(1500)] },
  { name: 'console-code', steps: [...ex('digital-control/digital-pi-buck.bsc'),
    ev(() => { const c = window.__bs.firstPartOfType(['ctrl']); return c && window.__bs.patchCode(c, 'pwm(0, 100000.0, duty);', '\n    if (t * 2000.0) % 1.0 < 0.05 { log("vout=" + vout + " duty=" + duty); }', ''); }),
    wait(300), warm(0.004), ev(() => { const c = window.__bs.firstPartOfType(['ctrl']); if (c) window.__bs.select([c]); }), dock('console'), wait(1500),
    ev(() => { const b = [...document.querySelectorAll('.insp-tabs button')].find(x => x.textContent === 'Code'); b?.click(); }), wait(800)] },
  { name: 'tline', steps: [warm(0.02), ev(() => window.__bs.addTline('tline', 'microstrip')), wait(1200)], clip: clipSel('aside.side', 0, 560) },
  { name: 'tline-diff', steps: [warm(0.02), ev(() => window.__bs.addTline('tline_diff', 'microstrip')), wait(1200)], clip: clipSel('aside.side', 0, 560) },
  // ---- simulate and analyses
  ...['tran', 'ac', 'dc', 'op', 'step', 'fft'].map(k => ({ name: 'setup-' + k, steps: [...ex(HP), pause, ...setup(k)] })),
  { name: 'analysis-tran', steps: [...ex(HP), warm(0.01), ...analysis('tran', { stop: '20m' })] },
  { name: 'analysis-ac', steps: [...ex(HP), ...analysis('ac')] },
  { name: 'analysis-dc', steps: [...ex('basics/voltage-divider.bsc'), ...analysis('dc')] },
  { name: 'analysis-op', steps: [...ex(HP), ...analysis('op')] },
  { name: 'analysis-step', steps: [...ex('basics/rc-charge.bsc'), ev(() => { const r = window.__bs.firstPartOfType(['res']); window.__bs.setAnalysisParam('step', 'param', r + '.r'); window.__bs.setAnalysisParam('step', 'values', '1k, 2.2k, 4.7k, 10k'); }), ...analysis('step')] },
  { name: 'analysis-fft', steps: [...ex('oscillators/wien-bridge-diode-limited.bsc'), ...analysis('fft')] },
  { name: 'simulate-f5', steps: [...ex(HP), pause, key('F5'), wait(4500)] },
  { name: 'split-crossprobe', steps: [...ex(HP), warm(0.01), ...analysis('tran', { stop: '20m' }), view('split'), wait(600), ev(() => window.__bs.crossProbe()), wait(1800)] },
  // ---- models and parts
  { name: 'model-library', steps: [...ex('switching-converters/sync-buck.bsc'), warm(0.002), ev(() => { const m = window.__bs.firstPartOfType(['nmos', 'pmos']); if (m) window.__bs.model(m, 'library'); }), wait(3500)] },
  { name: 'model-quick', steps: [...ex('switching-converters/sync-buck.bsc'), pause, ev(() => { const m = window.__bs.firstPartOfType(['nmos', 'pmos']); if (m) window.__bs.model(m, 'quick'); }), wait(1500)] },
  { name: 'model-advanced', steps: [...ex('switching-converters/sync-buck.bsc'), pause, ev(() => { const m = window.__bs.firstPartOfType(['nmos', 'pmos']); if (m) window.__bs.model(m, 'advanced'); }), wait(1500)] },
  ...[0, 1, 2, 3, 4, 5, 6].map(s => ({ name: 'wizard-' + s, steps: [pause, ev(s => window.__bs.wizard(s), s), wait(1300)] })),
  { name: 'symbol-editor', steps: [pause, run('tools.symbolEditor'), wait(1500)] },
  { name: 'my-parts', steps: [pause, run('tools.myParts'), wait(1500)] },
  // ---- files, import, export, examples, AI
  { name: 'examples', steps: [warm(0.1), key('e'), wait(900)] },
  { name: 'import-report', steps: [pause, ev(() => window.__bs.importDemo()), wait(900)] },
  { name: 'export-image', steps: [pause, run('file.exportPng'), wait(900)] },
  { name: 'export-netlist', steps: [pause, run('file.exportNetlist'), wait(900)] },
  { name: 'ai-presence', steps: [warm(0.1), dock('activity'), ev(() => window.__bs.presence()), ev(() => window.__bs.aiOps()), wait(1300)] },
  // ---- second edition: the inspector for sources, wires and pots, scope stats, cursors, step over AC, model preview, pin list
  { name: 'insp-funcgen', steps: [ev(d => window.__bs.openDocJson(d, 'funcgen.bsc'), one('vfunc', 'square', { freq: 1000, vpp: 5, duty: 0.3 })), wait(900), warm(0.002), select(['X1']), wait(1200)], clip: clipSel('aside.side', 0, 640) },
  { name: 'insp-sine', steps: [ev(d => window.__bs.openDocJson(d, 'sine.bsc'), one('vsin', undefined, { amp: 2, freq: 1000, offset: 1 })), wait(900), warm(0.002), select(['X1']), wait(1200)], clip: clipSel('aside.side', 0, 640) },
  { name: 'insp-pwl', steps: [ev(d => window.__bs.openDocJson(d, 'pwl.bsc'), one('vpwl', undefined, { points: [[0, 0], [1e-3, 5], [2e-3, 5], [3e-3, 0]] })), wait(900), warm(0.002), select(['X1']), wait(1200)], clip: clipSel('aside.side', 0, 640) },
  { name: 'insp-wire', steps: [ev(d => window.__bs.openDocJson(d, 'wire.bsc'), wireDoc()), wait(900), warm(0.002), select(['X1']), wait(1200)], clip: clipSel('aside.side', 0, 700) },
  { name: 'insp-pot', steps: [ev(d => window.__bs.openDocJson(d, 'pot.bsc'), potDoc()), wait(900), warm(0.01), select(['P1']), wait(1200)], clip: clipSel('aside.side', 0, 560) },
  { name: 'tline-coax', steps: [warm(0.02), ev(() => window.__bs.addTline('tline', 'coax')), wait(1200)], clip: clipSel('aside.side', 0, 640) },
  { name: 'scope-stats', steps: [...ex(HP), warm(0.02), run('view.scope'), wait(800), async page => { await page.mouse.click(780, Math.round(H * 0.84), { button: 'right' }); await sleep(500); }, clickText('^Show stats'), wait(1500)], clip: page => page.evaluate(() => ({ x: 280, y: Math.round(innerHeight * 0.66), width: 1040, height: Math.round(innerHeight * 0.34) - 26 })) },
  { name: 'analysis-cursors', steps: [...ex(HP), warm(0.01), ...analysis('tran', { stop: '5m' }), clickText('^Cursors$', 'button'), wait(1200)] },
  // paused scope: the master Go to bar under the scopes, playhead in the middle of the history
  { name: 'scope-scrub', steps: [...ex(HP), warm(0.02), dock('none'), run('view.scope'), wait(1500), pause, wait(600), async page => {
    await page.evaluate(() => { const r = document.querySelector('.scope-scrub .ws-r'); if (!r) return; const mid = (Number(r.min) * 0.4 + Number(r.max) * 0.6); r.value = String(mid); r.dispatchEvent(new Event('input', { bubbles: true })); });
    await sleep(600);
  }], clip: page => page.evaluate(() => ({ x: 280, y: Math.round(innerHeight * 0.62), width: 1040, height: Math.round(innerHeight * 0.38) - 26 })) },
  // Analysis view: Go to a time, the playhead with every trace's value
  { name: 'analysis-goto', steps: [...ex(HP), warm(0.01), ...analysis('tran', { stop: '5m' }), async page => {
    await page.click('#ws-time', { clickCount: 3 }); await page.type('#ws-time', '2.5m'); await page.keyboard.press('Enter'); await sleep(800);
  }] },
  { name: 'analysis-step-ac', steps: [...ex(HP), ev(() => { const c = window.__bs.firstPartOfType(['cap']); window.__bs.setAnalysisParam('step', 'param', c + '.c'); window.__bs.setAnalysisParam('step', 'values', '10n, 22n, 47n, 100n'); window.__bs.setAnalysisParam('step', 'base', 'ac'); }), ...analysis('step')] },
  { name: 'model-preview', steps: [...ex(HP), pause, ev(() => { const u = window.__bs.firstPartOfType(['opamp']); if (u) window.__bs.model(u, 'library'); }), wait(2500), async page => {
    const inp = await page.$('.modal input[type=search], .modal input'); if (inp) { await inp.click(); await page.keyboard.type('TLV9062'); await sleep(2500); }
    await page.evaluate(() => { const r = [...document.querySelectorAll('.modal li, .modal [role=option], .modal .row, .modal tr')].find(x => /TLV9062/i.test(x.textContent || '')); r?.click(); }); await sleep(1200); }] },
  { name: 'symbol-pins', steps: [pause, run('tools.symbolEditor'), wait(1200), async page => {
    const ta = await page.$('textarea'); if (ta) { await ta.click(); await page.keyboard.type('1 VIN in\n2 GND gnd\n3 EN in\n4 NC nc\n5 VOUT out'); }
    await sleep(300); }, clickText('Auto-place pins'), wait(900)] },
];
// a one-part circuit: the part X1 across a load, for inspector pictures
function one(type, variant, p) {
  return { bsc: 1, name: type, sim: { dt: 1e-6, speed: 0.001, vRange: 10 }, parts: [
    { id: 'X1', type, ...(variant ? { variant } : {}), pins: [[10, 6], [10, 14]], p },
    { id: 'R1', type: 'res', pins: [[16, 6], [16, 14]], p: { r: 1000 } }, { id: 'GND', type: 'gnd', pins: [[10, 14]] }],
    wires: [[10, 6, 16, 6], [10, 14, 16, 14]], labels: [], probes: [{ label: 'V X1', kind: 'v', at: [10, 6] }] };
}
function wireDoc() { return { bsc: 1, name: 'wire', sim: { dt: 1e-6, speed: 0.01, vRange: 13 }, parts: [
  { id: 'V1', type: 'vdc', pins: [[4, 4], [4, 14]], p: { v: 12 } }, { id: 'X1', type: 'wireseg', pins: [[8, 4], [16, 4]], p: { len: 2, mm2: 1.5 } },
  { id: 'R1', type: 'res', pins: [[20, 4], [20, 14]], p: { r: 4 } }, { id: 'GND', type: 'gnd', pins: [[4, 14]] }],
  wires: [[4, 4, 8, 4], [16, 4, 20, 4], [4, 14, 20, 14]], labels: [], probes: [] }; }
function potDoc() { return { bsc: 1, name: 'pot', sim: { dt: 1e-6, speed: 0.01, vRange: 10 }, parts: [
  { id: 'V1', type: 'vdc', pins: [[4, 4], [4, 14]], p: { v: 10 } },
  { id: 'P1', type: 'pot', pins: [[12, 4], [12, 14], [14, 9]], p: { r: 10000, pos: 0.3 } },
  { id: 'R1', type: 'res', pins: [[20, 9], [20, 14]], p: { r: 100000 } }, { id: 'GND', type: 'gnd', pins: [[4, 14]] }],
  wires: [[4, 4, 12, 4], [4, 14, 12, 14], [14, 9, 20, 9], [12, 14, 20, 14]], labels: [], probes: [] }; }

async function regions(page) {
  return page.evaluate(() => {
    const box = el => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width && r.height ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; };
    const q = s => document.querySelector(s);
    const tabsRow = [...document.querySelectorAll('button, [role=tab]')].find(b => /^Scope$/.test(b.innerText?.trim() ?? '') && b.getBoundingClientRect().top > innerHeight * 0.5);
    let dockEl = tabsRow; while (dockEl && dockEl.parentElement && dockEl.getBoundingClientRect().height < 150) dockEl = dockEl.parentElement;
    const status = [...document.querySelectorAll('footer, .status, .statusbar, [class*=status]')].map(box).filter(b => b && b.y > innerHeight - 40 && b.w > innerWidth * 0.6)[0] ?? { x: 0, y: innerHeight - 26, w: innerWidth, h: 26 };
    return {
      menu: box(q('nav.menu')), viewsw: box(q('.viewsw')), toolbar: box(q('div.tool')), simgrp: box(q('.simgrp')), library: box(q('aside.lib')),
      canvas: box(q('main.canvas')), inspector: box(q('.insp-panel')), measurements: box(q('.meas-panel')), dock: box(dockEl), status,
    };
  });
}

async function main() {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--font-render-hinting=none'] });
  const meta = existsSync(path.join(outDir, 'meta.json')) ? JSON.parse(readFileSync(path.join(outDir, 'meta.json'), 'utf8')) : {};
  meta.failed = []; meta.taken = meta.taken ?? {};
  try {
    for (const sc of SCENES) {
      if (only && !sc.name.includes(only)) continue;
      const page = await browser.newPage();
      const errs = [];
      page.on('pageerror', e => errs.push(e.message));
      page.on('dialog', d => d.dismiss().catch(() => {}));
      await page.setViewport({ width: W, height: H, deviceScaleFactor: 1.5 });
      try {
        await page.goto(URL0 + '?e2e=1', { waitUntil: 'load', timeout: 60000 });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForFunction(() => !!window.__bs && !!window.__bsEditor, { timeout: 30000 });
        await sleep(1200);
        for (const st of sc.steps) await st(page);
        if (sc.regions) meta.regions = await regions(page);
        if (sc.name === 'window') meta.commands = await page.evaluate(() => window.__bs.commands());
        let clip = sc.clip ? await sc.clip(page) : null;
        if (sc.clip && !clip && !sc.fallbackFull) throw new Error('clip target not found');
        const file = path.join(outDir, sc.name + '.jpg');
        await page.screenshot({ path: file, type: 'jpeg', quality: 88, ...(clip ? { clip } : {}) });
        meta.taken[sc.name] = { w: Math.round((clip?.width ?? W)), h: Math.round((clip?.height ?? H)), errors: errs.slice(0, 3) };
        console.log(`✓ ${sc.name}${clip ? ' (clip)' : ''}${errs.length ? '  page errors: ' + errs.join('; ').slice(0, 200) : ''}`);
      } catch (e) { meta.failed.push({ name: sc.name, error: String(e.message).slice(0, 300) }); console.log(`! ${sc.name}: ${e.message}`); }
      await page.close();
    }
  } finally { await browser.close(); }
  meta.examples = readdirSync(path.join(root, 'examples'), { withFileTypes: true }).filter(d => d.isDirectory())
    .map(d => ({ category: d.name, files: readdirSync(path.join(root, 'examples', d.name)).filter(f => f.endsWith('.bsc')) }));
  writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 1));
  console.log(`\n${Object.keys(meta.taken).length} shots, ${meta.failed.length} failed`);
}
main().catch(e => { console.error(e); process.exit(2); });
