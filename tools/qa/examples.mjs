// QA sweep: opens N examples (deterministic random pick, or --all), runs each live, checks for engine errors / halts,
// probes present with finite traces, and overlapping part labels / net labels; saves a screenshot per example.
//   node tools/qa/examples.mjs [--url …] [--n 30] [--seed 7] [--all] [--only <regex on the example path>]
//        [--theme light|dark] [--size 1440x900] [--sheet]  (--sheet: contact sheets of the canvas, 30 per page)
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, writeJson, opt, has, root, OUT } from './lib.mjs';

const N = Number(opt('--n', 30));
let seed = Number(opt('--seed', 7));
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const all = [];
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (e.name !== '_src') walk(p); } else if (e.name.endsWith('.bsc')) all.push(path.relative(path.join(root, 'examples'), p).replace(/\\/g, '/')); } };
walk(path.join(root, 'examples'));
all.sort();
const ONLY = opt('--only', '');
let pick = all.slice();
if (ONLY) { const re = new RegExp(ONLY); pick = all.filter(f => re.test(f)); }
if (!has('--all') && !ONLY) { pick = []; const pool = all.slice(); while (pick.length < N && pool.length) pick.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]); }
console.log(`${all.length} examples, checking ${pick.length}`);

const [SW, SH] = opt('--size', '1920x1080').split('x').map(Number);
const THEME = opt('--theme', '');
const { browser, page, boot, takeErrors } = await launch({ width: SW, height: SH });
const tag = (THEME ? '-' + THEME : '') + (SW !== 1920 ? '-' + SW : '');
const shotDir = path.join(OUT, 'examples' + tag);
const setTheme = async () => { if (!THEME) return; for (let i = 0; i < 3 && (await page.evaluate(() => window.__bs.uiState().theme)) !== THEME; i++) await page.evaluate(t => window.__bs.run('view.theme.' + t), THEME); };
fs.mkdirSync(shotDir, { recursive: true });
const results = [];
let k = 0;
for (const ex of pick) {
  if (k++ % 15 === 0) { await boot(); await setTheme(); }
  takeErrors();
  const r = { ex };
  try {
    await page.evaluate(async f => { window.__bsState.S.pause(); await window.__bs.openExamplePath(f); }, ex);
    await sleep(500);
    Object.assign(r, await page.evaluate(async () => {
      const { C, S } = window.__bsState;
      const d = C.doc.peek();
      const target = Math.max((d.sim?.speed || 1e-3) * 1.5, (d.sim?.dt || 1e-6) * 200);
      const w0 = performance.now(), t0 = S.time.peek();
      while (S.time.peek() - t0 < target && performance.now() - w0 < 6000 && !S.halted.peek()) { await S.step(200); }
      const wall = performance.now() - w0;
      // (the scope's traces as the scope reads them: S.traceSeries is gone)
      const sl = S.traceSlice(null, 400), pr = S.traces.peek().probes;
      const bad = sl.v.map((v, i) => (!v.length || ![...v.slice(-20)].every(Number.isFinite)) ? (pr[i]?.label ?? i) : null).filter(x => x !== null);
      // overlap check on the editor's own geometry
      const geo = window.__bsEditor.geo;
      const boxes = [];
      if (geo) {
        for (const [id, lb] of geo.labels) boxes.push({ k: 'label ' + id, owner: id, r: [lb.x, lb.y, lb.x + lb.w, lb.y + lb.h] });
        // the editor's own flag box (net labels point right, left, up or down since B-05)
        for (const nl of geo.netLabels) boxes.push({ k: 'net ' + nl.name, owner: null, r: nl.dir ? [nl.x, nl.y, nl.x + nl.w, nl.y + nl.h] : [nl.at[0] * 20, nl.at[1] * 20 - 9, nl.at[0] * 20 + nl.w + 4, nl.at[1] * 20 + 9] });
      }
      const inter = (a, b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1;
      const overlaps = [];
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (inter(boxes[i].r, boxes[j].r)) overlaps.push(boxes[i].k + ' × ' + boxes[j].k);
      if (geo) for (const b of boxes) for (const g of geo.parts) if (g.part.id !== b.owner && g.part.type !== 'gnd' && inter(b.r, g.box)) overlaps.push(b.k + ' × body ' + g.part.id);
      return { name: d.name, parts: d.parts.length, probes: d.probes.length, simT: S.time.peek() - t0, target, wall: Math.round(wall), halted: S.halted.peek(), engine: S.engineName.peek(),
        errors: S.diags.peek().filter(x => x.severity === 'error').map(x => x.code + ': ' + x.message),
        warnings: S.diags.peek().filter(x => x.severity !== 'error').map(x => x.code + ': ' + x.message).slice(0, 5), badTraces: bad, overlaps: overlaps.slice(0, 12), nOverlaps: overlaps.length };
    }));
    await page.evaluate(() => window.__bsEditor.fit(false));
    await sleep(300);
    r.shot = path.join(shotDir, ex.replace(/[\/\\]/g, '__').replace('.bsc', '.png'));
    await page.screenshot({ path: r.shot });
    if (has('--sheet')) { const c = await page.evaluate(() => { const b = window.__bsEditor.canvas.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }; }); r.thumb = await page.screenshot({ clip: c, encoding: 'base64', type: 'jpeg', quality: 70 }); }
  } catch (e) { r.fail = String(e.message || e); }
  r.pageErrors = takeErrors();
  const flags = [r.fail, r.halted && 'HALTED', r.errors?.length && 'errors', !r.probes && 'no probes', r.badTraces?.length && 'bad traces', r.nOverlaps && `${r.nOverlaps} overlaps`, r.simT < r.target * 0.5 && 'slow', r.pageErrors.length && 'page errors'].filter(Boolean);
  r.flags = flags;
  results.push(r);
  console.log(`${flags.length ? 'BAD ' : 'ok  '} ${ex}  parts=${r.parts} probes=${r.probes} t=${r.simT?.toExponential(2)}/${r.target?.toExponential(2)} wall=${r.wall}ms ${flags.join(', ')} ${(r.errors || []).join(' | ').slice(0, 250)} ${(r.overlaps || []).slice(0, 4).join('; ')} ${r.pageErrors.join(' | ').slice(0, 200)}`);
}
if (has('--sheet')) {
  // contact sheets: 30 canvases per page with the example path under each
  const per = 30;
  for (let p = 0; p * per < results.length; p++) {
    const items = results.slice(p * per, (p + 1) * per).filter(r => r.thumb);
    const html = '<body style="margin:0;background:#888;font:11px sans-serif"><div style="display:grid;grid-template-columns:repeat(6,1fr);gap:4px;padding:4px">' + items.map(r => '<div style="background:#fff"><img style="width:100%;display:block" src="data:image/jpeg;base64,' + r.thumb + '"><div style="padding:2px 4px;' + (r.flags.length ? 'color:#c00' : '') + '">' + r.ex + (r.flags.length ? ' · ' + r.flags.join(', ') : '') + '</div></div>').join('') + '</div></body>';
    const sp = await browser.newPage();
    await sp.setViewport({ width: 2400, height: 1200 });
    await sp.setContent(html, { waitUntil: 'load' });
    await sp.screenshot({ path: path.join(OUT, 'examples' + tag + '-sheet-' + (p + 1) + '.png'), fullPage: true });
    await sp.close();
  }
  for (const r of results) delete r.thumb;
}
writeJson('examples' + tag, results);
console.log(`\n${results.length} examples, ${results.filter(r => r.flags.length).length} flagged`);
await browser.close();
