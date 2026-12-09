// Physical quantities as signals (V2, 1.0.0): a quantity probe on a part ("rpm M1", kind "q") shows its live value beside
// the part, goes to the scope like any probe, is a trace and a measurement of Simulate (transient) and is saved in the
// file. Checks the numbers against the engine's own readout (Frame.extra) and the documented no-load speed, and takes
// the screenshots: the motor with its RPM label, the scope, the Analysis view and the part menu.
// Usage: cd ui && npx vite build --outDir <dist>, then node tools/qa/physical-signals.mjs --dist <dist> [--shots <dir>]
//   real exe (V7): python tools/qa/real-exe.py --exe <exe> --identifier <id> --port <port> --scratch <dir> -- node tools/qa/physical-signals.mjs
import fs from 'node:fs';
import path from 'node:path';
import { launch, serveDir, sleep, root, opt } from './lib.mjs';

const DIST = opt('--dist', path.join(root, 'ui', 'dist'));
const EXE = !!process.env.BS_CDP;
const SHOTS = opt('--shots', EXE && process.env.BS_SCRATCH ? path.join(process.env.BS_SCRATCH, 'shots') : path.join(root, 'target', 'qa', 'physical-signals'));
fs.mkdirSync(SHOTS, { recursive: true });
// the web build (served from --dist) or the real desktop exe (BS_CDP, through tools/qa/real-exe.py)
let browser, page, boot, ev, takeErrors, dist;
if (EXE) {
  const X = await import('./real-exe-lib.mjs');
  const c = await X.connect();
  ({ browser, page, ev } = c);
  takeErrors = () => c.log.errors.splice(0).filter(e => !/requestfailed|ERR_CONNECTION_REFUSED|47800/.test(e));
  boot = async () => {
    await page.goto(page.url().split('?')[0] + '?e2e=1', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__bs && !!window.__bsState && !!window.__bsEditor, { timeout: 60000 });
    await sleep(500);
  };
} else {
  dist = await serveDir(DIST);
  ({ browser, page, boot, ev, takeErrors } = await launch({ width: 1600, height: 1000 }));
}
const missing = new Set();
page.on('response', r => { if (r.status() === 404) missing.add(r.url().replace(/^https?:\/\/[^/]+/, '')); });
let pass = 0, fail = 0;
const check = (ok, what, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${extra ? '  | ' + extra : ''}`); };
const shot = async (name, clip) => { const p = path.join(SHOTS, name + '.png'); await page.screenshot({ path: p, ...(clip ? { clip } : {}) }); return p; };

try {
  await boot('', dist?.url);
  await ev(async () => { await window.__bs.openExamplePath('motors/motor-soft-start-rc-gate.bsc'); });
  await sleep(800);
  // 1. the probe op an agent or the part menu uses: kind q, part, readout key
  await ev(() => {
    const C = window.__bsState.C;
    C.applyOps({ op: 'probe', probe: { kind: 'q', part: 'M1', q: 'rpm' } });
    C.applyOps({ op: 'probe', probe: { kind: 'q', part: 'M1', q: 'angle', value: false } });
  });
  const probes = await ev(() => window.__bsState.C.doc.peek().probes.filter(p => p.kind === 'q'));
  check(probes.length === 2 && probes[0].label === 'rpm M1' && probes[0].part === 'M1' && probes[0].q === 'rpm' && probes[0].value === true,
    'probe op makes "rpm M1" (kind q, value shown)', JSON.stringify(probes));
  check(probes[1]?.label === 'angle M1' && probes[1].value === undefined, 'value: false leaves the value off the tag');
  // a probe of a part that is not there is refused (the op fails, nothing is added)
  const bad = await ev(() => { const C = window.__bsState.C, n = C.doc.peek().probes.length; try { C.applyOps({ op: 'probe', probe: { kind: 'q', part: 'NOPE', q: 'rpm' } }); } catch (e) { void e; } return C.doc.peek().probes.length - n; });
  check(bad === 0, 'a quantity probe on a missing part is not added', String(bad));

  // 2. live: run to 0.12 s (the motor is on from 10 ms, near its no-load speed after 2 tau)
  const live = await ev(async () => {
    const S = window.__bsState.S;
    S.pause();
    const t0 = performance.now();
    while (S.time.peek() < 0.095 && performance.now() - t0 < 20000) await S.step(400);
    await new Promise(r => setTimeout(r, 300));
    const f = S.readoutFrame.peek();
    const doc = window.__bsState.C.doc.peek();
    const pr = doc.probes.find(p => p.label === 'rpm M1');
    const tr = S.traces.peek();
    const j = tr.probes.findIndex(p => p.label === 'rpm M1');
    const rec = tr.record, w = rec.view([{ a: -Infinity, b: Infinity, budget: 4000 }], rec.newest);
    const vals = j >= 0 ? Array.from(w.v[j].subarray(0, w.n)) : [];
    return { t: S.time.peek(), extra: f?.extra?.M1 ?? null, probe: S.probeValue(pr, f, doc), tag: window.__bsEditor.tagTexts.get('rpm M1'), unit: S.probeUnit(pr),
      traceLast: vals.length ? vals[vals.length - 1] : null, traceMax: vals.length ? Math.max(...vals.filter(Number.isFinite)) : null, n: vals.length, x: Array.from(w.x.subarray(0, w.n)).slice(-1)[0] };
  });
  console.log('live', JSON.stringify(live));
  await ev(t => { window.__qaLiveT = t; }, live.t);
  check(live.extra && Number.isFinite(live.extra.rpm) && live.probe === live.extra.rpm, 'live probe value is the engine readout', `${live.probe} vs ${live.extra?.rpm}`);
  check(live.unit === 'rpm', 'probe unit rpm');
  check(/rpm$/.test(live.tag || '') && /^\d{3,4} rpm$/.test((live.tag || '').replace(/⁠/g, '').replace(/[   ]+/g, ' ')), 'tag shows the value in rpm', JSON.stringify(live.tag));
  check(live.n > 10 && Math.abs(live.traceLast - live.extra.rpm) <= 0.02 * Math.abs(live.extra.rpm) + 1, 'scope trace of the probe follows the readout', `last ${live.traceLast} vs ${live.extra?.rpm}, ${live.n} points`);
  // hand: 12 V on from 10 ms through Q1 (soft start), tau 50 ms: at 95 ms about 3000 (1 - exp(-(0.095 - 0.017) / 0.05)) = 2370 rpm
  check(live.extra.rpm > 2000 && live.extra.rpm < 2900, 'live speed in the range the time constant gives', String(live.extra.rpm));
  await ev(() => { window.__bsEditor.zoomFit?.(); });
  await sleep(500);
  await shot('live-motor-rpm-label');

  // 3. the part menu offers the quantities: right click on M1, "Probe a physical quantity…", the list of its quantities
  const at = await ev(() => {
    const ed = window.__bsEditor, r = ed.host.getBoundingClientRect();
    return [r.left + 32 * 20 * ed.scale + ed.ox, r.top + 12 * 20 * ed.scale + ed.oy];
  });
  await page.mouse.click(at[0], at[1], { button: 'right' });
  await sleep(300);
  const items1 = await ev(() => [...document.querySelectorAll('.bs-menu button')].map(b => b.textContent));
  check(items1.some(t => t.startsWith('Probe a physical quantity')), 'part menu offers "Probe a physical quantity…"', items1.join(' / '));
  await ev(() => { [...document.querySelectorAll('.bs-menu button')].find(b => b.textContent.startsWith('Probe a physical quantity'))?.click(); });
  await sleep(300);
  const items2 = await ev(() => [...document.querySelectorAll('.bs-menu button')].map(b => b.textContent));
  check(items2.includes('Remove probe rpm M1') && items2.includes('Probe Back-EMF (V)') && items2.includes('Probe Torque (N·m)'), 'the quantity menu lists the motor quantities', items2.join(' / '));
  await shot('part-menu-quantities');
  await ev(() => { [...document.querySelectorAll('.bs-menu button')].find(b => b.textContent === 'Probe Back-EMF (V)')?.click(); });
  await sleep(300);
  const emf = await ev(() => window.__bsState.C.doc.peek().probes.find(p => p.label === 'back_emf M1'));
  check(emf?.kind === 'q' && emf.q === 'back_emf', 'the menu made "back_emf M1"');
  // the Inspector's Live values of M1: each quantity is a row, a click on it probes it
  await ev(() => { window.__bs.select(['M1']); });
  await sleep(500);
  const rows = await ev(() => [...document.querySelectorAll('.insp-live-q')].map(e => e.textContent));
  check(rows.some(t => /Speed/.test(t) && /rpm/.test(t)) && rows.some(t => /Back-EMF/.test(t)), 'Inspector Live values list the quantities with units', rows.join(' / '));
  await shot('inspector-live-values');

  // 4. Simulate (transient): the probe is a trace, its final value the no-load speed, and a measurement reads it
  await ev(() => { window.__bsState.C.applyOps({ op: 'doc', key: 'measurements', value: [{ name: 'Top speed', kind: 'max', signal: 'rpm M1' }, { name: 'Start', kind: 'rise', signal: 'rpm M1' }] }); });
  const sim = await ev(async () => {
    await window.__bs.runAnalysis('tran');
    const t0 = performance.now();
    while (window.__bs.A.analysisBusy.value && performance.now() - t0 < 60000) await new Promise(r => setTimeout(r, 50));
    await new Promise(r => setTimeout(r, 500));
    const r = window.__bs.A.analysisResult.value;
    const s = r?.waves?.series?.find(x => x.name === 'rpm M1');
    const a = r?.waves?.series?.find(x => x.name === 'angle M1');
    { const t = document.querySelector('.ms .ms-t'); if (t && t.getAttribute('aria-expanded') === 'false') { t.click(); await new Promise(r => setTimeout(r, 300)); } }  // the Measurements panel starts closed
    const rows = [...document.querySelectorAll('.ms-table tr, .measure tr, [class*="ms-"] tr')].map(e => e.textContent.trim()).filter(Boolean);
    const tl = window.__qaLiveT, k = r?.waves?.t ? r.waves.t.findIndex(x => x >= tl) : -1;
    return { kind: r?.kind, err: window.__bs.A.analysisError.value, unit: s?.unit, last: s ? s.values[s.values.length - 1] : null, max: s ? Math.max(...s.values) : null,
      atLive: s && k > 0 ? s.values[k - 1] + (s.values[k] - s.values[k - 1]) * (tl - r.waves.t[k - 1]) / (r.waves.t[k] - r.waves.t[k - 1]) : null,
      t: r?.waves?.t ? r.waves.t[r.waves.t.length - 1] : null, angleUnit: a?.unit, angleLast: a ? a.values[a.values.length - 1] : null, all: (r?.waves?.all || []).map(x => x.name).filter(n => n.startsWith('@')), rows };
  });
  console.log('simulate', JSON.stringify(sim));
  check(sim.kind === 'tran' && !sim.err, 'Simulate transient ran', String(sim.err));
  check(sim.unit === 'rpm', 'Simulate trace "rpm M1" in rpm');
  // the same time in the live view and in Simulate: the same speed (two step sequences: within 1 %)
  check(Math.abs(sim.atLive - live.extra.rpm) < 0.01 * live.extra.rpm, 'Simulate speed at the live time equals the live readout', `${sim.atLive} vs ${live.extra.rpm} at ${live.t} s`);
  // the gate RC keeps Q1 on about 26 ms after EN falls at 100 ms, so the motor runs to about 126 ms: below 3000 rpm
  check(sim.max > 2500 && sim.max < 3000, 'top speed below the no-load speed', String(sim.max));
  check(sim.angleUnit === '°' && sim.angleLast > 1000, 'angle trace in degrees', `${sim.angleLast}`);
  await shot('simulate-rpm-trace');
  const msText = await ev(() => document.body.innerText);
  check(/Top speed/.test(msText), 'Measurements panel lists the speed measurement');
  const row = sim.rows.find(x => x.startsWith('Top speed')) ?? '';
  const shown = Number((/([\d.]+)\D*rpm/.exec(row.replace(/\u2060/g, '')) ?? [])[1]);
  check(Math.abs(shown - sim.max) <= 0.5, 'the Top speed measurement reads the trace maximum in rpm', `${row} vs ${sim.max}`);
  // 5. saved in the file, and an old file without quantity probes opens unchanged
  const saved = await ev(() => JSON.parse(JSON.stringify(window.__bsState.C.doc.peek().probes)));
  check(saved.some(p => p.kind === 'q' && p.part === 'M1' && p.q === 'rpm'), 'the probe is in the document as saved');
  if (missing.size) console.log('404s:', [...missing].join(', '));
  const errs = takeErrors().filter(e => !/status of 404/.test(e));
  check(!errs.length, 'no page errors', errs.join(' | '));
} catch (e) {
  check(false, 'script threw', String(e?.stack || e));
}
console.log(`\n${pass} pass, ${fail} fail; shots in ${SHOTS}`);
if (EXE) await browser.disconnect(); else await browser.close();
dist?.close?.();
process.exit(fail ? 1 : 0);
