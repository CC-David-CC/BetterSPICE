// P10 and P12: app start and file open on the real exe (run through tools/qa/real-exe.py, see tools/test/perf.py).
//   BS_T0 is the epoch ms real-exe.py set when it launched the process; BS_CDP the debug port URL.
// Prints:  app-start: port <ms> ms, ui ready <ms> ms, first example <ms> ms
//          open examples: median <ms> ms, max <ms> ms
import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep, root } from './real-exe-lib.mjs';
const t0 = Number(process.env.BS_T0 || Date.now());
const { page, browser } = await connect();
const tPort = Date.now() - t0;
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 });
const tUi = Date.now() - t0;
const files = [];
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.bsc')) files.push(p); } };
walk(path.join(root, 'examples'));
files.sort();
const pick = Array.from({ length: 10 }, (_, i) => files[Math.floor(i * files.length / 10)]);
const times = [];
for (const f of pick) {
  const json = fs.readFileSync(f, 'utf8');
  const ms = await page.evaluate(async json => {
    const { C } = window.__bsState;
    const a = performance.now();
    C.openDoc(json, 'x.bsc');
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return performance.now() - a;
  }, json);
  times.push(ms);
}
const first = Math.round(times[0]);
times.sort((a, b) => a - b);
console.log(`app-start: port ${tPort} ms, ui ready ${tUi} ms, first example ${first} ms`);
console.log(`open examples: median ${Math.round(times[Math.floor(times.length / 2)])} ms, max ${Math.round(times[times.length - 1])} ms`);
await browser.disconnect();
process.exit(0);
