// J6 group D: the node tests of this group's ports (see ../js-fallback-j6.test.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
const here = path.dirname(fileURLToPath(import.meta.url));
import { JsEngine, wasm, noWasm, P, doc, example, jsRun, wasmRun, at, worstAt, assertClose, rising, falling, since, withSet, VT } from './harness.mjs';

/** wasmRun, but stopping on the first accepted step at or past `stop` (the JS run's last time: with the same steps the frames,
 *  and so the readouts, are then at the same time; the JS engine ends a chunk before a step that would pass it, the WASM
 *  engine on the step that does) */
function wasmTo(d, stop, nets, pins = []) {
  const e = new wasm.Engine(JSON.stringify(d));
  e.setDt(d.sim.dt);
  const nn = e.netNames(), ix = nets.map(n => nn.indexOf(n));
  assert.ok(ix.every(k => k >= 0), `nets ${nets} in ${nn}`);
  const pp = pins.map(([id, k]) => d.parts.findIndex(p => p.id === id) | (k << 24));
  e.setSampler(Int32Array.from(ix), Uint32Array.from(pp), 1e-300);
  const f0 = e.frame(), out = [[f0.t, ...ix.map(k => f0.nodeV[k]), ...pins.map(([id, k]) => f0.pinI[d.parts.findIndex(p => p.id === id)][k])]], w = ix.length + pp.length + 1;
  const take = () => { const n = e.sampledLen(), b = new Float64Array(n); e.takeSamples(b); for (let j = 0; j < n; j += w) out.push(Array.from(b.subarray(j, j + w))); };
  while (e.frame().t < stop * (1 - 1e-13)) { e.advance(Math.min(d.sim.dt * 50, stop * (1 - 1e-13) - e.frame().t), 1e9); take(); }
  take();
  const frame = e.frame(), extra = JSON.parse(JSON.stringify(frame.extra ?? {})), logs = e.takeLogs?.() ?? [];
  e.free();
  return { rows: out, frame: { t: frame.t, extra }, logs };
}

// ------------------------------------------------------------------ audio.rs Transducer: speaker, buzzer
{
  /** a source V1 (vsin / vdc / vpulse) on node A, the transducer X1 from A to ground */
  const tdoc = (type, variant, p, src, sp) => doc(`${type}-${variant ?? ''}`, 1e-5, [
    P('V1', src, [[0, 0], [0, 10]], sp), P('X1', type, [[0, 0], [0, 10]], p, variant ? { variant } : {}), P('G1', 'gnd', [[0, 10]]),
  ], [], [['A', [0, 0]]]);

  test('speaker: the Thiele-Small network on a 1 V sine at fs, current within 1e-9 A of WASM at every step, the settled amplitude 1 / |Z(fs)|, the power readout as WASM', { skip: noWasm }, () => {
    const d = tdoc('speaker', undefined, {}, 'vsin', { amp: 1, freq: 150 });
    const j = jsRun(d, 0.12, ['A'], [['X1', 0]]), w = wasmTo(d, j.frame.t, ['A'], [['X1', 0]]);
    assert.ok(Math.abs(j.frame.t - w.frame.t) < 1e-15, `frames at ${j.frame.t} and ${w.frame.t} s`);
    assertClose(j.rows, w.rows, ['A', 'I(X1)'], [1e-12, 1e-9]);
    // re = 0.8 z = 6.4, le = 0.1 mH, Res = re qms / qes = 24: at fs the parallel Lces and Cmes cancel, Z = re + j w le + Res
    const Z = Math.hypot(6.4 + 24, 2 * Math.PI * 150 * 0.1e-3);
    let amp = 0; for (const r of j.rows) if (r[0] > 0.12 - 1 / 150) amp = Math.max(amp, Math.abs(r[2]));
    assert.ok(Math.abs(amp - 1 / Z) < 2e-3 / Z, `amplitude ${amp} A against 1 / |Z| = ${1 / Z} A`);
    const pj = j.frame.extra.X1, pw = w.frame.extra.X1;
    assert.ok(Math.abs(pj.p - pw.p) < 1e-12 && Math.abs(pj.spl - pw.spl) < 1e-9, `readouts ${JSON.stringify(pj)} against WASM ${JSON.stringify(pw)}`);
    // the averaged input power is near the real power 0.5 / |Z|^2 Re(Z) at resonance
    assert.ok(Math.abs(pj.p - 0.5 * 30.4 / (Z * Z)) < 0.05 * 0.5 * 30.4 / (Z * Z), `p ${pj.p} W against ${0.5 * 30.4 / (Z * Z)} W`);
  });

  test('speaker: a 5 V DC source draws 5 / (re + 1 uOhm), and W_RATING comes once the averaged power passes p_rated, as WASM', { skip: noWasm }, () => {
    const d = tdoc('speaker', undefined, { p_rated: 2 }, 'vdc', { v: 5 });
    const j = jsRun(d, 0.1, ['A'], [['X1', 0]]), w = wasmRun(d, 0.1, ['A'], [['X1', 0]]);
    assertClose(j.rows, w.rows, ['A', 'I(X1)'], [1e-12, 1e-9]);
    const i = j.rows[j.rows.length - 1][2];
    assert.ok(Math.abs(i - 5 / (6.4 + 1e-6)) < 1e-9, `I ${i} A against ${5 / (6.4 + 1e-6)} A`);
    const wr = j.warn.filter(x => x.code === 'W_RATING');
    assert.equal(wr.length, 1, JSON.stringify(j.warn));
    assert.match(wr[0].message, /^X1 power .* exceeds p_rated = 2 W\.$/);
  });

  for (const [variant, src, sp, tol] of [['magnetic', 'vsin', { amp: 3, freq: 2700 }, 1e-9], ['piezo', 'vpulse', { v1: 0, v2: 5, period: 250e-6, width: 125e-6, rise: 1e-6, fall: 1e-6 }, 1e-8], ['active', 'vpulse', { v1: 0, v2: 5, period: 20e-3, width: 10e-3, rise: 1e-5, fall: 1e-5 }, 1e-9], ['active_piezo', 'vsin', { amp: 6, freq: 50 }, 1e-9]]) {
    test(`buzzer ${variant}: current within ${tol} A of WASM at every step, spl and f as WASM`, { skip: noWasm }, () => {
      const d = tdoc('buzzer', variant, {}, src, sp);
      const j = jsRun(d, 0.04, ['A'], [['X1', 0]]), w = wasmTo(d, j.frame.t, ['A'], [['X1', 0]]);
      assert.ok(Math.abs(j.frame.t - w.frame.t) < 1e-15, `frames at ${j.frame.t} and ${w.frame.t} s`);
      assertClose(j.rows, w.rows, ['A', 'I(X1)'], [1e-9, tol]);
      const ej = j.frame.extra.X1, ew = w.frame.extra.X1;
      assert.ok(Math.abs(ej.spl - ew.spl) < 1e-9 && ej.f === ew.f, `readouts ${JSON.stringify(ej)} against WASM ${JSON.stringify(ew)}`);
    });
  }

  test('buzzer active: 5 V draws i_rated (30 mA) with the 2 % ripple at f0, reverse is open (1 nS)', { skip: noWasm }, () => {
    const d = tdoc('buzzer', 'active', {}, 'vsin', { amp: 5, freq: 10 });
    const j = jsRun(d, 0.1, ['A'], [['X1', 0]]);
    // near the crest (25 ms): v = 5 V, s = sigmoid(2 / 0.05) = 1, i = 30 mA (1 + 0.02 sin(2 pi 2700 t)) + 5 nA
    const k = j.rows.findIndex(r => r[0] >= 25e-3), [t, v, i] = j.rows[k];
    const want = Math.max(v, 0) / (5 / 30e-3) / (1 + Math.exp(-(v - 3) / 0.05)) * (1 + 0.02 * Math.sin(2 * Math.PI * 2700 * t)) + 1e-9 * v;
    assert.ok(Math.abs(i - want) < 1e-12, `I ${i} A at ${t} s against ${want} A`);
    const kr = j.rows.findIndex(r => r[0] >= 75e-3), [, vr, ir] = j.rows[kr];
    assert.ok(Math.abs(ir - 1e-9 * vr) < 1e-15, `reverse ${ir} A at ${vr} V`);
  });
}

/** a circuit from parts on named nets: [id, type, [net per pin], p, extra]; net "0" is ground, every other net a point
 *  with a label of its name */
function circ(name, dt, parts) {
  const nets = [...new Set(parts.flatMap(q => q[2]))].filter(n => n !== '0');
  const pt = n => (n === '0' ? [0, 100] : [4 * (nets.indexOf(n) + 1), 0]);
  const ps = parts.map(([id, type, pins, p = {}, extra = {}]) => P(id, type, pins.map(pt), p, extra));
  ps.push(P('G0', 'gnd', [[0, 100]]));
  return doc(name, dt, ps, [], nets.map(n => [n, pt(n)]));
}
/** both engines on the same circuit: rows of every net in `names`, frames at the same time */
function both(d, stop, names, pins = []) {
  const j = jsRun(d, stop, names, pins), w = wasmTo(d, j.frame.t, names, pins);
  return { j, w };
}

// ------------------------------------------------------------------ iface.rs LvlShift, Rs485, Rs232, Isolator
{
  const pulse = (v2, period, delay = 0, extra = {}) => ({ v1: 0, v2, delay, rise: 2e-9, fall: 2e-9, width: period / 2, period, ...extra });
  const step = (v1, v2, delay) => ({ v1, v2, delay, rise: 2e-9, fall: 2e-9, width: 1, period: 2 });

  test('lvlshift 1t45: DIR high drives B from VCCB through 15 ohm, tpd after A crosses its LVC threshold, as WASM', { skip: noWasm }, () => {
    const d = circ('ls1', 1e-7, [
      ['VA', 'vdc', ['VCCA', '0'], { v: 1.8 }], ['VB', 'vdc', ['VCCB', '0'], { v: 5 }], ['VD', 'vdc', ['DIR', '0'], { v: 1.8 }],
      ['VI', 'vpulse', ['A', '0'], pulse(1.8, 2e-6, 0.2e-6)], ['RL', 'res', ['B', '0'], { r: 10e3 }],
      ['U1', 'lvlshift', ['VCCA', '0', 'A', 'B', 'DIR', 'VCCB'], {}, { variant: '1t45' }],
    ]);
    const { j, w } = both(d, 6e-6, ['A', 'B'], [['U1', 3], ['U1', 5]]);
    assertClose(j.rows, w.rows, ['A', 'B', 'I(B)', 'I(VCCB)'], [1e-9, 1e-6, 1e-9, 1e-9]);
    // the high level: VCCB behind 15 ohm into 10 kOhm
    assert.ok(Math.abs(at(j.rows, 1.1e-6, 2) - 5 * 10e3 / 10015) < 1e-6, `B high ${at(j.rows, 1.1e-6, 2)} V`);
    // A crosses the LVC threshold at 1.8 V (0.5 (0.35 + 0.65) 1.8 = 0.9 V), B's edge starts tpd = 5 ns later
    const ta = rising(j.rows, 0.9, 1), tb = rising(j.rows, 2.5, 2), tw = rising(w.rows, 2.5, 2);
    assert.equal(tb.length, tw.length);
    tb.forEach((t, k) => {
      assert.ok(Math.abs(t - tw[k]) < 1e-12, `edge ${k} at ${t} s, WASM ${tw[k]} s`);
      assert.ok(t - ta[k] > 5e-9 && t - ta[k] < 5e-9 + 2e-9, `edge ${k} ${t - ta[k]} s after A`);
    });
  });

  test('lvlshift 2t45: DIR low drives A from B (VCCA), DIR going high while running turns the channels round, as WASM', { skip: noWasm }, () => {
    const d = circ('ls2', 1e-7, [
      ['VA', 'vdc', ['VCCA', '0'], { v: 3.3 }], ['VB', 'vdc', ['VCCB', '0'], { v: 5 }], ['VD', 'vpulse', ['DIR', '0'], step(0, 3.3, 3e-6)],
      ['VI', 'vpulse', ['S', '0'], pulse(5, 2e-6, 0.3e-6)], ['RS', 'res', ['S', 'B1'], { r: 1e3 }], ['RL', 'res', ['A1', '0'], { r: 10e3 }],
      ['RA2', 'res', ['A2', '0'], { r: 10e3 }], ['RB2', 'res', ['B2', '0'], { r: 10e3 }],
      ['U1', 'lvlshift', ['VCCA', 'A1', 'A2', '0', 'DIR', 'B2', 'B1', 'VCCB'], {}, { variant: '2t45' }],
    ]);
    const { j, w } = both(d, 6e-6, ['A1', 'B1', 'A2', 'B2']);
    assertClose(j.rows, w.rows, ['A1', 'B1', 'A2', 'B2'], 1e-6);
    // B -> A while DIR is low: A1 high = 3.3 V behind 15 ohm into 10 kOhm
    assert.ok(Math.abs(at(j.rows, 1.2e-6, 1) - 3.3 * 10e3 / 10015) < 1e-6, `A1 ${at(j.rows, 1.2e-6, 1)} V`);
    // DIR high: A1 is an input loaded by 10 kOhm only
    assert.ok(at(j.rows, 5.2e-6, 1) < 1e-3, `A1 after the turn ${at(j.rows, 5.2e-6, 1)} V`);
  });

  for (const variant of ['txs2', 'txs8']) {
    test(`lvlshift ${variant}: the pass FET between the 1.8 V and 3.3 V sides with r_pu pull-ups, OE low isolates them, as WASM`, { skip: noWasm }, () => {
      const names = variant === 'txs2' ? ['VCCA', 'VCCB', 'OE', '0', 'A1', 'A2', 'B1', 'B2'] : ['VCCA', 'VCCB', 'OE', '0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8'];
      const d = circ(variant, 1e-7, [
        ['VA', 'vdc', ['VCCA', '0'], { v: 1.8 }], ['VB', 'vdc', ['VCCB', '0'], { v: 3.3 }], ['VO', 'vpulse', ['OE', '0'], step(1.8, 0, 6e-6)],
        // a driver pulling A1 through 100 ohm
        ['VI', 'vpulse', ['S', '0'], { v1: 1.8, v2: 0, delay: 1e-6, rise: 10e-9, fall: 10e-9, width: 1e-6, period: 2e-6 }], ['RS', 'res', ['S', 'A1'], { r: 100 }],
        ['U1', 'lvlshift', names, {}, { variant }],
      ]);
      const { j, w } = both(d, 9e-6, ['A1', 'B1', 'A2', 'B2', 'OE']);
      assertClose(j.rows, w.rows, ['A1', 'B1', 'A2', 'B2', 'OE'], 1e-6);
      // idle channel 2: each side on its 10 kOhm pull-up, joined by the pass FET nearly off (above VCCA - 0.6 V):
      // (3.3 - vb) / 10k = g (vb - va) = (va - 1.8) / 10k, g = sigmoid((1.8 - 0.6 - smin(va, vb, 0.02)) / 0.05) / 20 + 1 nS
      const va = at(j.rows, 3e-6, 3), vb = at(j.rows, 3e-6, 4), m = 0.5 * (va + vb - Math.sqrt((va - vb) ** 2 + 0.02 ** 2));
      const g = 1 / 20 / (1 + Math.exp(-(1.8 - 0.6 - m) / 0.05)) + 1e-9;
      assert.ok(Math.abs((va - 1.8) / 1e4 - g * (vb - va)) < 1e-12 && Math.abs((3.3 - vb) / 1e4 - g * (vb - va)) < 1e-12, `A2 ${va} V, B2 ${vb} V, pass ${g} S`);
      assert.ok(va - 1.8 < 5e-3 && 3.3 - vb < 5e-3, `A2 ${va} V, B2 ${vb} V near their supplies`);
      // A1 pulled low: B1 follows it down through the 20 ohm pass FET against its 10 kOhm pull-up
      assert.ok(at(j.rows, 1.5e-6, 2) < 0.1, `B1 while A1 is low ${at(j.rows, 1.5e-6, 2)} V`);
      // OE low from 6 us: B1 stays at 3.3 V though A1 is low again at 7 us
      assert.ok(Math.abs(at(j.rows, 7.5e-6, 2) - 3.3) < 1e-3 && at(j.rows, 7.5e-6, 1) < 0.1, `isolated: A1 ${at(j.rows, 7.5e-6, 1)} V, B1 ${at(j.rows, 7.5e-6, 2)} V`);
    });
  }

  for (const failsafe of [0, 1]) {
    test(`rs485 failsafe ${failsafe}: DI into 54 ohm gives vod 2 V (the closed form with the 12 kOhm bias), RO follows, as WASM`, { skip: noWasm }, () => {
      const d = circ('485', 1e-7, [
        ['VC', 'vdc', ['VCC', '0'], { v: 5 }], ['VI', 'vpulse', ['DI', '0'], { v1: 0, v2: 5, delay: 0.5e-6, rise: 2e-9, fall: 2e-9, width: 1e-6, period: 2e-6 }],
        ['VE', 'vpulse', ['DE', '0'], step(5, 0, 6e-6)], ['RT', 'res', ['A', 'B'], { r: 54 }],
        ['U1', 'rs485', ['RO', '0', 'DE', 'DI', '0', 'A', 'B', 'VCC'], { failsafe }],
      ]);
      const { j, w } = both(d, 8e-6, ['A', 'B', 'RO']);
      assertClose(j.rows, w.rows, ['A', 'B', 'RO'], 1e-6);
      // each line: mid +- vod' / 2 behind 25 ohm, 12 kOhm to mid (24 kOhm to each rail), 54 ohm between:
      // (vod' / 2 - x) / 25 = x / 12k + 2 x / 54
      const vs = 2 * (54 + 50) / 54 / 2, x = vs / 25 / (1 / 25 + 1 / 12e3 + 2 / 54);
      const vab = at(j.rows, 1.2e-6, 1) - at(j.rows, 1.2e-6, 2);
      assert.ok(Math.abs(vab - 2 * x) < 1e-6, `vab ${vab} V against ${2 * x} V`);
      assert.ok(Math.abs(2 * x - 2) < 0.02, `vod into 54 ohm ${2 * x} V`);
      assert.ok(at(j.rows, 1.2e-6, 3) > 4.9 && at(j.rows, 2.2e-6, 3) < 0.1, `RO ${at(j.rows, 1.2e-6, 3)} / ${at(j.rows, 2.2e-6, 3)} V`);
      // DE low from 6 us: the bus idles at 0 V differential, read high only with failsafe
      if (failsafe) assert.ok(at(j.rows, 7.8e-6, 3) > 4.9, `RO on the idle bus ${at(j.rows, 7.8e-6, 3)} V`);
      assert.ok(Math.abs(j.frame.extra.U1.vab - w.frame.extra.U1.vab) < 1e-9 && j.frame.extra.U1.ro === w.frame.extra.U1.ro, `readouts ${JSON.stringify(j.frame.extra.U1)} against ${JSON.stringify(w.frame.extra.U1)}`);
    });
  }

  for (const [variant, vPump] of [['max3232', 0], ['max232', 6]]) {
    test(`rs232 ${variant}${vPump ? ' v_pump 6 V' : ''}: the pumps, an inverting driver looped into its receiver, the closed-form levels, as WASM`, { skip: noWasm }, () => {
      const d = circ('232', 1e-6, [
        ['VC', 'vdc', ['VCC', '0'], { v: 3.3 }], ['VI', 'vpulse', ['T1IN', '0'], { v1: 0, v2: 3.3, delay: 20e-6, rise: 20e-9, fall: 20e-9, width: 40e-6, period: 80e-6 }],
        ['VT2', 'vdc', ['T2IN', '0'], { v: 3.3 }],
        ['U1', 'rs232', ['C1P', 'VP', 'C1M', 'C2P', 'C2M', 'VM', 'T2OUT', 'R2IN', 'R2OUT', 'T2IN', 'T1IN', 'R1OUT', 'LOOP', 'LOOP', '0', 'VCC'], vPump ? { v_pump: vPump } : {}, { variant }],
      ]);
      const { j, w } = both(d, 200e-6, ['VP', 'VM', 'LOOP', 'R1OUT', 'T2OUT'], [['U1', 15]]);
      assertClose(j.rows, w.rows, ['VP', 'VM', 'LOOP', 'R1OUT', 'T2OUT', 'I(VCC)'], [1e-6, 1e-6, 1e-6, 1e-6, 1e-6, 1e-9]);
      // T1IN low: T1OUT = V+ - 1 behind 300 ohm into R1IN's 5 kOhm, V+ = (2 VCC - 1 or v_pump) behind 200 ohm with that load
      const vs = vPump || 2 * 3.3 - 1, vp = (vs + 200 / 5300) / (1 + 200 / 5300), lo = (vp - 1) * 5000 / 5300;
      assert.ok(Math.abs(at(j.rows, 10e-6, 1) - vp) < 1e-5, `V+ ${at(j.rows, 10e-6, 1)} V against ${vp} V`);
      assert.ok(Math.abs(at(j.rows, 10e-6, 3) - lo) < 1e-5, `T1OUT ${at(j.rows, 10e-6, 3)} V against ${lo} V`);
      // the receiver inverts back: R1OUT low while T1OUT is high, high (3.3 V) while it is low
      assert.ok(at(j.rows, 10e-6, 4) < 0.05 && at(j.rows, 50e-6, 4) > 3.25, `R1OUT ${at(j.rows, 10e-6, 4)} / ${at(j.rows, 50e-6, 4)} V`);
    });
  }

  test('isolator 2ch across a 10 V ground shift: OUTA = GND2 + VCC2 behind 50 ohm, tpd after INA, as WASM', { skip: noWasm }, () => {
    const d = circ('iso2', 1e-8, [
      ['V1', 'vdc', ['VCC1', '0'], { v: 3.3 }], ['VG', 'vdc', ['GND2', '0'], { v: 10 }], ['V2', 'vdc', ['VCC2', 'GND2'], { v: 5 }],
      ['VI', 'vpulse', ['INA', '0'], pulse(3.3, 1e-6, 0.1e-6)], ['VJ', 'vdc', ['INB', '0'], { v: 0 }],
      ['RA', 'res', ['OUTA', 'GND2'], { r: 1e3 }], ['RB', 'res', ['OUTB', 'GND2'], { r: 1e3 }],
      ['U1', 'isolator', ['VCC1', 'INA', 'INB', '0', 'GND2', 'OUTB', 'OUTA', 'VCC2'], {}, { variant: '2ch' }],
    ]);
    const { j, w } = both(d, 3e-6, ['OUTA', 'OUTB', 'INA'], [['U1', 7]]);
    assertClose(j.rows, w.rows, ['OUTA', 'OUTB', 'INA', 'I(VCC2)'], [1e-6, 1e-6, 1e-9, 1e-9]);
    assert.ok(Math.abs(at(j.rows, 0.5e-6, 1) - (10 + 5 * 1e3 / 1050)) < 1e-5, `OUTA high ${at(j.rows, 0.5e-6, 1)} V`);
    assert.ok(Math.abs(at(j.rows, 0.5e-6, 2) - 10) < 1e-5, `OUTB low ${at(j.rows, 0.5e-6, 2)} V`);
    const ti = rising(j.rows, 1.65, 3), to = rising(j.rows, 12.5, 1), tw = rising(w.rows, 12.5, 1);
    assert.equal(to.length, tw.length);
    to.forEach((t, k) => { assert.ok(Math.abs(t - tw[k]) < 1e-12, `edge ${k} ${t} s, WASM ${tw[k]} s`); assert.ok(t - ti[k] > 10e-9 && t - ti[k] < 12e-9, `OUTA ${t - ti[k]} s after INA`); });
  });

  test('isolator 4ch: EN2 low leaves the outputs off, high lets INA..IND through, as WASM', { skip: noWasm }, () => {
    const d = circ('iso4', 1e-8, [
      ['V1', 'vdc', ['VCC1', '0'], { v: 5 }], ['V2', 'vdc', ['VCC2', '0'], { v: 3.3 }], ['VE', 'vpulse', ['EN2', '0'], step(0, 3.3, 1e-6)],
      ['VI', 'vpulse', ['INA', '0'], pulse(5, 0.8e-6, 0.1e-6)], ['VJ', 'vdc', ['INB', '0'], { v: 5 }], ['VK', 'vdc', ['INC', '0'], { v: 0 }], ['VL', 'vpulse', ['IND', '0'], pulse(5, 0.5e-6)],
      ['RA', 'res', ['OUTA', '0'], { r: 1e3 }], ['RB', 'res', ['OUTB', '0'], { r: 1e3 }], ['RC', 'res', ['OUTC', 'VCC2'], { r: 1e3 }], ['RD', 'res', ['OUTD', '0'], { r: 1e3 }],
      ['U1', 'isolator', ['VCC1', '0', 'INA', 'INB', 'INC', 'IND', 'EN2', '0', 'OUTD', 'OUTC', 'OUTB', 'OUTA', 'VCC2'], {}, { variant: '4ch' }],
    ]);
    const { j, w } = both(d, 3e-6, ['OUTA', 'OUTB', 'OUTC', 'OUTD']);
    assertClose(j.rows, w.rows, ['OUTA', 'OUTB', 'OUTC', 'OUTD'], 1e-6);
    assert.ok(at(j.rows, 0.5e-6, 2) < 1e-6, `OUTB disabled ${at(j.rows, 0.5e-6, 2)} V`);
    assert.ok(Math.abs(at(j.rows, 2e-6, 2) - 3.3 * 1e3 / 1050) < 1e-5 && Math.abs(at(j.rows, 2e-6, 3) - 3.3 / 1050 * 50) < 1e-5, `OUTB ${at(j.rows, 2e-6, 2)} V, OUTC ${at(j.rows, 2e-6, 3)} V`);
    assert.equal(j.frame.extra.U1.in, w.frame.extra.U1.in);
  });

  test('isolator i2c: a low on SDA2 pulls SDA1 to 0.65 V through 200 ohm against its pull-up, a low on SCL1 pulls SCL2 to 0 V, as WASM', { skip: noWasm }, () => {
    const d = circ('isoi2c', 1e-8, [
      ['V1', 'vdc', ['VCC1', '0'], { v: 3.3 }], ['V2', 'vdc', ['VCC2', '0'], { v: 5 }],
      ['R1', 'res', ['SDA1', 'VCC1'], { r: 1e3 }], ['R2', 'res', ['SCL1', 'VCC1'], { r: 1e3 }], ['R3', 'res', ['SDA2', 'VCC2'], { r: 4.7e3 }], ['R4', 'res', ['SCL2', 'VCC2'], { r: 4.7e3 }],
      // drivers pulling through 50 ohm (SDA2) and 20 ohm (SCL1), high at their supply
      ['VA', 'vpulse', ['DA', '0'], { v1: 5, v2: 0, delay: 0.5e-6, rise: 10e-9, fall: 10e-9, width: 1e-6, period: 3e-6 }], ['RA', 'res', ['DA', 'SDA2'], { r: 50 }],
      ['VB', 'vpulse', ['DB', '0'], { v1: 3.3, v2: 0, delay: 2e-6, rise: 10e-9, fall: 10e-9, width: 0.5e-6, period: 3e-6 }], ['RB', 'res', ['DB', 'SCL1'], { r: 20 }],
      ['U1', 'isolator', ['VCC1', 'SDA1', 'SCL1', '0', '0', 'SCL2', 'SDA2', 'VCC2'], {}, { variant: 'i2c' }],
    ]);
    const { j, w } = both(d, 3e-6, ['SDA1', 'SCL1', 'SDA2', 'SCL2']);
    assertClose(j.rows, w.rows, ['SDA1', 'SCL1', 'SDA2', 'SCL2'], 1e-6);
    // SDA2 low (below 0.3 VCC2): SDA1 = 0.65 V through 200 ohm against 1 kOhm to 3.3 V
    const sda1 = (3.3 / 1e3 + 0.65 * (1 / 200 + 1e-12)) / (1 / 1e3 + 1 / 200 + 1e-12);
    assert.ok(Math.abs(at(j.rows, 1.2e-6, 1) - sda1) < 1e-4, `SDA1 ${at(j.rows, 1.2e-6, 1)} V against ${sda1} V`);
    // SCL1 low (below 0.45 V): SCL2 = 0 V through 10 ohm against 4.7 kOhm to 5 V
    assert.ok(Math.abs(at(j.rows, 2.3e-6, 4) - 5 * 10 / 4710) < 1e-4, `SCL2 ${at(j.rows, 2.3e-6, 4)} V`);
  });
}

// ------------------------------------------------------------------ chip usb_uart, i2c_dev, spi_dev (chip_uart.rs, chip_reg.rs)
{
  // JsEngine finds J4's chip constructor first. Until j4/chip.ts hands these variants to j6/chipx.ts (CHIP_J6), these tests
  // run on an engine of their own whose chip entry is routed through routeChip (a second module graph, the source untouched).
  const vite2 = await createServer({ root: path.join(here, '..', '..'), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  after(() => vite2.close());
  const E2 = (await vite2.ssrLoadModule('/src/engine/js/JsEngine.ts')).JsEngine;
  const J4 = await vite2.ssrLoadModule('/src/engine/js/j4/index.ts');
  const CX = await vite2.ssrLoadModule('/src/engine/js/j6/chipx.ts');
  J4.J4_DEVICES.chip = CX.routeChip(J4.J4_DEVICES.chip);

  /** the JS run on the routed engine: rows, frame, warnings, Console lines; `at` = [[time, fn(engine)]] done between chunks */
  function jsChip(d, stop, nets, pins = [], acts = []) {
    const e = new E2();
    const load = e.load(structuredClone(d));
    assert.deepEqual(load.filter(x => x.severity === 'error' || x.code === 'E_MODEL' || x.code === 'W_OP' || x.code === 'W_DC_CYCLE'), [], 'JS load');
    e.setDt(d.sim.dt);
    const keys = nets.map(n => d.labels.find(l => l.name === n).at.join(','));
    const ix = pins.map(([id, k]) => [d.parts.findIndex(p => p.id === id), k]);
    const rw = () => { const f = e.frame(); return [f.t, ...keys.map(k => f.nodeV[f.netOfPoint.get(k)]), ...ix.map(([i, k]) => f.pinI[i][k])]; };
    const out = [rw()], warn = [], logs = [], todo = [...acts];
    e.onStep = () => out.push(rw());
    while (out[out.length - 1][0] < stop) {
      while (todo.length && e.frame().t >= todo[0][0]) todo.shift()[1](e);
      const r = e.advance(d.sim.dt * 50, 60000); assert.ok(!r.halted, JSON.stringify(r.diags)); warn.push(...r.diags); logs.push(...e.takeLogs());
    }
    return { rows: out, frame: e.frame(), warn, logs };
  }
  /** the WASM run to the JS run's last time, the same acts at the same chunk boundaries */
  function wasmChip(d, stop, nets, pins = [], acts = []) {
    const e = new wasm.Engine(JSON.stringify(d));
    e.setDt(d.sim.dt);
    const nn = e.netNames(), ix = nets.map(n => nn.indexOf(n));
    const pp = pins.map(([id, k]) => d.parts.findIndex(p => p.id === id) | (k << 24));
    e.setSampler(Int32Array.from(ix), Uint32Array.from(pp), 1e-300);
    const f0 = e.frame(), out = [[f0.t, ...ix.map(k => f0.nodeV[k]), ...pins.map(([id, k]) => f0.pinI[d.parts.findIndex(p => p.id === id)][k])]], w = ix.length + pp.length + 1, logs = [], todo = [...acts];
    const take = () => { const n = e.sampledLen(), b = new Float64Array(n); e.takeSamples(b); for (let j = 0; j < n; j += w) out.push(Array.from(b.subarray(j, j + w))); logs.push(...e.takeLogs()); };
    while (e.frame().t < stop * (1 - 1e-13)) {
      while (todo.length && e.frame().t >= todo[0][0]) todo.shift()[1](e);
      e.advance(Math.min(d.sim.dt * 50, stop * (1 - 1e-13) - e.frame().t), 1e9); take();
    }
    take();
    const frame = e.frame(), extra = JSON.parse(JSON.stringify(frame.extra ?? {}));
    e.free();
    return { rows: out, frame: { t: frame.t, extra }, logs };
  }
  const bothChip = (d, stop, nets, pins = [], jacts = [], wacts = []) => { const j = jsChip(d, stop, nets, pins, jacts); return { j, w: wasmChip(d, j.frame.t, nets, pins, wacts) }; };
  const UART = ['0', 'TXD', 'RXD', 'V3', 'UDP', 'UDM', 'NC1', 'NC2', 'CTS', 'DSR', 'RI', 'DCD', 'DTR', 'RTS', 'R232', 'VCC'];

  test('chip usb_uart: send goes out on TXD as 8N1 frames at baud, looped into RXD it comes back as a Console line, typed text follows with its eol, as WASM', { skip: noWasm }, () => {
    const d = circ('uart', 1e-6, [
      ['VC', 'vdc', ['VCC', '0'], { v: 5 }], ['RV', 'res', ['V3', '0'], { r: 10e3 }], ['RL', 'res', ['TXD', 'RXD'], { r: 100 }],
      ['U1', 'chip', UART, { baud: 115200, send: 'Hi\\x21\\n', send_at: 0.1e-3, dtr: 1 }, { variant: 'usb_uart' }],
    ]);
    const tb = 1 / 115200;
    // typed while the send text is still going out: it queues behind it, so it starts at the stop bit's end in both engines
    const typed = [[0.2e-3, e => assert.equal(e.devOfPart[d.parts.findIndex(p => p.id === 'U1')].textIn('ok'), true)]];
    const { j, w } = bothChip(d, 2e-3, ['TXD', 'RXD', 'V3', 'DTR'], [['U1', 15]], typed, [[0.2e-3, e => e.sendText('U1', 'ok')]]);
    assertClose(j.rows, w.rows, ['TXD', 'RXD', 'V3', 'DTR', 'I(VCC)'], [1e-6, 1e-6, 1e-6, 1e-6, 1e-9]);
    assert.deepEqual(j.logs.map(l => l.text), w.logs.map(l => l.text));
    assert.deepEqual(j.logs.map(l => l.text), ['Hi!', 'ok']);
    for (const k of ['rx_bytes', 'tx_bytes', 'tx_queued', 'vdd']) assert.ok(Math.abs(j.frame.extra.U1[k] - w.frame.extra.U1[k]) < 1e-9, `${k} ${j.frame.extra.U1[k]} against ${w.frame.extra.U1[k]}`);
    assert.equal(j.frame.extra.U1.rx_bytes, 7);
    // the first start bit at send_at, then 'H' = 0x48 LSB first: the line falls at send_at, rises after bit 3 (bits 0..2 low)
    const f = falling(j.rows, 2.5, 1), r = rising(j.rows, 2.5, 1);
    assert.ok(Math.abs(f[0] - (0.1e-3 + 10e-9)) < 1e-9, `first start edge ${f[0]} s`);
    assert.ok(Math.abs(r[0] - (0.1e-3 + 4 * tb + 10e-9)) < 1e-9, `first rise ${r[0]} s, 4 bit times later`);
    // V3: 3.3 V through 20 ohm into 10 kOhm, DTR low (dtr = 1)
    assert.ok(Math.abs(at(j.rows, 1e-3, 3) - 3.3 * 10e3 / 10020) < 1e-3, `V3 ${at(j.rows, 1e-3, 3)} V`);
    assert.ok(at(j.rows, 1e-3, 4) < 0.05, `DTR ${at(j.rows, 1e-3, 4)} V`);
  });

  test('chip usb_uart: RXD at the wrong baud gives the framing error W_UART once, with the Rust text, as WASM', { skip: noWasm }, () => {
    const d = circ('uartf', 1e-6, [
      ['VC', 'vdc', ['VCC', '0'], { v: 3.3 }], ['RV', 'res', ['V3', 'VCC'], { r: 1 }],
      // a 0x00 frame at 9600 baud against the bridge's 115200: the stop bit sampled low
      ['VS', 'vpwl', ['RXD', '0'], { points: [[0, 3.3], [0.2e-3, 3.3], [0.2e-3 + 1e-7, 0], [0.2e-3 + 9 / 9600, 0], [0.2e-3 + 9 / 9600 + 1e-7, 3.3]] }],
      ['U1', 'chip', UART, {}, { variant: 'usb_uart' }],
    ]);
    const { j } = bothChip(d, 1.5e-3, ['TXD', 'RXD']);
    const wu = j.warn.filter(x => x.code === 'W_UART');
    assert.equal(wu.length, 1, JSON.stringify(j.warn));
    assert.equal(wu[0].message, 'U1: framing error on RXD (the stop bit is low): the sender\'s baud rate differs from 115200 baud, or RXD is not a UART signal.');
  });

  /** an I2C master as PWL sources: SCL push-pull, SDA through 1 kOhm (the target pulls low through 50 ohm). bits: a list of
   *  'S' (start), 'P' (stop), 0 / 1 (master sends), 'r' (master releases SDA for the target) */
  function i2cWave(bits, tb, vh) {
    const scl = [[0, vh]], sda = [[0, vh]], e = 50e-9, slots = [];
    let t = 2 * tb, s = vh;
    const put = (a, t1, v) => { a.push([t1, a[a.length - 1][1]], [t1 + e, v]); };
    for (const b of bits) {
      slots.push(t);
      if (b === 'S') {
        // a (repeated) start: SDA high, SCL high, then SDA falls while SCL is high
        if (scl[scl.length - 1][1] === 0) { if (s !== vh) { put(sda, t, vh); s = vh; } put(scl, t + tb / 4, vh); put(sda, t + tb / 2, 0); put(scl, t + 3 * tb / 4, 0); }
        else { put(sda, t, 0); put(scl, t + tb / 2, 0); }
        s = 0; t += tb; continue;
      }
      if (b === 'P') { put(sda, t, 0); put(scl, t + tb / 4, vh); put(sda, t + tb / 2, vh); s = vh; t += tb; continue; }
      const v = b === 1 || b === 'r' ? vh : 0;
      if (v !== s) { put(sda, t, v); s = v; }
      put(scl, t + tb / 4, vh); put(scl, t + 3 * tb / 4, 0);
      t += tb;
    }
    return { scl, sda, end: t, slots };
  }
  const byteBits = (x, ack = 'r') => [...Array.from({ length: 8 }, (_, k) => (x >> (7 - k)) & 1), ack];

  test('chip i2c_dev: a write sets the pointer then a register, a repeated start reads the registers back, the reading in value_reg, INT, every node as WASM', { skip: noWasm }, () => {
    const tb = 10e-6, a = 0x48;
    const bits = ['S', ...byteBits(a << 1), ...byteBits(0x01), ...byteBits(0xab), 'S', ...byteBits(a << 1), ...byteBits(0x01), 'S', ...byteBits((a << 1) | 1), 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 0, 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 1, 'P'];
    const wv = i2cWave(bits, tb, 3.3);
    const d = circ('i2c', 1e-7, [
      ['VC', 'vdc', ['VDD', '0'], { v: 3.3 }], ['VK', 'vpwl', ['SCL', '0'], { points: wv.scl }], ['VD', 'vpwl', ['M', '0'], { points: wv.sda }], ['RM', 'res', ['M', 'SDA'], { r: 1e3 }],
      ['RI', 'res', ['INT', 'VDD'], { r: 10e3 }],
      ['U1', 'chip', ['VDD', '0', 'SCL', 'SDA', 'INT', '0'], { regs: '0x00=0x12 0x02=0x5c', ro: '0x00', value: 25.5, scale: 16, value_reg: 4, int_above: 20 }, { variant: 'i2c_dev' }],
    ]);
    const { j, w } = bothChip(d, wv.end + 2 * tb, ['SCL', 'SDA', 'INT']);
    assertClose(j.rows, w.rows, ['SCL', 'SDA', 'INT'], 1e-6);
    const ej = j.frame.extra.U1, ew = w.frame.extra.U1;
    for (const k of Object.keys(ew)) assert.ok(Math.abs(ej[k] - ew[k]) < 1e-9, `${k} ${ej[k]} against WASM ${ew[k]}`);
    assert.deepEqual(Object.keys(ej), Object.keys(ew));
    assert.equal(ej.reg_01, 0xab); assert.equal(ej.reg_00, 0x12); assert.equal(ej.reg_02, 0x5c);
    // round(25.5 x 16) = 408 = 0x0198 big-endian in 0x04, 0x05
    assert.equal(ej.reg_04, 0x01); assert.equal(ej.reg_05, 0x98);
    // the read returns 0xAB then 0x5C on SDA: sample at the middle of each read clock's high time
    const k0 = bits.lastIndexOf('S') + 10;
    const got = []; for (let k = 0; k < 8; k++) got.push(at(j.rows, wv.slots[k0 + k] + tb / 2, 2) > 1.65 ? 1 : 0);
    assert.equal(parseInt(got.join(''), 2), 0xab, `read ${got.join('')}`);
    // value 25.5 >= int_above 20: INT pulled low through 50 ohm against 10 kOhm
    assert.ok(Math.abs(at(j.rows, wv.end, 3) - 3.3 * 50 / 10050) < 1e-4, `INT ${at(j.rows, wv.end, 3)} V`);
  });

  test('chip spi_dev mode 0: a write command then a read command returns the byte on MISO, MISO high impedance while CS is high, as WASM', { skip: noWasm }, () => {
    const tb = 10e-6, vh = 3.3, e = 50e-9;
    const cs = [[0, vh]], sck = [[0, 0]], mosi = [[0, 0]];
    const put = (a, t1, v) => { a.push([t1, a[a.length - 1][1]], [t1 + e, v]); };
    let t = 2 * tb;
    const frame = bytes => {
      put(cs, t, 0); t += tb;
      for (const x of bytes) for (let k = 7; k >= 0; k--) { put(mosi, t, (x >> k) & 1 ? vh : 0); put(sck, t + tb / 2, vh); put(sck, t + tb, 0); t += tb; }
      t += tb / 2; put(cs, t, vh); t += 2 * tb;
    };
    frame([0x03, 0x5a, 0xc3]);
    const tr = t + tb;
    frame([0x83, 0x00, 0x00]);
    const d = circ('spi', 1e-7, [
      ['VC', 'vdc', ['VDD', '0'], { v: vh }], ['VS', 'vpwl', ['CS', '0'], { points: cs }], ['VK', 'vpwl', ['SCK', '0'], { points: sck }], ['VM', 'vpwl', ['MOSI', '0'], { points: mosi }],
      ['RL', 'res', ['MISO', '0'], { r: 100e3 }],
      ['U1', 'chip', ['VDD', '0', 'SCK', 'MOSI', 'MISO', 'CS', 'INT'], { size: 16 }, { variant: 'spi_dev' }],
    ]);
    const { j, w } = bothChip(d, t, ['MISO', 'CS']);
    assertClose(j.rows, w.rows, ['MISO', 'CS'], 1e-6);
    assert.equal(j.frame.extra.U1.reg_03, 0x5a); assert.equal(j.frame.extra.U1.reg_04, 0xc3);
    // the read frame's data bytes on MISO, sampled at each rising SCK
    const got = []; for (let k = 8; k < 24; k++) got.push(at(j.rows, tr + k * tb + tb / 2 + 2 * e, 1) > 1.65 ? 1 : 0);
    assert.equal(parseInt(got.join(''), 2), 0x5ac3, `read ${got.join('')}`);
    assert.ok(Math.abs(at(j.rows, tr - tb / 2, 1)) < 1e-3, `MISO released while CS is high: ${at(j.rows, tr - tb / 2, 1)} V`);
  });

  test('chip i2c_dev: a regs text that does not parse is refused with the Rust E_PARAM text', { skip: noWasm }, () => {
    const d = circ('i2cbad', 1e-6, [['VC', 'vdc', ['VDD', '0'], { v: 3.3 }], ['U1', 'chip', ['VDD', '0', 'SCL', 'SDA', 'INT', 'ADDR'], { regs: '0x00=0x12 7' }, { variant: 'i2c_dev' }]]);
    const e = new E2(), ds = e.load(structuredClone(d)).filter(x => x.code === 'E_PARAM');
    assert.equal(ds.length, 1, JSON.stringify(ds));
    assert.equal(ds[0].message, 'U1 regs: "7" is not valid.');
    assert.equal(ds[0].fix, 'Write U1 regs as register=value pairs below 0x100, e.g. "0x00=0x12 0x01=0x34".');
  });
}

// ------------------------------------------------------------------ ic.rs Csa
{
  for (const [variant, refs] of [['uni', []], ['bidir', ['REF']], ['hs', ['REF1', 'REF2']]]) {
    test(`csa ${variant}: OUT = gain (V(IN+) - V(IN-) - vos) + V(REF) behind the single pole at bw and 10 ohm, as WASM`, { skip: noWasm }, () => {
      // a 50 mOhm shunt from a 12 V bus, the load current 1 A from 20 us to 60 us (a vccs driven by a pulse)
      const parts = [
        ['VS', 'vdc', ['VS', '0'], { v: 5 }], ['VB', 'vdc', ['BUS', '0'], { v: 12 }], ['RS', 'res', ['BUS', 'INM'], { r: 0.05 }],
        ['VL', 'vpulse', ['CTL', '0'], { v1: 0, v2: 1, delay: 20e-6, rise: 1e-7, fall: 1e-7, width: 40e-6, period: 100e-6 }], ['GL', 'vccs', ['INM', '0', 'CTL', '0'], { gm: 1 }],
        ['RO', 'res', ['OUT', '0'], { r: 100e3 }],
        ...refs.map(r => [`V${r}`, 'vdc', [r, '0'], { v: 2.5 }]),
        ['U1', 'csa', ['BUS', 'INM', 'OUT', 'VS', '0', ...refs], { gain: 20, bw: 100e3 }, variant === 'uni' ? {} : { variant }],
      ];
      const d = circ(`csa-${variant}`, 1e-7, parts);
      const { j, w } = both(d, 100e-6, ['OUT', 'BUS', 'INM']);
      assertClose(j.rows, w.rows, ['OUT', 'BUS', 'INM'], 1e-6);
      // settled 35 us after the step (bw 100 kHz: tau 1.6 us): the target through 10 ohm into 100 kOhm (vin = 1 A x 50 mOhm
      // less the 75 uA bias current through the shunt)
      const vref = refs.length ? 2.5 : 0, vin = at(j.rows, 55e-6, 2) - at(j.rows, 55e-6, 3);
      // the target is num.rs sclamp(raw, GND + rail, VS - rail, rail / 2): the smooth corners move it by tens of uV
      const smx = (a, b, w) => 0.5 * (a + b + Math.sqrt((a - b) ** 2 + w * w)), smn = (a, b, w) => 0.5 * (a + b - Math.sqrt((a - b) ** 2 + w * w));
      const want = smn(smx(20 * (vin - 100e-6) + vref, 0.03, 0.015), 5 - 0.03, 0.015);
      assert.ok(Math.abs(vin - 0.05) < 1e-5, `vin ${vin} V`);
      assert.ok(Math.abs(at(j.rows, 55e-6, 1) - want * 100e3 / 100010) < 1e-6, `OUT ${at(j.rows, 55e-6, 1)} V against ${want * 100e3 / 100010} V`);
      // no current: uni clamps at GND + rail (rounded over 15 mV), the others sit at REF - 2 mV
      const v0 = at(j.rows, 15e-6, 1);
      if (variant === 'uni') assert.ok(v0 > 0.02 && v0 < 0.045, `OUT at zero current ${v0} V`);
      else assert.ok(Math.abs(v0 - smn(smx(20 * (at(j.rows, 15e-6, 2) - at(j.rows, 15e-6, 3) - 100e-6) + 2.5, 0.03, 0.015), 4.97, 0.015) * 100e3 / 100010) < 1e-6, `OUT at zero current ${v0} V`);
      assert.ok(Math.abs(j.frame.extra.U1.out - w.frame.extra.U1.out) < 1e-9);
      // the common mode 12 V is below vcm_max 26 V: no warning
      assert.equal(j.warn.filter(x => x.code === 'W_RATING').length, 0);
    });
  }

  test('csa: a common mode above vcm_max gives W_RATING once', { skip: noWasm }, () => {
    const d = circ('csa-vcm', 1e-6, [['VS', 'vdc', ['VS', '0'], { v: 5 }], ['VB', 'vdc', ['BUS', '0'], { v: 30 }], ['RS', 'res', ['BUS', 'INM'], { r: 0.05 }], ['RL', 'res', ['INM', '0'], { r: 30 }], ['U1', 'csa', ['BUS', 'INM', 'OUT', 'VS', '0'], {}]]);
    const j = jsRun(d, 1e-4, ['OUT']);
    const wr = j.warn.filter(x => x.code === 'W_RATING');
    assert.equal(wr.length, 1, JSON.stringify(j.warn));
    assert.equal(wr[0].message, 'U1 input common-mode voltage 30 V exceeds vcm_max = 26 V.');
  });
}
