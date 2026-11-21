// HX2 (1.0.0 hunt): the Simulate progress line tells the truth in the browser engine (RLC damping example). Run against a built UI:
//   node tools/qa/hx2-progress.mjs --url http://localhost:4402/
// 1. HX2-1: the first run of a circuit gives no time left from the part-count guess (it said "at least 39 s left"
//    for a run that ended 9 s later); any "at least N s" / "about N s" left must hold against the real end.
// 2. HX2-2: a transient's engine finishing moves the line to "Wrapping up" (it said "Simulating · 98 %" for 4.5 s of
//    a 10 s run while the worker turned the result into JS values); no "Simulating" at 98 % or more for over 1.5 s.
// 3. HX2-3: a DC sweep says how far it is ("Simulating · N %", rising); an AC sweep says "Running the AC sweep";
//    neither says "Preparing the circuit" once the engine runs (it did for the whole 7 s sweep).
import { launch, URL0 } from './lib.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const { browser, page, boot, takeErrors } = await launch({ width: 1600, height: 1000 });
const fails = [];
async function sample(file, kind, params) {
  await page.evaluate(async f => { await window.__bs.openExamplePath(f); window.__bs.run('view.split'); }, file);
  await sleep(800);
  await page.evaluate((kind, params) => { const A = window.__bs.A; for (const [k, v] of Object.entries(params)) A.setParam(kind, k, v); A.analysisKind.value = kind; void A.runCurrentAnalysis(); }, kind, params);
  const rows = [], t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    await sleep(100);
    const r = await page.evaluate(() => {
      const A = window.__bs.A, pre = document.querySelector('[data-testid="pre-run"] button.pri');
      if (pre) pre.click();
      return { busy: A.analysisBusy.value, pre: !!pre, txt: (document.querySelector('[data-testid="run-status"] .an-run-txt')?.textContent ?? '').replace(/\s+/g, ' ').trim() };
    });
    rows.push({ t: Date.now() - t0, ...r });
    if (!r.busy && !r.pre && rows.length > 3) break;
  }
  const end = rows.filter(r => r.busy).at(-1)?.t ?? 0;
  return { rows: rows.filter(r => r.busy && r.txt), end };
}
const left = txt => { const e = /(about|at least) (?:(\d+) min )?(\d+) s left/.exec(txt); return e ? { kind: e[1], s: (+(e[2] || 0)) * 60 + +e[3] } : null; };
try {
  await boot('', URL0);
  // 1 + 2: a 1 s transient of 1 us steps of the RLC damping example (about 4 s in the browser engine), its first run
  {
    const { rows, end } = await sample('basics/rlc-damping-comparison.bsc', 'tran', { stop: '1', maxStep: '1u' });
    for (const r of rows) {
      const l = left(r.txt), real = (end - r.t) / 1000;
      if (l && l.kind === 'at least' && l.s > real + 2) { fails.push(`HX2-1: at ${r.t} ms "${r.txt}" but the run ended ${real.toFixed(1)} s later`); break; }
      if (l && l.kind === 'about' && (l.s > 2 * real + 2 || l.s < real / 2 - 2)) { fails.push(`HX2-1: at ${r.t} ms "${r.txt}" but the run ended ${real.toFixed(1)} s later`); break; }
    }
    // the last percent "Simulating" showed, and how long it stood still there
    const sim = rows.filter(r => /Simulating · \d+ %/.test(r.txt)), lastPct = sim.at(-1)?.txt.match(/Simulating · (\d+) %/)[1];
    const plateau = sim.filter(r => r.txt.includes(`Simulating · ${lastPct} %`));
    const held = plateau.length ? plateau.at(-1).t - plateau[0].t : 0;
    if (held > 1500) fails.push(`HX2-2: "Simulating · ${lastPct} %" stood still for ${held} ms of a ${end} ms run`);
    if (!rows.some(r => /Wrapping up/.test(r.txt))) fails.push('HX2-2: the line never said Wrapping up');
    console.log('tran: run', end, 'ms; last percent', lastPct, 'held', held, 'ms; lines', [...new Set(rows.map(r => r.txt.replace(/ · .*$/, '')))].join(' | '));
  }
  // 3: a DC sweep of 250,001 points (about 7 s) and an AC sweep of 180,001 points
  {
    const { rows, end } = await sample('discrete-data-converters/pipeline-adc-three-1p5bit-stages.bsc', 'dc', { source: 'VIN', start: '0', stop: '5', step: '20u' });
    const prep = rows.filter(r => /Preparing/.test(r.txt) && r.t > 1500);
    if (prep.length) fails.push(`HX2-3: DC sweep "${prep[0].txt}" at ${prep[0].t} ms of ${end} ms`);
    const pcts = rows.map(r => /Simulating · (\d+) %/.exec(r.txt)?.[1]).filter(Boolean).map(Number);
    if (pcts.length < 3 || pcts.at(-1) <= pcts[0]) fails.push(`HX2-3: DC sweep showed no rising percent (${pcts.join(',')})`);
    console.log('dc: run', end, 'ms; percents', pcts.slice(0, 8).join(','), '...', pcts.at(-1));
  }
  {
    const { rows, end } = await sample('discrete-data-converters/pipeline-adc-three-1p5bit-stages.bsc', 'ac', { source: 'VIN', fStart: '1', fStop: '1G', ppd: '20000' });
    const prep = rows.filter(r => /Preparing/.test(r.txt));
    if (prep.length) fails.push(`HX2-3: AC sweep "${prep[0].txt}" at ${prep[0].t} ms of ${end} ms`);
    if (!rows.some(r => /^Running the AC sweep/.test(r.txt))) fails.push(`HX2-3: AC sweep line never said "Running the AC sweep" (${rows[0]?.txt})`);
    console.log('ac: run', end, 'ms; lines', [...new Set(rows.map(r => r.txt.replace(/ · .*$/, '')))].join(' | '));
  }
  const errs = takeErrors();
  if (errs.length) fails.push('page errors: ' + errs.join(' / ').slice(0, 300));
} finally { await browser.close(); }
console.log(fails.length ? 'FAIL\n' + fails.join('\n') : 'PASS');
process.exit(fails.length ? 1 : 0);
