// Soak of the desktop app's NATIVE live engine (src-tauri/src/live_native.rs, bs_live) in the real exe: the live view runs
// for a long time on the app's own thread (bs.liveNative = on), circuit after circuit, and every SAMPLE_S seconds it checks
// that the simulated time keeps moving, the engine is still the native one, the live worker saw no transport errors, the
// page logged no errors, and the app process's memory and handles stay bounded (no growth past warm-up).
//   python tools/qa/real-exe.py --exe <harness> --scratch <S> --identifier <id> --port <p> --timeout 2700 --env BSPICE_PORT=1 \
//     -- node tools/qa/live-native-soak-exe.mjs --exe-name cg-app --minutes 30 [examples/a.bsc ...]
// target/qa/live-native-soak.json holds every sample.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { connect, sleep } from './real-exe-lib.mjs';
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const MIN = +opt('--minutes', '30'), EXE = opt('--exe-name', 'cg-app'), EXE_PATH = opt('--exe-path', ''), SAMPLE_S = +opt('--sample', '20');
const files = argv.filter((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
const CIRCUITS = files.length ? files : ['discrete-switching-regulators/full-bridge-voltage-mode-regulator.bsc', 'displays/led-bar-graph-level-meter.bsc', 'hobby-circuits/led-chaser-555-cd4017.bsc', 'switching-converters/buck-12v-to-5v.bsc', 'digital-control/mcu-blink.bsc'];
const { browser, page, ev } = await connect();
const base = page.url().split('?')[0];
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !/404|favicon/.test(m.text())) errors.push('console: ' + m.text().slice(0, 200)); });
await page.goto(base + '?e2e=1', { waitUntil: 'load' });
await page.evaluate(() => { localStorage.setItem('bs.liveNative', 'on'); });
await page.goto(base + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState, { timeout: 60000 });
await sleep(2000);

const WIN_PATH = EXE_PATH.split('/').join('\\');
const proc = () => {
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command', `$p = Get-Process -Name '${EXE}' -ErrorAction SilentlyContinue | Where-Object { -not '${WIN_PATH}' -or $_.Path -eq '${WIN_PATH}' } | Sort-Object WorkingSet64 -Descending | Select-Object -First 1; if ($p) { '{0} {1} {2} {3}' -f $p.WorkingSet64, $p.PrivateMemorySize64, $p.HandleCount, $p.TotalProcessorTime.TotalSeconds }`], { encoding: 'utf8', timeout: 20000 }).trim();
    const [ws, priv, h, cpu] = out.split(/\s+/).map(Number);
    return { wsMB: +(ws / 2 ** 20).toFixed(1), privMB: +(priv / 2 ** 20).toFixed(1), handles: h, cpuS: +cpu.toFixed(1) };
  } catch { return null; }
};
const ioErrors = async () => {
  for (const w of page.workers()) {
    try { const s = await w.evaluate(() => (self.__bsNativeStats ? { io: self.__bsNativeStats.ioErrors ?? 0, calls: self.__bsNativeStats.calls ?? 0 } : null)); if (s) return s; } catch { /* another worker */ }
  }
  return null;
};

const per = MIN * 60 / CIRCUITS.length;
const samples = [], verdicts = [];
let fails = 0;
const t0wall = Date.now();
for (const file of CIRCUITS) {
  await ev(f => window.__bs.openExamplePath(f), file);
  await sleep(2500);
  await ev(() => { const S = window.__bsState.S; S.play(); });
  await sleep(3000);
  const rows = [];
  const end = Date.now() + per * 1000;
  while (Date.now() < end) {
    await sleep(SAMPLE_S * 1000);
    const st = await page.evaluate(() => ({ t: window.__bsState.S.time.peek(), native: window.__bsState.S.engineNative?.peek?.() ?? null, running: window.__bsState.S.running?.peek?.() ?? null }));
    const row = { file, wallS: Math.round((Date.now() - t0wall) / 1000), ...st, ...(proc() ?? {}), stats: await ioErrors(), errors: errors.length };
    rows.push(row); samples.push(row);
    console.log(`${file.split('/').pop()}\twall=${row.wallS}s\tt=${row.t?.toPrecision?.(5)}\tnative=${row.native}\tws=${row.wsMB}MB\tpriv=${row.privMB}MB\th=${row.handles}\tcpu=${row.cpuS}s\tio=${row.stats?.io ?? '-'}\terr=${row.errors}`);
  }
  await ev(() => window.__bsState.S.pause());
  // checks for this circuit: time moved between every pair of samples, native all along, memory after warm-up bounded
  const moved = rows.every((r, i) => i === 0 || r.t > rows[i - 1].t);
  const native = rows.every(r => r.native === true);
  const warm = rows.slice(Math.min(2, rows.length - 1));
  const growMB = warm.length > 1 ? warm.at(-1).privMB - Math.min(...warm.map(r => r.privMB)) : 0;
  const growH = warm.length > 1 ? warm.at(-1).handles - Math.min(...warm.map(r => r.handles)) : 0;
  const io = rows.at(-1)?.stats?.io ?? 0;
  const ok = moved && native && growMB < 60 && growH < 200 && io === 0;
  if (!ok) fails++;
  const v = { file, samples: rows.length, moved, native, growMBAfterWarmup: +growMB.toFixed(1), growHandles: growH, ioErrors: io, ok };
  verdicts.push(v);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${file}: ${JSON.stringify(v)}`);
}
if (errors.length) { fails++; console.log('FAIL page errors:\n  ' + errors.slice(0, 10).join('\n  ')); }
const all = samples.filter(s => s.privMB);
console.log(`memory over the whole soak: private ${Math.min(...all.map(s => s.privMB))} .. ${Math.max(...all.map(s => s.privMB))} MB, handles ${Math.min(...all.map(s => s.handles))} .. ${Math.max(...all.map(s => s.handles))}`);
mkdirSync('target/qa', { recursive: true });
writeFileSync('target/qa/live-native-soak.json', JSON.stringify({ minutes: MIN, verdicts, samples, errors }, null, 1));
await page.evaluate(() => localStorage.removeItem('bs.liveNative'));
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await browser.disconnect?.();
process.exit(fails ? 1 : 0);
