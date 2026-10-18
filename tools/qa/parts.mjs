// QA sweep: places up to two parts per library subcategory (taxonomy.json) the way a user does (start placing + click on
// the canvas), wires every pin through net labels to a 5 V source / 10 kΩ loads, runs the live engine, and records
// placement failures, engine errors and a picture of each symbol (contact sheets in target/qa/parts-sheet-*.png).
//   node tools/qa/parts.mjs [--url …] [--per 2] [--only <subcategory id>]
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, writeJson, opt, root, OUT, gridToScreen } from './lib.mjs';

const per = Number(opt('--per', 2));
const only = opt('--only');
const tax = JSON.parse(fs.readFileSync(path.join(root, 'ui/public/catalog/taxonomy.json'), 'utf8'));
const todo = [];
for (const f of tax.families) for (const s of f.subcategories) {
  if (only && s.id !== only) continue;
  const seen = new Set();
  for (const p of s.parts || []) {
    const k = p.type + '/' + (p.variant ?? '');
    if (seen.has(k)) continue;
    seen.add(k);
    todo.push({ family: f.id, sub: s.id, type: p.type, variant: p.variant, status: s.status });
    if (seen.size >= per) break;
  }
}
console.log(`${todo.length} parts to place`);

const { browser, page, boot, takeErrors } = await launch({ width: 1600, height: 1000 });
const shotDir = path.join(OUT, 'parts');
fs.mkdirSync(shotDir, { recursive: true });
const results = [];
let n = 0;
for (const t of todo) {
  if (n++ % 30 === 0) await boot();
  takeErrors();
  const r = { ...t };
  try {
    await page.evaluate(() => { const { C, S } = window.__bsState; S.pause(); C.newDoc(); });
    await sleep(80);
    let [x, y] = await gridToScreen(page, 30, 14);
    await page.mouse.click(x, y); await page.keyboard.press('Escape');
    await page.evaluate((type, variant) => window.__bsState.C.startPlacing(type, variant), t.type, t.variant);
    await page.mouse.move(x + 5, y + 5); await sleep(40); await page.mouse.move(x, y); await sleep(60);
    await page.mouse.click(x, y); await sleep(60);
    await page.keyboard.press('Escape');
    const placed = await page.evaluate(() => { const d = window.__bsState.C.doc.peek(); const p = d.parts[d.parts.length - 1]; return p ? { id: p.id, type: p.type, variant: p.variant, pins: p.pins, n: d.parts.length } : null; });
    if (!placed || placed.type !== t.type) { r.fail = 'not placed: ' + JSON.stringify(placed); results.push(r); console.log('FAIL place', t.sub, t.type, t.variant, r.fail); continue; }
    r.id = placed.id; r.pins = placed.pins.length; r.gotVariant = placed.variant;
    const dupPins = placed.pins.map(p => p.join(',')).filter((k, i, a) => a.indexOf(k) !== i);
    if (dupPins.length) r.dupPins = dupPins;
    // picture: fit on the part only
    await page.evaluate(() => window.__bsEditor.fit(false));
    await sleep(150);
    const box = await page.evaluate(id => {
      const e = window.__bsEditor, r = e.canvas.getBoundingClientRect(), g = e.geo?.byId?.get(id);
      const lb = e.geo?.labels?.get(id);
      if (!g) return { x: r.left, y: r.top, width: r.width, height: r.height };
      let [x0, y0, x1, y1] = g.box;
      if (lb) { x0 = Math.min(x0, lb.x); y0 = Math.min(y0, lb.y); x1 = Math.max(x1, lb.x + lb.w); y1 = Math.max(y1, lb.y + lb.h); }
      for (const p of g.part.pins) { x0 = Math.min(x0, p[0] * 20); y0 = Math.min(y0, p[1] * 20); x1 = Math.max(x1, p[0] * 20); y1 = Math.max(y1, p[1] * 20); }
      const sx = v => r.left + e.ox + v * e.scale, sy = v => r.top + e.oy + v * e.scale;
      const pad = 30, X0 = Math.max(r.left, sx(x0) - pad), Y0 = Math.max(r.top, sy(y0) - pad), X1 = Math.min(r.right, sx(x1) + pad), Y1 = Math.min(r.bottom, sy(y1) + pad);
      const w = Math.max(X1 - X0, 300), h = Math.max(Y1 - Y0, 190);
      const cx = (X0 + X1) / 2, cy = (Y0 + Y1) / 2;
      return { x: Math.max(r.left, cx - w / 2), y: Math.max(r.top, cy - h / 2), width: Math.min(w, r.width), height: Math.min(h, r.height) };
    }, placed.id);
    r.shot = path.join(shotDir, `${String(n).padStart(3, '0')}-${t.sub}-${t.type}-${t.variant ?? ''}.png`.replace(/[^\w.\-\\:/]+/g, '_'));
    await page.screenshot({ path: r.shot, clip: box });
    // wire every pin through labels: pin 0 ← 1 kΩ ← 5 V; other pins → 10 kΩ → ground
    const ops = [];
    if (t.type !== 'gnd') {
      ops.push({ op: 'add', part: { id: 'VQA', type: 'vdc', pins: [[2, 30], [2, 34]], p: { v: 5 } } }, { op: 'add', part: { id: 'GQA', type: 'gnd', pins: [[2, 34]] } },
        { op: 'add', part: { id: 'RQA', type: 'res', pins: [[2, 30], [6, 30]], p: { r: 1000 } } });
      placed.pins.forEach((pt, i) => {
        ops.push({ op: 'label', name: 'QA' + i, at: pt });
        if (i === 0) ops.push({ op: 'label', name: 'QA0', at: [6, 30] });
        else {
          const bx = 8 + i * 3;
          ops.push({ op: 'add', part: { id: 'RL' + i, type: 'res', pins: [[bx, 30], [bx, 34]], p: { r: 10000 } } }, { op: 'add', part: { id: 'GL' + i, type: 'gnd', pins: [[bx, 34]] } }, { op: 'label', name: 'QA' + i, at: [bx, 30] });
        }
      });
    }
    const sim = await page.evaluate(async ops => {
      const { C, S } = window.__bsState;
      const err = C.applyOps(ops, 'user');
      S.flushEdit?.();
      await new Promise(r => setTimeout(r, 120));
      const t0 = S.time.peek();
      try { await S.settled?.(); await S.step(400); } catch (e) { return { thrown: String(e) }; }
      await new Promise(r => setTimeout(r, 60));
      return { summary: err, engine: S.engineName.peek(), t: S.time.peek() - t0, halted: S.halted.peek(),
        errors: S.diags.peek().filter(d => d.severity === 'error').map(d => d.code + ': ' + d.message),
        warnings: S.diags.peek().filter(d => d.severity !== 'error').map(d => d.code + ': ' + d.message) };
    }, ops);
    Object.assign(r, sim);
  } catch (e) { r.fail = 'exception: ' + String(e.message || e); }
  r.pageErrors = takeErrors();
  results.push(r);
  const bad = r.fail || r.thrown || r.halted || (r.errors && r.errors.length) || r.pageErrors.length || r.dupPins;
  console.log(`${bad ? 'BAD ' : 'ok  '} ${t.family}/${t.sub} ${t.type}${t.variant ? '/' + t.variant : ''} pins=${r.pins} t=${r.t?.toExponential?.(2)} ${r.fail || ''} ${r.thrown || ''} ${r.halted ? 'HALTED ' : ''}${(r.errors || []).join(' | ').slice(0, 300)} ${r.pageErrors.join(' | ').slice(0, 200)} ${r.dupPins ? 'dup pins ' + r.dupPins : ''}`);
}
writeJson('parts', results);

// contact sheets: 48 symbols per page
const ok = results.filter(r => r.shot && fs.existsSync(r.shot));
for (let s = 0; s * 48 < ok.length; s++) {
  const chunk = ok.slice(s * 48, s * 48 + 48);
  const html = `<html><body style="margin:0;background:#111;color:#ddd;font:11px sans-serif;display:grid;grid-template-columns:repeat(8,236px);gap:4px">${chunk.map(r => `<div><img src="data:image/png;base64,${fs.readFileSync(r.shot).toString('base64')}" style="width:236px;height:148px;object-fit:contain;background:#0d0d0d"><div>${r.sub} · ${r.type}${r.variant ? '/' + r.variant : ''}${r.errors?.length ? ' <b style="color:#f66">ERR</b>' : ''}</div></div>`).join('')}</body></html>`;
  await page.setContent(html);
  await page.setViewport({ width: 8 * 240, height: 6 * 172 });
  await page.screenshot({ path: path.join(OUT, `parts-sheet-${s + 1}.png`), fullPage: true });
}
const bad = results.filter(r => r.fail || r.thrown || r.halted || (r.errors && r.errors.length) || r.pageErrors?.length);
console.log(`\n${results.length} parts, ${bad.length} with problems`);
await browser.close();
