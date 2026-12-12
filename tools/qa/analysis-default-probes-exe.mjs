// A transient run started from the live view opens the Analysis plot with exactly the circuit's probes: the same
// signals, names and colours as the live scope, in probe order, nothing else; also with "All signals" on (the list
// beside the plot), and on an example with probes. A probe with its own name, a current probe, a stored colour each.
//   python tools/qa/real-exe.py --exe <betterspice.exe> --scratch <dir> --examples <examples dir> -- node tools/qa/analysis-default-probes-exe.mjs
// Screenshots go to $BS_SHOTS (default target/qa) as default-probes-*.png.
import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep } from './real-exe-lib.mjs';

const SHOTS = process.env.BS_SHOTS || 'target/qa';
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, what, extra = '') => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (extra ? '  ' + extra : '')); };
const { browser, page, ev, log } = await connect();
await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__bs && !!window.__bsState, { timeout: 60000 });
await sleep(1500);
const shot = name => page.screenshot({ path: path.join(SHOTS, `default-probes-${name}.png`) });

const doc = { bsc: 1, name: 'default probes', sim: { dt: 1e-6, speed: 1e-3, vRange: 10, simulate: { stop: 0.005, maxStep: 5e-6 } }, parts: [
  { id: 'V1', type: 'vsquare', pins: [[10, 10], [10, 14]], p: { vlo: 0, vhi: 5, freq: 1000, duty: 0.5 } },
  { id: 'R1', type: 'res', pins: [[10, 10], [16, 10]], p: { r: 1000 } },
  { id: 'C1', type: 'cap', pins: [[16, 10], [16, 14]], p: { c: 1e-7 } },
  { id: 'R2', type: 'res', pins: [[16, 10], [22, 10]], p: { r: 2200 } },
  { id: 'R3', type: 'res', pins: [[22, 10], [22, 14]], p: { r: 4700 } },
  { id: 'G1', type: 'gnd', pins: [[10, 14]] }],
  wires: [[10, 14, 16, 14], [16, 14, 22, 14]], labels: [{ name: 'PWM', at: [10, 10] }, { name: 'OUT', at: [16, 10] }],
  // probe order on purpose not the engine's signal order; own names and own colours
  probes: [{ label: 'V R3', kind: 'v', at: [22, 10], name: 'Divider', color: '#e040fb' },
    { label: 'I R1', kind: 'i', part: 'R1', name: 'Charge current', color: '#ffab00' },
    { label: 'V OUT', kind: 'v', at: [16, 10], name: 'Output ripple' },
    { label: 'V PWM', kind: 'v', at: [10, 10] }] };

// what a legend shows: [name, rendered colour] per chip
const chips = sel => page.evaluate(sel => [...document.querySelectorAll(sel)].map(e => [(e.querySelector('.sl-name') ?? e.childNodes[1] ?? e).textContent.trim(), getComputedStyle(e.querySelector('i')).backgroundColor]), sel);
const scope = async () => { await ev(() => window.__bs.run('view.schematic')); await sleep(600); const c = await chips('.sp-legend .lg'); return c; };
// the plotted traces: the plot legend's chips in their order (both modes), and with "All signals" on the ticked rows of the
// signal list (the list keeps the run's own order, so they compare as a set)
const plotted = async () => {
  const all = await ev(() => window.__bs.A.showAllSignals.value);
  // the legend strip, or the pane headers of the transient plot (1.2.0, U3)
  const got = await chips('main.analysis .wave-legend .lg, main.analysis .wave-pane-head .lg');
  const rows = all ? (await chips('.signal-list .sl-row.on')).map(x => x[0]) : null;
  // the transient plot puts the traces of one unit in a pane of their own: the chips of each pane header, in their order
  const panes = await ev(() => [...document.querySelectorAll('main.analysis .wave-pane-head')].map(h => [...h.querySelectorAll('.lg')].map(e => (e.childNodes[1] ?? e).textContent.trim())));
  return { all, got, rows, panes };
};
const sameSet = (want, rows) => !!rows && rows.length === want.length && want.every(([n]) => rows.includes(n));
const waitIdle = async () => { for (let i = 0; i < 300 && await ev(() => window.__bs.A.analysisBusy.value); i++) await sleep(200); await sleep(1200); };
// Simulate (F5) from the live view, as the user does it
const simulate = async () => { await ev(() => window.__bs.run('sim.simulate')); await sleep(500); await waitIdle(); };
const sameAs = (want, got) => got.length === want.length && want.every(([n, c], i) => got[i] && got[i][0] === n && got[i][1] === c);
// the plot against the scope: the same chips with the same colours; in probe order along the legend strip, and with pane
// headers in probe order inside each pane (the panes split the traces by unit)
const samePlot = (want, p) => p.panes.length === 0 ? sameAs(want, p.got)
  : p.got.length === want.length && want.every(([n, c]) => p.got.some(([g, gc]) => g === n && gc === c))
    && p.panes.every(names => JSON.stringify(names) === JSON.stringify(want.map(([n]) => n).filter(n => names.includes(n))));

await ev(async d => { await window.__bs.openDocJson(d, 'default probes'); window.__bs.run('view.schematic'); window.__bsState.S.play(); }, doc);
await sleep(2500);
const live = await scope();
await shot('1-live');
console.log('live scope', JSON.stringify(live));
check(live.length === 4, 'the live scope shows the four probes', JSON.stringify(live));

// 1. Probes only (the default): Simulate from the live view
await simulate();
let p = await plotted();
await shot('2-tran-probes-only');
check(!p.all && samePlot(live, p), 'Simulate: the plot shows exactly the probes, names and colours of the live scope, in probe order', JSON.stringify(p));

// 2. "All signals" on (a user who turned it on before): Simulate again from the live view
await ev(() => window.__bs.A.setShowAll(true));
await ev(() => window.__bs.run('view.schematic')); await sleep(400);
await simulate();
p = await plotted();
await shot('3-tran-all-signals');
check(p.all && samePlot(live, p) && sameSet(live, p.rows), 'All signals: the plot and the ticked list rows are exactly the probes, names and colours of the live scope, in probe order', JSON.stringify(p));

// 3. the user's own choice in the list survives a re-run
await ev(() => { const s = [...document.querySelectorAll('.signal-list .sl-row:not(.on)')][0]; s?.click(); });
await sleep(500);
const mine = await plotted();
await ev(() => window.__bs.run('view.schematic')); await sleep(400);
await simulate();
p = await plotted();
check(mine.got.length === live.length + 1 && JSON.stringify(p.got.map(x => x[0]).sort()) === JSON.stringify(mine.got.map(x => x[0]).sort()), 'a signal the user added stays plotted after a re-run', JSON.stringify({ mine: mine.got.map(x => x[0]), after: p.got.map(x => x[0]) }));
await ev(() => window.__bs.A.setShowAll(false));

// 4. an example with probes, All signals on
try {
  await ev(async () => { window.__bsState.S.pause(); await window.__bs.openExamplePath('basics/rc-charge.bsc'); window.__bs.run('view.schematic'); window.__bsState.S.play(); });
  await sleep(2500);
  const lv = await scope();
  await ev(() => window.__bs.A.setShowAll(true));
  await simulate();
  p = await plotted();
  await shot('4-example-all-signals');
  check(lv.length > 0 && samePlot(lv, p) && sameSet(lv, p.rows), 'example rc-charge, All signals: exactly its probes in the scope\'s names and colours', JSON.stringify({ live: lv, p }));
  await ev(() => window.__bs.A.setShowAll(false));
  await ev(() => window.__bs.run('view.schematic')); await sleep(400);
  await simulate();
  p = await plotted();
  await shot('5-example-probes-only');
  check(samePlot(lv, p), 'example rc-charge, Probes only: exactly its probes', JSON.stringify(p));
} catch (e) { check(false, 'example part ran', e.message); }

console.log('errors', log.errors.filter(e => !/favicon/.test(e)).slice(0, 5));
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await browser.disconnect?.();
process.exit(fails ? 1 : 0);
