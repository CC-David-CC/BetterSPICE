// Library search over the whole model catalog: time to load every shard (first search), search latency per query
// (typing into the library box until the result count settles), result counts per filter chip, and the top results
// for a few relevance / typo cases. Writes target/qa/library-perf.json.
//   node tools/qa/library-perf.mjs [--url http://localhost:4403/]
import { launch, sleep, writeJson } from './lib.mjs';

const { browser, page, boot, takeErrors } = await launch({ width: 1600, height: 1000 });
await boot();
const out = { queries: {}, chips: {}, top: {} };

const header = () => page.evaluate(() => [...document.querySelectorAll('.lib .rh')].map(e => e.textContent).find(t => t?.startsWith('Models')) ?? '');
const setQuery = async q => {
  await page.evaluate(q => {
    const el = document.querySelector('#lib-search');
    el.value = q; el.dispatchEvent(new Event('input', { bubbles: true }));
  }, q);
};

// first search: loads every shard
let t0 = Date.now();
await setQuery('lm317');
await page.waitForFunction(() => {
  const h = [...document.querySelectorAll('.lib .rh')].map(e => e.textContent).find(t => t?.startsWith('Models')) ?? '';
  return h && !h.includes('loading');
}, { timeout: 180000, polling: 100 });
out.firstSearchMs = Date.now() - t0;
out.firstHeader = await header();
out.heapMB = await page.evaluate(() => performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null);

for (const q of ['lm317', 'tl072', '1n4148', 'irf540', 'ina240', 'tlv9062', 'bc547', 'opa', 'lm', 'a', 'texas', 'ina240a1', 'lt1028', 'irfz44n', 'ne555', 'tl431', 'lm358']) {
  await setQuery('');
  await sleep(50);
  const ms = await page.evaluate(async q => {
    const el = document.querySelector('#lib-search');
    const t = performance.now();
    el.value = q; el.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
    return performance.now() - t;
  }, q);
  out.queries[q] = { ms: Math.round(ms), header: await header() };
  out.top[q] = await page.evaluate(() => [...document.querySelectorAll('.lib .mrow b')].slice(0, 6).map(b => b.textContent));
}
// typo / relevance cases
for (const q of ['lm31', 'tl07', 'irf 540', 'ina 240', 'tlv 9062', 'lm317t', '1n414', 'ne5532', 'lm3l7', 'tlv9o62', 'irfz44m', 'bc457b']) {
  await setQuery(q);
  await sleep(120);
  out.top[q] = { header: await header(), top: await page.evaluate(() => [...document.querySelectorAll('.lib .mrow b')].slice(0, 6).map(b => b.textContent)) };
}
// chips with an empty query (everything) and with 'lm317'
for (const q of ['', 'lm317']) {
  await setQuery(q);
  for (const c of ['All', 'BSPART', 'LTspice', 'PSpice', 'TI', 'ADI', 'HSPICE', 'Verified only']) {
    await page.evaluate(c => { const b = [...document.querySelectorAll('.lib .chip')].find(x => x.textContent === c); b?.click(); }, c);
    await sleep(150);
    out.chips[`${q || '(all)'} | ${c}`] = await header();
    if (c !== 'All') await page.evaluate(c => { const b = [...document.querySelectorAll('.lib .chip')].find(x => x.textContent === c); b?.click(); }, c);
    await sleep(60);
  }
}
// empty state: a search with no model says what was searched and offers a way out
const emptyText = async s => { await setQuery(s); await sleep(250); return page.evaluate(() => document.querySelector('.lib-empty')?.innerText ?? ''); };
out.empty = { trimmed: await emptyText('lm317xyzq'), nothing: await emptyText('qqzzxxwwv') };
await page.evaluate(() => { [...document.querySelectorAll('.lib .chip')].find(x => x.textContent === 'HSPICE').click(); });
out.empty.filtered = await emptyText('tl072');
await page.evaluate(() => { [...document.querySelectorAll('.lib .chip')].find(x => x.textContent === 'All').click(); });
out.emptyOk = /lm317/i.test(out.empty.trimmed) && /Nothing close/.test(out.empty.nothing) && /match without filters/.test(out.empty.filtered);
out.errors = takeErrors();
// a shard that fails to load must be reported above the results, not skipped silently
await page.setRequestInterception(true);
page.on('request', rq => (rq.url().includes('models-led.json') ? rq.respond({ status: 500, body: 'x' }) : rq.continue()));
await boot();
await setQuery('led');
await page.waitForFunction(() => [...document.querySelectorAll('.lib .rh')].some(e => /did not load/.test(e.textContent)), { timeout: 60000 }).then(() => { out.shardErrorShown = true; }, () => { out.shardErrorShown = false; });
out.shardErrorText = await page.evaluate(() => [...document.querySelectorAll('.lib .rh')].map(e => e.textContent).find(t => /did not load/.test(t)) ?? '');
takeErrors();
console.log(JSON.stringify(out, null, 1));
writeJson('library-perf', out);
await browser.close();
