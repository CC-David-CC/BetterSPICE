// BRK-10: a 5,000-character net label ran unbroken across the scope's "Suggested for this circuit" row.
// Run: node tools/qa/probe-suggest-longname.mjs --url http://localhost:4390/   (UI served, see lib.mjs)
import { launch, sleep, opt } from './lib.mjs';
const B = await launch(); let bad = 0;
const check = (ok, m) => { console.log((ok ? 'PASS ' : 'FAIL ') + m); if (!ok) bad++; };
await B.boot();
await B.ev(() => {
  const { C, S } = window.__bsState; S.pause();
  C.openDoc({ bsc: 1, name: 'long', sim: { dt: 1e-6, speed: 1e-3, vRange: 10 }, probes: [], labels: [], wires: [], parts: [] });
  const add = (id, type, at, p) => C.applyOps([{ op: 'add', part: { id, type, at, ...(p ? { p } : {}) } }]);
  add('V1', 'vdc', [8, 12], { v: 5 }); add('R1', 'res', [14, 10], { r: 1000 }); add('G1', 'gnd', [8, 18]); add('G2', 'gnd', [20, 18]);
  for (const w of [[8, 10, 12, 10], [8, 14, 8, 18], [16, 10, 20, 10], [20, 10, 20, 18]]) C.applyOps([{ op: 'wire', a: [w[0], w[1]], b: [w[2], w[3]] }]);
  C.applyOps([{ op: 'label', name: 'N'.repeat(300), at: [10, 10] }]);
  // reopen the finished circuit, as a file would arrive: the suggestions read it fresh
  C.openDoc(JSON.parse(C.serialize()), 'long.bsc');
});
await sleep(1500);
const r = await B.ev(() => { const c = [...document.querySelectorAll('.psg-chip')].map(e => ({ w: e.getBoundingClientRect().width, title: e.title.length, text: e.textContent.length })); return { c, pane: document.querySelector('.psg')?.getBoundingClientRect().width }; });
console.log(await B.ev(() => { const d = window.__bsState.C.doc.peek(); return JSON.stringify({ labels: d.labels.map(l => l.name.length + '@' + l.at), pins: d.parts.map(p => p.id + ':' + JSON.stringify(p.pins)), wires: d.wires }); }), JSON.stringify(r).slice(0, 300), await B.ev(() => document.querySelector('.psg')?.textContent.slice(0, 120)));
check(r.c.length > 0, 'suggestion chips are shown');
check(r.c.every(x => x.w <= r.pane + 1 && x.w < 400), 'every chip fits its row (widest ' + Math.max(...r.c.map(x => x.w)) + ' px)');
await B.shot('probe-suggest-longname');
await B.browser.close(); process.exit(bad ? 1 : 0);
