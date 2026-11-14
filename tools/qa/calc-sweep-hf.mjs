// Calculators: every field of every calculator under every choice and solve field with extreme and degenerate values
// (0, negative, 1e-300, 1e300, 1e308, NaN, Infinity, empty, text): solve, formulas, visuals and the action edits must not
// throw or hang. One child process per calculator (a hang is a timeout). Output: the problems found.
//   node tools/qa/calc-sweep-hf.mjs [calc id ...]
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const here = path.dirname(fileURLToPath(import.meta.url)), ui = path.resolve(here, '../../ui');
if (process.env.CALC_ONE) {
  const { createRequire } = await import('node:module'); const { pathToFileURL } = await import('node:url'); const rq = createRequire(path.join(ui, 'package.json')); const { createServer } = await import(pathToFileURL(rq.resolve('vite')).href);
  const vite = await createServer({ root: ui, appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  const { CALCS } = await vite.ssrLoadModule('/src/calc/defs/index.ts');
  const d = CALCS.find(x => x.id === process.env.CALC_ONE);
  const VALS = [0, -1, 1e-300, 1e300, 1e308, NaN, Infinity, -Infinity, undefined, 'abc', '', null, 0.5];
  const base = Object.fromEntries(d.fields.map(f => [f.key, f.value]));
  const combos = [{}]; for (const c of d.choices ?? []) for (const o of [...c.options.map(x => x.value), 'zzz']) combos.push({ [c.key]: o });
  const solves = [undefined, 'zzz', ...d.fields.filter(f => f.solvable).map(f => f.key)];
  const problems = new Set(); let n = 0;
  const ctxs = [{ selection: [], placeAt: [0, 0] }, { selection: [{ id: 'R1', type: 'res', p: { r: NaN } }, { id: 'C1', type: 'cap', p: { c: 0 } }, { id: 'L1', type: 'ind', p: { l: -1 } }, { id: 'R2', type: 'res', p: {} }, { id: 'R3', type: 'res', p: {} }, { id: 'X1', type: 'xtal', p: {} }, { id: 'T1', type: 'tline', p: {} }], placeAt: [0, 0] }];
  for (const cc of combos) for (const f of ['', ...d.fields.map(x => x.key)]) for (const x of f ? VALS : [0]) for (const solve of solves) {
    const s = { v: { ...base, ...(f ? { [f]: x } : {}) }, c: { ...Object.fromEntries((d.choices ?? []).map(c => [c.key, c.value])), ...cc }, solve };
    n++; if (process.env.TRACE) console.error('CASE', JSON.stringify(cc), f, String(x), solve);
    const note = (what, e) => problems.add(`${what} ${JSON.stringify(cc)} ${f}=${String(x)} solve=${solve}: ${e?.message ?? e}`);
    let r; try { r = d.solve(s); } catch (e) { note('solve', e); continue; }
    if (!r || !Array.isArray(r.outputs)) { note('solve result', 'no outputs'); continue; }
    // the guard turns an exception into the warning "These values give no result (message)": for finite numbers that is a bug to look at
    const finite = typeof x === 'number' && Number.isFinite(x) || !f;
    if (finite && /^These values give no result \((?!no outputs)/.test(r.warnings?.[0] ?? '')) note('threw inside', r.warnings[0].slice(0, 90));
    try { d.formulas?.(s); } catch (e) { note('formulas', e); }
    try { d.visuals?.(s, r); } catch (e) { note('visuals', e); }
    for (const ctx of ctxs) for (const a of d.actions ?? []) {
      try { if (typeof a.label === 'function') a.label(s, ctx); if (a.when && !a.when(s, ctx)) continue; a.ops(s, r, ctx); if (typeof a.open === 'function') a.open(s, r, ctx); } catch (e) { note('action ' + a.id, e); }
    }
  }
  console.log(JSON.stringify({ id: d.id, runs: n, problems: [...problems].slice(0, 12), count: problems.size }));
  await vite.close(); process.exit(0);
}
const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['filter', 'lc', 'reactance', 'tau', 'atten', 'divider', 'led', 'timer555', 'opamp', 'buck', 'crystal', 'thermal', 'trace', 'impedance', 'via', 'wire', 'db'];
let bad = 0;
for (const id of ids) {
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, CALC_ONE: id }, timeout: 240000, encoding: 'utf8', cwd: ui });
  const line = (r.stdout || '').trim().split('\n').pop();
  if (r.error || r.status !== 0 || !line.startsWith('{')) { bad++; console.log(`HANG/CRASH ${id}: ${r.error?.code ?? r.status} ${(r.stderr || '').slice(0, 200)}`); continue; }
  const j = JSON.parse(line); if (j.count) bad++;
  console.log(`${j.count ? 'PROBLEMS' : 'ok'} ${id}: ${j.runs} runs${j.count ? ' ' + j.count + ' problems' : ''}`); for (const p of j.problems) console.log('   ' + p.slice(0, 260));
}
process.exit(bad ? 1 : 0);
