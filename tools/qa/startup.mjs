// Startup bench: what the user waits for when the app opens, measured in headless Chrome on the built UI.
//   node tools/qa/startup.mjs [--url http://localhost:4390/] [--runs 5] [--out startup]
// Per run (fresh browser profile, cold HTTP cache unless --warm): first contentful paint, DOMContentLoaded, load,
// app ready (window.__bs + editor), engine ready (WASM engine selected), first catalog request and its end,
// bytes of JS / WASM / JSON fetched before ready, JS heap after ready. Prints the median and writes
// target/qa/<out>.json.
import { launch, writeJson, opt, has, sleep } from './lib.mjs';

const RUNS = +opt('--runs', '5');
const URL0 = opt('--url', 'http://localhost:4390/');
const rows = [];
for (let i = 0; i < RUNS; i++) {
  const { browser, page } = await launch({ width: 1600, height: 1000 });
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  if (!has('--warm')) await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  const reqs = new Map();
  cdp.on('Network.requestWillBeSent', e => reqs.set(e.requestId, { url: e.request.url, t0: e.timestamp }));
  cdp.on('Network.loadingFinished', e => { const r = reqs.get(e.requestId); if (r) { r.t1 = e.timestamp; r.bytes = e.encodedDataLength; } });
  let navT0 = 0;
  cdp.on('Network.requestWillBeSent', e => { if (!navT0 && e.type === 'Document') navT0 = e.timestamp; });
  const prof = has('--profile') && i === 0;
  if (prof) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); }
  const t0 = Date.now();
  await page.goto(URL0 + '?e2e=1', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 30000, polling: 10 });
  const ready = Date.now() - t0;
  const engine = await page.waitForFunction(() => window.__bsState.S.engineName.peek() === 'wasm', { timeout: 30000, polling: 10 }).then(() => Date.now() - t0).catch(() => NaN);
  if (prof) {
    // top self time on the main thread from navigation to engine ready, by function and by script
    const { profile: p } = await cdp.send('Profiler.stop');
    const byId = new Map(p.nodes.map(x => [x.id, x]));
    const fn = new Map(), file = new Map(); let total = 0;
    p.samples.forEach((id, k) => {
      const nd = byId.get(id), d = p.timeDeltas[k] || 0, cf = nd.callFrame; total += d;
      const f = (cf.url.split('/').pop() || '(native)').replace(/-[\w-]{8}\.js$/, '.js');
      const key = `${cf.functionName || '(anon)'} ${f}:${cf.lineNumber + 1}`;
      fn.set(key, (fn.get(key) || 0) + d); file.set(f, (file.get(f) || 0) + d);
    });
    const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `  ${(v / 1000).toFixed(0).padStart(5)} ms  ${k}`).join('\n');
    console.log(`profile (${(total / 1000).toFixed(0)} ms sampled)\nby script:\n${top(file, 12)}\nby function:\n${top(fn, 20)}`);
  }
  await sleep(1500); // let lazy loads that follow startup (catalog, examples) show up in the request list
  const nav = await page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByName('first-contentful-paint')[0];
    return { fcp: fcp?.startTime ?? NaN, dcl: n.domContentLoadedEventEnd, load: n.loadEventEnd, heapMB: (performance.memory?.usedJSHeapSize ?? NaN) / 1048576 };
  });
  const list = [...reqs.values()].filter(r => r.t1);
  const rel = t => (t - navT0) * 1000;
  const kind = u => /\.wasm(\?|$)/.test(u) ? 'wasm' : /\.js(\?|$)/.test(u) ? 'js' : /\.json(\?|$)/.test(u) ? 'json' : /\.css(\?|$)/.test(u) ? 'css' : 'other';
  const bytes = { js: 0, wasm: 0, json: 0, css: 0, other: 0 };
  const beforeReady = list.filter(r => rel(r.t1) <= ready);
  for (const r of beforeReady) bytes[kind(r.url)] += r.bytes || 0;
  const cat = list.filter(r => /\/catalog\//.test(r.url));
  if (has('--list') && i === 0) for (const r of list.sort((a, b) => a.t0 - b.t0)) console.log(`  ${rel(r.t0).toFixed(0).padStart(6)} -> ${rel(r.t1).toFixed(0).padStart(6)} ms ${String(Math.round((r.bytes || 0) / 1024)).padStart(6)} kB  ${r.url.replace(URL0, '/')}`);
  rows.push({
    fcp: nav.fcp, dcl: nav.dcl, load: nav.load, ready, engine, heapMB: nav.heapMB,
    catalogFirst: cat.length ? Math.min(...cat.map(r => rel(r.t0))) : null,
    catalogEnd: cat.length ? Math.max(...cat.map(r => rel(r.t1))) : null,
    catalogBytes: cat.reduce((s, r) => s + (r.bytes || 0), 0), catalogFiles: cat.length,
    jsKB: bytes.js / 1024, wasmKB: bytes.wasm / 1024, jsonKB: bytes.json / 1024, requestsBeforeReady: beforeReady.length,
  });
  await browser.close();
}
const med = k => { const v = rows.map(r => r[k]).filter(x => typeof x === 'number' && !Number.isNaN(x)).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
const keys = Object.keys(rows[0]);
const summary = Object.fromEntries(keys.map(k => [k, med(k)]));
console.log(`startup, median of ${RUNS} cold runs (${URL0}):`);
for (const k of keys) console.log(`  ${k.padEnd(20)} ${summary[k] == null ? '-' : (Math.round(summary[k] * 10) / 10)}`);
writeJson(opt('--out', 'startup'), { url: URL0, runs: rows, median: summary });
