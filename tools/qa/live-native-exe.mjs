// The native live engine (0.5.0 item 4) in the real desktop exe: for each circuit, the live view on WASM and on the
// native engine (localStorage bs.liveNative = off / on): the frames after the same paused steps must be the same bits,
// and the native engine must cover more simulated time per real second on the heavy boards. Also reports what 'auto'
// picks (boards of 100+ parts go native) and the console errors.
//   python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> --examples <examples dir> -- node tools/qa/live-native-exe.mjs <a.bsc> [b.bsc ...]
// Prints one line per circuit and mode, then SAME / DIFFERENT per circuit; target/qa/live-native.json holds it all.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { connect, sleep } from './real-exe-lib.mjs';
mkdirSync('target/qa', { recursive: true });
const files = process.argv.slice(2);
if (!files.length) { console.log('usage: ... live-native-exe.mjs <circuit.bsc> ...'); process.exit(2); }
const SPEED = Number(process.env.BSPICE_SPEED || 0), STEPS = Number(process.env.BSPICE_STEPS || 20), RUN_S = Number(process.env.BSPICE_RUN_S || 6);
const { browser, page, ev } = await connect();
const errs = [];
page.on('console', m => { if (m.type() === 'error' || /native/i.test(m.text())) errs.push(m.text().slice(0, 200)); });
page.on('pageerror', e => errs.push('pageerror ' + e.message.slice(0, 200)));
const base = page.url().split('?')[0];

async function boot(mode) {
  await page.goto(base + '?e2e=1', { waitUntil: 'load' });
  await page.evaluate(m => { if (m) localStorage.setItem('bs.liveNative', m); else localStorage.removeItem('bs.liveNative'); }, mode);
  await page.goto(base + '?e2e=1', { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__bs && !!window.__bsState, { timeout: 60000 });
  await sleep(1500);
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
for (const mode of ['off', 'on', '']) {
  await boot(mode);
  for (const file of files) {
    const json = JSON.parse(readFileSync(file, 'utf8'));
    await ev(j => { const S = window.__bsState.S; S.pause(); S.setLiveQuality('exact'); window.__bs.openDocJson(j, 'native-check'); }, json);
    await sleep(2500);
    const r = { file, mode: mode || 'auto', native: await page.evaluate(() => window.__bsState.S.engineNative?.peek?.() ?? null), steps: [], simPerWallS: null };
    // the same paused steps on both engines: the frames must be the same bits
    for (let k = 0; k < STEPS; k++) { await ev(() => window.__bsState.S.step(50)); r.steps.push(await hashFrame()); }
    // then running: simulated seconds per real second at the circuit's own timebase (or BSPICE_SPEED)
    if (mode !== '') {
      await ev(s => { const S = window.__bsState.S; if (s > 0) S.setSpeed(s); S.play(); }, SPEED);
      await sleep(1500);
      const t0 = await page.evaluate(() => window.__bsState.S.time.peek());
      await sleep(RUN_S * 1000);
      const t1 = await page.evaluate(() => window.__bsState.S.time.peek());
      r.simPerWallS = (t1 - t0) / RUN_S;
      r.usPerStep = await page.evaluate(() => window.__bsState.S.usPerStep?.peek?.() ?? null);
      await ev(() => window.__bsState.S.pause());
    }
    console.log(`${file.split(/[\\/]/).pop()}\t${r.mode}\tnative=${r.native}\tsim/s=${r.simPerWallS}\tus/step=${r.usPerStep ?? ''}\tlast=${r.steps.at(-1)}`);
    out.push(r);
  }
}
for (const file of files) {
  const [w, n] = ['off', 'on'].map(m => out.find(r => r.file === file && r.mode === m));
  const same = w && n && w.steps.join() === n.steps.join();
  const gain = w && n && w.simPerWallS > 0 ? (n.simPerWallS / w.simPerWallS).toFixed(2) + 'x' : '?';
  console.log(`${same ? 'SAME' : 'DIFFERENT'}\t${file.split(/[\\/]/).pop()}\tnative speed ${gain}\tauto picks native: ${out.find(r => r.file === file && r.mode === 'auto')?.native}`);
}
console.log('console:', JSON.stringify(errs.slice(0, 12)));
writeFileSync('target/qa/live-native.json', JSON.stringify({ out, errs }, null, 1));
await page.evaluate(() => localStorage.removeItem('bs.liveNative'));
await browser.disconnect?.();
process.exit(0);
