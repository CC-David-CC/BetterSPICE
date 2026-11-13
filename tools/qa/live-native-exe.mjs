// The native live engine (0.5.0 item 4) in the real desktop exe. For each circuit and engine mode:
//   off    WASM                                   (localStorage bs.liveNative = off)
//   off2   WASM again: two runs of the same engine must hash the same, else SAME below means nothing
//   on     native, the step loop on the app's own thread, pulled once per frame (bs.liveNative = on)
//   slice  native, the page's loop with a whole slice per call (bs.liveNativeLoop = off: 0.5.0's path)
//   calls  native, one call per engine call       (bs.liveNativeLoop = off, bs.liveNativeSlice = off: the oldest path)
//   auto   what 'auto' picks (core.ts AUTO_NATIVE / NATIVE_PARTS)
// Identity: the circuit is opened, paused at once and restarted from t = 0 (paused), then stepped STEPS times by 50
// steps; every frame (t, node voltages, pin currents, as f64 bits) is hashed. The same start, the same steps: every mode
// must give the same hashes as off. Speed: then it runs RUN_S seconds at the circuit's own timebase (or BSPICE_SPEED):
// simulated seconds per real second, us per step (wall time of the engine calls / steps, round trips included), frames
// shown, and for the native modes the calls to the app per frame and per operation (ms per call, ms inside the engine,
// kB answered) read from the live worker.
//   python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> --examples <examples dir> -- node tools/qa/live-native-exe.mjs <a.bsc> [b.bsc ...]
// Prints one line per circuit and mode, then per circuit SAME / DIFFERENT and the speed ratios; target/qa/live-native.json holds it all.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { connect, sleep } from './real-exe-lib.mjs';
mkdirSync('target/qa', { recursive: true });
const files = process.argv.slice(2);
if (!files.length) { console.log('usage: ... live-native-exe.mjs <circuit.bsc> ...'); process.exit(2); }
const SPEED = Number(process.env.BSPICE_SPEED || 0), STEPS = Number(process.env.BSPICE_STEPS || 20), RUN_S = Number(process.env.BSPICE_RUN_S || 6);
const MODES = (process.env.BSPICE_MODES || 'off,off2,on,slice,auto').split(',');
const { browser, page, ev } = await connect();
const errs = [];
page.on('console', m => { if (m.type() === 'error' || /native/i.test(m.text())) errs.push(m.text().slice(0, 200)); });
page.on('pageerror', e => errs.push('pageerror ' + e.message.slice(0, 200)));
const base = page.url().split('?')[0];
// [bs.liveNative, bs.liveNativeSlice, bs.liveNativeLoop]
const STORE = { off: ['off', null, null], off2: ['off', null, null], on: ['on', null, null], slice: ['on', null, 'off'], calls: ['on', 'off', 'off'], auto: [null, null, null] };

async function boot(mode) {
  await page.goto(base + '?e2e=1', { waitUntil: 'load' });
  await page.evaluate(([n, s, l]) => {
    if (n) localStorage.setItem('bs.liveNative', n); else localStorage.removeItem('bs.liveNative');
    if (s) localStorage.setItem('bs.liveNativeSlice', s); else localStorage.removeItem('bs.liveNativeSlice');
    if (l) localStorage.setItem('bs.liveNativeLoop', l); else localStorage.removeItem('bs.liveNativeLoop');
  }, STORE[mode]);
  await page.goto(base + '?e2e=1', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bs && !!window.__bsState, { timeout: 60000 });
  await sleep(1500);
}

/** The native call statistics of the live worker (null when the worker has none). */
async function nativeStats() {
  for (const w of page.workers()) {
    try { const s = await w.evaluate(() => (self.__bsNativeStats ? JSON.parse(JSON.stringify(self.__bsNativeStats)) : null)); if (s) return s; } catch { /* another worker */ }
  }
  return null;
}
function statsDiff(a, b) {
  if (!a || !b) return null;
  const ops = {};
  for (const [k, v] of Object.entries(b.ops || {})) {
    const u = a.ops?.[k] || { n: 0, ms: 0, engMs: 0, kb: 0 };
    const n = v.n - u.n;
    if (n > 0) ops[k] = { n, msPerCall: +((v.ms - u.ms) / n).toFixed(3), engMsPerCall: +((v.engMs - u.engMs) / n).toFixed(3), kbPerCall: +((v.kb - u.kb) / n).toFixed(1) };
  }
  return { calls: b.calls - a.calls, rttMs: +(b.rttMs - a.rttMs).toFixed(1), steps: b.steps - a.steps, ops };
}

/** FNV-1a 32 over the frame's node voltages and pin currents (little-endian f64 bits). */
const hashFrame = () => page.evaluate(() => {
  const f = window.__bsState.S.frame.peek();
  if (!f) return 'none';
  let h = 2166136261;
  const eat = arr => { const b = new Uint8Array(Float64Array.from(arr).buffer); for (let i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 16777619) >>> 0; } };
  eat([f.t]); eat(f.nodeV);
  for (const p of f.pinI || []) eat(p || []);
  return h.toString(16);
});

const out = [];
for (const mode of MODES) {
  await boot(mode);
  for (const file of files) {
    const json = JSON.parse(readFileSync(file, 'utf8'));
    // open (a new circuit starts running), pause at once, then restart it from t = 0, paused: the same start state
    await ev(j => { const S = window.__bsState.S; S.setLiveQuality('exact'); window.__bs.openDocJson(j, 'native-check'); S.pause(); }, json);
    await sleep(2000);
    await ev(() => { const S = window.__bsState.S; S.pause(); S.reset(); });
    await sleep(2500);
    const r = { file, mode, native: await page.evaluate(() => window.__bsState.S.engineNative?.peek?.() ?? null), t0: await page.evaluate(() => window.__bsState.S.time.peek()), steps: [], times: [], simPerWallS: null };
    for (let k = 0; k < STEPS; k++) {
      await ev(() => window.__bsState.S.step(50));
      r.steps.push(await hashFrame());
      r.times.push(await page.evaluate(() => window.__bsState.S.time.peek()));
    }
    // then running: simulated seconds per real second at the circuit's own timebase (or BSPICE_SPEED)
    if (mode !== 'off2') {
      await ev(s => { const S = window.__bsState.S; if (s > 0) S.setSpeed(s); S.play(); }, SPEED);
      await sleep(1500);
      const t0 = await page.evaluate(() => window.__bsState.S.time.peek());
      const s0 = await nativeStats();
      const f0 = await page.evaluate(() => window.__bsState.S.frameCount?.peek?.() ?? null);
      const w0 = Date.now();
      await sleep(RUN_S * 1000);
      const t1 = await page.evaluate(() => window.__bsState.S.time.peek());
      const wall = (Date.now() - w0) / 1000;
      const s1 = await nativeStats();
      r.simPerWallS = (t1 - t0) / wall;
      r.usPerStep = await page.evaluate(() => window.__bsState.S.usPerStep?.peek?.() ?? null);
      r.fps = await page.evaluate(() => window.__bsState.S.fps?.peek?.() ?? null);
      r.speed = await page.evaluate(() => window.__bsState.S.speed?.peek?.() ?? null);
      r.native_calls = statsDiff(s0, s1);
      if (r.native_calls) r.native_calls.perSecond = +(r.native_calls.calls / wall).toFixed(1);
      await ev(() => window.__bsState.S.pause());
    }
    const nc = r.native_calls;
    console.log(`${file.split(/[\\/]/).pop()}\t${r.mode}\tnative=${r.native}\tt0=${r.t0}\tsim/s=${r.simPerWallS?.toPrecision(4) ?? ''}\tus/step=${r.usPerStep?.toFixed?.(1) ?? ''}\tfps=${r.fps ?? ''}\t${nc ? `calls/s=${nc.perSecond} ` + Object.entries(nc.ops).map(([k, v]) => `${k}:${v.n}x${v.msPerCall}ms(eng ${v.engMsPerCall},${v.kbPerCall}kB)`).join(' ') : ''}\tlast=${r.steps.at(-1)} t=${r.times.at(-1)}`);
    out.push(r);
  }
}
const ref = m => (file => out.find(r => r.file === file && r.mode === m));
for (const file of files) {
  const w = ref('off')(file);
  const line = [];
  for (const m of MODES.filter(x => x !== 'off')) {
    const x = ref(m)(file);
    if (!w || !x) continue;
    const same = w.steps.join() === x.steps.join() && w.t0 === x.t0;
    const gain = m !== 'off2' && w.usPerStep > 0 && x.usPerStep > 0 ? ` us/step ${(w.usPerStep / x.usPerStep).toFixed(2)}x sim/s ${(x.simPerWallS / w.simPerWallS).toFixed(2)}x` : '';
    line.push(`${m}: ${same ? 'SAME' : 'DIFFERENT'}${gain}${m === 'auto' ? ` (native ${x.native})` : ''}`);
  }
  console.log(`${file.split(/[\\/]/).pop()}\t${line.join('\t')}`);
}
console.log('console:', JSON.stringify(errs.slice(0, 12)));
writeFileSync('target/qa/live-native.json', JSON.stringify({ out, errs }, null, 1));
await page.evaluate(() => { for (const k of ['bs.liveNative', 'bs.liveNativeSlice', 'bs.liveNativeLoop']) localStorage.removeItem(k); });
await browser.disconnect?.();
process.exit(0);
