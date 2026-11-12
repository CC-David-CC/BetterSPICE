// Live view drawing cost in the real desktop exe: CPU of the WebView2 renderer and GPU processes idle (paused) and
// running, draws per second by kind, display frames per second, main-thread busy time. Compares, in the same process and
// one after the other (ABBA), the 0.5.0 drawing (redraw only what changed, current dots on the GPU layer) with the
// pre-0.5.0 drawing (Editor.legacyDraw: everything on every animation frame, Canvas2D dots), and the GPU dot layer with
// the Canvas2D dots under the new scheduling. Also checks that the picture is the same: the GPU dots and the Canvas2D dots
// of one paused frame differ only at anti-aliased edges (pixel diff of Editor.viewCanvas).
//   python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> --examples <examples dir> --timeout 900 -- node tools/qa/live-draw-exe.mjs [secs] [example ...]
// Default examples: basics/rc-charge.bsc, audio/class-d-amplifier-half-bridge.bsc, switching-converters/buck-12v-to-5v.bsc.
// Needs the machine otherwise quiet: the CPU numbers are percent of ONE core, summed over the processes of each kind.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { connect, sleep, SCRATCH } from './real-exe-lib.mjs';

const args = process.argv.slice(2);
const SECS = /^\d+$/.test(args[0] ?? '') ? Number(args.shift()) : 8;
const EXAMPLES = args.length ? args : ['basics/rc-charge.bsc', 'audio/class-d-amplifier-half-bridge.bsc', 'switching-converters/buck-12v-to-5v.bsc'];
const shots = SCRATCH ?? os.tmpdir();
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { browser, page, ev, log } = await connect();
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 });
await sleep(1500);
await ev(() => window.__bs.run('view.look.new'));   // an automated run starts on Classic: the dots on the GPU layer are the New look
await sleep(500);

// CPU time per process kind (s), from the browser target; null when this webview does not offer it
let bc = null;
try { bc = await browser.target().createCDPSession(); await bc.send('SystemInfo.getProcessInfo'); } catch { bc = null; }
const procs = async () => { if (!bc) return null; const o = {}; for (const p of (await bc.send('SystemInfo.getProcessInfo')).processInfo) o[p.type] = (o[p.type] || 0) + p.cpuTime; return o; };
const cdp = await page.createCDPSession(); await cdp.send('Performance.enable');
const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
await ev(() => { window.__fr = 0; const f = () => { window.__fr++; requestAnimationFrame(f); }; f(); });
console.log('GPU: ' + await ev(() => window.__bsEditor.gl ? window.__bsEditor.gl.renderer : 'none (Canvas2D only)') + ', GPU dot layer: ' + await ev(() => !!window.__bsEditor.dotsGL));

/** mode: 'idle' paused | 'new' | 'legacy' | 'cpudots' (new scheduling, Canvas2D dots) */
async function measure(example, mode) {
  await ev(async (ex, m) => {
    const S = window.__bsState.S, E = window.__bsEditor;
    S.pause(); await window.__bs.openExamplePath(ex);
    E.legacyDraw = m === 'legacy';
    if (E.dotsGL) { E.dotsGL.clear(); E.dotsGL.lost = m === 'cpudots'; }
    E.markDirty();
    if (m === 'idle') S.pause(); else S.play();
  }, example, mode);
  await sleep(3000);
  const p0 = await procs(), m0 = await metrics(), s0 = await ev(() => ({ fr: window.__fr, st: { ...window.__bsEditor.drawStats }, p: performance.now() }));
  await sleep(SECS * 1000);
  const p1 = await procs(), m1 = await metrics(), s1 = await ev(() => ({ fr: window.__fr, st: { ...window.__bsEditor.drawStats }, p: performance.now() }));
  const dt = (s1.p - s0.p) / 1000, cpu = {};
  if (p0 && p1) for (const k of ['renderer', 'GPU']) cpu[k] = +(((p1[k] || 0) - (p0[k] || 0)) / dt * 100).toFixed(1);
  const r = {
    example, mode, displayFps: +((s1.fr - s0.fr) / dt).toFixed(1),
    drawsPerS: { full: +((s1.st.full - s0.st.full) / dt).toFixed(1), dots: +((s1.st.dots - s0.st.dots) / dt).toFixed(1), wires: +((s1.st.wires - s0.st.wires) / dt).toFixed(1) },
    mainThreadPct: +((m1.TaskDuration - m0.TaskDuration) / dt * 100).toFixed(1), scriptMsPerS: +((m1.ScriptDuration - m0.ScriptDuration) / dt * 1000).toFixed(0),
    cpuPctOfCore: cpu,
  };
  console.log(JSON.stringify(r));
  return r;
}

const rows = [];
for (const ex of EXAMPLES) {
  console.log('--- ' + ex);
  rows.push(await measure(ex, 'idle'));
  for (const mode of ['legacy', 'new', 'new', 'legacy', 'cpudots']) rows.push(await measure(ex, mode));
}
// summary: median per example and mode
const med = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
console.log('\nexample | mode | renderer % | GPU % | main % | full/s | dots/s | wires/s');
for (const ex of EXAMPLES) for (const mode of ['idle', 'legacy', 'new', 'cpudots']) {
  const rs = rows.filter(r => r.example === ex && r.mode === mode);
  if (!rs.length) continue;
  console.log([ex.split('/').pop(), mode, med(rs.map(r => r.cpuPctOfCore.renderer ?? NaN)), med(rs.map(r => r.cpuPctOfCore.GPU ?? NaN)), med(rs.map(r => r.mainThreadPct)), med(rs.map(r => r.drawsPerS.full)), med(rs.map(r => r.drawsPerS.dots)), med(rs.map(r => r.drawsPerS.wires))].join(' | '));
}
for (const ex of EXAMPLES) {
  const rs = m => rows.filter(r => r.example === ex && r.mode === m);
  const L = med(rs('legacy').map(r => r.drawsPerS.full)), N = med(rs('new').map(r => r.drawsPerS.full + r.drawsPerS.dots + r.drawsPerS.wires));
  check(N < L, ex.split('/').pop() + ': fewer draw passes per second than the pre-0.5.0 drawing', `${N} vs ${L}`);
  check(med(rs('idle').map(r => r.drawsPerS.full)) === 0, ex.split('/').pop() + ': nothing is redrawn while paused');
}

// the same picture: GPU dots against Canvas2D dots, one paused frame
const ex0 = EXAMPLES[1] ?? EXAMPLES[0];
await ev(async ex => { const S = window.__bsState.S; S.pause(); await window.__bs.openExamplePath(ex); S.play(); }, ex0);
await sleep(3000);
const cmp = await ev(async () => {
  const S = window.__bsState.S, E = window.__bsEditor;
  S.pause(); await new Promise(r => setTimeout(r, 600));
  const f = S.frame.peek(), w = window.__bsState.C.doc.peek().wires; let best = 0, bi = 0;
  w.forEach((q, i) => { const L = Math.hypot(q[2] - q[0], q[3] - q[1]); if (Math.abs(f.wireI[i]) > 1e-9 && L > best) { best = L; bi = i; } });
  const q = w[bi]; E.setView(3, (q[0] + q[2]) / 2, (q[1] + q[3]) / 2); E.viewChanged(); E.markDirty();
  await new Promise(r => setTimeout(r, 600));
  const grab = () => { const v = E.viewCanvas(), x = v.getContext('2d').getImageData(0, 0, v.width, v.height); return { url: v.toDataURL('image/png'), d: x.data }; };
  const A = grab(); E.dotsGL.clear(); E.dotsGL.lost = true; E.markDirty(); await new Promise(r => setTimeout(r, 400));
  const B = grab(); E.dotsGL.lost = false; E.markDirty();
  let n = 0, big = 0, max = 0;
  for (let i = 0; i < A.d.length; i += 4) { const d = Math.max(Math.abs(A.d[i] - B.d[i]), Math.abs(A.d[i + 1] - B.d[i + 1]), Math.abs(A.d[i + 2] - B.d[i + 2])); if (d) n++; if (d > 64) big++; if (d > max) max = d; }
  return { A: A.url, B: B.url, n, big, max, px: A.d.length / 4 };
});
fs.writeFileSync(path.join(shots, 'live-draw-gpu-dots.png'), Buffer.from(cmp.A.split(',')[1], 'base64'));
fs.writeFileSync(path.join(shots, 'live-draw-canvas-dots.png'), Buffer.from(cmp.B.split(',')[1], 'base64'));
check(cmp.big / cmp.px < 0.001, 'GPU dots and Canvas2D dots are the same picture (edges only)', `${cmp.n} px differ, ${cmp.big} by more than 64, max ${cmp.max}; PNGs in ${shots}`);
await ev(() => window.__bsState.S.play());
check(!log.errors.length, 'no page errors', log.errors.slice(0, 3).join(' | '));
console.log(fails ? `FAILED: ${fails}` : 'ALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);
