// The live-vs-Simulate suite (beta WP2): one JSON line per check on stdout, {"id","ok","skip","ms","msg"}; exit 1 when
// any check fails. Items run on worker processes (default 6).
//   node tools/qa/live/suite.mjs --tier quick|prerelease [--jobs 6] [--only identity,accuracy,...] [--grep LV-ID2]
//        [--tmp DIR] [--item-timeout 600] [--no-build]  (else build.mjs first: the WASM pkg and the native driver from the commit under test)
// An item with serial: true runs after all others, alone (tests/accuracy.mjs JS1_HEAVY: a timed check).
// Groups: identity (ID1-4, ID6, ED6, HB1, LR4 native), accuracy (EX1, BA1, ST1, SET1, JS1, JS2), edits (ED1, ED3, ED4,
// LR4), page (FA1, PR1, PR2), vendor (VS6, VS1: stand-ins against the vendor model in Simulate). LV-JS3 is ui/tests/params-js-parity + w2b-js-parity (tiers.d/wp2.json).
import { fork, execFileSync } from 'node:child_process';
import { killTree } from './proctree.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
// --tmp DIR: the run's temp folder (the tier runner's {tmp}); lib.mjs, build.mjs and the workers read it from the env
if (opt('--tmp')) process.env.BSPICE_TEST_TMP = opt('--tmp');
const { stressBoards } = await import('./boards.mjs');
const tier = opt('--tier', 'quick');
const jobs = Math.max(1, Number(opt('--jobs', 6)));
const only = opt('--only', 'identity,accuracy,edits,page,vendor').split(',');
const grep = opt('--grep', '');
const ITEM_S = Number(opt('--item-timeout', 600));
if (!['quick', 'prerelease', 'weekly'].includes(tier)) { console.error('--tier quick|prerelease|weekly'); process.exit(2); }
const t0 = performance.now();

if (!args.includes('--no-build')) {
  try { execFileSync(process.execPath, [path.join(here, 'build.mjs')], { stdio: ['ignore', 'inherit', 'inherit'], timeout: 1800000 }); }
  catch { console.log(JSON.stringify({ id: 'LV-BUILD', ok: false, skip: false, ms: 0, msg: 'build.mjs failed: nothing tested' })); process.exit(1); }
}
stressBoards();
const groups = {};
const list = [];
for (const g of only) {
  groups[g] = await import(`./tests/${g}.mjs`);
  for (const it of groups[g].items(tier === 'weekly' ? 'prerelease' : tier)) list.push({ ...it, group: g });
}
// longest first keeps the workers busy to the end; the serial lane (items with serial: LV-JS1's heaviest runs, whose time
// is checked) runs after every other item, one item at a time on a worker of its own, with nothing else of the suite running
const serial = list.filter(x => x.serial), parallel = list.filter(x => !x.serial);
parallel.sort((a, b) => (b.cost ?? 1) - (a.cost ?? 1));
let pass = 0, fail = 0, skip = 0; const failed = [];
const out = c => {
  if (grep && !c.id.includes(grep)) return;
  console.log(JSON.stringify(c));
  if (c.skip) skip++; else if (c.ok) pass++; else { fail++; failed.push(c.id); }
};
const pool = (list, jobs) => new Promise(done => {
  let next = 0, alive = 0;
  const start = () => {
    const w = fork(path.join(here, 'worker.mjs'), [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], execArgv: ['--max-old-space-size=4096'] });
    alive++;
    let cur = null, timer = null;
    // an item over ITEM_S seconds is stopped (its worker and every process the worker started, a bspice child too, killed
    // by PID: proctree.mjs) and reported, the run goes on
    const give = () => {
      clearTimeout(timer);
      // an item may ask for more time (LV-VS1 runs a vendor model in ngspice: the flyback takes about 20 min the first time)
      if (next < list.length) { cur = list[next++]; w.send(cur); const lim = Math.max(ITEM_S, cur.timeoutS ?? 0); timer = setTimeout(() => { out({ id: `LV-TIMEOUT:${cur.group}:${cur.kind}`, ok: false, skip: false, ms: lim * 1000, msg: `over ${lim} s: ${JSON.stringify(cur).slice(0, 300)}` }); cur = null; killTree(w.pid); }, lim * 1000); }
      else { cur = null; w.send(null); }
    };
    w.on('message', msg => { for (const c of msg.checks) out(c); give(); });
    w.on('exit', code => {
      clearTimeout(timer);
      if (cur) out({ id: `LV-WORKER:${cur.group}:${cur.kind}`, ok: false, skip: false, ms: 0, msg: `worker exited (${code}) while running ${JSON.stringify(cur).slice(0, 300)}` });
      alive--; if (next < list.length) start(); else if (!alive) done();
    });
    give();
  };
  for (let k = 0; k < Math.min(jobs, list.length); k++) start();
  if (!list.length) done();
});
await pool(parallel, jobs);
await pool(serial, 1);
const ms = performance.now() - t0;
console.error(`live suite ${tier}: ${pass} pass, ${fail} fail, ${skip} skip in ${(ms / 1000).toFixed(1)} s on ${jobs} workers${fail ? '\nfailed: ' + failed.join(' ') : ''}`);
process.exit(fail ? 1 : 0);
