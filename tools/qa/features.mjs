// QA: feature walk-throughs as a user would do them (analyses, model dialog, part wizard, logic analyzer, export,
// report, import). Screenshots in target/qa/feat-*.png, results in target/qa/features.json.
//   node tools/qa/features.mjs [--url …] [--only analyses,model,...] [--kicad <file>] [--easyeda <file>]
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, writeJson, opt, OUT, gridToScreen, uiState } from './lib.mjs';

const only = opt('--only')?.split(',');
const { browser, page, boot, ev, shot, takeErrors } = await launch({ width: 1920, height: 1080 });
const dl = path.join(OUT, 'downloads');
fs.mkdirSync(dl, { recursive: true });
const cdp = await page.createCDPSession();
await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl, eventsEnabled: true });
let downloads = [];
cdp.on('Browser.downloadWillBegin', e => downloads.push(e.suggestedFilename));
const popups = [];
browser.on('targetcreated', async t => { if (t.type() === 'page') { const p = await t.page().catch(() => null); popups.push(p); } });
const failed404 = [];
page.on('response', r => { if (r.status() >= 400) failed404.push(r.status() + ' ' + r.url()); });

const results = [];
const check = (area, name, ok, detail = '') => { results.push({ area, name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  [${area}] ${name}${detail ? '  — ' + detail : ''}`); };
const step = async (area, fn) => {
  if (only && !only.includes(area)) return;
  try { await fn(); } catch (e) { check(area, 'exception', false, String(e.stack || e).slice(0, 400)); await shot('feat-' + area + '-exception').catch(() => {}); }
  const errs = takeErrors().filter(e => !/status of 404/.test(e));
  if (errs.length) check(area, 'no page errors', false, errs.slice(0, 5).join(' || ').slice(0, 600));
};
/** Click the first visible button / element whose text matches. */
const clickText = async (re, sel = 'button, [role=tab], [role=menuitem], a, label') => {
  const ok = await page.evaluate((src, flags, sel) => {
    const re = new RegExp(src, flags);
    const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const el = [...document.querySelectorAll(sel)].filter(vis).find(b => re.test((b.innerText || b.getAttribute('aria-label') || '').trim()));
    if (!el) return false;
    el.click(); return true;
  }, re.source, re.flags, sel);
  if (!ok) throw new Error('no clickable element matching ' + re);
  await sleep(250);
};
const texts = sel => page.evaluate(sel => [...document.querySelectorAll(sel)].map(e => e.innerText.trim()), sel);
const dialogText = () => page.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].map(d => d.innerText).join('\n---\n'));

/* ------------------------------------------------------------ analyses */
await step('analyses', async () => {
  for (const kind of ['op', 'tran', 'ac', 'dc', 'step', 'fft']) {
    await boot();
    await ev(async () => { window.__bsState.S.pause(); await window.__bs.openExamplePath('filters/active-high-pass.bsc'); });
    await sleep(500);
    await ev(k => window.__bs.setup(k), kind);
    await sleep(400);
    const dlg = await dialogText();
    await shot(`feat-analysis-setup-${kind}`);
    // run from the dialog like a user
    const runBtn = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] button')].map(b => b.innerText.trim()).filter(Boolean));
    let clicked = null;
    for (const t of runBtn) if (/^(Run|Simulate|Start)/i.test(t)) { clicked = t; break; }
    if (clicked) await clickText(new RegExp('^' + clicked.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    else await ev(async k => { await window.__bs.runAnalysis(k); }, kind);
    for (let i = 0; i < 100; i++) { if (!(await ev(() => document.querySelector('[aria-busy="true"]')))) break; await sleep(100); }
    await sleep(1500);
    const st = await uiState(page);
    const view = await ev(() => (document.querySelector('.analysis, [class*="analysis"]')?.innerText ?? '').slice(0, 400));
    await shot(`feat-analysis-${kind}`);
    check('analyses', `${kind}: setup dialog opens and the run shows results`, st.mode !== 'Schematic' || /V\(|I\(|dB|Hz|V\b/.test(view), `buttons=[${runBtn.join('|')}] clicked=${clicked} mode=${st.mode} dlg=${st.dlg.join('|')} view=${view.replace(/\s+/g, ' ').slice(0, 160)}`);
  }
});

/* ------------------------------------------------------------ simulate (F5) */
await step('simulate', async () => {
  await boot();
  await ev(() => window.__bsState.S.pause());
  await page.keyboard.press('F5');
  await sleep(4000);
  const st = await uiState(page);
  const body = await ev(() => document.body.innerText);
  await shot('feat-simulate-f5');
  check('simulate', 'F5 (Simulate) in the browser shows a transient result', st.mode !== 'Schematic', `mode=${st.mode} ${/ngspice|desktop|not available/i.test(body) ? 'mentions desktop/ngspice' : ''}`);
});

/* ------------------------------------------------------------ model dialog */
await step('model', async () => {
  await boot();
  await ev(() => window.__bsState.S.pause());
  const d1 = await ev(() => { const p = window.__bsState.C.doc.peek().parts.find(p => p.type === 'diode'); return p ? { id: p.id, pins: p.pins, p: p.p } : null; });
  const mid = [(d1.pins[0][0] + d1.pins[1][0]) / 2, (d1.pins[0][1] + d1.pins[1][1]) / 2];
  const [x, y] = await gridToScreen(page, mid[0], mid[1]);
  await page.mouse.click(x, y, { count: 2 });
  await sleep(700);
  let st = await uiState(page);
  await shot('feat-model-dblclick');
  check('model', `double-click ${d1.id} opens the model dialog`, st.dlg.length > 0, st.dlg.join('|'));
  if (!st.dlg.length) await ev(id => window.__bs.model(id, 'library'), d1.id), await sleep(500);
  // library tab: pick the first model row
  const rows = await page.$$('[role="dialog"] .mrow, [role="dialog"] [role="option"], [role="dialog"] tbody tr, [role="dialog"] li button');
  check('model', 'library tab lists models', rows.length > 0, `${rows.length} rows`);
  if (rows.length > 1) { await rows[1].click(); await sleep(300); }
  const btns = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] button')].map(b => b.innerText.trim()).filter(Boolean));
  const assign = btns.find(b => /^(Assign|Use|Apply|Choose|Select)/i.test(b));
  if (assign) await clickText(new RegExp('^' + assign.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  await sleep(400);
  const after = await ev(id => window.__bsState.C.doc.peek().parts.find(p => p.id === id)?.p, d1.id);
  await shot('feat-model-library-assigned');
  check('model', 'choosing a library model sets part.p.model', !!after?.model && after.model !== d1.p?.model, `buttons=[${btns.join('|')}] model=${after?.model}`);
  // quick tab
  await clickText(/^Quick/);
  await sleep(300);
  const qBtns = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] button')].map(b => b.innerText.trim()).filter(Boolean));
  const inputs = await page.$$('[role="dialog"] input');
  await shot('feat-model-quick');
  check('model', 'quick tab shows datasheet fields', inputs.length >= 2, `${inputs.length} inputs; buttons=[${qBtns.join('|')}]`);
  const before = JSON.stringify(await ev(id => window.__bsState.C.doc.peek().parts.find(p => p.id === id)?.p, d1.id));
  if (inputs.length) { await inputs[0].click({ count: 3 }); await page.keyboard.type('0.65'); await page.keyboard.press('Enter'); await sleep(200); }
  const applyQ = qBtns.find(b => /^(Apply|Fit|Use|Assign)/i.test(b));
  if (applyQ) await clickText(new RegExp('^' + applyQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  await sleep(400);
  const afterQ = JSON.stringify(await ev(id => window.__bsState.C.doc.peek().parts.find(p => p.id === id)?.p, d1.id));
  check('model', 'quick model changes the part parameters', afterQ !== before, `apply=${applyQ} before=${before.slice(0, 120)} after=${afterQ.slice(0, 160)}`);
  await clickText(/^(Advanced|All parameters)/);
  await sleep(300);
  await shot('feat-model-advanced');
  const advInputs = (await page.$$('[role="dialog"] input')).length;
  check('model', 'advanced tab lists raw parameters', advInputs > 3, `${advInputs} inputs`);
  await page.keyboard.press('Escape');
  await sleep(300);
  st = await uiState(page);
  check('model', 'Esc closes the model dialog', !st.dlg.length, st.dlg.join('|'));
});

/* ------------------------------------------------------------ part wizard */
await step('wizard', async () => {
  await boot();
  await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('N'); await page.keyboard.up('Shift'); await page.keyboard.up('Control');
  await sleep(600);
  let st = await uiState(page);
  check('wizard', 'Ctrl+Shift+N opens the Part Wizard', st.dlg.length > 0, st.dlg.join('|'));
  await shot('feat-wizard-1');
  // step 1: pick a template (LDO if present)
  const picked = await page.evaluate(() => {
    const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const b = [...document.querySelectorAll('[role="dialog"] button')].filter(vis).find(b => /LDO|linear regulator/i.test(b.innerText));
    if (b) { b.click(); return b.innerText.trim(); }
    return null;
  });
  await sleep(300);
  const seen = [];
  for (let i = 0; i < 9; i++) {
    const title = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] h2, [role="dialog"] h3, [role="dialog"] .on, [role="dialog"] [aria-current]')].map(e => e.innerText.trim()).join(' / ').slice(0, 120));
    seen.push(title);
    // fill empty required inputs with something plausible
    await page.evaluate(() => {
      for (const inp of document.querySelectorAll('[role="dialog"] input:not([type=file]):not([type=checkbox])')) {
        if (!inp.value) {
          const n = (inp.getAttribute('aria-label') || inp.placeholder || '').toLowerCase();
          const v = /mpn|part number/.test(n) ? 'QA1117-3.3' : /manufacturer|maker/.test(n) ? 'QA Semi' : /name/.test(n) ? 'QA LDO' : /page/.test(n) ? '' : /typ/.test(n) ? '3.3' : '';
          if (v) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(inp, v); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); }
        }
      }
    });
    await shot(`feat-wizard-step${i + 1}`);
    const next = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] button')].filter(b => !b.disabled).map(b => b.innerText.trim()).find(t => /^(Next|Continue|Save|Finish|Create)/i.test(t)) ?? null);
    if (!next) break;
    if (/^(Save|Finish|Create)/i.test(next)) { downloads = []; await clickText(new RegExp('^' + next)); await sleep(1200); seen.push('clicked ' + next); break; }
    await clickText(new RegExp('^' + next));
    await sleep(300);
  }
  const dtext = await dialogText();
  await shot('feat-wizard-final');
  check('wizard', 'walk through every step and save (.bspart download or My parts)', downloads.some(d => /\.bspart$/.test(d)) || /saved|My parts/i.test(dtext), `template=${picked} steps=${seen.join(' » ')} downloads=${downloads.join(',')} | ${dtext.replace(/\s+/g, ' ').slice(0, 300)}`);
});

/* ------------------------------------------------------------ symbol editor reachability */
await step('symbols', async () => {
  await boot();
  const cmds = await ev(() => window.__bs.commands().filter(c => /symbol/i.test(c.label)).map(c => c.label + ' [' + c.menu + ']'));
  const lib = await ev(() => /My parts|New symbol|Edit symbol/i.test(document.body.innerText));
  check('symbols', 'Symbol editor / My parts reachable from a menu, command or the library', cmds.length > 0 || lib, `commands: ${cmds.join(', ') || 'none'}; library mentions My parts / New symbol: ${lib}`);
  // the editor itself (as the e2e does): create, save to My parts, place
  const r = await ev(async () => {
    const m = await window.__bsState.SE();
    let saved = null;
    m.openSymbolEditor({ kind: 'bssym', onSave: s => { saved = s; } });
    await new Promise(r => setTimeout(r, 600));
    return { open: !!document.querySelector('[role="dialog"]'), text: document.querySelector('[role="dialog"]')?.innerText.slice(0, 300) };
  });
  await shot('feat-symbol-editor');
  check('symbols', 'symbol editor opens (programmatically)', r.open, (r.text || '').replace(/\s+/g, ' '));
  await page.keyboard.press('Escape');
});

/* ------------------------------------------------------------ logic analyzer */
await step('logic', async () => {
  await boot();
  const ex = (await ev(() => fetch('/examples/index.json').then(r => r.ok ? r.json() : null).catch(() => null)));
  await ev(async () => { await window.__bs.openExamplePath('digital-and-mixed/counter-4bit.bsc').catch(() => {}); });
  await sleep(500);
  const name = await ev(() => window.__bsState.C.doc.peek().name);
  await ev(() => window.__bs.warm(0.002));
  await page.keyboard.down('Alt'); await page.keyboard.press('6'); await page.keyboard.up('Alt');
  await sleep(1200);
  const txt = await ev(() => document.body.innerText);
  await shot('feat-logic');
  check('logic', 'Alt+6 shows the logic analyzer with channels', /Logic/.test(txt), `doc=${name}`);
});

/* ------------------------------------------------------------ export image + report + netlist */
await step('export', async () => {
  await boot();
  await ev(() => window.__bs.run('file.exportPng'));
  await sleep(500);
  await shot('feat-export-dialog');
  const btns = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] button')].map(b => b.innerText.trim()).filter(Boolean));
  downloads = [];
  const go = btns.find(b => /^(Export|Save|Download)/i.test(b));
  if (go) await clickText(new RegExp('^' + go.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  await sleep(1500);
  check('export', 'Export image dialog exports a file', downloads.length > 0, `buttons=[${btns.join('|')}] downloads=${downloads.join(',')}`);
  downloads = []; popups.length = 0;
  await ev(() => window.__bs.run('file.reportAll'));
  await sleep(3000);
  const bodyTxt = await ev(() => document.body.innerText.slice(-300));
  await shot('feat-report');
  check('export', 'Generate report produces an HTML report (download or new tab)', downloads.length > 0 || popups.length > 0, `downloads=${downloads.join(',')} popups=${popups.length}`);
  for (const p of popups) { if (p) { await sleep(500); await p.screenshot({ path: path.join(OUT, 'feat-report-tab.png'), fullPage: false }).catch(() => {}); await p.close().catch(() => {}); } }
  downloads = [];
  await ev(() => window.__bs.run('file.exportNetlist'));
  await sleep(1500);
  await shot('feat-netlist');
  check('export', 'Export SPICE netlist produces a .cir file', downloads.some(d => /\.(cir|sp|net|spice)$/i.test(d)), `downloads=${downloads.join(',')}`);
});

/* ------------------------------------------------------------ import via the UI */
await step('import', async () => {
  for (const f of [opt('--kicad'), opt('--easyeda')].filter(Boolean)) {
    await boot();
    const chooser = page.waitForFileChooser({ timeout: 5000 });
    await page.keyboard.down('Control'); await page.keyboard.press('I'); await page.keyboard.up('Control');
    const fc = await chooser;
    await fc.accept([f]);
    let st;
    for (let i = 0; i < 60; i++) { await sleep(500); st = await uiState(page); if (st.dlg.length) break; }
    await sleep(800);
    const dt = await dialogText();
    await shot('feat-import-' + path.basename(f).replace(/[^\w]+/g, '_'));
    check('import', `File → Import ${path.basename(f)} opens the match report`, st.dlg.length > 0, `parts=${st.parts} ${dt.replace(/\s+/g, ' ').slice(0, 300)}`);
    await page.keyboard.press('Escape'); await sleep(300);
    await ev(() => window.__bsEditor.fit(false)); await sleep(300);
    await shot('feat-import-canvas-' + path.basename(f).replace(/[^\w]+/g, '_'));
    const sim = await ev(() => ({ errors: window.__bsState.S.diags.peek().filter(d => d.severity === 'error').map(d => d.code + ': ' + d.message).slice(0, 3), halted: window.__bsState.S.halted.peek() }));
    check('import', `${path.basename(f)} after import: live engine state`, true, JSON.stringify(sim).slice(0, 400));
  }
});

if (failed404.length) check('assets', 'no failed requests', false, [...new Set(failed404)].join(' | ').slice(0, 500));
writeJson('features', results);
console.log(`\n${results.filter(r => r.ok).length}/${results.length} pass`);
await browser.close();
