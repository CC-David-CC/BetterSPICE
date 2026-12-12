// V1 (owner, 28 Nov): nothing on the schematic, nothing to run. With an empty circuit the live Run (toolbar, Simulate menu,
// Ctrl+R, the palette), Step and Simulate (toolbar, F5, the Analysis keys and menu) cannot start and say why; the agent tools
// run_live / simulate / tolerance / temp_sweep answer with the reason. As soon as a part is placed they all work again.
//   web build:  node tools/qa/v1-empty-run.mjs --dir <built ui dir> [--shots <dir>]
//   real exe:   python tools/qa/real-exe.py --exe <exe> --identifier <id> --port <port> --scratch <dir> -- node tools/qa/v1-empty-run.mjs
// Exit 1 on any FAIL.
import path from 'node:path';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const EMPTY_RUN = 'The schematic is empty. Place a part first, then run it.';
// the window's answer (ui/src/agent/bridge.ts EMPTY_TOOL, the approved short text of a3c59c45f)
const EMPTY_TOOL = 'The schematic is empty. Add a part with add_part or place_part first.';
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

let page, ev, close, shotDir;
if (process.env.BS_CDP) {
  const X = await import('./real-exe-lib.mjs');
  const c = await X.connect();
  page = c.page; ev = c.ev; close = async () => c.browser.disconnect(); shotDir = X.SCRATCH;
  await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 });
  await sleep(1500);
} else {
  const L = await import('./lib.mjs');
  const srv = await L.serveDir(opt('--dir', path.join(L.root, 'ui', 'dist')));
  const b = await L.launch();
  page = b.page; ev = b.ev; close = async () => { await b.browser.close(); srv.close(); }; shotDir = L.OUT;
  await b.boot('', srv.url);
}
shotDir = opt('--shots', shotDir);
const shot = async n => { const p = path.join(shotDir, n + '.png'); await page.screenshot({ path: p }); console.log('shot ' + p); };
const toastsNow = () => ev(() => [...document.querySelectorAll('.toast')].map(t => t.textContent));
const clearToasts = async () => { await ev(() => { for (const t of document.querySelectorAll('.toast')) t.click(); }); await sleep(150); };
const cmdOn = id => ev(id => { const c = window.__bs.commandObjects().find(x => x.id === id); return c ? (c.enabled ? c.enabled() : true) : null; }, id);
const agent = (m, p = {}) => ev(async (m, p) => {
  try { const r = await window.__bs.agent(m, p); return { ok: !r?.error, r: JSON.stringify(r).slice(0, 400) }; } catch (e) { return { ok: false, r: String(e?.message ?? e) }; }
}, m, p);
const toolbar = () => ev(() => {
  const r = document.querySelector('button.run'), s = document.querySelector('button.simbtn');
  const a = [...document.querySelectorAll('button.btn2.pri')].find(b => /^Run /.test(b.textContent.trim()));
  return { run: r && { text: r.textContent.trim(), disabled: r.disabled, title: r.title }, sim: s && { text: s.textContent.trim(), disabled: s.disabled, title: s.title }, an: a ? a.disabled : null };
});
const RUNS = ['sim.toggle', 'sim.step', 'sim.simulate', 'analysis.tran', 'analysis.ac', 'analysis.dc', 'analysis.op', 'analysis.step', 'analysis.fft', 'analysis.tol', 'analysis.noise', 'analysis.pz', 'analysis.loop', 'analysis.rerun'];

try {
  await ev(() => window.__bs.run('file.new'));
  await sleep(1000);
  await ev(() => window.__bs.run('view.split'));
  await sleep(500);
  check(await ev(() => window.__bsState.C.root.value.parts.length === 0), 'a new circuit is empty');
  let tb = await toolbar();
  check(tb.run?.disabled === true && tb.run.text === 'Run' && tb.run.title === EMPTY_RUN, 'toolbar Run is off on an empty schematic and says why', JSON.stringify(tb.run));
  check(tb.sim?.disabled === true && tb.sim.title === EMPTY_RUN, 'toolbar Simulate is off on an empty schematic and says why', JSON.stringify(tb.sim));
  check(tb.an === true, 'the Analysis view Run button is off', String(tb.an));
  const off = [];
  for (const id of RUNS) if ((await cmdOn(id)) !== false) off.push(id);
  check(off.length === 0, 'every run command is off (menus, keys, palette)', off.join(', '));
  await shot('v1-empty-toolbar');
  // keys: Ctrl+R and F5 on the canvas say why and start nothing
  await clearToasts();
  const t0 = await ev(() => window.__bsState.S.time.value);
  await ev(() => { const c = document.querySelector('canvas'); c?.focus(); });
  await page.keyboard.down('Control'); await page.keyboard.press('KeyR'); await page.keyboard.up('Control');
  await sleep(300);
  let ts = await toastsNow();
  check(ts.some(t => t.includes(EMPTY_RUN)), 'Ctrl+R says the schematic is empty', JSON.stringify(ts));
  await clearToasts();
  await page.keyboard.press('F5');
  await sleep(500);
  ts = await toastsNow();
  check(ts.some(t => t.includes(EMPTY_RUN)), 'F5 says the schematic is empty', JSON.stringify(ts));
  // menu: Simulate > Run, Step and Simulate are disabled
  const menu = await ev(async () => {
    const top = document.querySelector('button.mbtn[data-menu="Simulate"]');
    if (!top) return null;
    top.click(); await new Promise(r => setTimeout(r, 300));
    const it = id => { const b = document.querySelector(`button[data-cmd="${id}"]`); return b ? b.disabled : null; };
    const r = { run: it('sim.toggle'), step: it('sim.step'), simulate: it('sim.simulate') };
    top.click();
    return r;
  });
  check(menu && menu.run === true && menu.step === true && menu.simulate === true, 'Simulate menu: Run, Step and Simulate are disabled', JSON.stringify(menu));
  await sleep(200);
  await page.keyboard.press('Escape');
  // the palette lists Run dimmed and running it says why
  await clearToasts();
  await ev(() => window.__bs.run('palette'));
  await sleep(400);
  const inp = await page.$('[role="dialog"] input, .palette input');
  let pal = null;
  if (inp) {
    await inp.type('Run / pause live');
    await sleep(300);
    pal = await ev(() => {
      const li = [...document.querySelectorAll('[role="option"]')].find(l => l.textContent.includes('Run / pause live'));
      if (!li) return { found: false };
      const dis = li.getAttribute('aria-disabled') === 'true';
      li.click();
      return { found: true, dis };
    });
  }
  await sleep(300);
  ts = await toastsNow();
  check(!!pal?.found && pal.dis && ts.some(t => t.includes(EMPTY_RUN)), 'palette: Run / pause is dimmed and says why', JSON.stringify(pal) + ' ' + JSON.stringify(ts));
  await page.keyboard.press('Escape');
  // agent tools answer with the reason
  for (const [m, p] of [['run_live', {}], ['simulate', { analysis: 'op' }], ['simulate', { analysis: 'tran', stop: '1m' }], ['tolerance', { analysis: 'op', runs: 2 }], ['temp_sweep', { analysis: 'op' }]]) {
    const r = await agent(m, p);
    check(!r.ok && r.r.includes(EMPTY_TOOL), `agent ${m} ${p.analysis ?? ''} answers that the schematic is empty`, r.r.slice(0, 200));
  }
  check(await ev(() => window.__bsState.S.time.value) === t0, 'the live clock did not move', String(t0));

  // parts placed: everything runs again
  await ev(() => window.__bsState.C.applyOps([
    { op: 'add', part: { id: 'V1', type: 'vdc', pins: [[0, 0], [0, 4]], p: { v: 5 } } },
    { op: 'add', part: { id: 'R1', type: 'res', pins: [[0, 0], [6, 0]], p: { r: 1000 } } },
    { op: 'add', part: { id: 'C1', type: 'cap', pins: [[6, 0], [6, 4]], p: { c: 1e-6 } } },
    { op: 'add', part: { id: 'G1', type: 'gnd', pins: [[0, 4]] } },
    { op: 'wire', a: [0, 4], b: [6, 4] }]));
  await ev(() => window.__bs.run('view.fit'));
  await sleep(1500);
  tb = await toolbar();
  check(tb.run?.disabled === false && tb.run.text === 'Pause', 'with parts the toolbar Run is on (the live view runs)', JSON.stringify(tb.run));
  check(tb.sim?.disabled === false, 'with parts Simulate is on', JSON.stringify(tb.sim));
  const still = [];
  for (const id of RUNS) if ((await cmdOn(id)) !== true) still.push(id);
  check(still.length === 0, 'with parts every run command is on', still.join(', '));
  check(await ev(() => window.__bsState.S.time.value) > 0, 'the live clock runs once a part is placed');
  const r = await agent('simulate', { analysis: 'op' });
  check(r.ok, 'agent simulate runs once a part is placed', r.r.slice(0, 200));
  await shot('v1-parts-toolbar');
  // deleting everything turns them off again
  await ev(() => window.__bsState.C.applyOps([{ op: 'del', ids: window.__bsState.C.root.value.parts.map(p => p.id) }]));
  await sleep(500);
  tb = await toolbar();
  check(tb.run?.disabled === true && tb.sim?.disabled === true, 'deleting every part turns Run and Simulate off again', JSON.stringify(tb));
} finally { await close(); }
console.log(fails ? `${fails} FAIL` : 'ALL PASS');
process.exit(fails ? 1 : 0);
