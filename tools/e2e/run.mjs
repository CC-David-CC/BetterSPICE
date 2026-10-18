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
await page.setViewport({ width: 1600, height: 1000 });
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !/favicon|404|WebSocket|ERR_CONNECTION_REFUSED/.test(m.text())) pageErrors.push(m.text()); });
const ev = (fn, ...a) => page.evaluate(fn, ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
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
    for (const f of files) {
      const json = fs.readFileSync(f, 'utf8');
      const r = await ev(async json => {
        const { C, S } = window.__bsState;
        const ok = C.openDoc(json, 'x.bsc');
        S.play();
        const t0 = S.time.peek();
        await new Promise(r => setTimeout(r, 600));
        const errs = S.diags.peek().filter(d => d.severity === 'error').map(d => d.code + ' ' + d.message);
        return { ok, errs, moved: S.time.peek() > t0, halted: S.halted.peek(), engine: S.engineName.peek() };
      }, json);
      const rel = path.relative(path.join(root, 'examples'), f).replace(/\\/g, '/');
      const good = r.ok && !r.errs.length && r.moved;
      if (good) pass++;
      else check(`example ${rel}`, false, !r.ok ? 'did not open' : r.errs.length ? r.errs.join(' | ') : 'time did not move' + (r.halted ? ' (halted)' : ''));
    }
    check(`examples open with zero error diags and moving time (${pass}/${files.length})`, pass === files.length);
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
    const read = () => ev(async () => { const { S } = window.__bsState; S.pause(); S.step(400); return S.partReading('RL').i; });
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
      S.pause(); S.step(2000);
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

  /* ---------------------------------------------------------- export */
  await run('export', async () => {
    const r = await ev(async () => { const s = window.__bsState.exportSvg({ theme: 'light' }); const p = await window.__bsState.exportPngDataUrl(1); return { svg: s.slice(0, 5), len: s.length, png: p.slice(0, 22), plen: p.length }; });
    check('export SVG', r.svg === '<svg ' && r.len > 2000, `${r.len} bytes`);
    check('export PNG', r.png === 'data:image/png;base64,' && r.plen > 5000, `${r.plen} chars`);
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
