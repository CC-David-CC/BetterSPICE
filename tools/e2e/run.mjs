// BetterSPICE end-to-end suite: builds the UI, serves it with `vite preview`, drives it with puppeteer-core + Chrome.
// Usage: node tools/e2e/run.mjs [--no-build] [--url http://localhost:4173/] [--filter text] [--headful]
// Exits 1 when any check fails; every failure prints the exact reason.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const ui = path.join(root, 'ui');
const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const has = n => args.includes(n);
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 4173 + Math.floor(Math.random() * 300);
let url = opt('--url');
const filter = opt('--filter');

const puppeteer = (await import(pathToFileURL(path.join(ui, 'node_modules', 'puppeteer-core', 'lib', 'puppeteer', 'puppeteer-core.js')).href)).default;

/* ------------------------------------------------------------ server */
let server = null;
if (!url) {
  if (!has('--no-build')) {
    console.log('e2e: building the UI (vite build)…');
    const r = spawnSync(process.platform === 'win32' ? 'npx.cmd vite build' : 'npx vite build', { cwd: ui, stdio: ['ignore', 'ignore', 'inherit'], shell: true });
    if (r.status !== 0) { console.error('e2e: vite build failed'); process.exit(1); }
  }
  server = spawn(`${process.platform === 'win32' ? 'npx.cmd' : 'npx'} vite preview --port ${PORT} --strictPort`, { cwd: ui, shell: true });
  server.stdout.on('data', () => {}); server.stderr.on('data', d => process.stderr.write(d));
  url = `http://localhost:${PORT}/`;
  for (let k = 0; k < 100; k++) {
    try { const r = await fetch(url); if (r.ok) break; } catch { /* starting */ }
    await new Promise(r => setTimeout(r, 200));
  }
}
const stop = () => { if (server) { try { process.platform === 'win32' ? spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F']) : server.kill(); } catch { /* gone */ } } };

/* ------------------------------------------------------------ harness */
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const browser = await puppeteer.launch({ executablePath: CHROME, headless: !has('--headful'), args: ['--window-size=1600,1000'] });
const page = await browser.newPage();
// downloads the checks trigger (netlist / CSV export) go to a temp folder, not the user's Downloads
{
  const os = await import('node:os');
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-e2e-dl-'));
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl }).catch(() => cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dl }));
  process.on('exit', () => { try { fs.rmSync(dl, { recursive: true, force: true }); } catch { /* ignore */ } });
}
await page.setViewport({ width: 1600, height: 1000 });
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !/favicon|404|WebSocket|ERR_CONNECTION_REFUSED/.test(m.text())) pageErrors.push(m.text()); });
const ev = (fn, ...a) => page.evaluate(fn, ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** linear slider position of v between lo and hi (inspector parameter sliders) */
const slPosOf = (v, lo, hi) => (v - lo) / (hi - lo);
async function boot() {
  await page.goto(url + '?e2e=1', { waitUntil: 'networkidle0', timeout: 60000 });
  await page.waitForFunction(() => !!window.__bsState && !!window.__bsEditor, { timeout: 30000 });
  await sleep(800);
}
const scr = (gx, gy) => ev((gx, gy) => { const e = window.__bsEditor, r = e.canvas.getBoundingClientRect(); return [r.left + e.ox + gx * 20 * e.scale, r.top + e.oy + gy * 20 * e.scale]; }, gx, gy);
const key = async (k, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.keyboard.press(k); for (const m of [...mods].reverse()) await page.keyboard.up(m); };
const run = async (name, fn) => {
  if (filter && !name.toLowerCase().includes(filter.toLowerCase())) return;
  try { await fn(); } catch (e) { check(name, false, 'exception: ' + (e && e.message ? e.message : String(e))); }
};

try {
  await boot();
  check('app boots with the editor canvas', true);

  /* ---------------------------------------------------------- examples */
  await run('examples', async () => {
    const files = [];
    const walk = d => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) { if (f !== '_src') walk(p); } else if (f.endsWith('.bsc')) files.push(p); } };
    walk(path.join(root, 'examples'));
    let pass = 0;
    const overlapping = [];
    for (const f of files) {
      const json = fs.readFileSync(f, 'utf8');
      const r = await ev(async json => {
        const { C, S } = window.__bsState;
        const ok = C.openDoc(json, 'x.bsc');
        S.play();
        const t0 = S.time.peek();
        await new Promise(r => setTimeout(r, 600));
        const errs = S.diags.peek().filter(d => d.severity === 'error').map(d => d.code + ' ' + d.message);
        // B-05: net labels, power flags, globals / ports and probe tags never cover part bodies, part labels or each other
        const e = window.__bsEditor, geo = e.ensureGeo(), items = [];
        for (const [id, lb] of geo.labels) items.push({ k: 'label ' + id, owner: id, r: [lb.x, lb.y, lb.x + lb.w, lb.y + lb.h] });
        for (const nl of geo.netLabels) items.push({ k: 'net ' + nl.name, owner: null, r: [nl.x, nl.y, nl.x + nl.w, nl.y + nl.h] });
        for (const x of geo.extras) if (/power|global|port/.test(x.kind)) items.push({ k: x.kind + ' ' + x.id, owner: null, r: x.box });
        for (let i = 0; i < e.probeHits.length; i += 2) items.push({ k: 'probe ' + e.probeHits[i].label, owner: null, r: e.probeHits[i].r });
        const ov = (a, b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 3 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 3;
        const overlaps = [];
        for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) if (!(items[i].owner && items[j].owner) && ov(items[i].r, items[j].r)) overlaps.push(items[i].k + ' × ' + items[j].k);
        for (const b of items) for (const g of geo.parts) if (g.part.id !== b.owner && g.part.type !== 'gnd' && ov(b.r, g.box)) overlaps.push(b.k + ' × body ' + g.part.id);
        return { ok, errs, moved: S.time.peek() > t0, halted: S.halted.peek(), engine: S.engineName.peek(), overlaps };
      }, json);
      if (r.overlaps.length) overlapping.push(`${path.basename(f)}: ${r.overlaps.slice(0, 3).join('; ')}`);
      const rel = path.relative(path.join(root, 'examples'), f).replace(/\\/g, '/');
      const good = r.ok && !r.errs.length && r.moved;
      if (good) pass++;
      else check(`example ${rel}`, false, !r.ok ? 'did not open' : r.errs.length ? r.errs.join(' | ') : 'time did not move' + (r.halted ? ' (halted)' : ''));
    }
    check(`examples open with zero error diags and moving time (${pass}/${files.length})`, pass === files.length);
    check(`examples: no net label / flag / probe tag over a part body, part label or another label (${files.length - overlapping.length}/${files.length} clean)`, !overlapping.length, overlapping.slice(0, 6).join(' | '));
  });

  /* ---------------------------------------------------------- editing */
  await run('editing', async () => {
    await boot();
    const st = () => ev(() => { const { C } = window.__bsState; const d = C.doc.peek(); return { parts: d.parts.length, wires: d.wires.length, sel: C.selection.peek(), last: C.activity.peek().slice(-1)[0]?.summary || '', rl: d.parts.find(p => p.id === 'RL')?.pins }; });
    const s0 = await st();
    let [x, y] = await scr(30, 24); await page.mouse.click(x, y); // focus canvas
    await key('Escape');
    await key('r'); await page.mouse.move(x, y); await sleep(50); await page.mouse.click(x, y); await key('Escape');
    const s1 = await st(); check('place a resistor with R + click', s1.parts === s0.parts + 1, `parts ${s0.parts} → ${s1.parts}`);
    await key('w'); [x, y] = await scr(32, 24); await page.mouse.click(x, y); [x, y] = await scr(36, 20); await page.mouse.move(x, y); [x, y] = await scr(36, 16); await page.mouse.click(x, y); await key('Escape');
    const s2 = await st(); check('draw a wire with W', s2.wires > s1.wires, `wires ${s1.wires} → ${s2.wires}`);
    [x, y] = await scr(36, 10); await page.mouse.move(x, y); await page.mouse.down(); const [x2, y2] = await scr(38, 10); await page.mouse.move(x2, y2, { steps: 6 }); await page.mouse.up();
    const s3 = await st(); check('drag a part moves it (rubber-band wires)', JSON.stringify(s3.rl) === '[[38,4],[38,16]]', `RL pins ${JSON.stringify(s3.rl)}`);
    await key('z', ['Control']);
    const s4 = await st(); check('Ctrl+Z undoes the move', JSON.stringify(s4.rl) === '[[36,4],[36,16]]', `RL pins ${JSON.stringify(s4.rl)}`);
    await key('y', ['Control']); await key('z', ['Control']);
    [x, y] = await scr(36, 10); await page.mouse.click(x, y); await key('r', ['Control']);
    const s5 = await st(); check('Ctrl+R rotates the selection', s5.last.startsWith('Rotated'), s5.last);
    await key('Delete');
    const s6 = await st(); check('Delete removes the selection', s6.parts === s5.parts - 1, `parts ${s5.parts} → ${s6.parts}`);
  });

  /* ---------------------------------------------------------- probe -> scope */
  await run('probe', async () => {
    await boot();
    const before = await ev(() => window.__bsState.S.traces.peek().probes.length);
    await key('Escape'); await key('p');
    const [x, y] = await scr(57, 10); await page.mouse.click(x, y); await key('Escape');
    await ev(() => window.__bsState.S.play());
    await sleep(500);
    const r = await ev(() => { const t = window.__bsState.S.traces.peek(); const j = t.probes.length - 1; let n = 0; for (let k = 0; k < t.store.count; k++) if (Number.isFinite(t.store.v[j]?.[k])) n++; return { n: t.probes.length, label: t.probes[j]?.label, samples: n }; });
    check('P tool adds a probe that records a scope trace', r.n === before + 1 && r.samples > 5, `${r.label}: ${r.samples} samples`);
  });

  /* ---------------------------------------------------------- switch */
  await run('switch', async () => {
    await boot();
    const read = () => ev(async () => { const { S } = window.__bsState; S.pause(); await S.step(400); return S.partReading('RL').i; });
    const i0 = await read();
    const [x, y] = await scr(30.5, 4); await page.mouse.click(x, y);
    await sleep(100);
    const i1 = await read(); await ev(() => window.__bsState.S.step(4000)); const i2 = await read();
    check('clicking SW1 changes the RL current', Math.abs(i2 - i0) > 1e-3 || Math.abs(i1 - i0) > 1e-3, `I(RL) ${i0.toExponential(3)} → ${i2.toExponential(3)}`);
  });

  /* ---------------------------------------------------------- sheets */
  await run('sheets', async () => {
    await boot();
    const r = await ev(async () => {
      const { C, S } = window.__bsState;
      C.select(['U1', 'C2', 'R3', 'LED1', 'R2']);
      const id = C.createSubcircuitFromSelection('LDO stage');
      await new Promise(r => setTimeout(r, 200));
      S.pause(); await S.step(2000);
      return { id, errs: S.diags.peek().filter(d => d.severity === 'error').map(d => d.message), sheet: C.root.peek().sheets?.[0] };
    });
    check('create subcircuit from selection', !!r.id && !r.errs.length && r.sheet?.doc?.parts?.length === 5, r.errs.join(' | ') || `sheet ${r.id}`);
    const sh = r.sheet;
    const [x, y] = await scr(sh.at[0] + sh.size[0] / 2, sh.at[1] + sh.size[1] / 2);
    await page.mouse.click(x, y, { count: 2 });
    await sleep(300);
    const inside = await ev(() => ({ path: window.__bsState.C.sheetPath.peek().map(p => p.id), parts: window.__bsState.C.doc.peek().parts.map(p => p.id) }));
    check('double-click a sheet opens it', inside.path.join('/') === r.id && inside.parts.length === 5, `path ${inside.path.join('/') || '(root)'}`);
    await page.click('.bs-crumbs button.up');
    await sleep(200);
    const up = await ev(() => window.__bsState.C.sheetPath.peek().length);
    check('breadcrumb Up returns to the root', up === 0, `depth ${up}`);
  });

  /* ---------------------------------------------------------- tabs */
  await run('tabs', async () => {
    await boot();
    const r = await ev(() => {
      const { C } = window.__bsState;
      const n0 = C.docs.peek().length;
      const id = C.openTab({ bsc: 1, name: 'second', sim: {}, parts: [{ id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 1 } }], wires: [], labels: [], probes: [] }, 'second.bsc');
      const n1 = C.docs.peek().length, name1 = C.doc.peek().name;
      C.switchTab(0); const name0 = C.doc.peek().name;
      C.closeTab(id);
      return { n0, n1, name1, name0, n2: C.docs.peek().length };
    });
    check('tabs: open, switch, close', r.n1 === r.n0 + 1 && r.name1 === 'second' && r.name0 !== 'second' && r.n2 === r.n0, JSON.stringify(r));
    const a = await ev(() => {
      const { C } = window.__bsState, B = window.__bs;
      B.setAnalysisParam('tran', 'stop', '7m');
      const id = C.openTab({ bsc: 1, name: 'third', sim: { simulate: { stop: 0.002 } }, parts: [{ id: 'R1', type: 'res', pins: [[0, 0], [4, 0]], p: { r: 1 } }], wires: [], labels: [], probes: [] }, 'third.bsc');
      const fresh = B.analysis().params.tran.stop;
      B.setAnalysisParam('tran', 'stop', '9m');
      C.switchTab(0); const back0 = B.analysis().params.tran.stop;
      C.switchTab(id); const back1 = B.analysis().params.tran.stop;
      C.closeTab(id);
      return { fresh, back0, back1, after: B.analysis().params.tran.stop };
    });
    check('analysis setup is kept per tab (a tab switch does not reset it)', a.fresh === '0.002' && a.back0 === '7m' && a.back1 === '9m' && a.after === '7m', JSON.stringify(a));
  });

  /* ---------------------------------------------------------- logic analyzer data */
  await run('logic', async () => {
    const f = path.join(root, 'examples', 'digital-and-mixed', 'binary-counter-leds.bsc');
    if (!fs.existsSync(f)) { check('logic analyzer records the counter bus', false, 'example missing: ' + f); return; }
    const r = await ev(async json => {
      const { C, S } = window.__bsState;
      C.openDoc(json); S.play();
      await new Promise(r => setTimeout(r, 2500));
      const d = S.digital.peek();
      return { source: d.source, traces: d.traces.map(t => `${t.name}:${t.count}`) };
    }, fs.readFileSync(f, 'utf8'));
    const n = r.traces.map(t => +t.split(':').pop()).reduce((a, b) => a + b, 0);
    check('logic analyzer records the counter bus', r.traces.length > 0 && n >= 4, `${r.source}: ${r.traces.join(', ')}`);
  });

  /* ---------------------------------------------------------- ctrl console (log() -> Console panel) */
  await run('console', async () => {
    const f = path.join(root, 'examples', 'digital-control', 'digital-pi-buck.bsc');
    if (!fs.existsSync(f)) { check('ctrl log() lines reach the Console panel', false, 'example missing: ' + f); return; }
    // the example's controller with a log() in init and one in step (once, on the first sample)
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    const u = d.parts.find(p => p.type === 'ctrl');
    u.p.code = u.p.code.replace('fn init(s) {', 'fn init(s) {\n    log("e2e init");\n    s.said = false;')
      .replace('fn step(s, t, ain) {', 'fn step(s, t, ain) {\n    if !s.said { log("e2e step at t = " + t); s.said = true; }');
    const r = await ev(async json => {
      const { C, S } = window.__bsState;
      if (S.engineName.peek() !== 'wasm' && S.useEngine) { try { await S.useEngine('wasm'); } catch { /* JS fallback */ } }
      C.openDoc(json); S.play();
      await new Promise(r => setTimeout(r, 2500));
      S.pause();
      const lines = (window.__bsState.consoleLog?.peek?.() || []).map(e => `${e.part}:${e.level}:${e.text}`);
      return { engine: S.engineName.peek(), lines: lines.slice(-6), n: lines.length, errs: S.diags.peek().filter(x => x.severity === 'error').map(x => x.code + ' ' + x.message) };
    }, JSON.stringify(d));
    const ok = r.lines.some(l => /e2e init/.test(l)) && r.lines.some(l => /e2e step/.test(l));
    check('ctrl log() lines reach the Console panel', ok, `${r.engine}: ${r.lines.join(' | ') || 'no console lines'}${r.errs.length ? ' · ' + r.errs.join(' | ') : ''}`);
  });

  /* ---------------------------------------------------------- symbol editor: build, save to My parts, load back */
  await run('symbol editor', async () => {
    await boot();
    await page.waitForFunction(() => window.__bsState.U.userLibReady.peek(), { timeout: 20000 });
    await ev(async () => { const m = await window.__bsState.SE(); window.__seClose = m.openSymbolEditor({ kind: 'bssym' }); });
    await page.waitForSelector('.dlg.symed svg', { timeout: 10000 });
    await sleep(300);
    // pins from a pin list (Auto-place), then one more pin with the Pin tool by clicking the canvas
    await ev(() => { const S = window.__bsSymbolEditor; S.setListText('1 VIN in\n2 GND gnd\n3 EN in\n4 VOUT out'); });
    await sleep(50);
    await page.evaluate(() => [...document.querySelectorAll('.symed button')].find(b => b.textContent.trim() === 'Auto-place pins').click());
    await sleep(100);
    await ev(() => { const S = window.__bsSymbolEditor; S.setSym({ ...S.sym, id: 'e2e-ldo', title: 'E2E' }); });
    await sleep(50);
    await page.evaluate(() => [...document.querySelectorAll('.symed .se-tool')].find(b => b.textContent.startsWith('Pin')).click());
    const box = await page.evaluate(() => { const r = document.querySelector('.symed svg').getBoundingClientRect(); const S = window.__bsSymbolEditor.sym; const vb = document.querySelector('.symed svg').viewBox.baseVal; return { r: { x: r.left, y: r.top, w: r.width, h: r.height }, vb: { x: vb.x, y: vb.y, w: vb.width, h: vb.height }, body: S.body }; });
    // a grid point two units right of the body, on its middle row
    const gx = Math.ceil(box.body[2]) + 2, gy = 0;
    const sx = box.r.x + ((gx * 20 - box.vb.x) / box.vb.w) * box.r.w, sy = box.r.y + ((gy * 20 - box.vb.y) / box.vb.h) * box.r.h;
    await page.mouse.click(sx, sy);
    await sleep(150);
    const st = await ev(() => { const S = window.__bsSymbolEditor; return { pins: S.sym.pins.map(p => `${p.number}:${p.name}:${p.side}:${p.at.join(',')}`), errors: S.audit.errors, warnings: S.audit.warnings }; });
    check('symbol editor: auto-place 4 pins + pin tool click', st.pins.length === 5 && !st.errors.length, `${st.pins.join(' ')}${st.errors.length ? ' · ' + st.errors[0] : ''}`);
    await page.evaluate(() => [...document.querySelectorAll('.symed .dlg-f button')].find(b => b.textContent.trim() === 'Save to My parts').click());
    await sleep(500);
    const saved = await ev(() => { const it = window.__bsState.U.userParts.peek().find(p => p.id === 'user:e2e-ldo.bssym'); return it ? { pins: it.data.pins.length, err: it.error || '' } : null; });
    check('symbol editor: Save to My parts writes e2e-ldo.bssym', !!saved && saved.pins === 5 && !saved.err, JSON.stringify(saved));
    await ev(() => window.__seClose && window.__seClose());
    // load it back into a fresh editor
    const back = await ev(async () => {
      const m = await window.__bsState.SE();
      const it = window.__bsState.U.userParts.peek().find(p => p.id === 'user:e2e-ldo.bssym');
      const close = m.openSymbolEditor({ kind: 'bssym', symbol: it.data });
      await new Promise(r => setTimeout(r, 300));
      const s = window.__bsSymbolEditor.sym; close();
      return { id: s.id, pins: s.pins.length, title: s.title, dlg: !!document.querySelector('.dlg.symed') };
    });
    check('symbol editor: reopening loads the saved symbol', back.id === 'e2e-ldo' && back.pins === 5 && back.title === 'E2E' && !back.dlg, JSON.stringify(back));
  });

  /* ---------------------------------------------------------- B-06: symbol editor + My parts reachable from the UI */
  await run('my parts ui', async () => {
    await boot();
    await page.waitForFunction(() => window.__bsState.U.userLibReady.peek(), { timeout: 20000 });
    const menu = await ev(() => window.__bs.commands().filter(c => c.id === 'tools.symbolEditor' || c.id === 'tools.myParts').map(c => `${c.menu}:${c.hotkey}`));
    await ev(() => window.__bs.run('tools.symbolEditor'));
    const opened = await page.waitForSelector('.dlg.symed', { timeout: 10000 }).then(() => true).catch(() => false);
    await key('Escape'); await sleep(150);
    const gone = await ev(() => !document.querySelector('.dlg.symed'));
    check('Tools → Symbol editor… opens the symbol editor (menu + hotkey)', menu.length === 2 && opened && gone, menu.join(' '));
    // a user symbol so My parts has a row
    await ev(async () => { await window.__bsState.U.saveUserSymbol({ bssym: 1, id: 'e2e-mine', name: 'E2E mine', body: [-2, -2, 2, 2], pins: [{ name: 'A', number: '1', at: [-4, 0], side: 'l' }, { name: 'B', number: '2', at: [4, 0], side: 'r' }] }); });
    await ev(() => window.__bs.run('tools.myParts'));
    await sleep(200);
    const rows = await ev(() => [...document.querySelectorAll('.myparts .urow b')].map(b => b.textContent));
    check('Tools → My parts opens the My parts library family with user and library parts', rows.includes('E2E mine') && rows.length > 1, rows.slice(0, 6).join(', '));
    let [x, y] = await scr(30, 24); await page.mouse.click(x, y); await key('Escape');
    const n0 = await ev(() => window.__bsState.C.doc.peek().parts.length);
    await page.evaluate(() => [...document.querySelectorAll('.myparts .urow')].find(r => r.querySelector('b')?.textContent === 'E2E mine').querySelector('.mrow').click());
    [x, y] = await scr(44, 26); await page.mouse.move(x, y); await sleep(50); await page.mouse.click(x, y); await key('Escape');
    const placed = await ev(() => { const d = window.__bsState.C.doc.peek(); const p = d.parts[d.parts.length - 1]; return { n: d.parts.length, symbol: p.symbol }; });
    check('My parts: clicking a row places the part', placed.n === n0 + 1 && placed.symbol === 'e2e-mine', JSON.stringify(placed));
    await page.evaluate(() => [...document.querySelectorAll('.myparts .urow')].find(r => r.querySelector('b')?.textContent === 'E2E mine').querySelector('.uact button').click());
    const editOpen = await page.waitForSelector('.dlg.symed', { timeout: 10000 }).then(() => true).catch(() => false);
    const editId = await ev(() => window.__bsSymbolEditor?.sym?.id);
    await key('Escape'); await sleep(150);
    check('My parts: Edit symbol opens the symbol editor on that symbol', editOpen && editId === 'e2e-mine', String(editId));
    const rm = async () => page.evaluate(() => { const r = [...document.querySelectorAll('.myparts .urow')].find(r => r.querySelector('b')?.textContent === 'E2E mine'); [...r.querySelectorAll('.uact button')].pop().click(); });
    await rm(); await sleep(80); await rm(); await sleep(400);
    const left = await ev(() => window.__bsState.U.userParts.peek().some(p => p.id === 'user:e2e-mine.bssym'));
    check('My parts: Remove (pressed twice) deletes the user symbol', !left);
    // Part Wizard Pins step → Edit symbol → Use in part writes the .bspart symbol section
    await ev(() => window.__bs.wizard(3));
    await page.waitForSelector('.dlg.wiz', { timeout: 10000 });
    await sleep(200);
    await page.evaluate(() => [...document.querySelectorAll('.dlg.wiz button')].find(b => b.textContent.startsWith('Edit symbol')).click());
    await page.waitForSelector('.dlg.symed', { timeout: 10000 });
    await sleep(300);
    const sePins = await ev(() => window.__bsSymbolEditor.sym.pins.map(p => p.number).sort().join(','));
    await page.evaluate(() => [...document.querySelectorAll('.symed .dlg-f button')].find(b => b.textContent.trim() === 'Use in part').click());
    await sleep(300);
    const w = await ev(() => ({ sym: window.__bs.wizState().symbol?.pins?.length ?? 0, json: /symbol: \{/.test(document.querySelector('.dlg.wiz pre.code')?.textContent || ''), se: !!document.querySelector('.dlg.symed') }));
    check('Part Wizard Pins step: Edit symbol → Use in part writes the .bspart symbol section', sePins === '1,2,3,4,5' && w.sym === 5 && w.json && !w.se, `pins ${sePins} · ${JSON.stringify(w)}`);
    await key("Escape");
  });

  /* ---------------------------------------------------------- B-02: library probes / net label start their tools */
  await run('library tools', async () => {
    await boot();
    await ev(() => window.__bs.openAllCategories());
    await sleep(300);
    const r = [];
    for (const label of ['Voltage', 'Current', 'Net label']) {
      await ev(() => { window.__bsState.C.tool.value = { kind: 'select' }; });
      const found = await page.evaluate(l => { const b = [...document.querySelectorAll('.lib .var')].find(b => b.querySelector('span')?.textContent === l && /probe|net label/i.test(b.title)); if (b) b.click(); return !!b; }, label);
      await sleep(100);
      const t = await ev(() => window.__bsState.C.tool.peek().kind);
      // the net label tool may ask for a name in an inline editor; cancel it
      await key('Escape');
      r.push(`${label}:${found ? t : 'missing'}`);
    }
    check('Library Measurement: V / I probe start the probe tool, Net label the label tool (no fake parts)', r.join(' ') === 'Voltage:probe Current:probe Net label:label', r.join(' '));
  });

  /* ---------------------------------------------------------- B-07: inline editors instead of window.prompt */
  await run('inline editors', async () => {
    await boot();
    let prompted = 0; const onDlg = d => { prompted++; d.dismiss(); }; page.on('dialog', onDlg);
    let [x, y] = await scr(30, 24); await page.mouse.click(x, y); await key('Escape');
    await key('n');
    [x, y] = await scr(40, 20); await page.mouse.click(x, y);
    const box = await page.waitForSelector('.bs-inline input', { timeout: 3000 }).then(() => true).catch(() => false);
    await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
    await page.keyboard.type('E2E NET'); await key('Enter');
    const err = await ev(() => document.querySelector('.bs-inline .msg.bad')?.textContent || '');
    await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
    await page.keyboard.type('E2E_NET'); await key('Enter'); await key('Escape');
    const lab = await ev(() => window.__bsState.C.doc.peek().labels.some(l => l.name === 'E2E_NET' && l.at[0] === 40 && l.at[1] === 20));
    check('Net label tool asks for the name in an inline editor (rejects spaces) and places it', box && /spaces/.test(err) && lab, `box ${box} · err "${err}" · placed ${lab}`);
    // double-click the label: rename inline
    const lp = await ev(() => { const e = window.__bsEditor, r = e.canvas.getBoundingClientRect(); const [ax, ay] = [e.ox + 40 * 20 * e.scale, e.oy + 20 * 20 * e.scale];
      for (let d = 0; d < 80; d += 2) for (const [dx, dy] of [[d, 0], [-d, 0], [0, -d], [0, d], [d, -d], [-d, -d]]) { const h = e.hitTest(ax + dx, ay + dy); if (h && h.startsWith('l:')) return [r.left + ax + dx, r.top + ay + dy]; } return null; });
    if (lp) [x, y] = lp;
    await page.mouse.click(x, y, { count: 2 });
    const ren = await page.waitForSelector('.bs-inline input', { timeout: 3000 }).then(() => true).catch(() => false);
    await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control');
    await page.keyboard.type('E2E_OUT'); await key('Enter');
    const renamed = await ev(() => window.__bsState.C.doc.peek().labels.some(l => l.name === 'E2E_OUT'));
    check("double-click a net label renames it inline", ren && renamed && !prompted, `lp ${JSON.stringify(lp)} editor ${ren} · renamed ${renamed} · native prompts ${prompted}`);
    page.off('dialog', onDlg);
  });

  /* ---------------------------------------------------------- B-08: File → Export SPICE netlist */
  await run('netlist', async () => {
    await boot();
    const r = await ev(async () => {
      let text = null; const o = URL.createObjectURL;
      URL.createObjectURL = b => { b.text().then(t => { text = t; }); return o.call(URL, b); };
      window.__bs.run('file.exportNetlist');
      for (let k = 0; k < 50 && text === null; k++) await new Promise(r => setTimeout(r, 100));
      URL.createObjectURL = o;
      return text;
    });
    check('File → Export SPICE netlist downloads an ngspice deck from the engine', !!r && /\.end\b/i.test(r) && /^R\w*/im.test(r), r ? r.split('\n').slice(0, 3).join(' | ') : 'no download');
  });

  /* ---------------------------------------------------------- engine fallback: symbol-only parts keep WASM running */
  await run('symbol only', async () => {
    await boot();
    const r = await ev(async () => {
      const { C, S } = window.__bsState;
      C.openDoc({ bsc: 1, name: 'symonly', sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, parts: [{ id: 'GND1', type: 'gnd', pins: [[2, 16]] }, { id: 'V1', type: 'vdc', pins: [[2, 10], [2, 16]], p: { v: 5 } }, { id: 'R1', type: 'res', pins: [[2, 10], [8, 10]], p: { r: 1000 } }, { id: 'R2', type: 'res', pins: [[8, 10], [8, 16]], p: { r: 1000 } }],
        wires: [[2, 16, 8, 16]], labels: [], probes: [] });
      await new Promise(r => setTimeout(r, 300));
      C.applyOps({ op: 'add', part: { id: 'U9', type: 'nophysics_e2e', at: [20, 10], pins: [[20, 10], [24, 10]] } });
      S.play(); await new Promise(r => setTimeout(r, 800)); S.pause();
      const ds = S.diags.peek();
      return { engine: S.engineName.peek(), i: S.partReading('R2')?.i, so: ds.filter(d => d.code === 'W_SYMBOL_ONLY').map(d => d.message), errs: ds.filter(d => d.severity === 'error').map(d => d.code + ' ' + d.message) };
    });
    check('a part the engine does not simulate is symbol only: WASM keeps running the rest, the diag names it', r.engine === 'wasm' && Math.abs(r.i - 0.0025) < 1e-4 && r.so.length === 1 && /U9/.test(r.so[0]) && !r.errs.length, JSON.stringify(r).slice(0, 400));
  });

  /* ---------------------------------------------------------- cross-probed traces on the desktop read the native run's series */
  await run('cross-probe series', async () => {
    await boot();
    const r = await ev(async () => {
      const { C } = window.__bsState;
      // 12 V -> 10 k -> two diodes in series (a BAV99 bias string): about 1 mA through each diode
      C.openDoc({ bsc: 1, name: 'xprobe', sim: { dt: 1e-6, speed: 1e-3, vRange: 15 }, parts: [{ id: 'GND1', type: 'gnd', pins: [[2, 16]] }, { id: 'V1', type: 'vdc', pins: [[2, 10], [2, 16]], p: { v: 12 } },
        { id: 'R1', type: 'res', pins: [[2, 10], [8, 10]], p: { r: 10000 } }, { id: 'D1', type: 'diode', variant: 'signal', pins: [[8, 10], [8, 13]], p: { is: 2.52e-9, n: 1.752, rs: 0.568 } },
        { id: 'D2', type: 'diode', variant: 'signal', pins: [[8, 13], [8, 16]], p: { is: 2.52e-9, n: 1.752, rs: 0.568 } }], wires: [[2, 16, 8, 16]], labels: [], probes: [] });
      await new Promise(r => setTimeout(r, 300));
      return window.__bs.probedFinals([{ label: 'I D1', kind: 'i', part: 'D1' }, { label: 'V mid', kind: 'v', at: [8, 13] }, { label: 'I NOPE', kind: 'i', part: 'NOPE' }], 1e-3, 1e-5);
    });
    const f = r.final, i = f['I D1'], ie = f['I(D1)'], vn = Object.keys(f).find(k => /^V\(N@8,13\)$/.test(k));
    check('desktop cross-probe: "I D1" is the engine\'s I(D1) (≈ 1 mA), "V mid" its net voltage, an unknown part is left to the pool',
      Math.abs(i - ie) <= 1e-3 * Math.abs(ie) && ie > 0.9e-3 && ie < 1.1e-3 && !!vn && f['V mid'] === f[vn] && r.missing.join() === 'I NOPE', JSON.stringify({ i, ie, vmid: f['V mid'], vn, missing: r.missing }));
  });

  /* ---------------------------------------------------------- B-01: parameter step defaults to a part of the open circuit */
  await run('param step', async () => {
    await boot();
    const json = fs.readFileSync(path.join(root, 'examples', 'filters', 'active-high-pass.bsc'), 'utf8');
    const r = await ev(async json => {
      const { C } = window.__bsState; C.openDoc(json, 'active-high-pass.bsc');
      await new Promise(r => setTimeout(r, 200));
      const a0 = window.__bs.analysis();
      const param = a0.params.step.param;
      const ok = C.doc.peek().parts.some(p => p.type === 'res' && param === p.id + '.r');
      window.__bs.setAnalysisParam('step', 'values', '1k, 10k'); window.__bs.setAnalysisParam('tran', 'stop', '2m'); window.__bs.setAnalysisParam('tran', 'maxStep', '10u');
      await window.__bs.runAnalysis('step');
      const a1 = window.__bs.analysis();
      window.__bs.setAnalysisParam('step', 'param', 'RL.r');
      await window.__bs.runAnalysis('step');
      const a2 = window.__bs.analysis();
      return { param, ok, kind: a1.kind, err1: a1.error, err2: a2.error };
    }, json);
    check('Parameter step: default is the first resistor of the open circuit and runs', r.ok && r.kind === 'step' && !r.err1, JSON.stringify(r));
    check('Parameter step: unknown part says "There is no part RL in this circuit."', r.err2 === 'There is no part RL in this circuit.', String(r.err2));
  });

  /* ---------------------------------------------------------- B-12: quick model renames the vendor model "(fitted)" */
  await run('quick model', async () => {
    await boot();
    await ev(() => { const { C } = window.__bsState; C.openDoc({ bsc: 1, name: 'qm', sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, parts: [{ id: 'GND1', type: 'gnd', pins: [[2, 16]] }, { id: 'V1', type: 'vdc', pins: [[2, 10], [2, 16]], p: { v: 5 } }, { id: 'R1', type: 'res', pins: [[2, 10], [8, 10]], p: { r: 1000 } }, { id: 'D1', type: 'diode', variant: 'signal', pins: [[8, 10], [8, 16]], p: { model: '1N4148', lib: 'vendor/1n4148.lib', is: 2.5e-9, n: 1.75 } }], wires: [[2, 16, 8, 16]], labels: [], probes: [] }); });
    await ev(() => window.__bs.model('D1', 'quick'));
    await page.waitForFunction(() => [...document.querySelectorAll('.dlg button')].some(b => /^Apply to D1/.test(b.textContent) && !b.disabled), { timeout: 10000 });
    await page.evaluate(() => [...document.querySelectorAll('.dlg button')].find(b => /^Apply to D1/.test(b.textContent)).click());
    await sleep(200);
    const p = await ev(() => window.__bsState.C.doc.peek().parts.find(x => x.id === 'D1').p);
    check('Quick model on a vendor part: model becomes "1N4148 (fitted)" and the vendor lib is dropped', p.model === '1N4148 (fitted)' && p.lib === undefined, JSON.stringify(p));
    await key('Escape');
  });

  /* ---------------------------------------------------------- catalog model placement applies the vendor model's fit */
  await run('catalog model fit', async () => {
    await boot();
    let [x, y] = await scr(30, 24); await page.mouse.click(x, y); await key('Escape');
    await page.click('#lib-search'); await page.type('#lib-search', 'TLV9062');
    await page.waitForSelector('.lib .mrow[title="Place TLV9062"]', { timeout: 60000 });
    await page.click('.lib .mrow[title="Place TLV9062"]');
    await page.waitForFunction(() => window.__bsState.C.tool.peek().kind === 'place', { timeout: 30000 });
    [x, y] = await scr(44, 26); await page.mouse.move(x, y); await sleep(50); await page.mouse.click(x, y); await key('Escape');
    const p = await ev(() => { const d = window.__bsState.C.doc.peek(); const q = d.parts[d.parts.length - 1]; return { id: q.id, type: q.type, variant: q.variant, ...q.p }; });
    check('Library: placing TLV9062 applies the fitted vendor values (gbw ≈ 9.9 MHz, slew ≈ 4.5 V/µs) and the catalog id',
      p.type === 'opamp' && p.model === 'TLV9062' && Math.abs(p.gbw - 9.9028e6) < 1e4 && Math.abs(p.slew - 4.52158e6) < 1e4 && p.modelId === '03f50a185a153652' && Array.isArray(p.pinmap), JSON.stringify(p));
    await ev(id => window.__bsState.C.select([id]), p.id); await sleep(200);
    const gbwField = await ev(() => document.getElementById('f-gbw')?.value ?? '');
    check('Inspector shows the fitted gain-bandwidth of TLV9062', /^9\.9\d*\D*MHz$/.test(gbwField), `gbw field "${gbwField}"`);
    // the live engine runs those values: a 0 → 2 V step on a unity follower slews at 4.5 V/µs instead of the generic 1 V/µs
    const ramp = await ev(async fit => {
      const { C, S } = window.__bsState;
      const out = [];
      for (const op of [fit, {}]) {
        C.openDoc({ bsc: 1, name: 'slew', sim: { dt: 1e-8, speed: 1e-6, vRange: 5 }, parts: [
          { id: 'GND1', type: 'gnd', pins: [[2, 17]] },
          { id: 'V1', type: 'vpulse', pins: [[2, 10], [2, 16]], p: { v1: 0, v2: 2, delay: 1e-6, rise: 1e-9, fall: 1e-9, width: 5e-6, period: 1e-5 } },
          { id: 'U1', type: 'opamp', variant: '3pin', pins: [[8, 10], [8, 12], [14, 11]], p: op },
          { id: 'RL', type: 'res', pins: [[16, 11], [16, 16]], p: { r: 10000 } }],
          wires: [[2, 16, 2, 17], [2, 10, 8, 10], [14, 11, 16, 11], [14, 11, 14, 13], [14, 13, 8, 13], [8, 13, 8, 12], [2, 16, 16, 16]], labels: [], probes: [] });
        S.pause(); await S.settled();
        for (let k = 0; k < 400 && S.time.peek() < 1.3e-6; k++) await S.step(5);
        out.push({ t: S.time.peek(), v: S.partReading('RL')?.v ?? NaN });
      }
      return out;
    }, { gain: p.gain, gbw: p.gbw, slew: p.slew, vos: p.vos, rail: p.rail, iq: p.iq, rout: p.rout });
    const [fitted, generic] = ramp;
    check('live engine: the fitted TLV9062 follower slews ~4× faster than the generic op-amp 300 ns after a 2 V step',
      fitted.v > 0.9 && generic.v < 0.5 && fitted.v > 2.5 * generic.v, JSON.stringify(ramp));
  });

  /* ---------------------------------------------------------- UX: the status bar names the active tool and how to leave it */
  await run('tool hint', async () => {
    await boot();
    let [x, y] = await scr(30, 24); await page.mouse.click(x, y); await key('Escape');
    await key('r'); await sleep(100);
    const on = await ev(() => document.querySelector('.status .tool-on')?.textContent || '');
    await key('Escape'); await sleep(100);
    const off = await ev(() => document.querySelector('.status .tool-on')?.textContent || '');
    check('status bar names the active tool and how to leave it (R → "Placing Resistor … Esc stops")', /^Placing Resistor/.test(on) && /Esc stops/.test(on) && !off, `on "${on}" · after Esc "${off}"`);
  });

  /* ---------------------------------------------------------- .bspart kinds -> device types */
  await run('kinds', async () => {
    const idx = JSON.parse(fs.readFileSync(path.join(root, 'parts', 'templates', 'index.json'), 'utf8'));
    await page.waitForFunction(() => window.__bsState.U.userLibReady.peek(), { timeout: 20000 });
    const r = await ev(() => ({ rep: window.__bsState.kindDeviceReport(), libErr: window.__bsState.U.userParts.peek().filter(p => p.source === 'library' && p.error).map(p => p.error) }));
    const map = new Map(r.rep.map(x => [x.kind, x]));
    const bad = idx.map(t => t.kind).filter(k => !map.get(k)?.known).map(k => `${k}→${map.get(k)?.type ?? 'unmapped'}`);
    check(`every template kind (${idx.length}) maps to a device type of this build`, !bad.length, bad.join(', '));
    check('every parts/library .bspart converts to a placeable part', !r.libErr.length, r.libErr.slice(0, 4).join(' | '));
  });

  /* ---------------------------------------------------------- user part placement */
  await run('user part', async () => {
    await boot();
    await page.waitForFunction(() => window.__bsState.U.userLibReady.peek(), { timeout: 20000 });
    let [x, y] = await scr(30, 24); await page.mouse.click(x, y); await key('Escape'); // focus the canvas
    const ok = await ev(() => window.__bsState.U.placeUserPart('lib:ap2112k-3.3.bspart'));
    [x, y] = await scr(44, 26);
    await page.mouse.move(x, y); await sleep(50); await page.mouse.click(x, y); await key('Escape');
    const r = await ev(() => { const d = window.__bsState.C.doc.peek(); const p = d.parts[d.parts.length - 1]; return { id: p.id, type: p.type, variant: p.variant, model: p.p?.model, pins: p.pins, diags: window.__bsState.C.docDiags.peek().map(d => d.message), tool: window.__bsState.C.tool.peek().kind }; });
    check('My parts: placeUserPart + click places AP2112 as a reg/ldo with its model', ok && r.type === 'reg' && r.variant === 'ldo' && r.model === 'AP2112K-3.3TRG1', JSON.stringify(r));
  });

  /* ---------------------------------------------------------- AI create_part / place_part */
  await run('ai parts', async () => {
    await boot();
    const bs = JSON.parse(fs.readFileSync(path.join(root, 'parts', 'library', 'lm7805.bspart'), 'utf8'));
    bs.identity.mpn = 'E2E7805'; delete bs.symbol;
    bs.symbol = { id: 'e2e7805', title: '7805', body: [-3, -2, 3, 2], pins: [
      { name: 'IN', number: '1', at: [-5, 0], side: 'l', role: 'power_in' }, { name: 'GND', number: '2', at: [-1, 4], side: 'b', role: 'power_in' },
      { name: 'TAB', number: 'tab', at: [1, 4], side: 'b', role: 'power_in' }, { name: 'OUT', number: '3', at: [5, 0], side: 'r', role: 'power_out' }] };
    const r = await ev(async bs => {
      const { C, S } = window.__bsState;
      C.openDoc({ bsc: 1, name: 'ai-parts', sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, parts: [{ id: 'GND1', type: 'gnd', pins: [[11, 16]] }, { id: 'V1', type: 'vdc', pins: [[2, 10], [2, 16]], p: { v: 9 } }, { id: 'R1', type: 'res', pins: [[16, 10], [16, 16]], p: { r: 100 } }],
        wires: [[2, 10, 5, 10], [2, 16, 11, 16], [11, 16, 16, 16], [11, 14, 11, 16], [15, 10, 16, 10]], labels: [], probes: [] });
      const res = await window.__bsBridge.callAsAgent('apply', { ops: [{ op: 'create_part', bspart: bs }, { op: 'place_part', partRef: 'E2E7805', at: [10, 10] }] }, 'e2e');
      const bad = [];
      for (const o of [{ op: 'create_symbol', symbol: { id: 'bad', body: [-2, -2, 2, 2], pins: [{ name: 'A', number: '1', at: [-3, 0.5], side: 'l' }] } },
        { op: 'create_symbol', symbol: { id: 'bad', body: [-2, -2, 2, 2], pins: [{ name: 'A', number: '1', at: [-3, 0], side: 'l' }, { name: 'B', number: '1', at: [3, 0], side: 'r' }] } },
        { op: 'create_symbol', symbol: { id: 'bad', body: [-2, -2, 2, 2], pins: [] } }]) {
        C.clearDocDiags(); C.applyOps(o, 'ai:e2e'); bad.push(C.docDiags.peek().map(d => d.message).join(' '));
      }
      C.clearDocDiags();
      S.play(); await new Promise(r => setTimeout(r, 900)); S.pause();
      const u = C.doc.peek().parts.find(p => p.symbol === 'e2e7805');
      return { res: JSON.stringify(res).slice(0, 160), u: u ? { id: u.id, symPins: u.symPins, type: u.type } : null, i: S.partReading('R1')?.i, errs: S.diags.peek().filter(d => d.severity === 'error').map(d => d.code + ' ' + d.message), bad, embedded: !!C.doc.peek().symbols?.e2e7805 && !!C.doc.peek().partDefs?.E2E7805 };
    }, bs);
    check('AI create_part + place_part: custom symbol, tab tied to GND, simulates (I(R1) ≈ 50 mA)', !!r.u && r.embedded && JSON.stringify(r.u.symPins) === '["1","3",["2","tab"]]' && Math.abs(r.i - 0.05) < 0.003 && !r.errs.length, `${JSON.stringify(r.u)} I(R1)=${r.i} ${r.errs.join(' | ')}`);
    const aux = await ev(async () => {
      const { C, S } = window.__bsState;
      // a stub continuing straight up from the tab (11,14): merging it with the tab wire would bury the tab
      C.applyOps([{ op: 'wire', a: [11, 14], b: [11, 12] }]);
      const end = C.doc.peek().wires.some(w => (w[0] === 11 && w[1] === 14) || (w[2] === 11 && w[3] === 14));
      S.play(); await new Promise(r => setTimeout(r, 600)); S.pause();
      return { end, i: S.partReading('R1')?.i };
    });
    check('custom-symbol aux pins are connection points (a collinear wire does not swallow the tab)', aux.end && Math.abs(aux.i - 0.05) < 0.003, JSON.stringify(aux));
    const want = [/off the 20 px grid/, /duplicate pin number "1"/, /pins: missing/];
    check('AI symbol ops reject bad symbols with exact messages', r.bad.every((m, i) => want[i].test(m)), r.bad.join(' || '));
  });

  /* ---------------------------------------------------------- 5,000-part document: pan / zoom frame cost */
  await run('large doc', async () => {
    await boot();
    const r = await ev(async () => {
      const { C, S, stressDoc } = window.__bsState; const ed = window.__bsEditor;
      const t0 = performance.now();
      C.openDoc(stressDoc(5000), 'stress-5000.bsc'); S.pause();
      await new Promise(r => setTimeout(r, 300));
      const openMs = performance.now() - t0;
      ed.fit(false);
      await new Promise(r => setTimeout(r, 300));
      const od = ed.draw.bind(ed); const work = [];
      ed.draw = n => { const a = performance.now(); od(n); work.push(performance.now() - a); };
      const measure = (step, ms) => new Promise(res => {
        work.length = 0; const ts = []; const t1 = performance.now();
        const f = t => { ts.push(t); step(ts.length); if (t - t1 < ms) requestAnimationFrame(f); else {
          const w = work.slice().sort((a, b) => a - b), d = ts.slice(1).map((x, i) => x - ts[i]).sort((a, b) => a - b);
          res({ fps: Math.round(1000 * d.length / (ts[ts.length - 1] - ts[0])), p95work: +w[Math.floor(w.length * 0.95)].toFixed(1), p50work: +w[w.length >> 1].toFixed(1), frames: w.length }); } };
        requestAnimationFrame(f);
      });
      const pan = await measure(k => { ed.ox += (k % 80 < 40 ? 7 : -7); ed.writeView(); ed.viewChanged(); }, 2000);
      const zoom = await measure(k => { const f = k % 80 < 40 ? 1.03 : 1 / 1.03, cx = ed.w / 2, cy = ed.h / 2; ed.ox = cx - (cx - ed.ox) * f; ed.oy = cy - (cy - ed.oy) * f; ed.scale *= f; ed.writeView(); ed.viewChanged(); }, 2000);
      ed.setView(1, 60, 60); ed.writeView(); ed.markDirty();
      await new Promise(r => setTimeout(r, 200));
      const pan1 = await measure(k => { ed.ox += (k % 80 < 40 ? 7 : -7); ed.writeView(); ed.viewChanged(); }, 1500);
      ed.draw = od;
      const map = document.querySelector('.bs-minimap');
      return { openMs: Math.round(openMs), pan, zoom, pan1, minimap: !!map && getComputedStyle(map).display !== 'none' };
    });
    const ok = (m) => m.p95work <= 16;
    check('5,000 parts: pan / zoom frame work p95 ≤ 16 ms (≥ 60 fps capable)', ok(r.pan) && ok(r.zoom) && ok(r.pan1),
      `open ${r.openMs} ms · fit pan p95 ${r.pan.p95work} ms (${r.pan.fps} fps) · fit zoom p95 ${r.zoom.p95work} ms (${r.zoom.fps} fps) · 100% pan p95 ${r.pan1.p95work} ms (${r.pan1.fps} fps)`);
    check('5,000 parts: the minimap overview shows automatically', r.minimap);
  });

  /* ---------------------------------------------------------- export */
  await run('export', async () => {
    const r = await ev(async () => { const s = window.__bsState.exportSvg({ theme: 'light' }); const p = await window.__bsState.exportPngDataUrl(1); return { svg: s.slice(0, 5), len: s.length, png: p.slice(0, 22), plen: p.length }; });
    check('export SVG', r.svg === '<svg ' && r.len > 2000, `${r.len} bytes`);
    check('export PNG', r.png === 'data:image/png;base64,' && r.plen > 5000, `${r.plen} chars`);
  });

  /* ---------------------------------------------------------- bug review regressions */
  await run('hotkeys in text fields', async () => {
    await boot();
    await ev(() => { const { C } = window.__bsState; C.newDoc(); C.applyOps([{ op: 'add', part: { type: 'res', at: [10, 10] } }, { op: 'add', part: { type: 'cap', at: [20, 10] } }]); C.select(['R1']); });
    await page.focus('#lib-search'); await page.keyboard.type('abc');
    await ev(() => { window.__prevented = []; window.addEventListener('keydown', e => { if (e.ctrlKey && e.key.length === 1) window.__prevented.push(e.key + ':' + e.defaultPrevented); }); });
    for (const k of ['a', 'c', 'x', 'v', 'z', 'd', 'r']) await key(k, ['Control']);
    const r = await ev(() => ({ prevented: window.__prevented.filter(x => x.endsWith(':true')), parts: window.__bsState.C.doc.peek().parts.map(p => p.id).join(','), sel: window.__bsState.C.selection.peek().join(',') }));
    check('Ctrl+A / C / X / V / Z / D / R in a text field leave the canvas, the selection and the text editing alone', !r.prevented.length && r.parts === 'R1,C1' && r.sel === 'R1', JSON.stringify(r));
  });

  await run('non-Latin layouts', async () => {
    await boot();
    await ev(() => { const { C } = window.__bsState; C.newDoc(); C.applyOps({ op: 'add', part: { type: 'res', at: [10, 10] } }); });
    const fire = (key, code, ctrl) => ev((key, code, ctrl) => { window.dispatchEvent(new KeyboardEvent('keydown', { key, code, ctrlKey: ctrl, bubbles: true, cancelable: true })); }, key, code, ctrl);
    await fire('я', 'KeyZ', true);
    const n = await ev(() => window.__bsState.C.doc.peek().parts.length);
    await fire('к', 'KeyR', false);
    const tool = await ev(() => window.__bsState.C.tool.peek().kind);
    check('with a Russian layout active Ctrl+Z undoes and R still starts a resistor (keys follow their position)', n === 0 && tool === 'place', `parts ${n} · tool ${tool}`);
  });

  await run('engineering values', async () => {
    await boot();
    await ev(() => { const { C } = window.__bsState; C.newDoc(); C.applyOps({ op: 'add', part: { type: 'res', at: [10, 10] } }); C.select(['R1']); });
    await sleep(200);
    const set = async text => { await page.focus('#f-r'); await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.type(text); await page.keyboard.press('Enter'); await sleep(120); return ev(() => window.__bsState.C.doc.peek().parts[0].p.r); };
    const r1 = await set('4k7'), r2 = await set('1meg'), r3 = await set('2.2U');
    check('"4k7" is 4.7 k, "1meg" is 1 M, "2.2U" is 2.2 micro', r1 === 4700 && r2 === 1e6 && r3 === 2.2e-6, [r1, r2, r3].join(' '));
    const undoDepth = await ev(() => window.__bsState.C.activity.peek().length);
    await page.focus('#f-r'); await page.evaluate(() => document.activeElement.blur()); await sleep(100);
    const undoDepth2 = await ev(() => window.__bsState.C.activity.peek().length);
    await page.focus('#f-r'); await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.type('999'); await page.keyboard.press('Escape'); await sleep(100);
    const r4 = await ev(() => window.__bsState.C.doc.peek().parts[0].p.r);
    check('leaving a field unchanged records nothing, Esc cancels the typed text', undoDepth2 === undoDepth && r4 === 2.2e-6, `activity ${undoDepth} → ${undoDepth2} · value ${r4}`);
  });

  await run('parameter sliders', async () => {
    await boot();
    await ev(() => {
      const { C } = window.__bsState;
      C.openDoc({ bsc: 1, name: 'sliders', sim: { dt: 1e-6, speed: 1e-3, vRange: 12 }, parts: [{ id: 'GND1', type: 'gnd', pins: [[2, 16]] }, { id: 'V1', type: 'vdc', pins: [[2, 10], [2, 16]], p: { v: 5 } },
        { id: 'R1', type: 'res', pins: [[2, 10], [8, 10]], p: { r: 1000 } }, { id: 'R2', type: 'res', pins: [[8, 10], [8, 16]], p: { r: 1000 } }], wires: [[2, 16, 8, 16]], labels: [], probes: [] });
      C.select(['V1']);
    });
    await sleep(400);
    const typeIn = async (label, text) => { await page.focus(`[aria-label="${label}"]`); await page.keyboard.down('Control'); await page.keyboard.press('a'); await page.keyboard.up('Control'); await page.keyboard.type(text); await page.keyboard.press('Enter'); await sleep(120); };
    await typeIn('Voltage slider minimum', '-12');
    await typeIn('Voltage slider maximum', '12');
    const before = await ev(() => window.__bsState.C.activity.peek().length);
    // drag from 5 V past the left end (-12 V) in small moves, pausing longer than the 1.5 s undo merge window
    const box = await ev(() => { const r = document.querySelector('[aria-label="Voltage slider"]').getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width }; });
    const x0 = box.x + box.w * slPosOf(5, -12, 12);
    await page.mouse.move(x0, box.y); await page.mouse.down();
    for (let k = 1; k <= 10; k++) { await page.mouse.move(x0 - k * (x0 - box.x) / 10 + (k === 10 ? -20 : 0), box.y); await sleep(k === 5 ? 1700 : 40); }
    await page.mouse.up(); await sleep(400);
    const r = await ev(() => { const { C, S } = window.__bsState; return { v: C.doc.peek().parts.find(p => p.id === 'V1').p.v, mid: S.pointV([8, 10]), sl: C.doc.peek().parts.find(p => p.id === 'V1').sliders, acts: C.activity.peek().length }; });
    await ev(() => window.__bsState.C.undo()); await sleep(300);
    const u = await ev(() => { const { C, S } = window.__bsState; return { v: C.doc.peek().parts.find(p => p.id === 'V1').p.v, mid: S.pointV([8, 10]) }; });
    check('a parameter slider spans its Min / Max (negative volts), drives the live sim, and one drag is one undo step and one activity entry',
      r.v === -12 && Math.abs(r.mid + 6) < 1e-6 && r.sl?.v?.min === -12 && r.sl?.v?.max === 12 && r.acts === before + 1 && u.v === 5 && Math.abs(u.mid - 2.5) < 1e-6, JSON.stringify({ r, before, u }));
  });

  await run('moves keep nets apart', async () => {
    await boot();
    const nets = () => ev(() => { const { C } = window.__bsState; const t = C.topology.peek(); return C.doc.peek().parts.map((p, i) => p.id + ':' + t.pinNets[i].join('/')).join(' '); });
    // an op-amp with both inputs wired from the left, dragged straight down
    await ev(() => { const { C } = window.__bsState; C.newDoc(); C.applyOps({ op: 'add', part: { type: 'opamp', at: [20, 20] } }); const p = C.doc.peek().parts[0].pins; C.applyOps([{ op: 'wire', a: [p[0][0] - 6, p[0][1]], b: p[0] }, { op: 'wire', a: [p[1][0] - 6, p[1][1]], b: p[1] }, { op: 'wire', a: p[2], b: [p[2][0] + 6, p[2][1]] }]); C.select(['U1']); });
    const distinct = n => new Set(n.split(':')[1].split('/')).size === 3;
    const n0 = await nets();
    await ev(() => window.__bsState.C.moveElements(['U1'], 0, 6));
    const n1 = await nets();
    await ev(() => window.__bsState.C.moveElements(['U1'], 3, -9));
    const n2 = await nets();
    check('dragging an op-amp keeps its three wired pins on three different nets', distinct(n0) && distinct(n1) && distinct(n2), [n0, n1, n2].join(' | '));
    // a resistor in a straight wire, rotated twice (90 and 180 degrees)
    await ev(() => { const { C } = window.__bsState; C.newDoc(); C.applyOps([{ op: 'wire', a: [0, 10], b: [30, 10] }, { op: 'add', part: { type: 'res', at: [15, 10] } }]); C.select(['R1']); });
    const a0 = await nets();
    await ev(() => window.__bsState.C.rotateSelection());
    const a1 = await nets();
    await ev(() => window.__bsState.C.rotateSelection());
    const a2 = await nets();
    const two = n => new Set(n.split(':')[1].split('/')).size === 2;
    check('a resistor spliced into a wire is not shorted by rotating it', two(a0) && two(a1) && two(a2), [a0, a1, a2].join(' | '));
  });

  await run('rotate and mirror are exact', async () => {
    await boot();
    const r = await ev(() => {
      const { C } = window.__bsState; C.newDoc();
      const bad = [];
      for (const type of ['npn', 'nmos', 'opamp', 'xfmr', 'reg', 'phototr']) {
        C.newDoc(); C.applyOps({ op: 'add', part: { type, at: [20, 20] } });
        const id = C.doc.peek().parts[0].id, before = JSON.stringify(C.doc.peek().parts[0].pins);
        C.select([id]);
        for (let i = 0; i < 4; i++) C.rotateSelection();
        const rot = JSON.stringify(C.doc.peek().parts[0].pins);
        C.mirrorSelection(); C.mirrorSelection();
        const mir = JSON.stringify(C.doc.peek().parts[0].pins);
        if (rot !== before || mir !== before) bad.push(type);
      }
      return bad;
    });
    check('four quarter turns and two mirrors put every part back where it was', !r.length, r.join(', '));
    const sel = await ev(() => { const { C } = window.__bsState; C.newDoc(); C.applyOps([{ op: 'add', part: { type: 'res', at: [10, 10] } }, { op: 'add', part: { type: 'cap', at: [20, 10] } }, { op: 'wire', a: [12, 10], b: [18, 10] }]); C.select(['R1', 'C1', 'w:12,10,18,10']); C.rotateSelection(); return C.selection.peek().length; });
    check('rotating keeps the wires selected', sel === 3, 'selected ' + sel);
  });

  /* ---------------------------------------------------------- AI ops via the bridge */
  await run('ai', async () => {
    await page.waitForFunction(() => !!window.__bsBridge, { timeout: 10000 });
    const r = await ev(async () => {
      const res = await window.__bsBridge.callAsAgent('apply', { ops: [{ op: 'add', part: { type: 'res', at: [70, 20] } }] }, 'test');
      await new Promise(r => setTimeout(r, 200));
      const act = window.__bsState.C.activity.peek().slice(-1)[0];
      const bar = document.querySelector('.presence');
      return { res: JSON.stringify(res).slice(0, 200), author: act?.author, summary: act?.summary, bar: bar ? bar.textContent : null };
    });
    check('AI apply lands as one activity entry by ai:test', r.author === 'ai:test', `${r.author}: ${r.summary}`);
    check('AI presence bar shows the agent', !!r.bar && /test/.test(r.bar), r.bar || 'no .presence element');
  });

  /* ---------------------------------------------------------- AI: rejected batches are always reported */
  await run('ai rejects', async () => {
    await page.waitForFunction(() => !!window.__bsBridge, { timeout: 10000 });
    const r = await ev(async () => {
      const { C } = window.__bsState; const B = window.__bsBridge;
      C.clearDocDiags();
      const code = x => (x.error ? String(x.error.code) : 'ok:' + JSON.stringify(x.result).slice(0, 60));
      // the same invalid batch three times: every answer is the error (the 2nd and 3rd used to say "No change")
      const same = [];
      for (let k = 0; k < 3; k++) same.push(code(await B.callAsAgent('apply', { ops: [{ op: 'frobnicate' }] }, 'test')));
      // a full diagnostics list (capped at 20) must not hide the next rejection either
      for (let k = 0; k < 25; k++) C.applyOps({ op: 'frob' + k }, 'user');
      const full = code(await B.callAsAgent('apply', { ops: [{ op: 'frobnicate-last' }] }, 'test'));
      const proto = [];
      for (const m of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) proto.push(code(await B.callAsAgent(m, {}, 'test')));
      C.clearDocDiags();
      // results of a run belong to the document they were made on
      B.lastSimulation.value = { analysis: 'tran', result: { t: [0, 1], series: [{ name: 'V(A)', unit: 'V', values: [0, 1] }] }, author: 'ai:test', time: 0 };
      const before = code(await B.callAsAgent('get_waveform', { name: 'V(A)' }, 'test'));
      C.openDoc({ bsc: 1, name: 'other', sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, parts: [], wires: [], labels: [], probes: [] });
      const after = code(await B.callAsAgent('get_waveform', { name: 'V(A)' }, 'test'));
      const meas = await B.callAsAgent('get_measurements', {}, 'test');
      return { same, full, proto, stale: { before, after, last: meas.result?.last ?? null } };
    });
    check('AI results are dropped when another document is opened', r.stale.before.startsWith('ok:') && r.stale.after === '-32010' && r.stale.last === null, JSON.stringify(r.stale));
    check('AI apply: a repeated invalid batch is rejected every time', r.same.every(c => c === '-32010'), r.same.join(', '));
    check('AI apply: rejection is reported even when the diagnostics list is full', r.full === '-32010', r.full);
    check('AI bridge: Object.prototype names are not methods', r.proto.every(c => c === '-32601'), r.proto.join(', '));
  });

  /* ---------------------------------------------------------- documents written by hand / by an AI */
  await run('hand-written files', async () => {
    await boot();
    const r = await ev(() => {
      const { C } = window.__bsState;
      // R2's lead ends on the middle of the top wire (T-junction) and its bottom pin sits on the bottom wire
      C.openDoc({ bsc: 1, name: 'tee', sim: {}, parts: [
        { id: 'GND1', type: 'gnd', pins: [[2, 16]] }, { id: 'V1', type: 'vdc', pins: [[2, 10], [2, 16]], p: { v: 5 } },
        { id: 'R1', type: 'res', pins: [[16, 10], [16, 16]] }, { id: 'R2', type: 'res', pins: [[9, 12], [9, 16]] }],
        wires: [[2, 10, 16, 10], [9, 10, 9, 12], [2, 16, 16, 16]], labels: [], probes: [] });
      const t = C.topology.peek(), ix = id => C.doc.peek().parts.findIndex(p => p.id === id);
      const n = (id, k) => t.pinNets[ix(id)][k];
      return { top: n('R2', 0) === n('V1', 0), bot: n('R2', 1) === n('V1', 1), wires: C.doc.peek().wires.length };
    });
    check('a T-junction and a pin on a wire connect when a file is opened', r.top && r.bot, JSON.stringify(r));
    const b = await ev(() => {
      const { C } = window.__bsState;
      const t0 = performance.now();
      C.openDoc({ bsc: 1, name: 'bus', sim: {}, parts: [{ id: 'GND1', type: 'gnd', pins: [[0, 4]] }, { id: 'R1', type: 'res', pins: [[0, 0], [0, 4]] }], wires: [], labels: [{ name: 'D[0..1000000]', at: [0, 0] }, { name: 'D[0..1000000]', at: [9, 9] }], probes: [] });
      const nets = C.topology.peek().pinNets[1];
      return { ms: performance.now() - t0, nets };
    });
    check('a huge bus range (D[0..1000000]) opens at once and still never joins nets', b.ms < 1500, JSON.stringify(b));
    const base = JSON.parse(fs.readFileSync(path.join(root, 'parts', 'library', 'lm7805.bspart'), 'utf8'));
    const u = await ev(async base => {
      const { U } = window.__bsState;
      const bs = mpn => ({ ...base, identity: { ...base.identity, mpn } });
      const a = await U.saveUserPart(bs('E2ELM358/A')), b = await U.saveUserPart(bs('E2ELM358-A')), a2 = await U.saveUserPart(bs('E2ELM358/A'));
      const files = [a.file, b.file, a2.file];
      const both = U.userParts.peek().filter(p => /^E2ELM358/.test(p.name)).map(p => p.name).sort();
      for (const it of [a, b]) await U.removeUserItem(it.id);
      return { files, both };
    }, base);
    check('user parts "LM358/A" and "LM358-A" get their own files (saving one does not overwrite the other)', u.files[0] !== u.files[1] && u.files[2] === u.files[0] && u.both.join() === 'E2ELM358-A,E2ELM358/A', JSON.stringify(u));
  });

  /* ---------------------------------------------------------- big group transforms stay fast */
  await run('big rotate', async () => {
    await boot();
    // a big board (341 parts, 941 wires; the `big_board` line of the git-ignored local-tests.txt), read from disk and
    // never saved: rotating every part as a group re-routes hundreds of long wires through a dense sheet; that took
    // 52 s before the route search had a budget
    const local = (() => { try { return fs.readFileSync(path.join(root, 'local-tests.txt'), 'utf8'); } catch { return ''; } })();
    const bigLine = local.split(/\r?\n/).find(l => l.split('=')[0].trim() === 'big_board');
    const bigFile = bigLine ? bigLine.slice(bigLine.indexOf('=') + 1).trim() : '';
    if (!bigFile || !fs.existsSync(bigFile)) { console.log('  big rotate: skipped, no big_board in local-tests.txt'); return; }
    const big = fs.readFileSync(bigFile, 'utf8');
    const r = await ev(big => {
      const { C, S } = window.__bsState;
      C.openDoc(big, 'big board (read-only e2e copy)'); S.pause();
      const before = JSON.stringify(C.root.peek());
      C.select(C.doc.peek().parts.map(p => p.id)); // parts only: every attached wire is re-routed (rubber band)
      const t0 = performance.now(); C.rotateSelection(); const ms = performance.now() - t0;
      const changed = JSON.stringify(C.root.peek()) !== before;
      C.undo();
      const restored = JSON.stringify(C.root.peek()) === before;
      C.newDoc();
      return { ms: Math.round(ms), changed, restored };
    }, big);
    check('rotating the 341 parts of the big board as a group takes under 3 s and undoes exactly', r.ms < 3000 && r.changed && r.restored, JSON.stringify(r));
    const x = await ev(async big => {
      const { C } = window.__bsState;
      C.openDoc(big, 'big board (read-only e2e copy)');
      const t0 = performance.now(); const svg = window.__bsState.exportSvg({}); const svgMs = performance.now() - t0;
      let png = 0, err = '';
      try { png = (await window.__bsState.exportPngDataUrl(4)).length; } catch (e) { err = e.message; }
      C.newDoc();
      return { svgMB: +(svg.length / 1e6).toFixed(2), svgMs: Math.round(svgMs), png, err };
    }, big);
    check('big sheet exports: SVG without grid bloat (< 5 MB), 4x PNG reduced to fit instead of failing', x.svgMB < 5 && x.png > 0 && !x.err, JSON.stringify(x));
  });

  /* ---------------------------------------------------------- copy a whole circuit into a new tab */
  await run('copy circuit with probes', async () => {
    await boot();
    const r = await ev(async () => {
      const { C } = window.__bsState;
      await window.__bs.openExamplePath('basics/rc-charge.bsc');
      const src = C.doc.peek();
      C.select(C.doc.peek().parts.map(p => p.id).concat(src.wires.map(w => `w:${w.join(',')}`), src.labels.map(l => `l:${l.name}@${l.at}`)));
      C.copySelection();
      C.openTab({ bsc: 1, name: 'paste', sim: {}, parts: [], wires: [], labels: [], probes: [] }, null);
      C.paste([0, 0]);
      const d = C.doc.peek(), ids = new Set(d.parts.map(p => p.id));
      return { want: src.probes.length, got: d.probes.length, partsOk: d.probes.every(p => !p.part || ids.has(p.part)), labels: d.probes.map(p => p.label) };
    });
    check('copying a whole circuit into a new tab takes its probes along', r.want > 0 && r.got === r.want && r.partsOk, JSON.stringify(r));
  });

  /* ---------------------------------------------------------- inspector: text that is not a value */
  await run('inspector bad value', async () => {
    await ev(async () => { await window.__bs.openExamplePath('basics/rc-charge.bsc'); window.__bsState.C.select(['R1']); });
    await sleep(400);
    const before = await ev(() => window.__bsState.C.doc.peek().parts.find(p => p.id === 'R1').p.r);
    await page.click('#f-r'); await key('a', ['Control']); await page.keyboard.type('abc'); await page.keyboard.press('Enter'); await sleep(250);
    const r = await ev(() => ({ r: window.__bsState.C.doc.peek().parts.find(p => p.id === 'R1').p.r, toast: document.getElementById('toast')?.textContent ?? '' }));
    check('typing text that is not a value into the inspector keeps the value and says why', r.r === before && /is not a value/.test(r.toast), JSON.stringify(r));
    await page.click('#f-r'); await key('a', ['Control']); await page.keyboard.type('2k2'); await page.keyboard.press('Enter'); await sleep(250);
    const r2 = await ev(() => window.__bsState.C.doc.peek().parts.find(p => p.id === 'R1').p.r);
    check('typing 2k2 sets 2.2 kΩ', r2 === 2200, String(r2));
  });

  /* ---------------------------------------------------------- File → Open of a damaged file */
  await run('open damaged file', async () => {
    const os = await import('node:os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-e2e-open-'));
    const f = path.join(dir, 'damaged.bsc');
    fs.writeFileSync(f, '{"bsc":1, broken');
    await ev(() => window.__bsEditor.canvas.focus());
    const chooser = page.waitForFileChooser({ timeout: 5000 });
    await key('o', ['Control']);
    await (await chooser).accept([f]);
    await sleep(1200);
    const t = await ev(() => document.getElementById('toast')?.textContent ?? '');
    fs.rmSync(dir, { recursive: true, force: true });
    check('opening a damaged .bsc says why at once (toast), not only as a diagnostic', /Cannot open damaged\.bsc: The file is not valid JSON/.test(t), t);
    const t2 = await ev(async () => {
      const { C } = window.__bsState;
      await window.__bs.openExamplePath('basics/rc-charge.bsc');
      C.applyOps({ op: 'set', id: 'R1', key: 'id', value: 'C1' });
      await new Promise(r => setTimeout(r, 100));
      return document.getElementById('toast')?.textContent ?? '';
    });
    check('a rejected edit of the user (rename R1 to an id in use) shows why', /Edit rejected \(user\).*C1/.test(t2), t2);
  });

  /* ---------------------------------------------------------- parameter edits patch the geometry */
  await run('param edit geometry', async () => {
    const r = await ev(async () => {
      const { C } = window.__bsState, ed = window.__bsEditor;
      await window.__bs.openExamplePath('basics/rc-charge.bsc');
      const g0 = ed.ensureGeo(), y0 = g0.labels.get('R1').y;
      C.applyOps({ op: 'set', id: 'R1', key: 'r', value: 3300 }, 'user', { merge: 'slider:R1' });
      const g1 = ed.ensureGeo(), lb = g1.labels.get('R1');
      const patched = g1.netLabels === g0.netLabels;
      // once the edits stop, one full build re-places the labels
      await new Promise(res => setTimeout(res, 450)); ed.ensureGeo();
      const refined = ed.ensureGeo().netLabels !== g1.netLabels;
      // a wire edit rebuilds at once
      const g3 = ed.ensureGeo();
      C.applyOps({ op: 'wire', a: [60, 40], b: [64, 40] });
      return { value: lb.value, sameRow: lb.y === y0, patched, refined, rebuilt: ed.ensureGeo().netLabels !== g3.netLabels };
    });
    check('a parameter edit patches only that part (new value in place), a full build follows when edits stop, a wire edit rebuilds', /^3.3/.test(r.value) && r.sameRow && r.patched && r.refined && r.rebuilt, JSON.stringify(r));
  });

  /* ---------------------------------------------------------- narrow centre: the dock header stays inside it */
  await run('narrow dock header', async () => {
    const over = await ev(async () => {
      const res = {};
      for (const w of [500, 700]) {
        document.documentElement.style.setProperty('--side-w', w + 'px'); window.dispatchEvent(new Event('resize'));
        await new Promise(r => setTimeout(r, 300));
        const h = document.querySelector('.scope-h').getBoundingClientRect();
        res[w] = [...document.querySelectorAll('.scope-h button')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.right > h.right + 1; }).map(b => b.getAttribute('aria-label') || b.textContent);
      }
      document.documentElement.style.removeProperty('--side-w'); window.dispatchEvent(new Event('resize'));
      return res;
    });
    check('with a wide side panel the dock header buttons stay inside the centre column', !over[500].length && !over[700].length, JSON.stringify(over));
  });

  /* ---------------------------------------------------------- saved state follows undo / redo */
  await run('dirty after undo', async () => {
    const r = await ev(async () => {
      const { C } = window.__bsState;
      await window.__bs.openExamplePath('basics/rc-charge.bsc');
      const s = [];
      C.applyOps({ op: 'add', part: { type: 'res', at: [60, 30] } }); s.push(C.dirty.peek());
      C.undo(); s.push(C.dirty.peek());
      C.redo(); s.push(C.dirty.peek());
      C.markSaved('rc.bsc'); s.push(C.dirty.peek());
      C.undo(); s.push(C.dirty.peek());
      C.redo(); s.push(C.dirty.peek());
      return s;
    });
    check('undo back to the opened / saved state clears the unsaved mark, redo away sets it', r.join() === 'true,false,true,false,true,false', r.join());
  });

  /* ---------------------------------------------------------- autosave + recovery */
  await run('autosave', async () => {
    await page.goto(url + '?e2e=1&autosave=1', { waitUntil: 'networkidle0', timeout: 60000 });
    await page.waitForFunction(() => !!window.__bsState && !!window.__bsEditor, { timeout: 30000 });
    await sleep(500);
    const edited = await ev(async () => {
      const { C } = window.__bsState;
      C.applyOps({ op: 'add', part: { type: 'res', id: 'RAUTO', at: [70, 40] } });
      await new Promise(r => setTimeout(r, 2200));
      const s = localStorage.getItem('bspice.autosave.v1');
      return { saved: !!s && s.includes('RAUTO'), text: C.serialize() };
    });
    // a second window of the same app (same storage) starts: the unsaved circuit comes back in its own tab, unsaved
    const p2 = await browser.newPage();
    await p2.setViewport({ width: 1600, height: 1000 });
    await p2.goto(url + '?e2e=1&autosave=1', { waitUntil: 'networkidle0', timeout: 60000 });
    await p2.waitForFunction(() => !!window.__bsState && !!window.__bsEditor, { timeout: 30000 });
    await sleep(500);
    const rec = await p2.evaluate(async () => {
      const { C } = window.__bsState;
      const r = { tabs: C.docs.peek().length, dirty: C.dirty.peek(), text: C.serialize(), toast: document.body.innerText.includes('Recovered 1 unsaved circuit') };
      C.markSaved('recovered.bsc');
      await new Promise(r => setTimeout(r, 2200));
      r.clearedAfterSave = !localStorage.getItem('bspice.autosave.v1');
      return r;
    });
    await p2.close();
    check('autosave keeps an unsaved circuit and the next start reopens it (unsaved, same content); saving clears the copy',
      edited.saved && rec.tabs === 2 && rec.dirty && rec.text === edited.text && rec.toast && rec.clearedAfterSave, JSON.stringify({ ...rec, text: rec.text === edited.text, saved: edited.saved }));
    // leaving the page with unsaved edits asks first (browser)
    let asked = '';
    const onDlg = d => { asked = d.type(); d.accept().catch(() => {}); };
    page.on('dialog', onDlg);
    await page.click('canvas').catch(() => {}); // a leave prompt needs a user gesture on the page
    await boot();
    page.off('dialog', onDlg);
    check('leaving the page with unsaved edits asks first', asked === 'beforeunload', asked || 'no prompt');
  });

  /* ---------------------------------------------------------- lazily loaded dialogs open a second time */
  await run('lazy dialogs reopen', async () => {
    await boot();
    const before = pageErrors.length;
    const seen = [];
    for (const cmd of ['sim.setup', 'file.exportPng', 'tools.wizard']) {
      for (let k = 0; k < 2; k++) {
        await ev(async c => { await window.__bs.run(c); }, cmd).catch(e => seen.push(cmd + ': ' + e.message));
        await sleep(400);
        seen.push(cmd + '#' + k + ':' + await ev(() => [...document.querySelectorAll('[role="dialog"]')].filter(d => d.getBoundingClientRect().width > 0).length));
        await key('Escape'); await sleep(200);
      }
    }
    const errs = pageErrors.slice(before);
    check('lazily loaded dialogs (simulation setup, export image, part wizard) open again after closing', !errs.length && seen.every(s => !/:0$/.test(s)), errs.slice(0, 2).join(' | ') + ' ' + seen.join(', '));
  });

  check('no page errors', !pageErrors.length, pageErrors.slice(0, 5).join(' | '));
} catch (e) {
  check('suite', false, 'exception: ' + (e && e.stack ? e.stack : String(e)));
} finally {
  await browser.close();
  stop();
}
const failed = results.filter(r => !r.ok);
console.log(`\ne2e: ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
