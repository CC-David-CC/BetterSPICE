// Places catalog models from the library the way the user does (placementOf + place + click), for a seeded sample of
// every catalog kind plus named parts, and checks: the part lands with the right device type, its pin count matches
// the subcircuit (IC box) or the device, a pinmap is a permutation onto existing subcircuit pins, pin names show, the
// model reference (model, lib, libSource, modelId) is set, placement notes appear for parts without a live-view fit,
// and no page errors. Contact sheet of the placed symbols: target/qa/library-place-sheet-*.png.
//   node tools/qa/library-place.mjs [--url http://localhost:4403/] [--per 12] [--seed 7]
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, writeJson, opt, OUT, gridToScreen } from './lib.mjs';

const per = Number(opt('--per', 12));
const seed = Number(opt('--seed', 7));
const NAMED = ['04e3c42265d9db34', '03f50a185a153652']; // INA240A1 (no fit), TLV9062 (fit)
const NAMED_MPN = ['1N4148', 'IRF540', 'BC547B', 'LM317', 'TL431', 'NE555', 'LM393', 'J310', 'IRFZ44N', '2N7002', 'LM358', 'OPA2810', 'LT1028', 'BSS84', 'ULN2003'];

const { browser, page, boot, takeErrors } = await launch({ width: 1600, height: 1000 });
await boot();
await page.evaluate(async () => { await window.__bsLib.loadCatalog(); await window.__bsLib.ensureAll(); });
const sample = await page.evaluate(({ per, seed, NAMED, NAMED_MPN }) => {
  let s = seed;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const all = window.__bsLib.models.peek();
  const byKind = {};
  for (const m of all) (byKind[m.kind] ??= []).push(m);
  const pick = [];
  for (const [k, v] of Object.entries(byKind)) for (let i = 0; i < Math.min(per, v.length); i++) pick.push(v[Math.floor(rnd() * v.length)]);
  for (const id of NAMED) { const m = all.find(x => x.id === id); if (m) pick.push(m); }
  for (const n of NAMED_MPN) { const m = all.filter(x => x.mpn.toUpperCase() === n && x.status !== 'enc' && !x.issue)[0]; if (m) pick.push(m); }
  return pick.map(m => ({ idx: all.indexOf(m), id: m.id, mpn: m.mpn, kind: m.kind, card: m.card, pins: m.pins, status: m.status, dialect: m.dialect, issue: m.issue }));
}, { per, seed, NAMED, NAMED_MPN });
console.log(`${sample.length} models to place`);

const shotDir = path.join(OUT, 'library-place');
fs.mkdirSync(shotDir, { recursive: true });
const results = [];
let n = 0;
for (const t of sample) {
  if (n % 40 === 0 && n) { await boot(); await page.evaluate(async () => { await window.__bsLib.loadCatalog(); await window.__bsLib.ensureAll(); }); }
  n++;
  takeErrors();
  const r = { ...t, problems: [] };
  try {
    await page.evaluate(() => { const { C, S } = window.__bsState; S.pause(); C.newDoc(); });
    await sleep(60);
    const pl = await page.evaluate(async t => {
      // shards load in parallel, so the array order differs between page loads: find by id (BSPART: name + dialect)
      const m = window.__bsLib.models.peek().find(x => (t.id ? x.id === t.id : !x.id && x.mpn === t.mpn && x.dialect === t.dialect));
      const p = await window.__bsLib.placementOf(m);
      window.__bsState.C.startPlacing(p.type, p.variant, { model: m.mpn, ...p.params });
      return p;
    }, t);
    Object.assign(r, { type: pl.type, variant: pl.variant, note: pl.note, pinmap: pl.params.pinmap, pinout: pl.params.pinout });
    const [x, y] = await gridToScreen(page, 30, 14);
    await page.mouse.move(x + 5, y + 5); await sleep(30); await page.mouse.move(x, y); await sleep(50);
    await page.mouse.click(x, y); await sleep(60);
    await page.keyboard.press('Escape');
    const placed = await page.evaluate(() => { const d = window.__bsState.C.doc.peek(); const p = d.parts[d.parts.length - 1]; return p ? { id: p.id, type: p.type, variant: p.variant, pins: p.pins, p: p.p } : null; });
    if (!placed) { r.problems.push('not placed'); results.push(r); continue; }
    r.placedPins = placed.pins.length;
    if (placed.type !== pl.type) r.problems.push(`placed as ${placed.type}, wanted ${pl.type}`);
    const pp = placed.p || {};
    if (pp.model !== t.mpn) r.problems.push(`model ${pp.model}`);
    if (t.dialect !== 'BSPART' && (!pp.lib || !pp.modelId || !pp.libSource || !pp.modelLine)) r.problems.push('no lib/modelId/libSource/modelLine');
    const np = (t.pins || []).length;
    if (t.card === 'subckt') {
      if (placed.type === 'subckt') { if (placed.pins.length !== np) r.problems.push(`IC box has ${placed.pins.length} pins, subckt ${np}`); }
      else {
        const pm = pp.pinmap;
        if (!Array.isArray(pm)) r.problems.push('no pinmap');
        else {
          if (pm.length !== placed.pins.length) r.problems.push(`pinmap ${pm.length} for ${placed.pins.length} pins`);
          if (new Set(pm).size !== pm.length || pm.some(i => i < 0 || i >= np)) r.problems.push(`pinmap ${JSON.stringify(pm)} not a map onto ${np} pins`);
          if (np > placed.pins.length) r.unconnected = (t.pins || []).filter((_, i) => !pm.includes(i)); // allowed for pins the fit does not use (thermal, null, second amp)
          if (r.unconnected?.some(p => /^(v?in\w*|vcc\w*|vdd\w*|v\+|vs\+?|en\w*|shdn\w*)$/i.test(p))) r.problems.push('drops a supply / input pin: ' + r.unconnected.join(' '));
        }
        if (!r.note && !pp.pinmap) r.problems.push('no note');
      }
    }
    const dup = placed.pins.map(p => p.join(',')).filter((k, i, a) => a.indexOf(k) !== i);
    if (dup.length) r.problems.push('overlapping pins ' + dup.join(' '));
    await page.evaluate(() => window.__bsEditor.fit(false));
    await sleep(120);
    const box = await page.evaluate(id => {
      const e = window.__bsEditor, rr = e.canvas.getBoundingClientRect(), g = e.geo?.byId?.get(id);
      if (!g) return { x: rr.left, y: rr.top, width: rr.width, height: rr.height };
      let [x0, y0, x1, y1] = g.box;
      for (const p of g.part.pins) { x0 = Math.min(x0, p[0] * 20); y0 = Math.min(y0, p[1] * 20); x1 = Math.max(x1, p[0] * 20); y1 = Math.max(y1, p[1] * 20); }
      const sx = v => rr.left + e.ox + v * e.scale, sy = v => rr.top + e.oy + v * e.scale;
      const pad = 40, X0 = Math.max(rr.left, sx(x0) - pad), Y0 = Math.max(rr.top, sy(y0) - pad), X1 = Math.min(rr.right, sx(x1) + pad), Y1 = Math.min(rr.bottom, sy(y1) + pad);
      return { x: X0, y: Y0, width: Math.max(60, X1 - X0), height: Math.max(60, Y1 - Y0) };
    }, placed.id);
    r.shot = path.join(shotDir, `${String(n).padStart(3, '0')}-${t.kind}-${t.mpn}`.replace(/[^\w.\-]+/g, '_') + '.png');
    await page.screenshot({ path: r.shot, clip: box });
    // run the live engine a little: placing a vendor model must never break the live view
    const sim = await page.evaluate(async () => {
      const { S } = window.__bsState;
      try { S.flushEdit?.(); await S.settled?.(); await S.step(50); } catch (e) { return { thrown: String(e) }; }
      return { errors: S.diags.peek().filter(d => d.severity === 'error').map(d => d.code + ': ' + d.message) };
    });
    if (sim.thrown) r.problems.push('engine threw ' + sim.thrown);
    r.engineErrors = sim.errors;
  } catch (e) { r.problems.push('exception: ' + String(e.message || e)); }
  const pe = takeErrors();
  if (pe.length) r.problems.push(...pe);
  results.push(r);
  console.log(`${r.problems.length ? 'BAD' : 'ok '} ${t.kind} ${t.mpn} [${t.card}, ${(t.pins || []).length} pins] -> ${r.type}${r.variant ? '/' + r.variant : ''} ${r.pinmap ? 'pinmap ' + JSON.stringify(r.pinmap) : ''} ${r.problems.join('; ')}${r.note ? ' | note: ' + r.note.slice(0, 90) : ''}`);
}
writeJson('library-place', results);
const ok = results.filter(r => r.shot && fs.existsSync(r.shot));
for (let s = 0; s * 48 < ok.length; s++) {
  const chunk = ok.slice(s * 48, s * 48 + 48);
  const html = `<html><body style="margin:0;background:#111;color:#ddd;font:11px sans-serif;display:grid;grid-template-columns:repeat(8,236px);gap:4px">${chunk.map(r => `<div><img src="data:image/png;base64,${fs.readFileSync(r.shot).toString('base64')}" style="width:236px;height:148px;object-fit:contain;background:#0d0d0d"><div>${r.kind} · ${r.mpn} · ${r.type}${r.problems.length ? ' <b style="color:#f66">BAD</b>' : ''}</div></div>`).join('')}</body></html>`;
  await page.setContent(html);
  await page.setViewport({ width: 8 * 240, height: 6 * 172 });
  await page.screenshot({ path: path.join(OUT, `library-place-sheet-${s + 1}.png`), fullPage: true });
}
const bad = results.filter(r => r.problems.length);
console.log(`\n${results.length} placed, ${bad.length} with problems`);
await browser.close();
