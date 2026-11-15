// Proof for the Circuit calculators (0.7.0): every circuit a calculator button places is built from its ops exactly as the
// window builds it (ui/src/calc/prep.ts), written to a .bsc, checked with the drawing gate (bspice app check-drawing, on a
// copy: it may save) and simulated headless. The saved measurements (the calculator's own limits) are evaluated by the
// engine (bspice app batch: simulate + measure), and the result is also read straight from the simulation and compared
// with the calculator: filter -3 dB within 1 %, resonance at f0 within 1 %, tau within 1 %, divider output within the
// E-series error, pad gain within 0.02 dB.
//   node tools/qa/calc-proof.mjs [--out D:/BetterSPICE-temp/agents/c1] [--bspice D:/BetterSPICETest/bspice.exe]
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { writeFileSync, copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, '../..'), ui = path.join(root, 'ui');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const OUT = arg('--out', 'D:/BetterSPICE-temp/agents/c1'), BS = arg('--bspice', 'D:/BetterSPICETest/bspice.exe');
mkdirSync(path.join(OUT, 'proof'), { recursive: true });
const require = createRequire(path.join(ui, 'package.json'));
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: ui, appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
const { applyOp, emptyDoc } = await vite.ssrLoadModule('/src/editor/docops.ts');
const { prepare } = await vite.ssrLoadModule('/src/calc/prep.ts');
const load = async f => (await vite.ssrLoadModule(`/src/calc/defs/${f}.ts`)).default;
const DEF = { filter: await load('filter'), lc: await load('lc'), reactance: await load('reactance'), tau: await load('tau'), atten: await load('atten'), divider: await load('divider') };

const env = { ...process.env, BSPICE_PORT: '1' };
const bs = (args, timeout = 60000) => execFileSync(BS, args, { env, timeout, input: '', maxBuffer: 256 << 20 }).toString();
const st = (def, c = {}, v = {}, solve) => ({ v: { ...Object.fromEntries(def.fields.map(f => [f.key, f.value])), ...v }, c: { ...Object.fromEntries((def.choices ?? []).map(x => [x.key, x.value])), ...c }, solve: solve ?? def.solveDefault });

/** [name, calculator, action id, choices, values, independent check] */
const CASES = [
  ['filter-rc-low', 'filter', 'ac', {}, {}],
  ['filter-rc-high', 'filter', 'ac', { tab: 'high' }, { r: 1000, c: 100e-9 }],
  ['filter-rl-low', 'filter', 'ac', { cfg: 'RL' }, { r: 100, l: 1e-3 }],
  ['filter-rl-high', 'filter', 'ac', { cfg: 'RL', tab: 'high' }, { r: 50, l: 10e-6 }],
  ['filter-butter-pi3-low', 'filter', 'ac', { cfg: 'PI', n: '3' }, { fl: 10e6, z: 50 }],
  ['filter-butter-t4-high', 'filter', 'ac', { cfg: 'T', n: '4', tab: 'high' }, { fl: 1e6, z: 50 }],
  ['filter-butter-pi2-e12', 'filter', 'ac', { cfg: 'PI', n: '2', e: 'E12' }, { fl: 1e6, z: 50 }],
  ['filter-cheb-pi5-low', 'filter', 'ac', { cfg: 'PI', n: '5', apx: 'cheb' }, { fl: 10e6, z: 50 }],
  ['filter-cheb-t4-low', 'filter', 'ac', { cfg: 'T', n: '4', apx: 'cheb' }, { fl: 1e6, z: 75 }],
  ['filter-cheb-pi7-high-e24', 'filter', 'ac', { cfg: 'PI', n: '7', apx: 'cheb', tab: 'high', e: 'E24' }, { fl: 100e6, z: 50 }],
  ['lc-series', 'lc', 'ac', {}, { l: 10e-6, c: 100e-12, r: 10 }],
  ['lc-parallel', 'lc', 'ac', { tab: 'parallel' }, { l: 1e-3, c: 1e-6, r: 1000 }],
  ['reactance-l', 'reactance', 'ac', { tab: 'L' }, { f: 1e6, l: 10e-6 }],
  ['reactance-c', 'reactance', 'ac', { tab: 'C' }, { f: 1e3, c: 1e-6 }],
  ['tau-rc', 'tau', 'tran', {}, { r: 10e3, c: 100e-9 }],
  ['tau-rl', 'tau', 'tran', { tab: 'RL' }, { r: 100, l: 10e-3 }],
  ['atten-pi10-e24', 'atten', 'ac', { tab: 'PI', e: 'E24' }, { db: 10, z: 50 }],
  ['atten-t3-exact', 'atten', 'ac', { tab: 'T', e: 'exact' }, { db: 3, z: 50 }],
  ['divider-5v-3v3-e24', 'divider', 'op', { mode: 'pick', e: 'E24' }, { vin: 5, vout: 3.3, rtot: 10e3 }],
  ['divider-12v-5v-load-e96', 'divider', 'op', { mode: 'pick', e: 'E96', load: 'yes' }, { vin: 12, vout: 5, rtot: 20e3, rl: 100e3 }],
];

const interp = (x, y, at) => { for (let i = 1; i < x.length; i++) if ((x[i - 1] - at) * (x[i] - at) <= 0) { const t = (at - x[i - 1]) / (x[i] - x[i - 1]); return y[i - 1] + t * (y[i] - y[i - 1]); } return NaN; };
/** first x where y crosses level (log-x interpolation when logx) */
const cross = (x, y, level, logx) => { for (let i = 1; i < x.length; i++) if ((y[i - 1] - level) * (y[i] - level) <= 0 && y[i] !== y[i - 1]) { const t = (level - y[i - 1]) / (y[i] - y[i - 1]); return logx ? Math.exp(Math.log(x[i - 1]) + t * (Math.log(x[i]) - Math.log(x[i - 1]))) : x[i - 1] + t * (x[i] - x[i - 1]); } return NaN; };

let fails = 0;
const rows = [];
for (const [name, cid, aid, c, v] of CASES) {
  const def = DEF[cid], s = st(def, c, v), r = def.solve(s), action = def.actions.find(a => a.id === aid);
  const prep = prepare(emptyDoc(name), def, action, s, r, { selection: [], placeAt: [0, 0] }, null);
  let d = emptyDoc(name);
  for (const o of prep.ops) d = applyOp(d, o).doc;
  const file = path.join(OUT, `${name}.bsc`);
  writeFileSync(file, JSON.stringify(d, null, 1));
  // 1. the drawing gate, on a copy
  const chk = path.join(OUT, 'proof', `${name}-check.bsc`); copyFileSync(file, chk);
  let draw;
  try { draw = JSON.parse(bs(['app', '--file', chk, 'check-drawing'])); } catch (e) { draw = JSON.parse(e.stdout?.toString() || '{"faults":-1}'); }
  // 2. the calculator's measurements, evaluated by the engine on its own run
  const sim = path.join(OUT, 'proof', `${name}-sim.bsc`); copyFileSync(file, sim);
  const a = prep.open.analysis, steps = path.join(OUT, 'proof', `${name}-steps.txt`);
  const simArgs = a.kind === 'ac' ? { analysis: 'ac', source: a.args.source, fStart: a.args.fStart, fStop: a.args.fStop, ptsPerDec: a.args.ppd } : a.kind === 'tran' ? { analysis: 'tran', stop: a.args.stop, maxStep: a.args.maxStep } : { analysis: 'op' };
  writeFileSync(steps, [JSON.stringify({ tool: 'simulate', args: simArgs }), JSON.stringify({ tool: 'measure', args: {} })].join('\n') + '\n');
  let meas = null;
  try { const lines = bs(['app', '--file', sim, 'batch', steps], 120000).trim().split(/\r?\n/).map(l => JSON.parse(l)); meas = lines[lines.length - 1].result; } catch (e) { meas = { error: String(e.stdout ?? e).slice(0, 400) }; }
  // 3. the value read straight from the simulation, against the calculator
  const raw = path.join(OUT, 'proof', `${name}-raw.bsc`); copyFileSync(file, raw);
  let sim1 = NaN, want = NaN, tol = 0.01, what = '';
  if (a.kind === 'ac') {
    const res = JSON.parse(bs(['ac', raw, '--source', a.args.source, '--fstart', String(a.args.fStart), '--fstop', String(a.args.fStop), '--ppd', String(a.args.ppd), '--out', 'json'], 120000));
    const f = res.f, out = res.series.find(x => x.name === 'V(OUT)');
    if (cid === 'filter') {
      const g0 = r.extra.low ? out.mag_db[0] : out.mag_db[out.mag_db.length - 1];
      want = r.extra.f3; what = '-3 dB point';
      sim1 = cross(f, out.mag_db.map(x => x - g0 + 3.0103), 0, true);
    } else if (cid === 'lc') { want = r.extra.f0; what = 'resonance (phase 0)'; sim1 = cross(f, out.phase_deg, 0, true); }
    else if (cid === 'reactance') { want = r.extra.v.f; what = 'frequency where X = R (gain -3.01 dB)'; sim1 = cross(f, out.mag_db.map(x => x + 3.0103), 0, true); }
    else { want = r.extra.act.gainAbs; what = 'OUT gain at 1 kHz, dB'; sim1 = interp(f.map(Math.log10), out.mag_db, 3); tol = 0.02; }
  } else if (a.kind === 'tran') {
    const csv = path.join(OUT, 'proof', `${name}.csv`);
    bs(['tran', raw, '--stop', String(a.args.stop), '--max-step', String(a.args.maxStep), '--out', csv], 120000);
    const lines = readFileSync(csv, 'utf8').trim().split(/\r?\n/), head = lines[0].split(','), ci = head.findIndex(h => /V\(OUT\)/.test(h));
    const t = [], y = [];
    for (const l of lines.slice(1)) { const p = l.split(','); t.push(+p[0]); y.push(+p[ci]); }
    want = r.extra.tau; what = 'time to 63.2 % (tau)';
    sim1 = cross(t, y.map(x => x / y[y.length - 1] - (1 - Math.exp(-1))), 0, false);
  } else {
    const res = JSON.parse(bs(['op', raw]));
    sim1 = res.node_v[res.net_names.indexOf('OUT')];
    want = r.extra.best.vout; what = 'OUT, V'; tol = 1e-4;
  }
  const errAbs = cid === 'atten' ? Math.abs(sim1 - want) : Math.abs(sim1 / want - 1);
  const okSim = isFinite(sim1) && errAbs <= tol;
  const okDraw = draw.faults === 0;
  const okMeas = meas && meas.allPass === true;
  if (!okSim || !okDraw || !okMeas) fails++;
  const line = `${okSim && okDraw && okMeas ? 'PASS' : 'FAIL'} ${name}: drawing ${draw.faults} faults ${draw.todo} todo ${draw.hints} hints | measurements ${meas?.results?.map(m => `${m.name} ${m.value?.toPrecision?.(6)} ${m.pass ? 'PASS' : 'FAIL'}`).join('; ') ?? JSON.stringify(meas).slice(0, 300)} | ${what}: simulated ${sim1?.toPrecision?.(6)}, calculator ${want.toPrecision(6)} (${cid === 'atten' ? errAbs.toFixed(4) + ' dB' : (errAbs * 100).toFixed(3) + ' %'})`;
  rows.push(line);
  console.log(line);
  if (draw.lines?.length) console.log('   ' + draw.lines.join('\n   '));
}
writeFileSync(path.join(OUT, 'proof', 'proof.txt'), rows.join('\n') + '\n');
await vite.close();
console.log(fails ? `${fails} FAILED` : 'all passed');
process.exit(fails ? 1 : 0);
