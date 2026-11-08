// Energy view: opens example circuits in the built UI, turns the view on, reads the loss ledger and checks that it balances,
// takes screenshots of the bands and the inductor fill, and compares the canvas draw time with the view off and on (and
// against a build of an earlier commit, --base <dist folder>).
// Usage: cd ui && npm run build, then node tools/qa/energy.mjs [--shots <dir>] [--base <dist of the earlier build>] [--only name,name]
import fs from 'node:fs';
import path from 'node:path';
import { launch, serveDir, sleep, root, opt, has, writeJson } from './lib.mjs';

const SHOTS = opt('--shots', path.join(root, 'target', 'qa', 'energy'));
fs.mkdirSync(SHOTS, { recursive: true });
const BASE = opt('--base', '');
const ONLY = (opt('--only', '') || '').split(',').filter(Boolean);

const EXAMPLES = [
  ['buck', 'switching-converters/buck-12v-to-5v.bsc'],
  ['sync-buck', 'switching-converters/sync-buck.bsc'],
  ['flyback', 'switching-converters/flyback.bsc'],
  ['linear-7805', 'linear-regulators/bridge-7805.bsc'],
  ['lm317', 'linear-regulators/lm317-adjustable-regulator.bsc'],
  ['class-ab', 'transistor-amplifiers/class-ab-push-pull.bsc'],
  ['rc-charge', 'basics/rc-charge.bsc'],
  ['lc-tank', 'basics/lc-tank.bsc'],
  ['full-bridge', 'power-and-drives/spwm-full-bridge-inverter.bsc'],
  ['three-phase', 'power-and-drives/three-phase-inverter-six-step.bsc'],
].filter(([n]) => !ONLY.length || ONLY.includes(n));

const dist = await serveDir(path.join(root, 'ui', 'dist'));
const base = BASE ? await serveDir(BASE) : null;
const { browser, page, boot, ev, takeErrors } = await launch({ width: 1600, height: 1000 });
const missing = new Set();
page.on('response', r => { if (r.status() === 404) missing.add(r.url().replace(/^https?:\/\/[^/]+/, '')); });
let pass = 0, fail = 0;
const check = (ok, what, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${extra ? '  | ' + extra : ''}`); };
const fmt = x => (x === null || x === undefined ? '-' : Math.abs(x) >= 1e-3 || x === 0 ? x.toFixed(4) : x.toExponential(2));

async function open(file, url) {
  await boot('', url);
  await ev(async f => { await window.__bs.openExamplePath(f); }, file);
  await sleep(500);
  await ev(() => { window.__bsState.S.play(); window.__bsEditor.zoomFit?.(); });
}

/** Mean canvas draw time (ms) over `ms` of running, from the editor's own smoothed figure. */
async function drawCost(ms = 3000) {
  return ev(async ms => {
    const ed = window.__bsEditor, xs = [];
    const t0 = performance.now();
    while (performance.now() - t0 < ms) { await new Promise(r => setTimeout(r, 100)); xs.push(ed.drawMs); }
    const tail = xs.slice(Math.floor(xs.length / 3));
    return { drawMs: tail.reduce((a, b) => a + b, 0) / tail.length, fps: window.__bsState.S.fps.peek() };
  }, ms);
}

const results = {};
for (const [name, file] of EXAMPLES) {
  await open(file, dist.url);
  await sleep(2500); // warm up: the circuit settles
  { const c0 = await page.$('.bs-editor'); if (c0) await c0.screenshot({ path: path.join(SHOTS, `${name}-off-canvas.png`) }); }
  await ev(() => { window.__bs.energy.view.value = true; });
  await sleep(1500);
  const r = await ev(async () => {
    const En = window.__bs.energy, out = [];
    for (let k = 0; k < 40; k++) {
      await new Promise(res => setTimeout(res, 100));
      const a = En.meter.ledger(true), i = En.meter.ledger(false);
      if (a && i) out.push({ a, i });
    }
    const pick = (L) => ({ input: L.input, load: L.load, loss: L.loss, stored: L.stored, residual: L.residual, rel: L.residualRel, eff: L.efficiency, chk: L.check ? L.check.rel : null, unread: L.unread.length, energy: L.energy, t: L.t, balanced: L.balanced });
    return { n: out.length, avg: out.map(o => pick(o.a)), inst: out.map(o => pick(o.i)), parts: out.length ? out[out.length - 1].a.rows.map(x => ({ id: x.id, role: x.role, p: x.p })) : [] };
  });
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
  const sum = (arr) => ({
    input: mean(arr.map(x => x.input)), load: mean(arr.map(x => x.load)), loss: mean(arr.map(x => x.loss)), stored: mean(arr.map(x => x.stored)),
    maxRel: Math.max(...arr.map(x => x.rel)), eff: arr.every(x => x.eff !== null) ? mean(arr.map(x => x.eff)) : null,
    effMin: arr.every(x => x.eff !== null) ? Math.min(...arr.map(x => x.eff)) : null, effMax: arr.every(x => x.eff !== null) ? Math.max(...arr.map(x => x.eff)) : null,
    chk: arr.every(x => x.chk !== null) ? mean(arr.map(x => x.chk)) : null, unread: Math.max(...arr.map(x => x.unread)), allBalanced: arr.every(x => x.balanced),
  });
  const A = sum(r.avg), I = sum(r.inst);
  results[name] = { file, samples: r.n, average: A, instant: I, parts: r.parts.slice(0, 8) };
  console.log(`\n${name}  (${file})  ${r.n} samples, t = ${r.avg.length ? r.avg[r.avg.length - 1].t.toExponential(3) : '-'} s`);
  console.log(`  average: in ${fmt(A.input)} W, load ${fmt(A.load)} W, loss ${fmt(A.loss)} W, stored ${fmt(A.stored)} W, eff ${A.eff === null ? '-' : (A.eff * 100).toFixed(1) + ' % (' + (A.effMin * 100).toFixed(1) + ' to ' + (A.effMax * 100).toFixed(1) + ')'}, worst residual ${(A.maxRel * 100).toExponential(2)} % of gross, energy check differs by ${A.chk === null ? '-' : (A.chk * 100).toFixed(2) + ' % of gross'}`);
  console.log(`  instant: in ${fmt(I.input)} W, load ${fmt(I.load)} W, loss ${fmt(I.loss)} W, stored ${fmt(I.stored)} W, worst residual ${(I.maxRel * 100).toExponential(2)} % of gross`);
  check(r.n >= 30, `${name}: ledger available on every sample`, `${r.n}/40`);
  check(A.allBalanced && I.allBalanced, `${name}: ledger balances (average and instant)`, `worst ${(Math.max(A.maxRel, I.maxRel) * 100).toExponential(2)} % of gross`);
  check(A.unread === 0, `${name}: every part has its pin currents`, `${A.unread} unread`);
  // screenshots: the whole window, and the canvas alone
  await page.screenshot({ path: path.join(SHOTS, `${name}-window.png`) });
  const cv = await page.$('.bs-editor');
  if (cv) await cv.screenshot({ path: path.join(SHOTS, `${name}-canvas.png`) });
  if (name === 'buck') {
    // the inductor fill rising and falling: instant figures, three moments a few frames apart
    await ev(() => { window.__bs.energy.average.value = false; });
    for (let k = 0; k < 4; k++) {
      await sleep(70);
      const fl = await ev(() => { const m = window.__bs.energy.meter; const id = m.plan.ids.indexOf('L1'); return { fill: m.fill(id, false), e: m.eI[id], i: 0 }; });
      console.log(`  inductor fill ${fl.fill.toFixed(2)}  holds ${fl.e.toExponential(3)} J`);
      if (cv) await cv.screenshot({ path: path.join(SHOTS, `buck-inductor-fill-${k}.png`) });
    }
    await ev(() => { window.__bs.energy.average.value = true; });
  }
  await ev(() => { window.__bs.energy.view.value = false; });
}

// draw cost: view off on the earlier build, view off and on in this one
if (!has('--nocost')) console.log('\ndraw cost (ms per canvas frame, smoothed)');
const cost = {};
const median = xs => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const REPS = 3;
for (const [name, file] of EXAMPLES.filter(([n]) => !has('--nocost') && ['buck', 'class-ab', 'three-phase', 'rc-charge'].includes(n))) {
  const rows = { baseOff: [], off: [], on: [], push: [] };
  // alternate the builds so a slow moment of the machine hits each of them
  for (let k = 0; k < REPS; k++) {
    if (base) { await open(file, base.url); await sleep(2000); rows.baseOff.push(await drawCost(2500)); }
    await open(file, dist.url); await sleep(2000);
    rows.off.push(await drawCost(2500));
    await ev(() => { window.__bs.energy.view.value = true; }); await sleep(800);
    rows.on.push(await drawCost(2500));
    // what the meter itself costs per frame (parts and wires), in microseconds
    rows.push.push(await ev(() => { const En = window.__bs.energy, S = window.__bsState.S, f = S.frame.peek(), d = window.__bsState.C.doc.peek(); const t0 = performance.now(); const N = 300; for (let i = 0; i < N; i++) En.meter.push(d, { ...f, t: f.t + (i + 1) * 1e-9 }, performance.now() + i * 16); return (performance.now() - t0) / N * 1000; }));
  }
  const row = { baseOff: base ? median(rows.baseOff.map(x => x.drawMs)) : null, off: median(rows.off.map(x => x.drawMs)), on: median(rows.on.map(x => x.drawMs)), pushUs: median(rows.push), fpsOff: rows.off[0].fps, fpsOn: rows.on[0].fps, all: rows };
  cost[name] = row;
  console.log(`  ${name.padEnd(12)} ${base ? 'before ' + row.baseOff.toFixed(3) + '  ' : ''}off ${row.off.toFixed(3)}  on ${row.on.toFixed(3)}  meter ${row.pushUs.toFixed(0)} us/frame  (fps off ${row.fpsOff}, on ${row.fpsOn})`);
}
results.cost = cost;

// the view's switches
await open(EXAMPLES[0][1], dist.url);
await sleep(1500);
const sw = await ev(async () => {
  const w = window.__bs, out = {};
  out.cmd = w.commands().filter(c => c.id.startsWith('view.energy')).map(c => c.id + ' ' + c.hotkey);
  w.run('view.energy'); await new Promise(r => setTimeout(r, 400));
  out.on = w.energy.view.peek(); out.panel = !!document.querySelector('.en-panel');
  out.btn = !!document.querySelector('.tb.on[aria-label="Energy view"]');
  w.run('view.energy'); await new Promise(r => setTimeout(r, 300));
  out.off = !w.energy.view.peek(); out.panelGone = !document.querySelector('.en-panel');
  out.ledgerCleared = w.energy.ledger.peek() === null;
  return out;
});
check(sw.on && sw.panel && sw.btn, 'Energy command turns the view on: panel and toolbar button appear', JSON.stringify(sw.cmd));
check(sw.off && sw.panelGone && sw.ledgerCleared, 'and off again: panel gone, ledger cleared');

// the agent tool
await ev(() => { window.__bsState.S.play(); });
await sleep(1000);
const toolRaw = await ev(async () => window.__bs.agent('get_energy', { windowMs: 600, limit: 5 }));
const tool = toolRaw?.result ?? toolRaw;
console.log('\nget_energy', JSON.stringify(tool).slice(0, 700));
check(tool && tool.balanced === true && tool.parts.length === 5 && tool.partsTotal >= 5, 'get_energy returns a balanced ledger with the five biggest parts');
check(await ev(() => window.__bs.energy.view.peek() === false && window.__bs.energy.meter.plan === null), 'get_energy leaves the meter off when the view is off');
results.tool = tool;

// the ledger folds to its header
await ev(() => { window.__bs.energy.view.value = true; }); await sleep(1200);
await page.click('.en-panel header .en-x');
await sleep(300);
const folded = await ev(() => ({ sum: !!document.querySelector('.en-sum'), head: !!document.querySelector('.en-panel header') }));
const cvf = await page.$('.bs-editor');
if (cvf) await cvf.screenshot({ path: path.join(SHOTS, 'folded-canvas.png') });
check(!folded.sum && folded.head, 'the fold button leaves the header only');
await page.click('.en-panel header .en-x');
await ev(() => { window.__bs.energy.view.value = false; });

const errs = takeErrors().filter(e => !/status of 404/.test(e));
if (missing.size) console.log('\n404 on: ' + [...missing].slice(0, 8).join(', '));
if (errs.length) console.log('\nERRORS\n' + errs.join('\n'));
check(errs.length === 0, 'no page errors');
writeJson('energy-results', results);
fs.writeFileSync(path.join(SHOTS, 'energy-results.json'), JSON.stringify(results, null, 2));
console.log(`\n${pass}/${pass + fail} pass`);
await browser.close();
dist.close(); base?.close();
process.exit(fail ? 1 : 0);
