// BRK-03 (third cause): pasting a long text (for example the whole page, Ctrl+A / Ctrl+C / Ctrl+V) into the library search made
// the "No model matches" suggestion try every shorter prefix of it, about 1500 searches of the 170 k models: the window
// stopped answering for 27 s (the stress test's "FROZEN"). Run: node tools/qa/library-long-query.mjs --url http://localhost:4390/
// Fails (exit 1) when setting a 1500-character query takes more than 2 s to show its result.
import { launch, sleep } from './lib.mjs';
const B = await launch(); await B.boot();
await B.ev(async () => { await window.__bsLib.ensureAll(); });
await sleep(2000);
const text = 'No model matches 1 12 3 4 X My parts 38 in the part library Passives 12 groups Sources 8 groups All Voltage sources AC '.repeat(14);
const r = await Promise.race([B.ev(t => {
  const L = window.__bsLib; L.chips.value = ['HSPICE', 'Verified only']; const t0 = performance.now(); L.query.value = t;
  return new Promise(res => requestAnimationFrame(() => setTimeout(() => res({ ms: performance.now() - t0, empty: !!document.querySelector('.tree-v') }), 0)));
}, text), sleep(60000).then(() => 'FROZEN')]);
const ok = r !== 'FROZEN' && r.ms < 2000;
console.log(ok ? `PASS a ${text.length}-character query shown in ${Math.round(r.ms)} ms` : `FAIL a ${text.length}-character library query took ${r === 'FROZEN' ? 'over 60 s' : Math.round(r.ms) + ' ms'}`);
await B.browser.close(); process.exit(ok ? 0 : 1);
