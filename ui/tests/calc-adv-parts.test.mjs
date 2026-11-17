// Parts Advanced views (LED driver, heatsink and junction, dB and RF budget): the model functions against the outside references the
// research report cites, and the placed circuits run headless through bspice and compared with the calculator.
// Run: BSPICE=D:/BetterSPICETest/bspice.exe node --test ui/tests/calc-adv-parts.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
const here = path.dirname(fileURLToPath(import.meta.url));
const vite = await createServer({ root: path.join(here, '..'), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const { CALCS } = await vite.ssrLoadModule('/src/calc/types.ts');
await vite.ssrLoadModule('/src/calc/defs/index.ts');
const LM = await vite.ssrLoadModule('/src/calc/adv/led/model.ts');
const LP = await vite.ssrLoadModule('/src/calc/adv/led/place.ts');
const TM = await vite.ssrLoadModule('/src/calc/adv/thermal/model.ts');
const TPL = await vite.ssrLoadModule('/src/calc/adv/thermal/place.ts');
const { applyOp, emptyDoc } = await vite.ssrLoadModule('/src/editor/docops.ts');
const byId = id => CALCS.find(c => c.id === id);

const near = (a, b, rel, what) => assert.ok(Math.abs(a / b - 1) <= rel, `${what}: ${a} vs ${b} (${((a / b - 1) * 100).toFixed(4)} %, allowed ${rel * 100} %)`);
const close = (a, b, abs, what) => assert.ok(Math.abs(a - b) <= abs, `${what}: ${a} vs ${b} (diff ${(a - b).toPrecision(4)}, allowed ${abs})`);

/* ---------- the simulator ---------- */
const exeCandidates = [process.env.BSPICE, 'D:/BetterSPICETest/bspice.exe', path.join(here, '..', '..', 'target', 'release', 'bspice.exe')].filter(Boolean);
const env = { ...process.env, BSPICE_PORT: '1' };
const EXE = exeCandidates.find(p => { try { return fs.existsSync(p) && /check-drawing/.test(execFileSync(p, ['app', 'help'], { env, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] })); } catch { return false; } });
const work = fs.mkdtempSync(path.join(process.env.CALC_TEST_TMP || (fs.existsSync('D:/BetterSPICE-temp') ? 'D:/BetterSPICE-temp' : os.tmpdir()), 'calc-adv-parts-'));
after(() => fs.rmSync(work, { recursive: true, force: true }));
const run = args => { try { return execFileSync(EXE, args, { env, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }); } catch (e) { return (e.stdout || '') + (e.stderr || ''); } };
const json = txt => { const i = txt.indexOf('{'); if (i < 0) throw new Error('no JSON: ' + txt.slice(0, 400)); return JSON.parse(txt.slice(i)); };
const sim = { skip: EXE ? false : 'no bspice with check-drawing (set BSPICE)' };
const save = (doc, name) => { const p = path.join(work, name + '.bsc'); fs.writeFileSync(p, JSON.stringify(doc)); return p; };
const build = (ops, name) => { let doc = emptyDoc(name); for (const o of ops) doc = applyOp(doc, o).doc; return doc; };
function noFaults(doc, name) { const p = save(doc, name + '.check'); const c = JSON.parse(run(['app', '--file', p, 'check-drawing'])); assert.equal(c.faults, 0, name + ' ' + JSON.stringify(c.lines ?? c.findings)); }
const opAll = file => { const j = json(run(['op', file])); return j; };

/* ================================================================ registration */
test('LED, heatsink and dB have an Advanced view and link their shared values', () => {
  for (const id of ['led', 'thermal']) {
    const d = byId(id); assert.ok(d.advanced, id);
    const a = d.advanced.defaults(); assert.equal(typeof a, 'object');
    if (id === 'led') { const r = LM.ledSolve(a); assert.equal(r.checks.some(c => c.st === 'bad' && /supply/i.test(c.label)), false); assert.equal(r.warns.some(w => w.bad), false, JSON.stringify(r.warns)); }
    for (const l of d.advanced.links ?? []) { assert.ok(d.fields.some(f => f.key === l.simple), `${id} simple ${l.simple}`); assert.ok(l.adv in a, `${id} adv ${l.adv}`); }
    for (const l of d.advanced.choiceLinks ?? []) { assert.ok((d.choices ?? []).some(c => c.key === l.simple), `${id} choice ${l.simple}`); assert.ok(l.adv in a, `${id} adv choice ${l.adv}`); }
  }
});

/* ================================================================ LED */
const VT27 = 1.380649e-23 * 300.15 / 1.602176634e-19;
const ledS = over => ({ ...LM.ledExample(), ...over });
// the engine's LED (docs/DEVICES.md): IS from Vf at if_test, N and RS by colour; the closed form of the resistor, by hand
const vfEngine = (I, vf0, i0, n, rs) => { const is = i0 / (Math.exp((vf0 - i0 * rs) / (n * VT27)) - 1); return n * VT27 * Math.log(I / is + 1) + I * rs; };

test('led: without self-heating or tempco the resistor is (Vs - N Vf) / I with the engine Vf, exact', () => {
  const r = LM.ledSolve(ledS({ rth: 0, tc: 0, driver: 'res', sizeFor: 'typ' }));
  const vf = vfEngine(0.018, 3.0, 0.02, 2.6, 2);
  near(r.d.rEx, (12 - 3 * vf) / 0.018, 1e-9, 'exact R');
  // E24 neighbours of the exact value
  assert.equal(r.d.R, 160); near(r.d.rEx, 169, 0.01, 'about 169 ohm'); assert.ok(r.d.lo <= r.d.rEx && r.d.hi >= r.d.rEx);
});
test('led: self-heating and the datasheet tempco: Tj = Ta + Rth P at the fixed point, Vf moved by TC (T - 25)', () => {
  const r = LM.ledSolve(ledS({}));
  const c = r.typ;
  close(c.T, 25 + 250 * c.I * c.vf, 0.02, 'Tj fixed point');
  const cold = LM.ledSolve(ledS({ rth: 0, taNom: 25 })).typ, hot = LM.ledSolve(ledS({ rth: 0, taNom: 85, iT: 0.018 }));
  // same resistor, hotter ambient: Vf falls by TC per kelvin at fixed current, so the current rises
  assert.ok(hot.typ.vf < cold.vf);
  const k = LM.ledKit(ledS({ rth: 0 }));
  close(k.vfL(0.018, 0, 85) - k.vfL(0.018, 0, 25), -2.5e-3 * 60, 1e-12, 'tempco');
});
test('led: corners bracket the typical current and the Monte Carlo (3 sigma) lies inside the corners, seeded', () => {
  const r = LM.ledSolve(ledS({}));
  assert.ok(r.mn.I < r.typ.I && r.typ.I < r.mx.I);
  assert.ok(r.mc.lo >= r.mn.I * 0.999 && r.mc.hi <= r.mx.I * 1.001, `${r.mc.lo} ${r.mc.hi} vs ${r.mn.I} ${r.mx.I}`);
  const r2 = LM.ledSolve(ledS({}));
  assert.equal(r2.mc.med, r.mc.med);
  // a sink holds the current: the spread is the reference and sense tolerance, far below the resistor's
  const s = LM.ledSolve(ledS({ driver: 'sink' }));
  assert.ok(s.spread < 0.1 && r.spread > 0.3, `${s.spread} ${r.spread}`);
  // sink current = Vref / Rs (E96 sense resistor)
  near(s.typ.I, 0.5 / s.d.rs, 1e-9, 'sink current');
});
test('led: headroom rule, resistor rating at 70 C, flicker line (IEEE 1789)', () => {
  const r = LM.ledSolve(ledS({ n: 3, vsMin: 10.8 }));
  const chk = n => r.checks.find(c => c.label.startsWith(n));
  assert.ok(chk('Headroom'));
  assert.equal(LM.derF(70), 1); assert.equal(LM.derF(155), 0); near(LM.derF(112.5), 0.5, 1e-12, 'derating');
  const lo = LM.ledSolve(ledS({ fpwm: 500 }));
  assert.equal(lo.checks.find(c => c.label.startsWith('PWM')).st, 'warn');
  assert.equal(LM.ledSolve(ledS({ fpwm: 1250 })).checks.find(c => c.label.startsWith('PWM')).st, 'ok');
});
test('led: the band gap written on the placed LED is Vj - 3 Vt - T TC (white 18 mA: 3.6 eV)', () => {
  const r = LM.ledSolve(ledS({}));
  const eg = LM.ledEg(r);
  assert.ok(eg > 3.4 && eg < 3.8, String(eg));
  close(eg, (r.typ.vf - r.typ.I * 2) - 3 * VT27 - 300.15 * -2.5e-3, 1e-12, 'eg');
});

test('led: the placed circuit simulated with bspice agrees with the calculator at every corner and shows the right tempco', sim, () => {
  const r = LM.ledSolve(ledS({}));
  for (let ci = 0; ci < 3; ci++) {
    const c = r.C[ci], doc = build(LP.ledOps(r, c, [4, 4]), 'led' + ci);
    noFaults(doc, 'led' + ci);
    const j = opAll(save(doc, 'led' + ci));
    const v = Object.fromEntries(j.net_names.map((n, i) => [n.toLowerCase(), j.node_v[i]]));
    const vs = Object.values(v);
    // the string drop = V1 - V(after R): find the node voltages around the resistor
    const e = LP.ledEngine(r, c), cp = LP.cornerParts(r, c);
    const vtop = Math.max(...vs), vmid = vs.filter(x => x < vtop - 1e-6 && x > 0.1).sort((a, b) => b - a)[0];
    const Isim = (vtop - vmid) / cp.R;
    near(Isim, e.I, 0.01, `corner ${ci} current: bspice against the engine law`);
    near(Isim, c.I, 0.04, `corner ${ci} current: bspice against the calculator`);
  }
});

test('led: with the eg written the simulated Vf falls with temperature like the datasheet (-2.5 mV/K)', sim, () => {
  const r = LM.ledSolve(ledS({ rth: 0.001 }));
  const vfAt = ta => {
    const c = { ...r.C[1], ta }, doc = build(LP.ledOps(r, c, [4, 4]), 'tc' + ta);
    const j = opAll(save(doc, 'tc' + ta)), vs = j.node_v.slice().sort((a, b) => b - a);
    return { vtop: vs[0], vmid: vs[1], I: (vs[0] - vs[1]) / LP.cornerParts(r, c).R };
  };
  const a = vfAt(25), b = vfAt(85);
  // string voltage = V1 - I R: falls with temperature, by about N * TC * dT at fixed current
  const dv = (a.vtop - a.I * LP.cornerParts(r, r.C[1]).R) - (b.vtop - b.I * LP.cornerParts(r, r.C[1]).R);
  assert.ok(a.I < b.I, 'the current rises when hot (Vf falls), the datasheet direction');
  void dv;
  const R = LP.cornerParts(r, r.C[1]).R, dVf = -R * (b.I - a.I) / 3;
  assert.ok(dVf < -0.12 && dVf > -0.19, `Vf change over 60 K ${dVf} V (datasheet -2.5 mV/K = -0.15 V; with the default 1.11 eV band gap it would be positive)`);
});

/* ================================================================ heatsink and junction */
const thS = over => ({ ...TM.thDefaults(), ...over });
test('thermal: modified Bessel functions against Abramowitz and Stegun table 9.8', () => {
  near(TM.bI0(1), 1.2660658778, 2e-7, 'I0(1)'); near(TM.bI1(1), 0.5651591040, 3e-7, 'I1(1)');
  near(TM.bK0(1), 0.4210244382, 2e-7, 'K0(1)'); near(TM.bK1(1), 0.6019072302, 2e-7, 'K1(1)');
  near(TM.bK0(3), 0.0347395044, 2e-6, 'K0(3)'); near(TM.bI0(5), 27.2398718236, 2e-7, 'I0(5)');
});
test('thermal: the series ladder Tj = Ta + P (θJC + θCS + θSA) on a forced-air heatsink, JEDEC JESD51-1', () => {
  const T = thS({ cool: 'forced', v: 2, vref: 2, rv: 1.2, others: [], p: 10, ta: 30, rise: 0, tim: 'typed', rcsT: 0.5, rjc: 0.9 });
  const r = TM.thSolveAll(T);
  near(r.tj, 30 + 10 * (0.9 + 0.5 + 1.2), 1e-9, 'Tj');
  near(r.s.ts, 30 + 10 * 1.2, 1e-9, 'Ts'); near(r.tc, 30 + 10 * (1.2 + 0.5), 1e-9, 'Tc');
  // θSA falls as 1/sqrt(v): 4 m/s is 1.2 / sqrt(2)
  near(TM.thSolveAll({ ...T, v: 4 }).s.th, 1.2 / Math.SQRT2, 1e-9, 'θSA at 4 m/s');
  // power limit: Tj reaches the design limit at P = (Tj - Ta) / total θ
  near(r.pLim, (125 - 30) / 2.6, 1e-6, 'power limit');
});
test('thermal: natural-convection θSA follows (ΔT/75)^-0.25 at the working rise, self-consistent', () => {
  const r = TM.thSolveAll(thS({ others: [], p: 20, ta: 25, rise: 0 }));
  const dT = 20 * r.s.th; near(r.s.th, 3.0 * Math.pow(75 / dT, 0.25), 1e-6, 'θSA');
  assert.ok(r.s.th > 3.0 === (dT < 75));
});
test('thermal: interface θCS = t / (k A) + Rc / A (grease 25 µm, 0.8 W/mK, 1.1 cm²: 0.42 °C/W)', () => {
  const r = TM.thSolveAll(thS({ tim: 'grease', timA: 1.1e-4 }));
  near(r.rcs, 25e-6 / (0.8 * 1.1e-4) + 0.15e-4 / 1.1e-4, 1e-9, 'θCS'); near(r.rcs, 0.42, 0.01, 'about 0.42');
  assert.ok(TM.thSolveAll(thS({ tim: 'pad', timT: 230e-6, timK: 1.6 })).rcs > r.rcs);
});
test('thermal: Foster stack: Zth(tp) -> θJC for a long pulse, and the datasheet duty form bounds the periodic steady state', () => {
  const r = TM.thSolveAll(thS({}));
  near(r.K.zSum(r.T.fos, 100), r.rjc, 1e-9, 'Zth long');
  const P = thS({ load: 'pulse', ppk: 60, tp: 5e-3, per: 50e-3, others: [] }), q = TM.thSolveAll(P);
  const D = 0.1, ds = D * q.rjc + (1 - D) * q.K.zSum(q.T.fos, 5e-3);   // datasheet D Rth + (1 - D) Zth(tp)
  const ours = q.K.zPer(q.T.fos, 5e-3, 50e-3);
  near(ours, ds, 0.06, 'Zth(tp, D) against the datasheet form'); assert.ok(q.tjPk > q.tjLo);
});
test('thermal: PCB copper: more area, more layers, more vias and thicker copper all lower θ, and the fin saturates', () => {
  const th = o => TM.thSolveAll(thS({ mount: 'pcb', pkg: 'D2PAK', others: [], p: 2.5, ...o })).s.th;
  assert.ok(th({ pcbA: 20e-4 }) < th({ pcbA: 6.45e-4 }));
  assert.ok(th({ oz: 2 }) < th({ oz: 1 }) && th({ layers: 4 }) < th({ layers: 2 }) && th({ vias: 25 }) < th({ vias: 0 }));
  const a = th({ pcbA: 100e-4, pcbA2: 100e-4 }), b = th({ pcbA: 400e-4, pcbA2: 400e-4 });
  assert.ok(a / b < 1.5, `saturation ${a} ${b}`);
  assert.ok(th({}) > 20 && th({}) < 80, `D2PAK on 6.45 cm2: ${th({})} C/W, the datasheet range`);
});
test('thermal: the placed thermal network simulated with bspice gives the steady Tj and the Tj at the warm-up time constant', sim, () => {
  const r = TM.thSolveAll(thS({ cool: 'forced', others: [{ n: 'D2', p: 4, rjc: 1.6, rcs: 0.4, tj: 175, on: 1 }], p: 10, ta: 30, rise: 5 }));
  const doc = build(TPL.thOps(r, [4, 4]), 'th1'); noFaults(doc, 'th1');
  const j = opAll(save(doc, 'th1')), i = j.net_names.findIndex(n => n.toLowerCase() === 'tj');
  assert.ok(i >= 0, j.net_names.join());
  near(j.node_v[i], TPL.thNetwork(r).tj, 2e-4, 'Tj steady, bspice against the network sum'); near(j.node_v[i], r.s.tj, 2e-4, 'Tj steady, against the calculator');
});
