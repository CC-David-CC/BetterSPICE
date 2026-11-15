// Beta hunt HO11: the live suite (tools/qa/live/suite.mjs) stops an item at its timeout by killing its worker's whole process
// tree (tools/qa/live/proctree.mjs killTree, PIDs only), so a child the worker started (a bspice run) does not keep running
// beside the serial timing lane. A worker-like process starts a child that starts a grandchild; killing the worker's PID alone
// (what suite.mjs did) leaves the grandchild running, killTree stops all three.
// Run: node --test ui/tests/live-suite-killtree.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const { killTree } = await import(pathToFileURL(path.join(here, '..', '..', 'tools', 'qa', 'live', 'proctree.mjs')).href);

const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const wait = ms => new Promise(r => setTimeout(r, ms));
/** a process that starts a child that starts a grandchild (each prints its PID on stdout), all sleeping 60 s. The
 *  grandchild is detached, as a process outside the starter's job object on Windows (where node's own children die with
 *  their parent's job): an executable's own child, a bspice run's helper. */
async function tree() {
  const leaf = 'console.log(process.pid); setTimeout(() => {}, 60000);';
  const mid = `const { spawn } = require('node:child_process'); console.log(process.pid); const c = spawn(process.execPath, ['-e', ${JSON.stringify(leaf)}], { stdio: ['ignore', 'inherit', 'ignore'], detached: true }); setTimeout(() => {}, 60000);`;
  const top = `const { spawn } = require('node:child_process'); console.log(process.pid); spawn(process.execPath, ['-e', ${JSON.stringify(mid)}], { stdio: ['ignore', 'inherit', 'ignore'] }); setTimeout(() => {}, 60000);`;
  const p = spawn(process.execPath, ['-e', top], { stdio: ['ignore', 'pipe', 'ignore'] });
  const pids = [];
  p.stdout.on('data', d => { for (const l of String(d).split(/\s+/)) if (l) pids.push(Number(l)); });
  for (let k = 0; k < 200 && pids.length < 3; k++) await wait(50);
  assert.equal(pids.length, 3, `pids ${pids}`);
  return pids;
}

test('killing the worker PID alone leaves its grandchild running (the HO11 fault), killTree stops the whole tree', { timeout: 60000 }, async () => {
  const a = await tree();
  process.kill(a[0], 'SIGKILL');
  await wait(500);
  assert.ok(!alive(a[0]));
  assert.ok(alive(a[2]), 'the grandchild survives a kill of the top PID only');
  for (const p of a) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } }

  const b = await tree();
  killTree(b[0]);
  for (let k = 0; k < 40 && b.some(alive); k++) await wait(100);
  assert.deepEqual(b.map(alive), [false, false, false]);
});
