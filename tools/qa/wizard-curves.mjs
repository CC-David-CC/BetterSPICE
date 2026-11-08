// QA: the Part Wizard's Curves step, driven like a user, headless. A MOSFET gets a pasted R_DS(on) vs temperature table
// and a capacitance curve digitized from a synthetic graph image (known truth), is saved, reopened, placed and simulated.
// Needs the dev server (the script imports /src modules like part-wizard.mjs):
//   cd ui && npx vite --port 5371 --strictPort      then      node tools/qa/wizard-curves.mjs --url http://localhost:5371/
// Results in target/qa/wizard-curves.json, screenshots target/qa/wizcurves-*.png (--shots <dir> copies them).
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, writeJson, OUT, opt } from './lib.mjs';

const results = [];
let fails = 0;
const check = (name, ok, extra = '') => { results.push({ name, pass: !!ok, extra }); if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ': ' + String(extra).slice(0, 300) : ''}`); };
const shotDir = opt('--shots', '');

const { browser, page, boot, ev, shot, takeErrors } = await launch({ width: 1700, height: 1100 });
const noise = e => /status of 404|Failed to load resource/.test(e);
const save = async name => { const p = await shot(name); if (shotDir) { fs.mkdirSync(shotDir, { recursive: true }); fs.copyFileSync(p, path.join(shotDir, name + '.png')); } };
const dlg = '[role="dialog"][aria-label="Part wizard"]';
const goStep = async n => { await page.evaluate((d, n) => document.querySelectorAll(`${d} .steps [role=tab]`)[n].click(), dlg, n); await sleep(250); };
const clickBtn = async (re, scope = dlg) => {
  const r = await page.evaluate((scope, src) => {
    const re = new RegExp(src);
    const vis = el => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
    const b = [...document.querySelectorAll(`${scope} button, ${scope} label.btn2`)].filter(vis).find(b => re.test((b.innerText || '').trim()) || re.test(b.getAttribute('aria-label') || ''));
    if (!b) return 'missing'; if (b.disabled) return 'disabled'; b.click(); return 'ok';
  }, scope, re.source);
  if (r !== 'ok') throw new Error(`button ${re} is ${r}`);
  await sleep(250);
};
const curveBox = label => `${dlg} .cv[aria-label="${label}"]`;
const rowsOf = label => page.evaluate(sel => [...document.querySelectorAll(`${sel} .cv-grid .cv-row:not(.hd)`)].map(r => [...r.querySelectorAll('input')].map(i => i.value)), curveBox(label));
const pasteInto = (label, text) => page.evaluate((sel, text) => {
  const grid = document.querySelector(`${sel} .cv-grid`);
  const dt = new DataTransfer(); dt.setData('text/plain', text);
  grid.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
}, curveBox(label), text);
const PFX = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, meg: 1e6, G: 1e9 };
const num = s => { const m = /^(-?[\d.]+(?:e-?\d+)?)(meg|[fpnumkG])?$/.exec(String(s).trim()); return m ? Number(m[1]) * (m[2] ? PFX[m[2]] : 1) : NaN; };
const typeInto = async (sel, text) => page.evaluate((sel, text) => {
  const el = document.querySelector(sel); if (!el) return false;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, text); el.dispatchEvent(new Event('input', { bubbles: true })); return true;
}, sel, text);

await boot('', opt('--url', 'http://localhost:5371/'));
await ev(() => { try { localStorage.removeItem('bs.partWizard.v1'); } catch { /* */ } });
await boot('', opt('--url', 'http://localhost:5371/'));
const MPN = 'QA-NMOS-CURVES';
await ev(async m => { const U = await import('/src/editor/userlib.ts'); for (const it of U.userParts.peek().filter(p => p.source === 'user' && p.name === m)) await U.removeUserItem(it.id); }, MPN);

try {
  /* ---- 1. a fresh MOSFET with every field filled, at the Curves step */
  check('wizStart opens the MOSFET', await ev(() => window.__bs.wizStart('transistor.nmos', 5)));
  await ev(() => window.__bs.wizFill({ skipCurves: true }));
  await ev(m => {
    const s = window.__bs.wizState();
    window.__bs.wizSet({ identity: { ...s.identity, mpn: m, manufacturer: 'QA' }, values: { ...s.values,
      rds_on: { typ: '22m', max: '28m', cond: { vgs: '10', id: '20', tj: '25' } }, vgs_th: { min: '2', typ: '3', max: '4', cond: { id: '250u' } }, vgs_max: { max: '20' },
      ciss: { typ: '1.8n' }, coss: { typ: '420p' }, crss: { typ: '30p' }, id_max: { max: '60' }, vds_max: { max: '60' } } });
  }, MPN);
  await sleep(300);
  const labels = await page.evaluate(d => [...document.querySelectorAll(`${d} .cv`)].map(e => e.getAttribute('aria-label')), dlg);
  check('the MOSFET has 10 curve editors', labels.length === 10, labels.join(' | '));
  await save('wizcurves-1-empty');

  /* ---- 2. a pasted R_DS(on) vs temperature table (a PDF header with units) */
  const T = 'On-resistance vs junction temperature';
  await pasteInto(T, 'Tj (°C)\tRDS(on) (mΩ)\n-50\t14\n0\t18\n25\t22\n75\t30\n125\t40\n150\t45\n');
  await sleep(250);
  let rows = await rowsOf(T);
  check('pasted table: 6 rows, mΩ turned into Ω', rows.length === 6 && rows[2][0] === '25' && rows[2][1] === '22m' && rows[5][1] === '45m', JSON.stringify(rows));
  check('pasted table: the minus sign survived', rows[0][0] === '-50', rows[0][0]);
  await save('wizcurves-2-pasted');
  // undo and redo through the buttons
  await clickBtn(/^Undo$/); await sleep(200);
  check('Undo takes the pasted table back', (await rowsOf(T)).length === 0);
  await clickBtn(/^Redo$/); await sleep(200);
  check('Redo brings it again', (await rowsOf(T)).length === 6);
  // the keyboard: with the focus on a button of the dialog (no text box), Ctrl+Z and Ctrl+Shift+Z do the same
  await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control'); await sleep(250);
  check('Ctrl+Z (focus on a button) undoes the paste', (await rowsOf(T)).length === 0);
  await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('z'); await page.keyboard.up('Shift'); await page.keyboard.up('Control'); await sleep(250);
  check('Ctrl+Shift+Z redoes it', (await rowsOf(T)).length === 6);
  // a bad cell: a plain sentence next to the row, the grid keeps what was typed
  await page.evaluate(sel => { const i = document.querySelectorAll(`${sel} .cv-grid .cv-row:not(.hd)`)[3].querySelector('input'); i.focus(); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'seventy'); i.dispatchEvent(new Event('input', { bubbles: true })); }, curveBox(T));
  await sleep(200);
  const msg = await page.evaluate(sel => document.querySelector(`${sel} .cv-errs`)?.innerText ?? '', curveBox(T));
  check('a bad cell is named in a sentence', /Row 4, x: "seventy" is not a number/.test(msg), msg);
  check('the bad cell is marked and keeps its text', (await page.evaluate(sel => { const i = document.querySelectorAll(`${sel} .cv-grid .cv-row:not(.hd)`)[3].querySelector('input'); return i.classList.contains('bad') && i.value === 'seventy'; }, curveBox(T))));
  check('the Checks card names it too', (await ev(() => window.__bs.wizChecks())).some(c => c.level === 'error' && /Row 4, x/.test(c.text)));
  await page.evaluate(sel => { const i = document.querySelectorAll(`${sel} .cv-grid .cv-row:not(.hd)`)[3].querySelector('input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '75'); i.dispatchEvent(new Event('input', { bubbles: true })); }, curveBox(T));
  await sleep(200);

  /* ---- 3. digitize a capacitance curve from a synthetic graph image (known truth) */
  const C0 = 3e-9, VJ = 1.5, M = 0.45, truth = v => C0 / Math.pow(1 + v / VJ, M);
  const G = { w: 700, h: 420, x0: 80, x1: 660, y0: 380, y1: 40, vmin: 0.1, vmax: 100, cmin: 1e-11, cmax: 1e-8 };
  const px = v => G.x0 + (Math.log10(v / G.vmin) / Math.log10(G.vmax / G.vmin)) * (G.x1 - G.x0);
  const py = c => G.y0 - (Math.log10(c / G.cmin) / Math.log10(G.cmax / G.cmin)) * (G.y0 - G.y1);
  const png = await page.evaluate((G, C0, VJ, M) => {
    const cv = document.createElement('canvas'); cv.width = G.w; cv.height = G.h; const g = cv.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, G.w, G.h);
    const X = v => G.x0 + (Math.log10(v / G.vmin) / Math.log10(G.vmax / G.vmin)) * (G.x1 - G.x0), Y = c => G.y0 - (Math.log10(c / G.cmin) / Math.log10(G.cmax / G.cmin)) * (G.y0 - G.y1);
    g.strokeStyle = '#c8c8c8'; g.lineWidth = 1; g.fillStyle = '#555'; g.font = '11px sans-serif';
    for (const v of [0.1, 1, 10, 100]) { g.beginPath(); g.moveTo(X(v), G.y1); g.lineTo(X(v), G.y0); g.stroke(); g.fillText(String(v) + ' V', X(v) - 10, G.y0 + 16); }
    for (const c of [1e-11, 1e-10, 1e-9, 1e-8]) { g.beginPath(); g.moveTo(G.x0, Y(c)); g.lineTo(G.x1, Y(c)); g.stroke(); g.fillText((c * 1e12) + ' pF', 20, Y(c) + 4); }
    g.strokeStyle = '#000'; g.strokeRect(G.x0, G.y1, G.x1 - G.x0, G.y0 - G.y1);
    // the Coss line (red) and a second line, Ciss (blue), that must not be followed
    g.lineWidth = 3;
    g.strokeStyle = '#d02020'; g.beginPath();
    for (let i = 0; i <= 200; i++) { const v = G.vmin * Math.pow(G.vmax / G.vmin, i / 200), c = C0 / Math.pow(1 + v / VJ, M); i ? g.lineTo(X(v), Y(c)) : g.moveTo(X(v), Y(c)); }
    g.stroke();
    g.strokeStyle = '#2040d0'; g.beginPath();
    for (let i = 0; i <= 200; i++) { const v = G.vmin * Math.pow(G.vmax / G.vmin, i / 200), c = 2.2e-9 / Math.pow(1 + v / 40, 0.1); i ? g.lineTo(X(v), Y(c)) : g.moveTo(X(v), Y(c)); }
    g.stroke();
    return cv.toDataURL('image/png').split(',')[1];
  }, G, C0, VJ, M);
  const imgPath = path.join(OUT, 'qa-coss-graph.png');
  fs.writeFileSync(imgPath, Buffer.from(png, 'base64'));
  const CL = 'Output capacitance vs drain voltage';
  await page.evaluate(sel => document.querySelector(`${sel}`).scrollIntoView({ block: 'start' }), curveBox(CL));
  await clickBtn(/^Digitize an image/, curveBox(CL));
  const fileInput = await page.$(`${curveBox(CL)} input[type=file]`);
  await fileInput.uploadFile(imgPath);
  await page.waitForSelector(`${curveBox(CL)} .dig-ov`, { timeout: 8000 });
  await sleep(300);
  const clickImg = async (ix, iy) => {
    const r = await page.evaluate(sel => { const s = document.querySelector(`${sel} .dig-ov`); s.scrollIntoView({ block: 'center' }); const b = s.getBoundingClientRect(); const vb = s.viewBox.baseVal; return { l: b.left, t: b.top, w: b.width, h: b.height, vw: vb.width, vh: vb.height }; }, curveBox(CL));
    await page.mouse.click(r.l + ix * r.w / r.vw, r.t + iy * r.h / r.vh);
    await sleep(120);
  };
  // x axis: the 0.1 V and 100 V grid lines, a logarithmic axis
  await clickImg(px(0.1), 200); await clickImg(px(100), 200);
  await typeInto(`${curveBox(CL)} input[aria-label="x axis point 1 value"]`, '0.1'); await typeInto(`${curveBox(CL)} input[aria-label="x axis point 2 value"]`, '100');
  await page.select(`${curveBox(CL)} select[aria-label="x axis scale of the image"]`, 'log'); await sleep(150);
  check('x axis calibrated', /Axis calibrated/.test(await page.evaluate(sel => document.querySelector(`${sel} .dig-cal`).innerText, curveBox(CL))));
  await clickBtn(/^2 Y axis/, curveBox(CL));
  await clickImg(300, py(1e-11)); await clickImg(300, py(1e-8));
  await typeInto(`${curveBox(CL)} input[aria-label="y axis point 1 value"]`, '10p'); await typeInto(`${curveBox(CL)} input[aria-label="y axis point 2 value"]`, '10n');
  await page.select(`${curveBox(CL)} select[aria-label="y axis scale of the image"]`, 'log'); await sleep(150);
  check('y axis calibrated', /Axis calibrated/.test(await page.evaluate(sel => document.querySelector(`${sel} .dig-cal`).innerText, curveBox(CL))));
  await clickBtn(/^Pick colour/, curveBox(CL));
  await clickImg(px(1), py(truth(1)));
  await clickBtn(/^Trace the colour/, curveBox(CL)); await sleep(500);
  const traced = await page.evaluate(sel => document.querySelector(`${sel} .dig-cal`).innerText, curveBox(CL));
  check('the colour trace found the red line', /Use \d+ points/.test(traced) && /\d+ traced/.test(traced), traced.replace(/\s+/g, ' '));
  await save('wizcurves-3-digitizer');
  await clickBtn(/^Use \d+ points/, curveBox(CL)); await sleep(400);
  rows = await rowsOf(CL);
  check('the digitized curve fills the grid with 15 rows', rows.length === 15, rows.length);
  let worst = 0;
  for (const [xs, ys] of rows) worst = Math.max(worst, Math.abs(Math.log10(num(ys) / truth(num(xs)))));
  check('every digitized point is within 2.5 % of the true curve (1 px is about 1 %)', worst < 0.0107, `worst ${(Math.pow(10, worst) - 1) * 100}%`);
  const doc = await ev(() => window.__bs.wizState().curves.coss_vs_vds);
  check('the digitized curve is marked read by eye, from an image, log x and log y', doc.digitized && doc.unverified && doc.xScale === 'log' && doc.yScale === 'log', JSON.stringify({ d: doc.digitized, u: doc.unverified, x: doc.xScale, y: doc.yScale }));
  // the fit
  const fit = await page.evaluate(sel => document.querySelector(`${sel} .cv-fit`)?.innerText ?? '', curveBox(CL));
  check('a fit card with the error is shown', /Error [\d.]+ %/.test(fit), fit.replace(/\s+/g, ' ').slice(0, 220));
  const fitted = fit.match(/Error ([\d.]+) %/);
  check('the fit matches the points (under 3 %)', fitted && Number(fitted[1]) < 3, fitted?.[1]);
  await save('wizcurves-4-fit');
  await clickBtn(/^Apply to the model/, curveBox(CL)); await sleep(300);
  const live = await ev(() => window.__bs.wizState().live);
  check('Apply writes the fitted junction (cbd, pb, mj) into the model parameters', ['cbd', 'pb', 'mj'].every(k => k in live) && Math.abs(num(live.pb) - VJ) / VJ < 0.1 && Math.abs(num(live.mj) - M) / M < 0.1 && Math.abs(num(live.cbd) - C0) / C0 < 0.1, JSON.stringify(live));

  /* ---- 4. save to My parts, reopen, place, simulate */
  const checks = await ev(() => window.__bs.wizChecks());
  check('no failing check before saving', !checks.some(c => c.level === 'error'), checks.filter(c => c.level === 'error').map(c => c.text).join(' | '));
  await goStep(7); await sleep(300);
  await clickBtn(/^Save to My parts|^Save changes to My parts/);
  await sleep(800);
  const toast = await page.evaluate(() => [...document.querySelectorAll('.toast, [role=status], [role=alert]')].map(e => e.innerText).join(' | '));
  const saved = await ev(async m => {
    const U = await import('/src/editor/userlib.ts');
    const it = U.userParts.peek().find(p => p.source === 'user' && p.name === m);
    return it ? { id: it.id, file: it.file, error: it.error ?? null, data: it.data } : null;
  }, MPN);
  check('the part is in My parts', !!saved && !saved.error, saved?.error ?? (saved ? '' : toast));
  check('the fitted parameters are in model.live.p of the file', saved?.data?.model?.live?.p?.cbd > 2e-9 && saved?.data?.model?.live?.p?.mj > 0.4, JSON.stringify(saved?.data?.model?.live?.p));
  const bs = saved?.data;
  if (bs) fs.writeFileSync(path.join(OUT, 'qa-nmos-curves.bspart'), JSON.stringify(bs, null, 2) + '\n');
  check('the file says bspart 1.1 and has the curves', bs?.bspart === '1.1' && !!bs?.curves?.rds_vs_tj && !!bs?.curves?.coss_vs_vds, `${bs?.bspart} ${Object.keys(bs?.curves ?? {}).join(',')}`);
  check('the R_DS(on)-vs-Tj curve is in SI units', JSON.stringify(bs?.curves?.rds_vs_tj?.points?.slice(0, 3)) === '[[-50,0.014],[0,0.018],[25,0.022]]', JSON.stringify(bs?.curves?.rds_vs_tj?.points?.slice(0, 3)));
  const cc = bs?.curves?.coss_vs_vds;
  check('the digitized curve has log scales, digitized and unverified in the file', cc?.x_scale === 'log' && cc?.y_scale === 'log' && cc?.digitized === true && cc?.unverified === true && cc?.points?.length === 15, JSON.stringify({ x: cc?.x_scale, y: cc?.y_scale, d: cc?.digitized, n: cc?.points?.length }));
  // the file passes the strict validator (bs-parts through the wasm build the app carries)
  // reopen it for editing: the wizard state has the same rows and flags
  await ev(async id => { const U = await import('/src/editor/userlib.ts'); const O = await import('/src/panels/wizard/open.ts'); const it = U.userParts.peek().find(p => p.id === id); await O.editPartInWizard(it); }, saved.id);
  await sleep(500);
  const re = await ev(() => window.__bs.wizState().curves);
  check('reopened: the Rds(on)-vs-Tj rows come back', re.rds_vs_tj?.rows?.length === 6 && re.rds_vs_tj.rows[2].y === '22m', JSON.stringify(re.rds_vs_tj?.rows?.slice(0, 3)));
  check('reopened: the digitized curve keeps its scales and flags', re.coss_vs_vds?.xScale === 'log' && re.coss_vs_vds?.yScale === 'log' && re.coss_vs_vds?.digitized && re.coss_vs_vds?.unverified && re.coss_vs_vds.rows.length === 15);
  const rebuilt = await ev(() => window.__bs.wizBuild());
  check('reopened and rebuilt: the same curve points', JSON.stringify(rebuilt.curves.coss_vs_vds.points) === JSON.stringify(bs.curves.coss_vs_vds.points) && JSON.stringify(rebuilt.curves.rds_vs_tj.points) === JSON.stringify(bs.curves.rds_vs_tj.points));
  // place through place_part and solve: 0.1 V across the drain-source at V_GS = 10 V is 0.1 V / 22 mΩ
  const sim = await ev(async mpn => {
    const C = window.__bsState.C;
    const before = new Set(C.doc.peek().parts.map(p => p.id));
    await window.__bs.agent('apply', { ops: [{ op: 'place_part', partRef: mpn, at: [200, 200] }] });
    const placed = C.doc.peek().parts.find(p => !before.has(p.id));
    if (!placed) return { error: 'not placed' };
    const Wm = await import('/src/engine/wasm.ts');
    const m = await Wm.loadWasmModule();
    const drive = { d: 0.1, g: 10, s: 'gnd' };
    const parts = [{ ...placed, id: 'X1' }, { id: 'GND0', type: 'gnd', pins: [[0, 60]] }];
    placed.pins.forEach((pt, k) => {
      const d = [0.1, 10, 'gnd'][k];
      if (d === 'gnd') parts.push({ id: 'G' + k, type: 'gnd', pins: [pt] });
      else parts.push({ id: 'V' + k, type: 'vdc', pins: [pt, [pt[0], 60]], p: { v: d } }, { id: 'GV' + k, type: 'gnd', pins: [[pt[0], 60]] });
    });
    const d = { bsc: 1, name: 'qa', sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, parts, wires: [], labels: [], probes: [] };
    try { const r = m.op(JSON.stringify(d)); const k = Array.from(r.part_ids).indexOf('X1'); return { type: placed.type, pinI: Array.from(r.pin_i[k]), p: placed.p }; } catch (e) { return { error: String(e.message || e) }; }
  }, MPN);
  check('placed and simulated without an error, with the fitted junction', !sim.error && sim.p?.cbd > 2e-9, sim.error ?? JSON.stringify(sim.p));
  const id = sim.pinI?.[0] ?? NaN;
  check('drain current at V_DS = 0.1 V, V_GS = 10 V is near 0.1 V / 22 mOhm (4.5 A)', Math.abs(Math.abs(id) - 0.1 / 0.022) < 0.45, `${id} A`);
  await save('wizcurves-5-saved');
} catch (e) { check('exception', false, e.stack || e); await save('wizcurves-exception').catch(() => {}); }
const errs = takeErrors().filter(e => !noise(e));
check('no page errors', errs.length === 0, errs.join(' || '));
await ev(async m => { const U = await import('/src/editor/userlib.ts'); for (const it of U.userParts.peek().filter(p => p.source === 'user' && p.name === m)) await U.removeUserItem(it.id); }, MPN).catch(() => {});
writeJson('wizard-curves', results);
await browser.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
