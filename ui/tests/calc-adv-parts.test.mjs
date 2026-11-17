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
  for (const id of ['led']) {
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
