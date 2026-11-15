// Page-side code against the engine: LV-FA1 (Live quality Fast holds exactly the sines above 1000 / timebase at their
// mean), LV-PR1 (probe values = the engine's numbers at that time), LV-PR2 (scope rows keep each bin's extremes, the
// trace statistics = the same numbers computed from the rows). ui/src modules through vite ssrLoadModule.
import { check, loadWasm, viteLoad, readText, short, examples } from '../lib.mjs';

export function items(tier) { return [{ kind: 'fa1' }, { kind: 'pr1' }, { kind: 'pr2' }]; }

export async function run(it) {
  const m = await loadWasm();
  if (it.kind === 'fa1') return fa1(m);
  if (it.kind === 'pr1') return pr1(m);
  if (it.kind === 'pr2') return pr2(m);
  return [];
}

const P = (id, type, pins, p) => ({ id, type, pins, ...(p ? { p } : {}) });
/** Sine sources side by side, each on its own 1 k load: V<k> at x = 6k, its node labelled S<k>. */
function sines(list) {
  const parts = [], labels = [], wires = [];
  list.forEach(([type, p], k) => {
    const x = 6 * k;
    parts.push(P(`V${k}`, type, [[x, 0], [x, 4]], p), P(`R${k}`, 'res', [[x, 0], [x + 4, 0]], { r: 1000 }), P(`G${k}`, 'gnd', [[x, 4]]));
    wires.push([x + 4, 0, x + 4, 4], [x + 4, 4, x, 4]); labels.push({ name: `S${k}`, at: [x, 0] });
  });
  return { bsc: 1, name: 'sines', sim: { dt: 1e-6, speed: 1e-3 }, parts, wires, labels, probes: [] };
}

async function fa1(m) {
  const res = [];
  const { LiveCore } = await viteLoad('/src/engine/live/core.ts');
  const docs = [
    ['threshold at 1 ms/s', 1e-3, sines([['vsin', { amp: 1, freq: 2e6, offset: 0.5 }], ['vsin', { amp: 2, freq: 1e6 }], ['vsin', { amp: 1, freq: 999e3 }], ['vsin', { amp: 0, freq: 5e6, offset: 1 }], ['isin', { amp: 1e-3, freq: 3e6 }]])],
    ['defaults (5 V, 50 Hz) at 10 ms/s', 1e-2, sines([['vsin', {}], ['vsin', { freq: 200e3 }], ['vsin', { freq: 100e3, phase: 30 }]])],
    ['at 1 s/s', 1, sines([['vsin', { amp: 1, freq: 1001, offset: -2 }], ['vsin', { amp: 1, freq: 1000 }], ['vsin', { amp: 3, freq: 60 }]])],
    ['at 1 us/s', 1e-6, sines([['vsin', { amp: 1, freq: 2e9 }], ['vsin', { amp: 1, freq: 5e8 }]])],
  ];
  // and every example with a sine source at its own timebase
  for (const f of examples()) { const d = JSON.parse(readText(f)); if (d.parts.some(p => p.type === 'vsin' || p.type === 'isin')) docs.push([short(f), d.sim?.speed > 0 ? d.sim.speed : 1e-3, d]); if (docs.length >= 14) break; }
  for (const [name, speed, doc] of docs) {
    const core = new LiveCore(() => {});
    core.quality = 'fast'; core.speed = speed;
    const out = core.liveDoc(doc);
    const above = 1000 / speed; let bad = ''; let held = 0;
    for (const [k, p] of doc.parts.entries()) {
      const q = out.parts[k]; const pp = p.p ?? {};
      const f = typeof pp.freq === 'number' ? pp.freq : 50, a = typeof pp.amp === 'number' ? pp.amp : (p.type === 'vsin' ? 5 : 1e-3);
      const hold = (p.type === 'vsin' || p.type === 'isin') && f > above && a !== 0;
      if (hold) {
        held++;
        if (q.p.amp !== 0 || q.p.freq !== 0 || q.p.phase !== 0 || q.p.offset !== pp.offset) { bad = `${p.id} held as ${JSON.stringify(q.p)}`; break; }
        if (JSON.stringify({ ...q.p, amp: pp.amp, freq: pp.freq, phase: pp.phase }) !== JSON.stringify({ ...pp, amp: pp.amp, freq: pp.freq, phase: pp.phase })) { bad = `${p.id}: other keys changed`; break; }
      } else if (JSON.stringify(q) !== JSON.stringify(p)) { bad = `${p.id} (${f} Hz, limit ${above} Hz) changed: ${JSON.stringify(q.p)}`; break; }
    }
    // the held sources run at exactly their offset in the engine (bit for bit), the others as in Exact
    if (!bad && held && name.startsWith('threshold')) {
      const e = new m.Engine(JSON.stringify(out)); e.setDt(1e-9); const nn = e.netNames();
      for (let k = 0; k < 20; k++) e.advance(1e-8, 1e9);
      const f = e.frame();
      const v0 = f.nodeV[nn.indexOf('S0')], v3 = f.nodeV[nn.indexOf('S3')];
      if (v0 !== 0.5) bad = `held 2 MHz sine reads ${v0} V, its offset is 0.5 V`;
      else if (v3 !== 1) bad = `an amp 0 sine (not held) reads ${v3} V, offset 1 V`;
      e.free();
    }
    res.push(check(`LV-FA1:${name}`, !bad, bad || `${held} of ${doc.parts.filter(p => p.type === 'vsin' || p.type === 'isin').length} sines held (above ${above.toExponential(2)} Hz), the rest unchanged`));
  }
  return res;
}

/** Frame object as the page builds it (engine/wasm.ts): node voltages, pin currents per part, netOfPoint as a Map. */
function pageFrame(e) {
  const f = e.frame(); const nop = e.netOfPoint();
  return { t: f.t, nodeV: f.nodeV, pinI: f.pinI, netOfPoint: nop instanceof Map ? nop : new Map(Object.entries(nop).map(([k, v]) => [k, Number(v)])) };
}

async function pr1(m) {
  const res = [];
  const { probeValue, probePin } = await viteLoad('/src/engine/probe.ts');
  const files = ['examples/power-and-drives/three-phase-inverter-six-step.bsc', 'examples/protection/reverse-polarity-nmos.bsc', 'examples/electromechanical/pptc-short-circuit.bsc', 'examples/displays/charlieplexing-3-pins-6-leds.bsc'];
  for (const f of files) {
    const doc = JSON.parse(readText(f));
    const e = new m.Engine(readText(f)); const nop = pageFrame(e).netOfPoint; const ids = doc.parts.map(p => p.id);
    // the scope's own path: a sampler row per step for every probed net and pin
    const nets = [], parts = [], cols = [];
    const netAt = pt => nop.get(`${pt[0]},${pt[1]}`);
    for (const p of doc.probes) {
      if (p.kind === 'v' || p.kind === 'vd') { for (const pt of [p.at, p.kind === 'vd' ? p.ref : null]) if (pt && netAt(pt) !== undefined && !nets.includes(netAt(pt))) nets.push(netAt(pt)); }
      if (p.kind === 'i') { const k = ids.indexOf(p.part); if (k >= 0) parts.push((k | (probePin(p) << 24)) >>> 0); }
    }
    e.setSampler(Int32Array.from(nets), Uint32Array.from(parts), 1e-300);
    const W = 1 + nets.length + parts.length;
    const stop = doc.sim?.simulate?.stop ?? 5e-3;
    let bad = '', n = 0;
    for (let s = 0; s < 6 && !bad; s++) {
      e.advance(stop / 30, 1e9);
      const k = e.sampledLen(); const o = new Float64Array(k); e.takeSamples(o);
      const row = o.subarray(k - W); const fr = pageFrame(e);
      if (row[0] !== fr.t) { bad = `last row at ${row[0]}, frame at ${fr.t}`; break; }
      for (const p of doc.probes) {
        const got = probeValue(p, fr, doc); let want;
        if (p.kind === 'v') want = row[1 + nets.indexOf(netAt(p.at))];
        else if (p.kind === 'vd') want = row[1 + nets.indexOf(netAt(p.at))] - (netAt(p.ref) === undefined ? NaN : row[1 + nets.indexOf(netAt(p.ref))]);
        else if (p.kind === 'i') { const k2 = ids.indexOf(p.part); want = row[1 + nets.length + parts.indexOf((k2 | (probePin(p) << 24)) >>> 0)]; }
        else continue;
        n++;
        if (!Object.is(got, want) && !(Number.isNaN(got) && Number.isNaN(want))) { bad = `probe ${p.label ?? p.kind} (${p.kind}) at t = ${fr.t}: page ${got}, engine row ${want}`; break; }
      }
    }
    e.free();
    res.push(check(`LV-PR1:${short(f)}`, !bad, bad || `${n} probe readings (${[...new Set(doc.probes.map(p => p.kind))].join(', ')}) = the engine's rows bit for bit`));
  }
  return res;
}

/** Independent statistics of the rows (trapezoid mean / RMS, extremes, rising mid crossings with 10 % hysteresis). */
function myStats(x, v) {
  let mn = Infinity, mx = -Infinity, s = 0, q = 0, w = 0;
  for (let k = 0; k < v.length; k++) { mn = Math.min(mn, v[k]); mx = Math.max(mx, v[k]); if (k) { const dt = x[k] - x[k - 1]; if (dt > 0) { s += (v[k] + v[k - 1]) / 2 * dt; q += (v[k] ** 2 + v[k - 1] ** 2) / 2 * dt; w += dt; } } }
  const mid = (mn + mx) / 2, pp = mx - mn, rises = []; let armed = false;
  for (let k = 1; k < v.length; k++) { if (v[k] < mid - 0.1 * pp) armed = true; if (armed && v[k - 1] < mid && v[k] >= mid) { rises.push(x[k - 1] + (x[k] - x[k - 1]) * (mid - v[k - 1]) / (v[k] - v[k - 1] || 1)); armed = false; } }
  const freq = rises.length >= 2 ? (rises.length - 1) / (rises[rises.length - 1] - rises[0]) : NaN;
  return { min: mn, max: mx, avg: s / w, rms: Math.sqrt(q / w), pp, freq };
}

async function pr2(m) {
  const res = [];
  const { traceStats } = await viteLoad('/src/panels/scope/trace-stats.ts');
  const { columnRange } = await viteLoad('/src/panels/analysis/decimate.ts');
  const files = ['examples/basics/rc-charge.bsc', 'examples/oscillators/555-astable.bsc', 'examples/switching-converters/buck-12v-to-5v.bsc', 'examples/basics/lc-tank.bsc', 'examples/oscillators/ring-oscillator.bsc', 'examples/digital-and-mixed/dff-frequency-divider.bsc'].filter(f => { try { readText(f); return true; } catch { return false; } });
  for (const f of files) {
    const json = readText(f); const doc = JSON.parse(json); const stop = doc.sim?.simulate?.stop ?? 5e-3;
    const span = Math.min(stop, 2e-3 * (doc.sim?.speed ?? 1e-3) / 1e-3);
    // two identical engines: rows every step, and rows folded into bins (the scope at its pixel spacing)
    const a = new m.Engine(json), b = new m.Engine(json); const nn = [...a.netNames()];
    // the first labelled net that moves (the scope's usual trace)
    const net = nn.indexOf((doc.labels ?? []).map(l => l.name).find(n => nn.includes(n) && n !== '0') ?? nn[1]);
    const bin = span / 500;
    a.setSampler(Int32Array.from([net]), new Uint32Array(0), 1e-300); b.setSampler(Int32Array.from([net]), new Uint32Array(0), bin);
    const ra = [], rb = [];
    let t = 0; while (t < span) { t = a.advance(span / 50, 1e9).t; b.advance(span / 50, 1e9); for (const [e, r] of [[a, ra], [b, rb]]) { const k = e.sampledLen(); const o = new Float64Array(k); e.takeSamples(o); for (const x of o) r.push(x); } }
    a.free(); b.free();
    const xa = ra.filter((_, k) => k % 2 === 0), va = ra.filter((_, k) => k % 2 === 1);
    // the folding rule of the engine's StepSampler (crates/bs-engine/src/live.rs), redone here on the per-step rows: a
    // step as long as a bin is its own row; shorter steps fold into bins, each giving its lowest and highest value as
    // two rows (in the order they came) at the bin's first and last step
    const want = []; let n = 0, t0 = 0, lo = 0, hi = 0, tlo = 0, thi = 0, prev = 0;
    const flushTo = t1 => { const loFirst = tlo <= thi; want.push(t0, loFirst ? lo : hi); if (t1 > t0) want.push(t1, loFirst ? hi : lo); n = 0; };
    for (let k = 0; k < xa.length; k++) {
      const t = xa[k], v = va[k], h = t - prev; prev = t;
      if (h >= bin) { if (n > 0) flushTo(Math.max(t0, tlo, thi)); want.push(t, v); continue; }
      if (n === 0) { t0 = t; lo = hi = v; tlo = thi = t; } else { if (v < lo) { lo = v; tlo = t; } if (v > hi) { hi = v; thi = t; } }
      n++;
      if (t - t0 >= bin) flushTo(t);
    }
    let bad = '';
    for (let k = 0; k < rb.length && !bad; k++) if (!Object.is(rb[k], want[k])) bad = `folded row ${k >> 1} (${k % 2 ? 'value' : 'time'}): engine ${rb[k]}, the rule gives ${want[k]}`;
    if (!bad && rb.length + 4 < want.length) bad = `${rb.length / 2} folded rows, the rule gives ${want.length / 2}`;
    res.push(check(`LV-PR2:bins:${short(f)}`, !bad, bad || `${rb.length / 2} folded rows of ${xa.length} steps = the folding rule bit for bit (bin ${bin.toExponential(2)} s)`));
    // the trace statistics of the rows = the same numbers computed here
    const ts = traceStats(xa, va), my = myStats(xa, va);
    let sbad = '';
    for (const k of ['min', 'max', 'pp']) if (ts[k] !== my[k]) sbad += `${k} ${ts[k]} vs ${my[k]}; `;
    for (const k of ['avg', 'rms']) if (Math.abs(ts[k] - my[k]) > 1e-12 * Math.max(1, Math.abs(my[k]))) sbad += `${k} ${ts[k]} vs ${my[k]}; `;
    if (!(Number.isNaN(ts.freq) && Number.isNaN(my.freq)) && Math.abs(ts.freq - my.freq) > 1e-9 * Math.abs(my.freq)) sbad += `freq ${ts.freq} vs ${my.freq}; `;
    res.push(check(`LV-PR2:stats:${short(f)}`, !sbad, sbad || `min ${my.min.toPrecision(5)} max ${my.max.toPrecision(5)} avg ${my.avg.toPrecision(5)} rms ${my.rms.toPrecision(5)} freq ${my.freq.toPrecision(5)}`));
    // a pixel column of the plot covers the extremes of the samples inside it
    let cbad = '';
    for (let c = 0; c < 200 && !cbad; c++) {
      const x0 = span * c / 200, x1 = span * (c + 1) / 200; const [lo, hi] = columnRange(xa, va, x0, x1);
      // the plot keeps float32 envelopes: a sample may lie one float32 rounding outside
      const e32 = x => Math.abs(x) * 1.2e-7 + 1e-30;
      for (let k = 0; k < xa.length; k++) if (xa[k] >= x0 && xa[k] <= x1 && (va[k] < lo - e32(lo) || va[k] > hi + e32(hi))) { cbad = `column ${c}: sample ${va[k]} outside ${lo} .. ${hi}`; break; }
    }
    res.push(check(`LV-PR2:columns:${short(f)}`, !cbad, cbad || '200 plot columns cover every sample inside them'));
  }
  return res;
}
