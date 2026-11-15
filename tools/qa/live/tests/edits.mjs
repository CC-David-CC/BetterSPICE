// LV-ED1 (setParam mid-run), LV-ED3 (frequency / period edits keep the phase), LV-ED4 (topology edits), LV-LR4 (time
// accumulation on WASM and the JS fallback; native in identity.mjs).
// Reference after an edit: the "restart reference" (catalogue 5.3): Simulate of the edited circuit from t = 0 with uic,
// every capacitor's ic = its voltage and every inductor's ic = its current in the live engine at the edit; the live
// trace after the edit must follow it within the Exact limits (smooth: 0.5 % of range for V, 1 % for I). No jump larger
// than 1e-6 of the range where physics has none (a capacitor's voltage, an inductor's current, a source's phase).
import { check, loadWasm, viteLoad, interp, TOL, WINDOW } from '../lib.mjs';

const JUMP = 1e-6;
const P = (id, type, pins, p) => ({ id, type, pins, ...(p ? { p } : {}) });
/** Small test circuits on a 4-unit grid: V1 at x = 0, nodes A (x = 4), B (x = 8), ground row y = 4. */
function circuit(kind, extra = []) {
  const parts = [P('V1', 'vdc', [[0, 0], [0, 4]], { v: 5 }), P('G1', 'gnd', [[0, 4]])];
  const wires = [[0, 4, 4, 4], [4, 4, 8, 4], [8, 4, 12, 4]];
  if (kind === 'rc') parts.push(P('R1', 'res', [[0, 0], [4, 0]], { r: 1000 }), P('C1', 'cap', [[4, 0], [4, 4]], { c: 1e-6 }));
  if (kind === 'rl') parts.push(P('R1', 'res', [[0, 0], [4, 0]], { r: 100 }), P('L1', 'ind', [[4, 0], [4, 4]], { l: 0.1 }));
  if (kind === 'rlc') parts.push(P('R1', 'res', [[0, 0], [4, 0]], { r: 50 }), P('L1', 'ind', [[4, 0], [8, 0]], { l: 0.01 }), P('C1', 'cap', [[8, 0], [8, 4]], { c: 1e-6 }));
  parts.push(...extra);
  return { bsc: 1, name: kind, sim: { dt: 1e-6, speed: 1e-3, start: 'rest' }, parts, wires, labels: [{ name: 'A', at: [4, 0] }, { name: 'B', at: [8, 0] }], probes: [] };
}
const clone = d => JSON.parse(JSON.stringify(d));
const withParam = (d, id, key, v) => { const x = clone(d); const p = x.parts.find(q => q.id === id); p.p = { ...(p.p ?? {}), [key]: v }; return x; };

/** The live state of each capacitor (V across) and inductor (I through) of `doc` in an engine frame. */
function stateOf(e, doc) {
  const f = e.frame(); const nop = e.netOfPoint(); const ids = [...e.partIds()];
  const net = pt => { const k = nop instanceof Map ? nop.get(pt.join(',')) : nop[pt.join(',')]; return k === undefined ? 0 : f.nodeV[k]; };
  const st = {};
  for (const p of doc.parts) {
    if (p.type === 'cap') st[p.id] = net(p.pins[0]) - net(p.pins[1]);
    if (p.type === 'ind') { const k = ids.indexOf(p.id); st[p.id] = k >= 0 && f.pinI[k] ? f.pinI[k][0] : 0; }
  }
  return st;
}
/** The live trace of V(A), V(B) and the current of each two-terminal part from now for `span` s, a row every step. */
function trace(e, span, names) {
  const nn = e.netNames(); const ids = [...e.partIds()];
  const nets = [], parts = [], cols = [];
  for (const n of names) { const mv = /^V\((.*)\)$/.exec(n), mi = /^I\((.*)\)$/.exec(n); if (mv && nn.includes(mv[1])) { nets.push(nn.indexOf(mv[1])); cols.push(n); } else if (mi && ids.includes(mi[1])) { parts.push(ids.indexOf(mi[1]) >>> 0); } }
  const icols = names.filter(n => /^I\(/.test(n) && ids.includes(n.slice(2, -1)));
  e.setSampler(Int32Array.from(nets), Uint32Array.from(parts), 1e-300);
  const W = 1 + nets.length + parts.length; const rows = [];
  const t0 = e.frame().t; let t = t0;
  while (t < t0 + span) { const r = e.advance(span / 100, 1e9); t = r.t; const k = e.sampledLen(); const o = new Float64Array(k); e.takeSamples(o); for (const x of o) rows.push(x); if (r.stopped) break; }
  const N = rows.length / W; const out = { t: new Float64Array(N), s: {} };
  for (let k = 0; k < N; k++) out.t[k] = rows[k * W] - t0;
  [...cols, ...icols].forEach((n, c) => { const v = new Float64Array(N); for (let k = 0; k < N; k++) v[k] = rows[k * W + 1 + c]; out.s[n] = v; });
  return out;
}
/** Live after the edit vs the restart reference: worst |difference| / range per signal (tube of 3 live steps). */
function vsRestart(m, live, doc2, state, span, dt) {
  const d = clone(doc2); delete d.sim.start;
  for (const p of d.parts) if (state[p.id] !== undefined) p.p = { ...(p.p ?? {}), ic: state[p.id] };
  const w = m.tran(JSON.stringify(d), span, dt / 4);
  const ref = { t: w.t, s: Object.fromEntries(w.series.map(x => [x.name, x.values])) };
  let worst = 0, at = '';
  for (const n of Object.keys(live.s)) {
    const rv = ref.s[n]; if (!rv) continue;
    let mn = Infinity, mx = -Infinity; for (const x of rv) { mn = Math.min(mn, x); mx = Math.max(mx, x); }
    const scale = Math.max(mx - mn, 0.01 * Math.max(Math.abs(mn), Math.abs(mx)), n.startsWith('I(') ? 1e-6 : 1e-3);
    const lim = n.startsWith('I(') ? TOL.exact.smoothI : TOL.exact.smoothV;
    for (let k = 1; k < WINDOW.points; k++) {
      const t = span * k / (WINDOW.points - 1) * 0.98;
      const a = interp(ref.t, rv, t); let dd = Math.abs(a - interp(live.t, live.s[n], t));
      for (let j = -3; j <= 3 && dd > 0; j++) dd = Math.min(dd, Math.abs(a - interp(live.t, live.s[n], t + j * dt)));
      const r = dd / scale / lim; if (r > worst) { worst = r; at = `${n} ${(dd / scale).toExponential(2)} of range at ${t.toExponential(2)} s after the edit`; }
    }
  }
  return { ratio: worst, at };
}

function editCase(m, name, doc1, te, apply, doc2, span) {
  const id = name; const t0 = performance.now();
  const e = new m.Engine(JSON.stringify(doc1)); e.setDt(doc1.sim.dt);
  let t = 0; while (t < te) t = e.advance(te - t, 1e9).t;
  const before = stateOf(e, doc1);
  try { apply(e); } catch (err) { e.free(); return check(id, false, `the edit was refused: ${String(err.message).slice(0, 200)}`); }
  const after = stateOf(e, doc2);
  // no jump: every capacitor / inductor that survives keeps its voltage / current
  let jump = 0, who = '';
  for (const k of Object.keys(before)) if (after[k] !== undefined) { const r = Math.abs(after[k] - before[k]) / Math.max(Math.abs(before[k]), 1e-3); if (r > jump) { jump = r; who = `${k}: ${before[k]} -> ${after[k]}`; } }
  const names = ['V(A)', 'V(B)', ...doc2.parts.filter(p => ['res', 'cap', 'ind'].includes(p.type)).map(p => `I(${p.id})`)];
  const live = trace(e, span, names); e.free();
  const r = vsRestart(m, live, doc2, after, span, doc1.sim.dt);
  const fails = [];
  if (jump > JUMP) fails.push(`jump ${jump.toExponential(2)} (${who})`);
  if (r.ratio > 1) fails.push(`after the edit ${r.ratio.toFixed(2)}x the Exact limit: ${r.at}`);
  return check(id, !fails.length, fails.join('; ') || `no jump (${jump.toExponential(1)}), follows the restart reference at ${(r.ratio * 100).toFixed(1)} % of the limit`, performance.now() - t0);
}

export function items(tier) {
  return [{ kind: 'ed1' }, { kind: 'ed3' }, { kind: 'ed4' }, { kind: 'lr4' }];
}

/** Failing checks with what they found (new findings of this suite, not yet in the D table; the lead gives them ids). */
const FOUND = {
  'LV-ED1:rc:R1.r=10:2': 'D46 (after an edit the live engine goes on at its full step; a fresh Simulate starts with small steps): ',
};
export async function run(it) {
  const res = await run0(it);
  for (const c of res) if (!c.ok && FOUND[c.id]) c.msg = FOUND[c.id] + c.msg;
  return res;
}
async function run0(it) {
  const m = await loadWasm();
  const res = [];
  if (it.kind === 'ed1') {
    const te = 7.3e-4, span = 3e-3;
    const edits = [['rc', 'R1', 'r', 2200], ['rc', 'C1', 'c', 4.7e-7], ['rc', 'V1', 'v', 3.3], ['rl', 'R1', 'r', 47], ['rl', 'L1', 'l', 0.22], ['rl', 'V1', 'v', 12],
      ['rlc', 'R1', 'r', 10], ['rlc', 'L1', 'l', 0.0047], ['rlc', 'C1', 'c', 2.2e-6], ['rlc', 'V1', 'v', 1], ['rc', 'R1', 'r', 10], ['rlc', 'C1', 'c', 1e-7]];
    // rc R1 = 10 (tau = 10 live steps): failed while the step after an edit was the full live step at order 1 (D46)
    edits.forEach(([kind, id, key, v], k) => {
      const d1 = circuit(kind); const d2 = withParam(d1, id, key, v);
      res.push(editCase(m, `LV-ED1:${kind}:${id}.${key}=${v}${k >= 10 ? ':2' : ''}`, d1, te, e => e.setParam(id, key, v), d2, span));
    });
    // hunt HL2: a value that rebuilds the part (a capacitor's ESR typed in the Inspector, setParam's rebuild path) keeps the
    // live max step the page set (setDt: the timebase and Live quality), as the in-place path does; it went back to the
    // document's sim.dt, 100 times the step set here, and the page does not send it again after a parameter
    for (const [id, key, v] of [['R1', 'r', 1100], ['C1', 'esr', 0.1]]) {
      const name = `LV-ED1:setDt step kept after setParam ${id}.${key}=${v}`; const t0 = performance.now();
      const d = { ...circuit('rc'), sim: { dt: 1e-5, speed: 1e-3 } };
      const e = new m.Engine(JSON.stringify(d)); e.setDt(1e-7);
      let t = 0; while (t < 1e-4) t = e.advance(1e-4 - t, 1e9).t;
      e.setParam(id, key, v);
      e.setSampler(Int32Array.from([e.netNames().indexOf('A')]), new Uint32Array(0), 1e-300);
      const tE = e.frame().t; while (e.frame().t < tE + 5e-5) e.advance(1e-5, 1e9);
      const o = new Float64Array(e.sampledLen()); e.takeSamples(o); e.free();
      let big = 0, pt = tE; for (let j = 0; j < o.length; j += 2) { big = Math.max(big, o[j] - pt); pt = o[j]; }
      res.push(check(name, big <= 1e-7 * (1 + 1e-9), `largest step after the edit ${big.toExponential(3)} s, setDt 1e-7 s (the document's sim.dt 1e-5 s)`, performance.now() - t0));
    }
    // a slider drag (rampParam, the scope's and the Inspector's sliders while running): the value moves linearly over the
    // span live.rs ramp_param documents (the first span times RAMP_LEAD 2, here 200 us) and ends exactly on the value
    // given, so the part is then as if it had been set directly. Only LV-ED6 ran ramps before, native against WASM, which
    // a ramp ending short of its value passes (hunt HL negative control: 2 % short passed the whole quick tier).
    {
      const name = 'LV-ED1:rampParam V1.v 5 -> 2 over 200 us ends on the value'; const t0 = performance.now();
      const d = { ...circuit('rc'), sim: { dt: 1e-6, speed: 1e-3 } };
      const e = new m.Engine(JSON.stringify(d)); e.setDt(1e-6); const k = e.netNames().indexOf('A');
      const kin = e.netNames().indexOf('N@0,0'), vin = () => e.frame().nodeV[kin];
      let t = 0; while (t < 1e-4) t = e.advance(1e-4 - t, 1e9).t;
      const tR = e.frame().t; e.rampParam('V1', 'v', 2, 1e-4, 1e-3);
      let worstLin = 0, mono = true, prev = vin();
      while (e.frame().t < tR + 3e-4) {
        e.advance(1e-6, 1e9); const tt = e.frame().t - tR, v = vin();
        if (v > prev + 1e-12) mono = false; prev = v;
        // the linear ramp at the engine's steps: the value given before a step is the ramp's at the step's end
        if (tt < 2e-4) worstLin = Math.max(worstLin, Math.abs(v - (5 - 3 * tt / 2e-4)));
      }
      const end = vin(); const vA = e.frame().nodeV[k]; e.free();
      const fails = [];
      if (end !== 2) fails.push(`V1 ends at ${end} V, not 2 V`);
      if (!mono) fails.push('the ramp went back up');
      // values are given at most 1024 times a ramp: within 3 / 1024 V of the line, plus a step
      if (worstLin > 3 / 1024 + 3 * 1e-6 / 2e-4) fails.push(`${worstLin.toExponential(2)} V off the linear ramp`);
      res.push(check(name, !fails.length, fails.join('; ') || `ends on 2 V exactly, within ${worstLin.toExponential(2)} V of the linear ramp, V(A) ${vA.toFixed(4)} V`, performance.now() - t0));
    }
  } else if (it.kind === 'ed4') {
    const te = 6.1e-4, span = 3e-3;
    const rc = circuit('rc');
    const add = (d, part) => { const x = clone(d); x.parts.push(part); return x; };
    const cases = [
      ['add R2 across C1', rc, add(rc, P('R2', 'res', [[4, 0], [4, 4]], { r: 2000 }))],
      ['add C2 across C1 (starts at the plate voltage)', rc, add(rc, P('C2', 'cap', [[4, 0], [4, 4]], { c: 2.2e-6 }))],
      ['remove R1 (C1 holds)', rc, { ...clone(rc), parts: clone(rc).parts.filter(p => p.id !== 'R1') }],
      ['add a second stage R2 + C2', rc, add(add(rc, P('R2', 'res', [[4, 0], [8, 0]], { r: 1000 })), P('C2', 'cap', [[8, 0], [8, 4]], { c: 1e-6 }))],
      ['C1 gets an ESR (rebuild)', rc, withParam(rc, 'C1', 'esr', 5)],
      ['C1 gets an ESL (rebuild)', rc, withParam(rc, 'C1', 'esl', 1e-8)],
      ['rlc: L1 gets a DCR (rebuild)', circuit('rlc'), withParam(circuit('rlc'), 'L1', 'dcr', 2)],
      ['rl: add a parallel inductor with a DCR', circuit('rl'), add(circuit('rl'), P('L2', 'ind', [[4, 0], [4, 4]], { l: 0.1, dcr: 1 }))],
    ];
    for (const [name, d1, d2] of cases) res.push(editCase(m, `LV-ED4:${name}`, d1, te, e => e.edit(JSON.stringify(d2)), d2, span));
  } else if (it.kind === 'ed3') res.push(...ed3(m));
  else if (it.kind === 'lr4') res.push(...await lr4(m));
  return res;
}

/** A source alone on a resistor; V(A) is the source's value. */
const src = (type, p) => ({ bsc: 1, name: 'src', sim: { dt: 1e-6, speed: 1e-3 }, parts: [P('V1', type, [[4, 0], [4, 4]], p), P('R1', 'res', [[4, 0], [8, 0]], { r: 1000 }), P('G1', 'gnd', [[4, 4]])], wires: [[4, 4, 8, 4]], labels: [{ name: 'A', at: [4, 0] }], probes: [] });

function ed3(m) {
  const res = [];
  const va = e => { const k = e.netNames().indexOf('A'); return e.frame().nodeV[k]; };
  // sines: after a frequency edit at te the source is amp sin(2 pi f1 te + 2 pi f2 (t - te)) (degrees of phase kept)
  for (const [f1, f2, amp, label] of [[1000, 1010, 5, 'up 1 %'], [1000, 730, 2, 'down'], [50, 5000, 1, 'x100']]) {
    const id = `LV-ED3:vsin ${f1} -> ${f2} Hz ${label}`; const t0 = performance.now();
    const e = new m.Engine(JSON.stringify(src('vsin', { amp, freq: f1 }))); e.setDt(1e-6);
    let t = 0; const te = 0.123456; while (t < te) t = e.advance(te - t, 1e9).t;
    const tE = e.frame().t; const ph = 2 * Math.PI * f1 * tE; const before = va(e);
    e.setParam('V1', 'freq', f2);
    let worst = 0, jump = Math.abs(va(e) - before);
    const span = 3 / f2;
    while (e.frame().t < tE + span) { e.advance(span / 300, 1e9); const tt = e.frame().t; worst = Math.max(worst, Math.abs(va(e) - amp * Math.sin(ph + 2 * Math.PI * f2 * (tt - tE)))); }
    e.free();
    res.push(check(id, worst <= JUMP * 2 * amp && jump <= JUMP * 2 * amp, `largest difference from the phase-kept sine ${(worst / (2 * amp)).toExponential(2)} of range, jump at the edit ${(jump / (2 * amp)).toExponential(2)}`, performance.now() - t0));
  }
  // the step after a frequency edit (hunt HL1): the edited sine's own limit, 20 steps a cycle (sources.rs Wave::max_step),
  // as a fresh run and `edit` take it. The values above are the source's own at each step, exact however long the step,
  // so only the steps show it: a 50 Hz sine at a 33 us live step raised to 10 kHz kept the 33 us step (3 a cycle) after
  // setParam, the Inspector's path, and the scope drew a triangle of three points a cycle.
  for (const how of ['setParam', 'edit']) {
    const id = `LV-ED3:vsin 50 Hz -> 10 kHz at a 33 us step (${how}): 20 steps a cycle`; const t0 = performance.now();
    const doc = f => ({ ...src('vsin', { amp: 1, freq: f }), sim: { dt: 3.3e-5, speed: 0.02 } });
    const e = new m.Engine(JSON.stringify(doc(50))); e.setDt(3.3e-5);
    let t = 0; while (t < 0.01) t = e.advance(0.01 - t, 1e9).t;
    if (how === 'setParam') e.setParam('V1', 'freq', 1e4); else e.edit(JSON.stringify(doc(1e4)));
    e.setSampler(Int32Array.from([e.netNames().indexOf('A')]), new Uint32Array(0), 1e-300);
    const tE = e.frame().t; while (e.frame().t < tE + 1e-3) e.advance(1e-4, 1e9);
    const o = new Float64Array(e.sampledLen()); e.takeSamples(o); e.free();
    let big = 0, pt = tE; for (let j = 0; j < o.length; j += 2) { big = Math.max(big, o[j] - pt); pt = o[j]; }
    const lim = 1 / (20 * 1e4);
    res.push(check(id, big <= lim * (1 + 1e-9), `largest step after the edit ${big.toExponential(3)} s, the sine's limit ${lim.toExponential(3)} s`, performance.now() - t0));
  }
  // a later amplitude edit keeps the cycle the frequency edit kept
  {
    const id = 'LV-ED3:vsin amplitude edit after a frequency edit'; const amp = 5;
    const e = new m.Engine(JSON.stringify(src('vsin', { amp, freq: 1000 }))); e.setDt(1e-6);
    let t = 0; while (t < 0.0507) t = e.advance(0.0507 - t, 1e9).t;
    const tE = e.frame().t; const ph = 2 * Math.PI * 1000 * tE;
    e.setParam('V1', 'freq', 1200);
    while (e.frame().t < tE + 0.0011) e.advance(1e-4, 1e9);
    const tA = e.frame().t; e.setParam('V1', 'amp', 2.5);
    let worst = 0;
    while (e.frame().t < tA + 0.003) { e.advance(1e-5, 1e9); const tt = e.frame().t; worst = Math.max(worst, Math.abs(va(e) - 2.5 * Math.sin(ph + 2 * Math.PI * 1200 * (tt - tE)))); }
    e.free();
    res.push(check(id, worst <= JUMP * 2 * amp, `largest difference ${(worst / (2 * amp)).toExponential(2)} of range`));
  }
  // square / pulse: the next edges come where the cycle fraction at the edit says, with the new period
  for (const [type, p, key, v, period2] of [['vsquare', { vlo: 0, vhi: 5, freq: 1000, duty: 0.5 }, 'freq', 1100, 1 / 1100], ['vpulse', { v1: 0, v2: 5, width: 3e-4, period: 1e-3, rise: 1e-9, fall: 1e-9 }, 'period', 1.25e-3, 1.25e-3]]) {
    const id = `LV-ED3:${type} ${key} edit keeps the place in the cycle`; const t0 = performance.now();
    const e = new m.Engine(JSON.stringify(src(type, p))); e.setDt(1e-6);
    let t = 0; while (t < 0.12345) t = e.advance(0.12345 - t, 1e9).t;
    const tE = e.frame().t; const frac = ((tE / 1e-3) % 1 + 1) % 1;
    e.setParam('V1', key, v);
    // edge time: the 2.5 V crossing, interpolated between the two engine steps around it (a row every step: the frames
    // after each 1 us advance are up to a step apart and put a 1 ns edge half a step late, which was the NEW-L4 / D47
    // finding: the engine lands on both corners of the edge)
    const edges = []; let pv = va(e), pt = tE;
    e.setSampler(Int32Array.from([e.netNames().indexOf('A')]), new Uint32Array(0), 1e-300);
    while (e.frame().t < tE + 3 * period2) {
      e.advance(1e-6, 1e9); const o = new Float64Array(e.sampledLen()); e.takeSamples(o);
      for (let j = 0; j + 1 < o.length; j += 2) { const tt = o[j], x = o[j + 1]; if (!(tt > pt)) continue; if ((pv > 2.5) !== (x > 2.5)) edges.push([pt + (tt - pt) * (2.5 - pv) / (x - pv) - tE, x > 2.5]); pv = x; pt = tt; }
    }
    e.free();
    // the high part of the cycle is duty (square) or width / period (pulse) of it, measured from the cycle start
    // (a pulse's width is a time, a square's duty a fraction of the new period)
    const hiFrac = type === 'vsquare' ? 0.5 : 3e-4 / 1e-3, hiTime = type === 'vsquare' ? 0.5 * period2 : 3e-4;
    const fallAt = (hiFrac - frac) * period2, riseAt = (1 - frac) * period2;
    const want = (frac < hiFrac ? [[fallAt, false], [riseAt, true]] : [[riseAt, true], [riseAt + hiTime, false]]);
    const bad = want.map(([w, h], k) => edges[k] && edges[k][1] === h ? Math.abs(edges[k][0] - w) : Infinity);
    const worst = Math.max(...bad);
    // 1 ns edges on breakpoints: the interpolated crossing within 2 ns (the rise / fall time) + 1e-6 of the period
    res.push(check(id, worst <= 2e-9 + JUMP * period2, `edges ${edges.slice(0, 2).map(x => x[0].toExponential(4)).join(', ')} s after the edit, the kept cycle fraction ${frac.toFixed(4)} wants ${want.map(x => x[0].toExponential(4)).join(', ')} s`, performance.now() - t0));
  }
  // setDt while running (the timebase or Live quality changed, core.ts applyDt / tuneDt): the steps follow the new max step
  // at once, finer and coarser (hunt HL negative control: a finer step ignored passed every other check)
  {
    const id = 'LV-ED3:setDt while running takes the new max step'; const t0 = performance.now();
    const e = new m.Engine(JSON.stringify(src('vsin', { amp: 1, freq: 50 }))); e.setDt(1e-4);
    e.setSampler(Int32Array.from([e.netNames().indexOf('A')]), new Uint32Array(0), 1e-300);
    const span = (tt, want) => {
      e.takeSamples(new Float64Array(e.sampledLen()));
      const tA = e.frame().t; while (e.frame().t < tA + tt) e.advance(tt / 10, 1e9);
      const o = new Float64Array(e.sampledLen()); e.takeSamples(o);
      let big = 0, pt = tA; for (let j = 0; j < o.length; j += 2) { big = Math.max(big, o[j] - pt); pt = o[j]; }
      return `${big.toExponential(3)} s (want ${want.toExponential(1)})${big <= want * (1 + 1e-9) && big >= want * 0.5 ? '' : ' BAD'}`;
    };
    let t = 0; while (t < 0.01) t = e.advance(0.01 - t, 1e9).t;
    const a = span(2e-3, 1e-4); e.setDt(1e-6); const b = span(1e-4, 1e-6); e.setDt(5e-5); const c = span(2e-3, 5e-5); e.free();
    res.push(check(id, ![a, b, c].some(x => x.endsWith('BAD')), `largest steps: at 1e-4 ${a}, after setDt(1e-6) ${b}, after setDt(5e-5) ${c}`, performance.now() - t0));
  }
  // the logic analyzer (Live::set_logic): a channel's edge is where the voltage crosses its threshold, on the straight line
  // between the two steps around it (live.rs LogicWatch); a 1 V/ms ramp through 2.5 V crosses at exactly 2.5 ms after its start
  {
    const id = 'LV-ED3:logic channel edge at the threshold crossing'; const t0 = performance.now();
    const e = new m.Engine(JSON.stringify({ ...src('vpwl', { points: [[0, 0], [1e-3, 0], [6e-3, 5]] }), sim: { dt: 3.3e-4, speed: 0.1 } })); e.setDt(3.3e-4);
    e.setLogic(Int32Array.from([e.netNames().indexOf('A')]), Float64Array.from([2.5]));
    let t = 0; while (t < 8e-3) t = e.advance(8e-3 - t, 1e9).t;
    const lg = [...e.takeLogic()]; e.free();
    const up = []; for (let j = 3; j + 2 < lg.length + 1; j += 3) if (lg[j + 2] === 1) up.push(lg[j]);
    const err = up.length === 1 ? Math.abs(up[0] - 3.5e-3) : Infinity;
    res.push(check(id, err <= 1e-12, `rising edges ${up.map(x => x.toExponential(6)).join(', ') || 'none'}, the ramp crosses 2.5 V at 3.5e-3 s`, performance.now() - t0));
  }
  return res;
}

/** LV-LR4: after N advances the engine time is what the steps add up to: WASM rows one per step, strictly increasing,
 *  the last at the frame time, the frame at least the time asked for; the JS fallback's reported simTime adds up to
 *  its frame time exactly (no lost or doubled slices). */
async function lr4(m) {
  const res = [];
  const docs = [['rc', circuit('rc')], ['rlc', circuit('rlc')], ['vsquare', src('vsquare', { vlo: 0, vhi: 5, freq: 1000, duty: 0.3 })]];
  for (const [name, d] of docs) {
    const e = new m.Engine(JSON.stringify(d)); const k0 = e.netNames().indexOf('A');
    e.setSampler(Int32Array.from([k0]), new Uint32Array(0), 1e-300);
    let steps = 0, rows = 0, last = -Infinity, asked = 0, bad = '';
    for (let k = 0; k < 997; k++) {
      const s = k % 3 === 0 ? 3.7e-6 : 1.3e-5; asked += s;
      const r = e.advance(s, k % 11 === 5 ? 3 : 1e9); steps += r.steps;
      const n = e.sampledLen(); const o = new Float64Array(n); e.takeSamples(o);
      for (let j = 0; j < n; j += 2) { if (!(o[j] > last)) { bad = `row time ${o[j]} after ${last}`; break; } last = o[j]; rows++; }
      if (bad) break;
    }
    const ft = e.frame().t; e.free();
    if (!bad && rows !== steps) bad = `${rows} rows for ${steps} steps`;
    if (!bad && last !== ft) bad = `last row ${last}, frame ${ft}`;
    res.push(check(`LV-LR4:wasm:${name}`, !bad, bad || `${steps} steps, ${rows} rows, frame t ${ft} (asked ${asked.toPrecision(6)}, budget-cut slices included)`));
  }
  const { JsEngine } = await viteLoad('/src/engine/js/JsEngine.ts');
  for (const [name, d] of docs) {
    // the JS engine takes engine.rs's steps (the first ones a hundredth of the live step, shorter ones after an event or a
    // breakpoint), so the time is no longer steps x dt: as for WASM, every step is a row (onStep), the rows strictly
    // increase, the last is the frame time, and the reported simTime adds up to it; whole live steps are asked for
    const js = new JsEngine(); js.load(clone(d)); js.setDt(1e-6);
    let acc = 0, sum = 0, steps = 0, rows = 0, last = -Infinity, bad = ''; const t0 = js.frame().t;
    js.onStep = () => { const t = js.frame().t; if (!(t > last) && !bad) bad = `row time ${t} after ${last}`; last = t; rows++; };
    for (let k = 0; k < 997; k++) { acc += k % 3 === 0 ? 3.7e-6 : 1.3e-5; const a = js.advance(acc, 1e6); acc -= a.simTime; sum += a.simTime; steps += a.steps; if (acc < -1e-6 + 1e-15) bad ||= `carried ${acc} below -dt`; }
    js.onStep = null;
    const ft = js.frame().t - t0;
    if (!bad && rows !== steps) bad = `${rows} rows for ${steps} steps`;
    if (!bad && last !== js.frame().t) bad = `last row ${last}, frame ${js.frame().t}`;
    if (!bad && !(Math.abs(ft - sum) <= 1e-12 * Math.max(ft, 1e-9))) bad = `frame t ${ft}, simTime sum ${sum}`;
    res.push(check(`LV-LR4:js:${name}`, !bad, bad || `frame t ${ft} = simTime sum ${sum}, ${steps} steps, ${rows} rows, carried ${acc.toExponential(2)} s`));
  }
  return res;
}
