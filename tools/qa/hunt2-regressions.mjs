// Regression checks for the bugs found by the live-UI hunt of 8 November (hunt2). Every check drives the built UI the way a
// user does (a click on a ring and Delete, a typed value in the Inspector, Ctrl+Z, a tab of the dock) and compares with an
// outside reference: the other half of a "Both" probe, a fresh load of the same circuit, the label rectangles on the plot.
// Usage: node tools/qa/hunt2-regressions.mjs --dist <ui/dist> [--shots <folder>]
import path from 'node:path';
import { launch, serveDir, opt, sleep, gridToScreen } from './lib.mjs';

const dist = opt('--dist', 'ui/dist'), shots = opt('--shots', 'D:/BetterSPICE-temp/agents/hunt2/shots');
const srv = await serveDir(path.resolve(dist));
const L = await launch({ width: 1600, height: 1000 });
const { page } = L;
const fails = [];
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) fails.push(msg); };
const ctrl = async k => { await page.keyboard.down('Control'); await page.keyboard.press(k); await page.keyboard.up('Control'); };
const load = async json => { await page.evaluate(async j => { const { C, S } = window.__bsState; C.openDoc(j, 'x.bsc'); await new Promise(r => setTimeout(r, 500)); S.reset?.(); S.play?.(); }, typeof json === 'string' ? json : JSON.stringify(json)); };
const select = ids => page.evaluate(i => window.__bsState.C.select(i), ids);
const probes = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__bsState.C.doc.peek().probes)));
const seg = (g, l) => page.evaluate((g, l) => [...document.querySelectorAll(`[aria-label="${g}"] button`)].find(b => b.textContent === l).click(), g, l);
const diagList = () => page.evaluate(() => window.__bsState.S.diags.peek().map(d => ({ code: d.code, parts: d.parts, message: d.message })));
const doc = (extra = {}) => ({ bsc: 1, name: 'hunt2', sim: { dt: 2e-6, speed: 0.004, vRange: 2 }, labels: [], probes: [], wires: [], parts: [], ...extra });

await L.boot('', srv.url);
await page.waitForFunction(() => window.__bsState.S.engineName.peek() === 'wasm', { timeout: 20000 }).catch(() => {});
await page.evaluate(() => document.documentElement.style.setProperty('--dock-h', '420px'));

// ---------------------------------------------------------------- 1. a probe set to Both is one probe
const divider = () => doc({
  parts: [
    { id: 'V1', type: 'vsin', pins: [[8, 16], [8, 20]], p: { amp: 1, freq: 1000 } },
    { id: 'R1', type: 'res', pins: [[12, 16], [12, 20]], p: { r: 1000 } },
    { id: 'R2', type: 'res', pins: [[16, 16], [16, 20]], p: { r: 2000 } },
    { id: 'GND1', type: 'gnd', pins: [[8, 20]] },
  ],
  wires: [[8, 16, 12, 16], [12, 16, 16, 16], [8, 20, 12, 20], [12, 20, 16, 20]],
});
await load(divider()); await sleep(800);
await page.evaluate(() => window.__bsState.C.applyOps({ op: 'probe', probe: { label: 'OUT', kind: 'v', at: [12, 16], value: true } }));
await sleep(500); await select(['p:OUT']); await sleep(300);
await seg('Probe measures', 'Both'); await sleep(700);
check((await probes()).length === 2, 'Both gives a voltage and a current probe');
await select([]); await sleep(200);
const [px, py] = await gridToScreen(page, 12, 16);
await page.mouse.click(px, py); await sleep(300);
await page.keyboard.press('Delete'); await sleep(600);
let left = await probes();
check(left.length === 0, 'clicking the ring of a Both probe and pressing Delete removes the whole probe, left: ' + JSON.stringify(left.map(p => p.label)));
await ctrl('z'); await sleep(500);
check((await probes()).length === 2, 'Undo brings both halves back');

// the part under the current half is deleted: the voltage half is a plain probe and keeps the tag
await load(divider()); await sleep(800);
await page.evaluate(() => window.__bsState.C.applyOps({ op: 'probe', probe: { label: 'I R1', kind: 'i', part: 'R1', value: true } }));
await sleep(500); await select(['p:I R1']); await sleep(300);
await seg('Probe measures', 'Both'); await sleep(700);
let pr = await probes();
check(pr.length === 2 && pr[0].kind === 'i' && pr[0].value === true, 'setup: the current half carries the tag ' + JSON.stringify(pr.map(p => [p.label, p.pair ? 'pair' : '', p.value])));
await select(['R1']); await page.keyboard.press('Delete'); await sleep(800);
pr = await probes();
check(pr.length === 1 && pr[0].kind === 'v' && pr[0].value === true, 'deleting R1: the voltage half takes the tag over: ' + JSON.stringify(pr));
check(pr.length === 1 && !pr[0].pair && !pr[0].tagShow && !pr[0].noScope, 'deleting R1: the voltage half is a plain probe again (no pair id left)');
await page.evaluate(() => window.__bs.run('view.scope')); await sleep(500);
await L.shot('hunt2-probe-after-delete');

// ---------------------------------------------------------------- 2. an edit on a circuit that cannot load adds no "not loaded" row
const loop = () => doc({
  parts: [
    { id: 'V1', type: 'vdc', pins: [[8, 12], [8, 20]], p: { v: 5 } }, { id: 'V2', type: 'vdc', pins: [[12, 12], [12, 20]], p: { v: 3 } },
    { id: 'R1', type: 'res', pins: [[16, 12], [16, 20]], p: { r: 1000 } }, { id: 'GND1', type: 'gnd', pins: [[8, 20]] },
  ],
  wires: [[8, 12, 12, 12], [12, 12, 16, 12], [8, 20, 12, 20], [12, 20, 16, 20]],
});
await load(loop()); await sleep(2000);
check((await diagList()).some(d => d.code === 'E_VSRC_LOOP'), 'setup: two sources in parallel give E_VSRC_LOOP');
await select(['V2']); await sleep(500);
for (const v of ['5', '4', '5']) {
  await page.click('input[aria-label="Voltage"]', { clickCount: 3 });
  await page.keyboard.type(v); await page.keyboard.press('Enter'); await sleep(900);
}
let dl = await diagList();
check(!dl.some(d => d.code === 'E_ENGINE'), 'three value edits in the Inspector add no "WASM engine is not loaded" row, rows: ' + dl.map(d => d.code).join(','));
await L.shot('hunt2-diag-after-edit');

// ---------------------------------------------------------------- 3. a no-longer-true "not determined" warning goes when the net is held again
const exs = await page.evaluate(async () => (await (await fetch('/examples/index.json')).json()));
const ex = exs.find(e => e.slug === 'open-drain-shared-reset-versus-push-pull-contention');
const text = await (await fetch(srv.url + 'examples/' + ex.file)).text();
await load(text); await sleep(2000);
check((await diagList()).length === 0, 'setup: the example opens with no diagnostics');
await select(['VP2']); await page.keyboard.press('Delete'); await sleep(1800);
dl = await diagList();
check(dl.filter(d => d.code === 'W_GMIN_SHUNT').length === 1, 'deleting the source of the shared input leaves one "not determined" warning: ' + dl.map(d => d.code).join(','));
await ctrl('z'); await sleep(1800);
dl = await diagList();
check(dl.length === 0, 'Undo puts the source back and the warning goes (a fresh load has none), rows: ' + dl.map(d => d.code + ':' + d.message.slice(0, 50)).join(' | '));
await L.shot('hunt2-diag-after-undo');

// ---------------------------------------------------------------- 4. FFT peak labels do not print over each other
const exu = exs.find(e => e.file === 'interface/uart-transmit-8n1-ctrl.bsc');
await page.evaluate(async f => { await window.__bs.openExamplePath(f); window.__bsState.S.play(); }, exu.file);
await sleep(3000);
await page.evaluate(() => document.documentElement.style.setProperty('--dock-h', '480px'));
await page.evaluate(() => window.__bs.run('view.fft')); await sleep(2500);
const marks = await page.evaluate(() => JSON.parse(document.querySelector('.fft-wrap canvas, .scope-live canvas, canvas[data-marks]')?.dataset.marks ?? document.querySelector('canvas[data-marks]')?.dataset.marks ?? '[]'));
let over = 0;
for (let i = 0; i < marks.length; i++) for (let j = i + 1; j < marks.length; j++) {
  const a = marks[i], b = marks[j];
  if (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]) over++;
}
check(marks.length >= 3, 'the UART spectrum carries peak labels: ' + marks.length);
check(over === 0, 'no two peak labels overlap, overlapping pairs: ' + over);
await L.shot('hunt2-fft-labels');

// ---------------------------------------------------------------- 5. UART decoder on Auto baud reads the MCU example's line
// (an edge a few ns after t = 0 used to set the baud to 1.8 GHz: every frame read "0x00 framing")
await page.evaluate(async f => { await window.__bs.openExamplePath(f); }, 'digital-control/mcu-uart-two-mcus.bsc');
await sleep(800);
const txAt = await page.evaluate(() => window.__bsState.C.doc.peek().labels.find(l => l.name === 'U1TX').at);
await page.evaluate(() => { const S = window.__bsState.S; S.setSpeed(0.05); S.reset?.(); S.play?.(); });
await page.evaluate(at => window.__bsState.S.addLogicProbe(at, 'UTX', 1.65), txAt);
await sleep(5500);
await page.evaluate(() => window.__bs.run('view.logic')); await sleep(800);
await page.evaluate(() => [...document.querySelectorAll('.lg-bar .chip')].find(x => x.textContent.startsWith('Decoders')).click()); await sleep(300);
await page.evaluate(() => [...document.querySelectorAll('.lg-panel button')].find(b => b.textContent === 'UART').click()); await sleep(1500);
let anns = (await page.evaluate(() => window.__bs.logicDecoded())).flatMap(d => d.anns);
const good = anns.filter(a => a.kind === 'data' && a.value === 0x7f), badA = anns.filter(a => a.kind === 'error');
check(good.length >= 3 && badA.length === 0, `Auto baud decodes the byte 127 the example sends: ${good.length} frames read 0x7F, ${badA.length} errors`);
await L.shot('hunt2-uart-auto');

const errs = L.takeErrors().filter(e => !/404/.test(e));
check(errs.length === 0, 'no page errors ' + errs.slice(0, 3).join(' | '));
await L.browser.close(); srv.close();
console.log(fails.length ? `${fails.length} FAILED` : 'ALL PASSED');
process.exit(fails.length ? 1 : 0);
