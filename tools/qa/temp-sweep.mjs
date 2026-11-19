// QA: temperature sweep and corners (Parameter step, Step: Temperature / Corners) and the circuit temperature.
//   node tools/qa/temp-sweep.mjs --url http://localhost:4398/
// Checks: the Step tab's fields follow the Step choice; an AC and a transient temperature step give one labelled trace per
// probe and temperature, later runs a shade lighter; the corners of an operating point give one row per signal and run;
// the circuit temperature in Setup moves the live view at once. Screenshots: target/qa/temp-sweep-*.png.
import { launch, sleep, writeJson } from './lib.mjs';

const { browser, page, boot, ev, shot, takeErrors } = await launch({ width: 1600, height: 1000 });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };
await boot();
await ev(async () => { await window.__bs.openExamplePath('transistor-amplifiers/common-emitter.bsc'); });
await sleep(1500);

// 1. the Step tab: the fields follow the Step choice
await ev(() => { const A = window.__bs.A; A.analysisKind.value = 'step'; window.__bs.run('sim.setup'); });
await sleep(400);
const fieldsOf = () => ev(() => [...document.querySelectorAll('.dlg.setup .setup-lab')].map(l => l.textContent.trim()));
const setMode = async m => {
  await ev(m => { const sel = document.querySelector('#s-mode'); sel.value = m; sel.dispatchEvent(new Event('change', { bubbles: true })); }, m);
  await sleep(250);
};
let labs = await fieldsOf();
check(labs.includes('Parameter') && !labs.includes('Temperatures (°C)') && labs.includes('Circuit temperature'), `part value fields: ${labs.join(', ')}`);
await setMode('temp');
labs = await fieldsOf();
check(labs.includes('Temperatures (°C)') && !labs.includes('Parameter') && !labs.includes('Supply source'), `temperature fields: ${labs.join(', ')}`);
await shot('temp-sweep-setup-temp');
await setMode('corners');
labs = await fieldsOf();
check(labs.includes('Supply source') && labs.includes('Supply values') && labs.includes('Temperatures (°C)'), `corners fields: ${labs.join(', ')}`);
const ph = await ev(() => document.querySelector('#s-supplyValues')?.getAttribute('placeholder'));
check(ph === '10.8, 12, 13.2', `supply values placeholder from VCC 12 V: ${ph}`);
await shot('temp-sweep-setup-corners');
// a range with too many runs is refused at the field, Run greyed
await ev(() => { const i = document.querySelector('#s-temps'); i.value = '-40 to 125 step 5'; i.dispatchEvent(new Event('input', { bubbles: true })); });
await sleep(250);
const refused = await ev(() => ({ txt: [...document.querySelectorAll('.dlg.setup .badtxt')].map(b => b.textContent).join(' | '), run: document.querySelector('.dlg.setup .btn2.pri')?.disabled }));
check(/At most 12/.test(refused.txt) && refused.run === true, `too many runs refused: ${refused.txt}`);
await ev(async () => (await import('/src/state/ui.ts')).closeDialog());
await page.keyboard.press('Escape');
await sleep(300);

// 2. temperature step over the AC sweep
const run = (step, kind = 'step') => ev(async ({ step, kind }) => {
  const A = window.__bs.A;
  A.analysisParams.value = { ...A.analysisParams.peek(), step: { ...A.analysisParams.peek().step, ...step } };
  A.analysisKind.value = kind;
  await A.runCurrentAnalysis();
  const r = A.analysisResult.peek(), err = A.analysisError.peek();
  if (err || !r) return { err: err ?? 'no result' };
  if (r.kind === 'op') return { kind: r.kind, rows: r.op.rows.map(x => [x.name, x.value]) };
  const ser = r.kind === 'ac' ? r.bode.series : r.waves.series;
  const val = s => (r.kind === 'ac' ? s.magDb : s.values);
  return { kind: r.kind, series: ser.map(s => ({ name: s.name, shade: s.shade ?? 0, color: s.color, first: Number(val(s)[0]), mid: Number(val(s)[Math.floor(val(s).length / 2)]), last: Number(val(s)[val(s).length - 1]) })) };
}, { step, kind });
const ac = await run({ mode: 'temp', temps: '-40, 25, 85', base: 'ac', signal: '' });
check(!ac.err && ac.kind === 'ac', `AC temperature step ran: ${ac.err ?? ac.kind}`);
const outs = (ac.series ?? []).filter(s => s.name.startsWith('V out · '));
check(outs.map(s => s.name).join('|') === 'V out · -40 °C|V out · 25 °C|V out · 85 °C', `AC labels: ${outs.map(s => s.name).join(', ')}`);
check(outs.length === 3 && outs[0].shade === 0 && outs[1].shade > 0 && outs[2].shade > outs[1].shade && outs.every(s => s.color === outs[0].color), `AC shades one colour family: ${outs.map(s => `${s.color} ${s.shade}`).join(', ')}`);
// the mid-band gain of a common-emitter stage with an emitter bypass depends on gm = Ic / Vt: it changes with temperature
check(outs.length === 3 && Math.abs(outs[0].mid - outs[2].mid) > 0.05, `mid-band gain moves with temperature: ${outs.map(s => s.mid.toFixed(3)).join(', ')} dB`);
await ev(async () => { (await import('/src/state/ui.ts')).viewMode.value = 'analysis'; });
await sleep(1200);
await shot('temp-sweep-ac-overlay');

// 3. temperature step over the transient: the collector's DC level follows Ic(T)
const tr = await run({ mode: 'temp', temps: '-40, 25, 85', base: 'tran', signal: 'V collector' });
const col = (tr.series ?? []);
check(!tr.err && col.length === 3 && col.every(s => / · (-40|25|85) °C$/.test(s.name)), `transient temperature step: ${tr.err ?? col.map(s => s.name).join(', ')}`);
check(col.length === 3 && col[0].last !== col[2].last, `collector level per temperature: ${col.map(s => s.last.toFixed(4)).join(', ')} V`);
await sleep(800);
await shot('temp-sweep-tran-overlay');

// 4. corners of the operating point
const op = await run({ mode: 'corners', supply: 'VCC', supplyValues: '', temps: '-40, 85', base: 'op', signal: '' });
const vc = (op.rows ?? []).filter(([n]) => /^V collector · /.test(n));
check(!op.err && vc.length === 6, `operating point corners: ${op.err ?? vc.map(([n, v]) => `${n} ${v.toFixed(3)}`).join('; ')}`);
check(vc[0]?.[0] === 'V collector · VCC 10.8 V, -40 °C' && vc[5]?.[0] === 'V collector · VCC 13.2 V, 85 °C', `corner labels: ${vc[0]?.[0]} ... ${vc[5]?.[0]}`);
await sleep(600);
await shot('temp-sweep-op-corners');

// 5. the circuit temperature moves the live view at once
const liveV = () => ev(() => { const S = window.__bsState.S, C = window.__bsState.C; const q = C.doc.peek().parts.find(p => p.id === 'Q1'); return S.pointV(q.pins[2]); });
await ev(async () => { (await import('/src/state/ui.ts')).viewMode.value = 'schematic'; window.__bsState.S.play?.(); });
await sleep(1500);
const before = await liveV();
await ev(() => window.__bsState.C.applyOps({ op: 'set', id: '$doc', key: 'sim.temp', value: 125 }, 'user', { summary: 'Circuit temperature 125 °C' }));
await sleep(2000);
const hot = await liveV();
await ev(() => window.__bsState.C.applyOps({ op: 'set', id: '$doc', key: 'sim.temp', value: undefined }, 'user', { summary: 'Circuit temperature: part defaults' }));
await sleep(2000);
const back = await liveV();
// (the emitter sits on a 1 kohm resistor and its bypass capacitor: the live view follows a change through that time constant)
check(isFinite(before) && isFinite(hot) && hot - before > 0.01 && Math.abs(back - before) < (hot - before) / 2, `live emitter voltage 27 °C ${before?.toFixed(4)} V, 125 °C ${hot?.toFixed(4)} V, back ${back?.toFixed(4)} V`);
// the Setup row shows and writes it
await ev(() => window.__bs.run('sim.setup'));
await sleep(300);
await ev(() => { const i = document.querySelector('#s-ctemp'); i.value = '85'; i.dispatchEvent(new Event('input', { bubbles: true })); });
await sleep(300);
const saved = await ev(() => window.__bsState.C.root.peek().sim.temp);
check(saved === 85, `Setup's circuit temperature saved in the circuit: ${saved}`);
await shot('temp-sweep-setup-ctemp');
await page.keyboard.press('Escape');

const errs = takeErrors();
check(!errs.length, `page errors: ${errs.join(' | ') || 'none'}`);
writeJson('temp-sweep', { fails, ac, tr, op });
await browser.close();
console.log(fails.length ? `${fails.length} FAILED` : 'all passed');
process.exit(fails.length ? 1 : 0);
