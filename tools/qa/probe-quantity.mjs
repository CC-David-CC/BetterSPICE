// One probe, voltage / current / both, through the real UI: place a probe on a resistor pin, switch the quantity in the
// Inspector, read the tag on the canvas, count the scope traces, save and reload. Also loads and saves every example and
// checks that its probes come back unchanged.
// Usage: node tools/qa/probe-quantity.mjs --dist <ui/dist> [--shots <folder>] [--skip-examples]
import fs from 'node:fs';
import path from 'node:path';
import { launch, serveDir, opt, has, sleep, root } from './lib.mjs';

const dist = opt('--dist', 'ui/dist'), shots = opt('--shots', 'D:/BetterSPICE-temp/agents/scope');
const srv = await serveDir(path.resolve(dist));
const L = await launch({ width: 1600, height: 1000 });
const { page } = L;
const fails = [];
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) fails.push(msg); };
const doc = {
  bsc: 1, name: 'Probe quantity', sim: { dt: 2e-6, speed: 0.004, vRange: 2 },
  parts: [
    { id: 'V1', type: 'vsin', pins: [[8, 16], [8, 20]], p: { amp: 1, freq: 1000 } },
    { id: 'R1', type: 'res', pins: [[12, 16], [12, 20]], p: { r: 1000 } },
    { id: 'R2', type: 'res', pins: [[16, 16], [16, 20]], p: { r: 2000 } },
    { id: 'GND1', type: 'gnd', pins: [[8, 20]] },
  ],
  wires: [[8, 16, 12, 16], [12, 16, 16, 16], [8, 20, 12, 20], [12, 20, 16, 20]], labels: [], probes: [],
};
await L.boot('', srv.url);
await page.waitForFunction(() => window.__bsState.S.engineName.peek() === 'wasm', { timeout: 20000 }).catch(() => {});
await page.evaluate(() => document.documentElement.style.setProperty('--dock-h', '420px'));
await page.evaluate(async json => { const { C, S } = window.__bsState; C.openDoc(json, 'x.bsc'); await new Promise(r => setTimeout(r, 600)); S.reset?.(); S.play?.(); }, JSON.stringify(doc));
// a probe on the R1 pin (the real probe tool places this same op)
await page.evaluate(() => window.__bsState.C.applyOps({ op: 'probe', probe: { label: 'OUT', kind: 'v', at: [12, 16], value: true } }));
await sleep(1200);
await page.evaluate(() => window.__bsState.C.select(['p:OUT']));
await sleep(500);
const probes = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__bsState.C.doc.peek().probes)));
const tag = () => page.evaluate(() => (window.__bsEditor.tagTexts.get('OUT') ?? '').replace(/[\u2060\u00a0\s]+/g, ' ').trim());
const legend = () => page.evaluate(() => [...document.querySelectorAll('.sp-legend .chip, .sp-legend [class*=chip], .sp-legend > *')].map(e => e.textContent.replace(/[\u2060\u00a0\s]+/g, ' ').trim()).filter(Boolean));
const seg = (group, label) => page.evaluate((g, l) => [...document.querySelectorAll(`[aria-label="${g}"] button`)].find(b => b.textContent === l).click(), group, label);
await page.evaluate(() => window.__bs.run('view.scope'));
await sleep(800);

let t = await tag();
console.log('voltage only, tag:', t);
check(/^-?[\d.]+( m| µ)?V$|^-?[\d.]+.?V$/.test(t) || /V$/.test(t) && !/A/.test(t), 'voltage: the tag reads one value in volts: ' + t);
check((await probes()).length === 1, 'one probe');
await page.screenshot({ path: path.join(shots, 'probe-voltage.png') });

await seg('Probe measures', 'Current'); await sleep(900);
let p = await probes();
const cur = (await probes())[0].label;
t = await page.evaluate(l => (window.__bsEditor.tagTexts.get(l) ?? '').replace(/[⁠ \s]+/g, ' ').trim(), cur);
console.log('current only:', JSON.stringify(p.map(x => [x.label, x.kind, x.part, x.pair])), t);
check(p.length === 1 && p[0].kind === 'i' && p[0].part === 'R1', 'current: one probe of R1');
check(/A$/.test(t) && !/V/.test(t), 'current: the tag reads one value in amps: ' + t);
check(p[0].value === true, 'the tag choice moved to the new probe');
await page.evaluate(() => window.__bsState.C.select([`p:${window.__bsState.C.doc.peek().probes[0].label}`]));
await sleep(300);

await seg('Probe measures', 'Both'); await sleep(1000);
p = await probes();
console.log('both:', JSON.stringify(p.map(x => [x.label, x.kind, x.part, x.pair])));
check(p.length === 2 && p.map(x => x.kind).sort().join() === 'i,v' && p[0].pair && p[0].pair === p[1].pair, 'both: a voltage and a current probe share a pair');
const primary = p[0].label;
t = await page.evaluate(l => (window.__bsEditor.tagTexts.get(l) ?? '').replace(/[\u2060\u00a0\s]+/g, ' ').trim(), primary);
console.log('both, tag:', t);
check(/V/.test(t) && /A/.test(t), 'both: the tag reads a voltage and a current: ' + t);
const names = await page.evaluate(() => window.__bsState.S.traces.peek().probes.map(q => q.label));
const series = await page.evaluate(() => window.__bs.adapters.scope.peek().series.map(s => [s.name, s.unit]));
console.log('scope series:', JSON.stringify(series));
check(series.length === 2 && series.some(s => s[1] === 'V') && series.some(s => s[1] === 'A'), 'both: two traces on the scope, volts and amps');
await page.screenshot({ path: path.join(shots, 'probe-both.png') });

// tag: current only, then voltage only
await page.evaluate(l => window.__bsState.C.select(['p:' + l]), primary); await sleep(300);
await seg('Probe tag shows', 'I'); await sleep(700);
t = await page.evaluate(l => (window.__bsEditor.tagTexts.get(l) ?? '').replace(/[\u2060\u00a0\s]+/g, ' ').trim(), primary);
check(/A$/.test(t) && !/V/.test(t), 'tag: current only: ' + t);
await seg('Probe tag shows', 'V'); await sleep(700);
t = await page.evaluate(l => (window.__bsEditor.tagTexts.get(l) ?? '').replace(/[\u2060\u00a0\s]+/g, ' ').trim(), primary);
check(/V$/.test(t) && !/A/.test(t), 'tag: voltage only: ' + t);
await seg('Probe tag shows', 'V + I'); await sleep(500);

// scope: voltage only, current only, both
await seg('Probe on the scope', 'V'); await sleep(900);
let s2 = await page.evaluate(() => window.__bs.adapters.scope.peek().series.map(s => s.unit));
check(s2.length === 1 && s2[0] === 'V', 'scope: voltage only draws one trace');
await seg('Probe on the scope', 'I'); await sleep(900);
s2 = await page.evaluate(() => window.__bs.adapters.scope.peek().series.map(s => s.unit));
check(s2.length === 1 && s2[0] === 'A', 'scope: current only draws one trace');
await seg('Probe on the scope', 'V + I'); await sleep(900);
s2 = await page.evaluate(() => window.__bs.adapters.scope.peek().series.map(s => s.unit));
check(s2.length === 2, 'scope: both draws two traces');
await page.screenshot({ path: path.join(shots, 'probe-scope-both.png') });

// save, reload
const text = await page.evaluate(() => window.__bsState.C.serialize());
const saved = JSON.parse(text).probes;
check(saved.length === 2 && saved.every(x => x.kind === 'v' || x.kind === 'i') && saved[0].pair === saved[1].pair, 'saved file: two probes with kind v and i and a shared pair (an older build reads both)');
await page.evaluate(async txt => { const { C } = window.__bsState; C.openDoc(txt, 'again.bsc'); await new Promise(r => setTimeout(r, 800)); }, text);
await sleep(1000);
const after = await probes();
check(JSON.stringify(after) === JSON.stringify(saved), 'reloaded: the probes are the same as saved');
t = await page.evaluate(l => (window.__bsEditor.tagTexts.get(l) ?? '').replace(/[\u2060\u00a0\s]+/g, ' ').trim(), primary);
check(/V/.test(t) && /A/.test(t), 'reloaded: the tag still reads both: ' + t);

// the op API: quantity vi from a pin, and the reason where there is no single path
const r = await page.evaluate(() => { const C = window.__bsState.C; C.applyOps({ op: 'probe', probe: { label: 'R2 both', at: [16, 16], quantity: 'vi' } }); return JSON.parse(JSON.stringify(C.doc.peek().probes.slice(-2))); });
check(r.length === 2 && r[0].kind === 'v' && r[1].kind === 'i' && r[1].part === 'R2' && r[0].pair === r[1].pair, 'probe op with quantity vi makes the pair');
// a net with three pins: only voltage, with a reason
await page.evaluate(() => { const C = window.__bsState.C; C.applyOps({ op: 'probe', probe: { label: 'JUNC', kind: 'v', at: [10, 16] } }); C.select(['p:JUNC']); });
await sleep(500);
// the probe's Name field has a note of its own, so look for the reason among the Inspector's notes, not by position
const notes = await page.evaluate(() => [...document.querySelectorAll('.insp .insp-note')].map(e => e.textContent));
console.log('junction notes:', JSON.stringify(notes));
check(notes.some(n => /3 part pins/.test(n)), 'a wire with three pins on it offers voltage only, with the reason');
await seg('Probe measures', 'Both'); await sleep(600);
check(await page.evaluate(() => window.__bsState.C.doc.peek().probes.filter(p => p.label.startsWith('JUNC')).length) === 1, 'choosing Both there changes nothing and says why');
await page.screenshot({ path: path.join(shots, 'probe-junction.png') });

// every example loads and saves with its probes unchanged
if (!has('--skip-examples')) {
  const files = [];
  const ex = path.join(root, 'examples');
  for (const d of fs.readdirSync(ex)) { const dp = path.join(ex, d); if (fs.statSync(dp).isDirectory()) for (const f of fs.readdirSync(dp)) if (f.endsWith('.bsc')) files.push(path.join(dp, f)); }
  let bad = [], n = 0;
  for (let i = 0; i < files.length; i += 40) {
    const batch = files.slice(i, i + 40).map(f => [f, fs.readFileSync(f, 'utf8')]);
    const res = await page.evaluate(async items => {
      const { C } = window.__bsState; const out = [];
      for (const [f, txt] of items) {
        const raw = JSON.parse(txt).probes ?? [];
        C.openDoc(txt, 'x.bsc');
        const back = JSON.parse(C.serialize()).probes ?? [];
        const same = JSON.stringify(back) === JSON.stringify(raw) || raw.every((p, k) => !p.kind || JSON.stringify(p) === JSON.stringify(back[k]));
        out.push([f, same, raw.length]);
      }
      return out;
    }, batch);
    for (const [f, same, k] of res) { n++; if (!same) bad.push(path.basename(f)); void k; }
  }
  check(n >= 640 && bad.length === 0, `${n} examples load and save with their probes unchanged ${bad.slice(0, 5).join(', ')}`);
}
const errs = L.takeErrors().filter(e => !/404/.test(e));
check(errs.length === 0, 'no page errors ' + errs.slice(0, 3).join(' | '));
await L.browser.close(); srv.close();
console.log(fails.length ? `${fails.length} FAILED` : 'ALL PASSED');
process.exit(fails.length ? 1 : 0);
