// BRK-03: the Console (and Activity) list follows its newest line (VirtualList stickToEnd). With lines that wrap to
// different heights the follow never settled: a loop of layout effects froze the whole page (no events, 100 % of a core,
// memory climbing to 1 GB), 6 console lines were enough. Run: node tools/qa/virtuallist-follow.mjs --url http://localhost:4390/
// Fails (exit 1, "FROZEN") until ui/src/panels/library/VirtualList.tsx bounds its follow loop.
import { launch, sleep } from './lib.mjs';
const B = await launch(); await B.boot();
await B.ev(() => { const b = [...document.querySelectorAll('button,[role=tab]')].find(b => /^Console/.test(b.textContent.trim())); b?.click(); });
await sleep(600);
let frozen = false, worst = 0;
for (let round = 0; round < 40 && !frozen; round++) {
  const r = await Promise.race([B.ev(n => {
    const t0 = performance.now(), L = window.__bsState.consoleLog; let id = L.peek().length + 1; const add = [];
    for (let i = 0; i < n; i++) { const k = (Math.random() * 5) | 0; add.push({ id: id++, time: Date.now(), part: 'U1', level: 'log', text: k === 0 ? 'short' : 'a longer console line that goes on ' + 'and on '.repeat(k * 6) }); }
    L.value = [...L.peek(), ...add];
    const l = document.querySelector('.console');
    return new Promise(res => requestAnimationFrame(() => res({ ms: performance.now() - t0, atEnd: !l || l.scrollHeight - l.scrollTop - l.clientHeight < 30 })));
  }, 1 + round % 5), sleep(10000).then(() => 'FROZEN')]);
  if (r === 'FROZEN') frozen = true; else worst = Math.max(worst, r.ms);
  await sleep(40);
}
console.log(frozen ? 'FAIL page FROZEN while the console followed wrapped lines' : `PASS 40 rounds of mixed-height lines, slowest update ${Math.round(worst)} ms`);
await B.browser.close(); process.exit(frozen ? 1 : 0);
