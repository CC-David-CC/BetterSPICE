#!/usr/bin/env node
// Frame-rate check of the whole shell with AG4's stress circuit: node tools/ui-audit/perf.mjs [url] [--parts=500] [--secs=6]
// Reports the editor's own fps (S.fps), the page's requestAnimationFrame rate and main-thread busy time per frame.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '../../ui/package.json'));
const puppeteer = require('puppeteer-core');
const args = process.argv.slice(2);
const url = args.find(a => /^https?:/.test(a)) ?? 'http://localhost:5173/';
const parts = Number(args.find(a => a.startsWith('--parts='))?.split('=')[1] ?? 500);
const secs = Number(args.find(a => a.startsWith('--secs='))?.split('=')[1] ?? 6);
const size = (args.find(a => a.startsWith('--size='))?.split('=')[1] ?? '1920x1080').split('x').map(Number);
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
  args: ['--disable-gpu-vsync', '--disable-frame-rate-limit', '--enable-gpu-rasterization'],
});
const page = await browser.newPage();
await page.setViewport({ width: size[0], height: size[1] });
await page.goto(`${url}?stress=${parts}`, { waitUntil: 'load' });
await new Promise(r => setTimeout(r, 4000));
const m0 = await page.metrics();
const res = await page.evaluate(async (secs) => {
  const S = await import('/src/state/sim.ts');
  S.play();
  await new Promise(r => setTimeout(r, 800));
  let frames = 0, busy = 0;
  const obs = new PerformanceObserver(l => { for (const e of l.getEntries()) busy += e.duration; });
  try { obs.observe({ type: 'longtask', buffered: false }); } catch { /* not supported */ }
  const t0 = performance.now();
  await new Promise(done => { const f = () => { frames++; if (performance.now() - t0 < secs * 1000) requestAnimationFrame(f); else done(); }; requestAnimationFrame(f); });
  obs.disconnect();
  const el = (performance.now() - t0) / 1000;
  return { rafFps: +(frames / el).toFixed(1), editorFps: S.fps.peek(), longTaskMs: Math.round(busy), parts: (await import('/src/state/circuit.ts')).doc.peek().parts.length };
}, secs);
const m1 = await page.metrics();
const wall = (m1.Timestamp - m0.Timestamp) || secs;
res.mainThreadBusyPct = +(100 * (m1.TaskDuration - m0.TaskDuration) / wall).toFixed(1);
res.scriptPct = +(100 * (m1.ScriptDuration - m0.ScriptDuration) / wall).toFixed(1);
res.layoutPct = +(100 * ((m1.LayoutDuration + m1.RecalcStyleDuration) - (m0.LayoutDuration + m0.RecalcStyleDuration)) / wall).toFixed(1);
console.log(JSON.stringify(res));
await browser.close();
