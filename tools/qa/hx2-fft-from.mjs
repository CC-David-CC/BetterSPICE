// HX2-10 (1.0.0 hunt): FFT "Use data from" past the middle of the run is cut to the middle, and the result says so. RC charge
// example (20 ms run), FFT of V in: from 1 s -> a note naming 10 ms to 20 ms; from 2 ms -> no note (nothing cut).
// Against a built UI: node tools/qa/hx2-fft-from.mjs --url http://localhost:4402/
import { launch, URL0 } from './lib.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const { browser, page, boot } = await launch({ width: 1600, height: 1000 });
const fails = [];
try {
  await boot('', URL0);
  await page.evaluate(async f => { await window.__bs.openExamplePath(f); window.__bs.run('view.analysis'); }, 'basics/rc-charge.bsc');
  await sleep(600);
  for (const [from, want] of [['1', /past the middle of the 20 ms run: the spectrum is of 10 ms to 20 ms/], ['2m', null]]) {
    const r = await page.evaluate(async (from) => { const A = window.__bs.A; A.setParam('fft', 'from', from); A.setParam('fft', 'signal', 'V in'); A.analysisKind.value = 'fft'; await A.runCurrentAnalysis(); const x = A.analysisResult.value; return { note: x?.note ?? null, df: x ? x.waves.t[1] - x.waves.t[0] : null }; }, from);
    console.log(from, JSON.stringify(r));
    if (want ? !want.test((r.note ?? '').replace(/[^\x20-\x7e]/g, ' ')) : r.note) fails.push(`HX2-10: from ${from}: note ${JSON.stringify(r.note)}`);
  }
} finally { await browser.close(); }
console.log(fails.length ? 'FAIL\n' + fails.join('\n') : 'PASS');
process.exit(fails.length ? 1 : 0);
