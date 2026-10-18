// Live-view performance bench: simulation throughput, frame rate and main-thread load for a small circuit, a
// switching converter and the 5,000-part stress document, at the document's speed and at a "flat out" speed.
// Usage: start the UI (`cd ui && npx vite build && npx vite preview --port 4390`), then
//        node tools/qa/perf.mjs [--url http://localhost:4390/] [--secs 5] [--engine js] [--headful] [--out name]
//          [--only <scenario substring>] [--speeds 1,100] [--profile (top main-thread functions)]
// Writes target/qa/<out|perf>.json and prints one table row per scenario.
//   sim x      simulated seconds per wall second divided by the requested speed (1.00 = keeps up)
//   steps/s    engine timesteps per wall second
//   fps        animation frames per second (display rate) / editor redraws per second
//   main %     main-thread busy time (CDP TaskDuration) per wall second
//   cpu %      CPU time of all browser processes per wall second (100 % = one core)
//   draw ms    editor frame draw time (mean) / static layer re-render (mean)
import fs from 'node:fs';
import path from 'node:path';
import { launch, writeJson, opt, has, sleep, root } from './lib.mjs';

const SECS = +opt('--secs', '5');
const engineQ = opt('--engine') ? `&engine=${opt('--engine')}` : '';
const { browser, page, boot, ev, takeErrors } = await launch({ width: 1600, height: 1000 });
const cdp = await page.createCDPSession();
await cdp.send('Performance.enable');
await boot(engineQ);
await page.waitForFunction(() => window.__bsState.S.engineName.peek() === 'wasm' || /engine=js/.test(location.search), { timeout: 20000 }).catch(() => {});
const gpu = await ev(() => {
  const c = document.createElement('canvas'), gl = c.getContext('webgl2', { powerPreference: 'high-performance' });
  if (!gl) return 'no webgl2';
  const x = gl.getExtension('WEBGL_debug_renderer_info');
  return x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
});

const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const scenarios = [
  { name: 'rc-charge (small)', json: read('examples/basics/rc-charge.bsc') },
  { name: 'buck 12V->5V (switching)', json: read('examples/switching-converters/buck-12v-to-5v.bsc') },
  { name: 'stress 5000 parts', stress: 5000 },
];

const bcdp = await browser.target().createCDPSession();
async function procCpu() {
  try { const r = await bcdp.send('SystemInfo.getProcessInfo'); return r.processInfo.reduce((s, p) => s + p.cpuTime, 0); } catch { return NaN; }
}
/** Top self-time functions of a CPU profile (all threads of the page target: main thread only in CDP). */
function topSelf(prof, n = 12) {
  const self = new Map(), byId = new Map(prof.nodes.map(x => [x.id, x]));
  const dt = prof.timeDeltas; let total = 0;
  prof.samples.forEach((id, i) => { const nd = byId.get(id); const k = `${nd.callFrame.functionName || '(anon)'} ${nd.callFrame.url.split('/').pop()}:${nd.callFrame.lineNumber + 1}`; const d = dt[i] || 0; total += d; self.set(k, (self.get(k) || 0) + d); });
  return [...self].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${(100 * v / total).toFixed(1).padStart(5)} %  ${k}`);
}
async function taskDur() {
  const m = await cdp.send('Performance.getMetrics');
  return m.metrics.find(x => x.name === 'TaskDuration')?.value ?? NaN;
}

async function measure(sc, speedMul) {
  await ev(async (sc, speedMul) => {
    const { C, S, stressDoc } = window.__bsState;
    if (sc.stress) C.openDoc(stressDoc(sc.stress), 'stress.bsc'); else C.openDoc(sc.json, 'x.bsc');
    await new Promise(r => setTimeout(r, 400));
    window.__bsEditor.fit(false);
    const sp = S.speed.peek();
    window.__perfBase = sp;
    if (speedMul !== 1) S.setSpeed(sp * speedMul);
    S.play();
    await new Promise(r => setTimeout(r, 800));
  }, sc, speedMul);
  // sample per animation frame inside the page
  await ev(() => {
    const S = window.__bsState.S, ed = window.__bsEditor;
    const st = window.__perf = { frames: 0, steps: 0, t0: performance.now(), sim0: S.time.peek(), draws: [], base0: ed.baseMs, total0: S.totalSteps ? S.totalSteps.peek?.() ?? S.totalSteps() : null, ew0: S.engineWallMs ? S.engineWallMs() : null, stop: false };
    const od = ed.draw.bind(ed);
    ed.draw = n => { const a = performance.now(); od(n); st.draws.push(performance.now() - a); };
    st.restore = () => { ed.draw = od; };
    const f = () => { if (st.stop) return; st.frames++; st.steps += S.stepsPerFrame.peek(); requestAnimationFrame(f); };
    requestAnimationFrame(f);
  });
  if (has('--profile')) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); }
  const c0 = await procCpu(), d0 = await taskDur(), w0 = Date.now();
  await sleep(SECS * 1000);
  const c1 = await procCpu(), d1 = await taskDur(), w1 = Date.now();
  let top = null;
  if (has('--profile')) { const { profile } = await cdp.send('Profiler.stop'); top = topSelf(profile); }
  const r = await ev(() => {
    const S = window.__bsState.S, ed = window.__bsEditor, st = window.__perf;
    st.stop = true; st.restore();
    const wall = (performance.now() - st.t0) / 1000;
    const total1 = S.totalSteps ? S.totalSteps.peek?.() ?? S.totalSteps() : null;
    const steps = total1 !== null && st.total0 !== null ? total1 - st.total0 : st.steps;
    const engLoad = S.engineWallMs && st.ew0 !== null ? (S.engineWallMs() - st.ew0) / (wall * 1000) : null;
    const dr = st.draws.slice().sort((a, b) => a - b);
    return {
      wall, simRate: (S.time.peek() - st.sim0) / wall, speed: S.speed.peek(), stepsPerSec: steps / wall,
      rafFps: st.frames / wall, drawFps: st.draws.length / wall,
      drawMean: dr.reduce((s, x) => s + x, 0) / Math.max(1, dr.length), drawP95: dr[Math.floor(dr.length * 0.95)] || 0,
      baseMs: ed.baseMs, tickMs: S.tickMs.peek(), engine: S.engineName.peek(), halted: S.halted.peek(), lagging: S.lagging.peek(),
      parts: window.__bsState.C.doc.peek().parts.length, engLoad, thread: S.engineThread ? S.engineThread.peek() : 'main',
    };
  });
  const wallS = (w1 - w0) / 1000;
  r.mainPct = 100 * (d1 - d0) / wallS;
  r.cpuPct = 100 * (c1 - c0) / wallS;
  r.simX = r.simRate / r.speed;
  if (top) r.top = top;
  return r;
}

const rows = [];
const only = opt('--only'), muls = opt('--speeds', '1,100').split(',').map(Number);
for (const sc of scenarios.filter(x => !only || x.name.includes(only))) {
  for (const mul of muls) {
    const r = await measure(sc, mul);
    rows.push({ scenario: sc.name, speed: mul === 1 ? 'doc' : 'x100', ...r });
    console.log(`${sc.name.padEnd(26)} ${String(mul === 1 ? 'doc' : 'x100').padEnd(5)} ${r.engine.padEnd(4)} sim x ${r.simX.toFixed(2).padStart(6)}  steps/s ${Math.round(r.stepsPerSec).toString().padStart(8)}  fps ${r.rafFps.toFixed(0).padStart(3)}/${r.drawFps.toFixed(0).padStart(3)}  main ${r.mainPct.toFixed(0).padStart(3)} %  cpu ${r.cpuPct.toFixed(0).padStart(4)} %  draw ${r.drawMean.toFixed(1)} ms (p95 ${r.drawP95.toFixed(1)}) base ${r.baseMs.toFixed(1)} ms  tick ${r.tickMs} ms${r.engLoad !== null ? `  engine ${(100 * r.engLoad).toFixed(0)} % of a core (${r.thread})` : ''}${r.halted ? '  HALTED' : ''}`);
    if (r.top) console.log('    ' + r.top.join('\n    '));
  }
}
const errs = takeErrors();
const out = writeJson(opt('--out', 'perf'), { gpu, secs: SECS, rows, errors: errs });
console.log(`GPU: ${gpu}\nwrote ${out}${errs.length ? '\nerrors: ' + errs.slice(0, 5).join(' | ') : ''}`);
await browser.close();
