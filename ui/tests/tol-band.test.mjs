// The live tolerance band (state/band.ts, engine/live/bandCore.ts): its corners are the engine's own worst-case
// corners (bs_engine::tolerance plan_corners, through the WASM tolParts / tolPlan), a corner engine that repeats the
// nominal live engine's commands at the engine times the core reports ('at') runs the same steps as an offline run of
// the corner circuit with the same commands at the same times, bit for bit, and a corner with every part at its
// nominal value reproduces the nominal live engine itself. Runs the real WASM engine in node.
// Run: node --test ui/tests/tol-band.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
register('./ts-hooks.mjs', import.meta.url);
register('./tol-band-hooks.mjs', import.meta.url);
const bytes = readFileSync(new URL('../src/engine/wasm/pkg/bs_wasm_bg.wasm', import.meta.url));
globalThis.__bsWasm = async () => bytes;
const { loadWasmModule, WasmEngine } = await import('../src/engine/wasm.ts');
const mod = await loadWasmModule();
const { LiveCore } = await import('../src/engine/live/core.ts');
const { BandCore, circuitDtWasm } = await import('../src/engine/live/bandCore.ts');
const { cornerDoc, cornerValues, cornerEv, bandCorners } = await import('../src/state/bandPlan.ts');

const ex = f => JSON.parse(readFileSync(new URL('../../examples/' + f, import.meta.url), 'utf8'));
const RC = ex('basics/rc-charge.bsc'), OPAMP = ex('op-amp-circuits/inverting-amplifier.bsc'), REG = ex('linear-regulators/lm317-adjustable-regulator.bsc');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const bits = a => Buffer.from(Float64Array.from(a).buffer).toString('hex');
const TAPPED = ['load', 'edit', 'params', 'press', 'text', 'speed', 'resume', 'debug'];

/** The scope sampler the UI builds (sim.ts buildSampler) for the voltage probes. */
function samplerOf(doc) {
  const pts = [];
  for (const p of doc.probes) if (p.kind === 'v' && p.at) pts.push(p.at[0], p.at[1]);
  return { sv: 1, pts, parts: [] };
}

/** Drive a nominal LiveCore as sim.ts does and keep every message it sends, in order, with the commands sent. */
async function nominal(doc, script) {
  const msgs = [];
  const core = new LiveCore(m => { msgs.push(m); if (m.t === 'frame') setTimeout(() => core.handle({ t: 'ack', bufs: [] }), 0); });
  const sent = [];
  const send = async m => { sent.push(m); await core.handle(m); };
  const sp = doc.sim?.speed || 0.01, sdt = sp / 2000;
  await send({ t: 'prefer', id: 1, engine: 'wasm' });
  await send({ t: 'speed', speed: sp, quality: 'exact' });
  await send({ t: 'sampleDt', dt: sdt, snapDt: sdt });
  const sampler = samplerOf(doc);
  await send({ t: 'load', id: 2, v: 1, doc, sampler });
  let id = 10, cur = doc;
  for (const s of script) {
    if (s.step) await send({ t: 'step', id: id++, n: s.step });
    if (s.params) await send({ t: 'params', id: id++, ops: s.params });
    if (s.edit) { cur = s.edit(cur); await send({ t: 'edit', id: id++, v: 1, doc: cur, sampler }); }
    if (s.run) { await send({ t: 'run', on: true }); await sleep(s.run); await send({ t: 'run', on: false }); await sleep(20); }
  }
  assert.ok(!msgs.some(m => m.t === 'frame' && m.diags.some(d => d.severity === 'error')), 'the nominal run has no errors');
  // (the core's MessageChannel would keep node running after the tests)
  core['chan']?.port1.close(); core['chan']?.port2.close();
  return { msgs, sent, sdt, sp, sampler };
}

/** What the band manager does with the nominal's messages, for corner k: BandCore gets the corner's load, every
 *  tapped command at its reported time and every frame time as its target. */
async function bandRun(nom, parts, k, identity = false) {
  const rows = [];
  const make = () => { const w = new WasmEngine(mod); w.lazy = true; return w; };
  const bc = new BandCore(m => { if (m.t === 'rows') rows.push(...m.rows); }, make);
  const docOf = d => identity ? d : cornerDoc(d, parts, k);
  const q = nom.sent.filter(m => TAPPED.includes(m.t));
  const events = [];
  let loaded = false;
  for (const m of nom.msgs) {
    if (m.t === 'at') {
      const s = q.shift();
      assert.equal(s.t, m.kind, 'each at answers the command sent');
      if (s.t === 'load') { bc.handle({ t: 'load', gen: 1, doc: docOf(s.doc), sampler: s.sampler, sampleDt: nom.sdt, speed: nom.sp }); loaded = true; continue; }
      if (!loaded) continue;
      const raw = s.t === 'edit' ? { k: 'edit', doc: s.doc, sampler: s.sampler } : s.t === 'params' ? { k: 'params', ops: s.ops } : { k: 'speed', speed: s.speed };
      const ev = identity ? raw : cornerEv(raw, parts, k, d => cornerDoc(d, parts, k));
      events.push({ time: m.time, ev });
      bc.handle({ t: 'ev', gen: 1, time: m.time, ev });
    } else if (m.t === 'frame' && loaded) { bc.handle({ t: 'to', gen: 1, time: m.time }); events.push({ time: m.time, to: true }); }
  }
  for (let i = 0; i < 20000 && !bc.idle(); i++) await sleep(1);
  assert.ok(bc.idle(), 'the corner engine caught up');
  return { rows, snap: { t: bc.time(), nodeV: Array.from(bc['engine'].frame().nodeV) }, events };
}

/** An offline run of corner k on the raw WASM Engine: the corner circuit, each command at its time, sampled the same way. */
function offline(doc0, nom, parts, k, events) {
  const doc = cornerDoc(doc0, parts, k);
  const e = new mod.Engine(JSON.stringify(doc));
  let base = circuitDtWasm(doc), dtSet = base, speed = nom.sp;
  const dtRule = reset => { if (reset) dtSet = base; const want = Math.min(base, speed / 200); if (want > 0 && want !== dtSet) { e.setDt(want); dtSet = want; } };
  const rows = [];
  const netsOf = () => {
    const nop = e.netOfPoint();
    const get = key => nop instanceof Map ? nop.get(key) : nop[key];
    const pts = nom.sampler.pts, nets = new Int32Array(pts.length / 2);
    for (let i = 0; i < nets.length; i++) { const n = get(pts[2 * i] + ',' + pts[2 * i + 1]); nets[i] = n === undefined ? -1 : Number(n); }
    return nets;
  };
  let nets = netsOf();
  e.setSampler(nets, new Uint32Array(0), 2 * nom.sdt);
  dtRule(true);
  const take = () => { const n = e.sampledLen(); if (n) { const b = new Float64Array(n); const got = e.takeSamples(b); rows.push(...b.subarray(0, got)); } };
  { const b = new Float64Array(1 + nets.length); e.sample(nets, new Uint32Array(0), b); rows.push(...b); }
  const tNow = () => e.frame().t;
  const reach = goal => { while (tNow() < goal - 1e-15 * Math.max(Math.abs(goal), 1e-30)) e.advance(goal - tNow(), 1e9); };
  for (const x of events) {
    reach(x.time);
    if (x.to) continue;
    const ev = x.ev;
    if (ev.k === 'edit') { take(); e.edit(JSON.stringify(ev.doc)); base = circuitDtWasm(ev.doc); nets = netsOf(); e.setSampler(nets, new Uint32Array(0), 2 * nom.sdt); dtRule(true); }
    else if (ev.k === 'params') for (const op of ev.ops) e.setParam(op.id, op.key, op.value);
    else if (ev.k === 'speed') { speed = ev.speed; dtRule(false); }
  }
  take();
  return { rows, t: tNow(), nodeV: Array.from(e.frame().nodeV) };
}

test('the corners are the engine\'s own worst-case corners (tolParts, plan_corners), bit for bit', () => {
  for (const d of [RC, OPAMP, REG]) {
    const parts = mod.tolParts(JSON.stringify(d));
    assert.ok(parts.length >= 2, d.name + ': parts with a default tolerance');
    for (const p of parts) assert.equal(p.tol, ({ r: 0.01, c: 0.1, l: 0.2 })[p.key]);
    const plan = mod.tolPlan(JSON.stringify(parts), 'corners', 0, 0);
    assert.equal(plan.length, 2 ** parts.length);
    plan.forEach((run, k) => assert.equal(bits(cornerValues(parts, k)), bits(run), `${d.name} corner ${k}`));
    // every corner when the engines are there (8 by default, every free one on request), else the 2 extremes
    const total = 2 ** parts.length;
    assert.deepEqual(bandCorners(parts.length, false, 16), total <= 8 ? Array.from({ length: total }, (_, k) => k) : [0, total - 1]);
    assert.deepEqual(bandCorners(parts.length, false, 2), total <= 2 ? [0, 1] : [0, total - 1]);
    assert.equal(bandCorners(parts.length, true, 64).length, total);
    assert.deepEqual(bandCorners(parts.length, true, 1), []);
  }
});

test('a corner engine with every part nominal reproduces the nominal live engine, bit for bit', async () => {
  const nom = await nominal(RC, [{ step: 300 }, { run: 150 }, { params: [{ id: 'R1', key: 'r', value: 2200 }] }, { step: 200 }, { run: 100 }]);
  const b = await bandRun(nom, [], 0, true);
  const last = nom.msgs.filter(m => m.t === 'frame').at(-1);
  assert.equal(b.snap.t, last.time, 'the same time as the nominal engine');
  assert.equal(bits(b.snap.nodeV), bits(last.nodeV), 'the same node voltages');
  // every nominal scope row at a time the corner also has, the same bits
  const mine = new Map();
  const st = 1 + nom.sampler.pts.length / 2;
  for (let i = 0; i + st <= b.rows.length; i += st) mine.set(b.rows[i], bits(b.rows.slice(i + 1, i + st)));
  let same = 0;
  for (const f of nom.msgs.filter(m => m.t === 'frame')) for (let r = 0; r < f.nRows; r++) { const t = f.rows[r * f.stride]; if (mine.has(t)) { assert.equal(mine.get(t), bits(f.rows.slice(r * f.stride + 1, (r + 1) * f.stride)), 't = ' + t); same++; } }
  assert.ok(same > 50, `rows compared: ${same}`);
});

for (const [name, doc, script, every] of [
  ['RC filter', RC, [{ step: 500 }, { run: 120 }, { params: [{ id: 'R1', key: 'r', value: 470 }] }, { run: 80 }, { step: 100 }], true],
  ['op-amp stage', OPAMP, [{ step: 400 }, { run: 100 }, { params: [{ id: 'RF', key: 'r', value: 22000 }] }, { step: 300 }], false],
  ['LM317 regulator', REG, [{ step: 200 }, { run: 120 }, { edit: d => ({ ...d, parts: d.parts.map(p => p.id === 'RL' ? { ...p, p: { ...p.p, r: 50 } } : p) }) }, { step: 200 }], false],
]) {
  test(`${name}: each corner run live equals the offline corner run with the same commands at the same times`, async () => {
    const parts = mod.tolParts(JSON.stringify(doc));
    const nom = await nominal(doc, script);
    const ks = every ? bandCorners(parts.length, true, 64) : [0, 2 ** parts.length - 1];
    const ends = [];
    for (const k of ks) {
      const live = await bandRun(nom, parts, k);
      const off = offline(doc, nom, parts, k, live.events);
      assert.equal(live.snap.t, off.t, `corner ${k}: time`);
      assert.equal(bits(live.snap.nodeV), bits(off.nodeV), `corner ${k}: node voltages`);
      assert.equal(live.rows.length, off.rows.length, `corner ${k}: rows`);
      assert.equal(bits(live.rows), bits(off.rows), `corner ${k}: every scope row`);
      ends.push(bits(live.snap.nodeV));
    }
    // and the band is a band: the extreme corners differ
    assert.notEqual(ends[0], ends.at(-1));
  });
}
