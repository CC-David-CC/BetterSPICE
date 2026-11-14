// A capacitor that gets an ESR or an ESL while the live view runs (the part rebuilds with new internal nodes) keeps the
// voltage it holds (HB, 0.7.0): before, the new node started at 0 V and the plate was emptied, the node dropped from 4.6 V to
// 0.03 V in one step. Each case charges an RC (1 ms) for 2.5 ms, edits one key, steps once and compares the node with the
// step before. Needs a WASM pkg built with the fix.
//   node tools/qa/live-edit-rebuild-keep.mjs --url http://localhost:5601/
import { launch, opt } from './lib.mjs';
const { browser, boot, ev, takeErrors } = await launch({ width: 1200, height: 800 });
await boot('', opt('--url', 'http://localhost:5390/'));
const mk = p => ({ bsc: 1, name: 'k', sim: { start: 'rest', dt: 1e-6 }, parts: [
  { id: 'V1', type: 'vdc', pins: [[10, 10], [10, 14]], p: { v: 5 } },
  { id: 'R1', type: 'res', pins: [[10, 10], [16, 10]], p: { r: 1000 } },
  { id: 'X1', type: 'cap', pins: [[16, 10], [16, 14]], p },
  { id: 'G1', type: 'gnd', pins: [[10, 14]] }], wires: [[16, 14, 10, 14]], labels: [], probes: [{ label: 'V x', kind: 'v', at: [16, 10] }] });
const cases = [
  ['esr 0 -> 0.1', { c: 1e-6 }, 'esr', 0.1], ['esr 0 -> 5', { c: 1e-6 }, 'esr', 5], ['esl 0 -> 1u', { c: 1e-6 }, 'esl', 1e-6],
  ['esl on, esr 0 -> 0.1', { c: 1e-6, esl: 1e-7 }, 'esr', 0.1], ['ic cap, esr 0 -> 0.1', { c: 1e-6, ic: 0 }, 'esr', 0.1],
  ['esr 0.1 -> 0', { c: 1e-6, esr: 0.1 }, 'esr', 0], ['rleak 0 -> 1e6', { c: 1e-6 }, 'rleak', 1e6],
];
let fails = 0;
for (const [name, p, key, val] of cases) {
  const r = await ev(async (doc, key, val) => {
    const { C, S } = window.__bsState; S.pause();
    window.__bs.openDocJson(doc, 'k'); S.pause(); await new Promise(r => setTimeout(r, 250));
    await S.step(2500);
    const v1 = S.pointV([16, 10]); await S.step(1); const v2 = S.pointV([16, 10]);
    C.applyOps({ op: 'set', id: 'X1', key, value: val }, 'user', { history: false });
    await S.step(1); const v3 = S.pointV([16, 10]);
    return { v2, v3, nat: Math.abs(v2 - v1) };
  }, mk(p), key, val);
  const ok = Math.abs(r.v3 - r.v2) < 0.05;
  if (!ok) fails++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name.padEnd(24), `V ${r.v2.toFixed(4)} -> ${r.v3.toFixed(4)}`);
}
console.log('page errors', takeErrors().slice(0, 2));
await browser.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
