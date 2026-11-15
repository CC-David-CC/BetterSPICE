// Beta hunt HM1: the JS fallback engine's edits while running, against the WASM engine (live.rs edit, engine.rs init_from)
// and the circuit's own continuity.
//   node --test ui/tests/js-fallback-hm1.test.mjs      (BSPICE_LIVE_PKG = a WASM package, else ui/src/engine/wasm/pkg)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JsEngine, wasm, noWasm, P, doc, at, load, root } from './j6/harness.mjs';

/** Every accepted step of both engines to `stop`, `change` applied once at `t1`: JS through its own call, WASM as the app
 *  hands it over (wasm.ts setParam: a variant or a text through edit, a number through setParam; an edit as edit). */
function both(d, stop, nets, t1, change) {
  const keys = nets.map(n => d.labels.find(l => l.name === n).at.join(','));
  const e = new JsEngine();
  e.load(structuredClone(d)); e.setDt(d.sim.dt);
  const jr = () => { const f = e.frame(); return [f.t, ...keys.map(k => f.nodeV[f.netOfPoint.get(k)])]; };
  const j = [jr()], diags = [];
  e.onStep = () => j.push(jr());
  let done = false;
  for (let guard = 0; j[j.length - 1][0] < stop && guard < 1e5; guard++) {
    if (!done && j[j.length - 1][0] >= t1) { done = true; const r = change.js(e); if (r) diags.push(...(Array.isArray(r) ? r : [r])); }
    const a = e.advance(d.sim.dt * 50, 60000);
    if (a.halted) { diags.push({ severity: 'error', code: 'HALTED', message: JSON.stringify(a.diags) }); break; }
  }
  const w = new wasm.Engine(JSON.stringify(d));
  w.setDt(d.sim.dt);
  const nn = w.netNames(), ix = nets.map(n => nn.indexOf(n));
  w.setSampler(Int32Array.from(ix), new Uint32Array(0), 1e-300);
  const f0 = w.frame(), wr = [[f0.t, ...ix.map(k => f0.nodeV[k])]];
  done = false;
  while (wr[wr.length - 1][0] < stop) {
    if (!done && wr[wr.length - 1][0] >= t1) { done = true; change.wasm(w); }
    w.advance(d.sim.dt * 50, 1e9);
    const n = w.sampledLen(), b = new Float64Array(n); w.takeSamples(b);
    for (let k = 0; k < n; k += nets.length + 1) wr.push(Array.from(b.subarray(k, k + nets.length + 1)));
  }
  w.free();
  return { j, w: wr, diags };
}
/** the largest |JS - WASM| of column k over the WASM steps both runs reach */
function apart(r, k) {
  const end = r.j[r.j.length - 1][0];
  let m = 0;
  for (const row of r.w) if (row[0] <= end) m = Math.max(m, Math.abs(at(r.j, row[0], k) - row[k]));
  return m;
}

// a 1 V pulse train from 50 ohm into a 50 ohm, 100 ns line open at 1 MOhm; the change at 0.5 us, while waves travel
function lineDoc(variant, p) {
  const parts = [
    P('V1', 'vpulse', [[0, 0], [0, 10]], { v1: 0, v2: 1, delay: 1e-9, rise: 1e-10, fall: 1e-10, width: 2e-7, period: 4e-7 }),
    P('RS', 'res', [[0, 0], [6, 0]], { r: 50 }),
    P('T1', 'tline', [[6, 0], [6, 10], [16, 0], [16, 10]], p, variant ? { variant } : {}),
    P('RL', 'res', [[16, 0], [16, 10]], { r: 1e6 }), P('G', 'gnd', [[0, 10]]),
  ];
  return doc('tl', 1e-9, parts, [[0, 10, 6, 10], [6, 10, 16, 10]], [['A', [6, 0]], ['B', [16, 0]]]);
}
const withPart = (d, id, f) => { const n = structuredClone(d); f(n.parts.find(q => q.id === id)); return n; };

test('tline: an ideal line set to a geometry variant while running becomes that line (tline.rs has no update: rebuilt), as WASM', { skip: noWasm }, () => {
  for (const v of ['coax', 'microstrip']) {
    const d = lineDoc(undefined, { z0: 50, td: 1e-7, len: 50 });
    const r = both(d, 1.5e-6, ['A', 'B'], 5e-7, { js: e => e.setParam('T1', 'variant', v), wasm: w => w.edit(JSON.stringify(withPart(d, 'T1', p => { p.variant = v; }))) });
    // before: E_MODEL "no model for a coax transmission line" and the line left open (B held at 1 V, WASM 0 V at 0.6 us)
    assert.deepEqual(r.diags.filter(x => x && (x.severity === 'error' || x.code === 'E_MODEL')), [], `${v}: ${JSON.stringify(r.diags)}`);
    assert.ok(apart(r, 1) < 1e-9 && apart(r, 2) < 1e-9, `${v}: A ${apart(r, 1)} V, B ${apart(r, 2)} V from WASM`);
  }
});

test('tline: r set on an ideal line while running makes it the lossy line with the waves in flight kept, as WASM', { skip: noWasm }, () => {
  const d = lineDoc(undefined, { z0: 50, td: 1e-7, len: 50 });
  const r = both(d, 1.5e-6, ['A', 'B'], 5e-7, { js: e => e.setParam('T1', 'r', 2), wasm: w => w.setParam('T1', 'r', 2) });
  // before: the ideal model kept (r ignored), then 0.2 V apart at 0.6 us
  assert.ok(apart(r, 1) < 1e-9 && apart(r, 2) < 1e-9, `A ${apart(r, 1)} V, B ${apart(r, 2)} V from WASM`);
});

test('edit: a capacitor added on a charged net starts at the net voltage (engine.rs init_from), as WASM', { skip: noWasm }, () => {
  // RC charging from 1 V through 1 kOhm (tau 1 ms); at 0.5 ms the edit gives the capacitor a new id (a new part on the same
  // nets) and swaps an inductor for a new one: the node goes on from 0.33 V
  const mk = (cid, lid) => {
    const parts = [
      P('V1', 'vpulse', [[0, 0], [0, 10]], { v1: 0, v2: 1, delay: 1e-4, rise: 1e-7, fall: 1e-7, width: 1, period: 2 }),
      P('R1', 'res', [[0, 0], [6, 0]], { r: 1e3 }), P(cid, 'cap', [[6, 0], [6, 10]], { c: 1e-6 }),
      P('R5', 'res', [[0, 0], [12, 0]], { r: 100 }), P(lid, 'ind', [[12, 0], [12, 10]], { l: 1e-2 }),
      P('G', 'gnd', [[0, 10]]),
    ];
    return doc('rc', 1e-5, parts, [[0, 10, 6, 10], [6, 10, 12, 10]], [['M', [6, 0]], ['P', [12, 0]]]);
  };
  const d = mk('C1', 'L5'), d2 = mk('C7', 'L6');
  const r = both(d, 1.5e-3, ['M', 'P'], 5e-4, { js: e => e.edit(structuredClone(d2)), wasm: w => w.edit(JSON.stringify(d2)) });
  // the RC's closed form 1 - exp(-(t - 0.1 ms) / 1 ms) up to the edit, and after it as WASM (before: M fell to 0.011 V)
  const m0 = at(r.j, 5e-4, 1);
  assert.ok(Math.abs(m0 - (1 - Math.exp(-0.4))) < 1e-3, `M ${m0} V at the edit`);
  assert.ok(at(r.j, 5.2e-4, 1) > m0, `M ${at(r.j, 5.2e-4, 1)} V after the edit, ${m0} V before it`);
  assert.ok(apart(r, 1) < 1e-9 && apart(r, 2) < 1e-9, `M ${apart(r, 1)} V, P ${apart(r, 2)} V from WASM`);
});

test('edit: a circuit with a speaker and an IGBT takes an edit while running (it threw in Transducer.lte), as WASM', { skip: noWasm }, () => {
  // 10 V into 5 ohm switched by an IGBT, a speaker on a 1 kHz sine; at 0.25 ms (IGBT on) the load resistor gets a new id
  const mk = rid => {
    const parts = [
      P('VC', 'vdc', [[0, 0], [0, 10]], { v: 10 }), P(rid, 'res', [[0, 0], [6, 0]], { r: 5 }),
      P('Q1', 'igbt', [[6, 0], [12, 0], [6, 10]], {}),
      P('VG', 'vpulse', [[12, 0], [12, 10]], { v1: 0, v2: 15, delay: 1e-4, rise: 1e-7, fall: 1e-7, width: 2e-4, period: 4e-4 }),
      P('VS', 'vsin', [[18, 0], [18, 10]], { amp: 1, freq: 1e3 }), P('SP1', 'speaker', [[18, 0], [18, 10]], {}),
      P('G', 'gnd', [[0, 10]]),
    ];
    return doc('ig', 1e-6, parts, [[0, 10, 6, 10], [6, 10, 12, 10], [12, 10, 18, 10]], [['C', [6, 0]], ['S', [18, 0]]]);
  };
  const d = mk('RL'), d2 = mk('RL2');
  const r = both(d, 1e-3, ['C', 'S'], 2.5e-4, { js: e => e.edit(structuredClone(d2)), wasm: w => w.edit(JSON.stringify(d2)) });
  assert.ok(Math.abs(at(r.j, 3e-4, 1) - at(r.j, 2.4e-4, 1)) < 1e-6, `C ${at(r.j, 3e-4, 1)} V after the edit, ${at(r.j, 2.4e-4, 1)} V before`);
  assert.ok(apart(r, 1) < 1e-6, `C ${apart(r, 1)} V from WASM`);
});

test('every part type, and every variant the examples use, placed bare: no ground, a ground elsewhere, at rest: neither engine throws (beta hunt HN12: a bare buzzer, speaker or csa threw TypeError in the JS load and halted the live view)', { skip: noWasm }, async () => {
  const mods = await Promise.all(['/src/engine/js/devices.ts', '/src/engine/js/j1/index.ts', '/src/engine/js/j2/index.ts', '/src/engine/js/j4/index.ts', '/src/engine/js/j6/index.ts'].map(m => load(m)));
  const pairs = new Map();
  for (const m of mods) for (const k of ['DEVICES', 'J1_DEVICES', 'J2_DEVICES', 'J4_DEVICES', 'J6_DEVICES', 'J2_OVERRIDE', 'J6_OVERRIDE']) for (const t of Object.keys(m[k] ?? {})) pairs.set(t + '|', [t, undefined]);
  const walk = d => { for (const f of fs.readdirSync(d)) { const q = path.join(d, f); if (fs.statSync(q).isDirectory()) walk(q); else if (f.endsWith('.bsc')) for (const p of JSON.parse(fs.readFileSync(q, 'utf8')).parts) if (p.variant) pairs.set(p.type + '|' + p.variant, [p.type, p.variant]); } };
  walk(path.join(root, 'examples'));
  assert.ok(pairs.size > 250, `${pairs.size} types and variants`);
  const part = (ty, v, k) => P('X1', ty, Array.from({ length: k }, (_, i) => [4 * i, 0]), {}, v ? { variant: v } : {});
  // the pin count WASM asks for (its "needs N" refusal), else the first count it takes
  const pinCount = (ty, v) => {
    for (let k = 1; k <= 64; k++) {
      try { new wasm.Engine(JSON.stringify(doc('p', 1e-6, [part(ty, v, k)], [], []))).free(); return k; } catch (e) { const m = /needs (\d+)/.exec(String(e?.message ?? e)); if (m) return +m[1]; }
    }
    return 2;
  };
  const threw = [];
  for (const [ty, v] of pairs.values()) {
    if (ty === 'gnd') continue;
    const k = pinCount(ty, v);
    for (const sc of ['bare', 'ground', 'ground at rest']) {
      const parts = [part(ty, v, k)];
      if (sc !== 'bare') parts.push(P('G1', 'gnd', [[1000, 1000]]));
      const d = doc('b', 1e-6, parts, [], [], sc.endsWith('rest') ? { start: 'rest' } : {});
      const what = `${ty}${v ? ' ' + v : ''} (${sc})`;
      // WASM refuses some of them (no ground): an EngineError with its message, never a crash of the module
      try { const e = new wasm.Engine(JSON.stringify(d)); e.setDt(1e-6); e.advance(2e-5, 1e9); e.frame(); e.free(); } catch (e) { if (/TypeError|RuntimeError|unreachable/.test(String(e)) || !String(e?.message ?? '').length) threw.push(`WASM ${what}: ${e}`); }
      try {
        const j = new JsEngine();
        const ld = j.load(structuredClone(d));
        if (!ld.some(x => x.severity === 'error')) { j.setDt(1e-6); j.advance(2e-5, 500); j.frame(); j.edit(structuredClone(d)); j.advance(2e-5, 500); j.frame(); }
      } catch (e) { threw.push(`JS ${what}: ${String(e).slice(0, 120)}`); }
    }
  }
  assert.deepEqual(threw, []);
});
