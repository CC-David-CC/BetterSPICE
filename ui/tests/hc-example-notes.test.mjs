// The numbers an example's note quotes match what the circuit does (hunt HC, 0.7.0: the fuse model changed, the
// SCR crowbar note still gave the 0.6.0 blow times). Needs a bspice binary: BSPICE_BIN (BSPICE_EXE, BSPICE), else
// target/release/bspice(.exe); skipped when there is none or when its version is not the workspace's (a stale
// target/release/bspice 0.2.1 gave 34.093 ms against the 34.293 ms of 0.7.1 and HEAD and failed this test, beta I5a).
// Run: node --test ui/tests/hc-example-notes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const exe = [process.env.BSPICE_BIN, process.env.BSPICE_EXE, process.env.BSPICE, path.join(root, 'target/release/bspice.exe'), path.join(root, 'target/release/bspice')].find(p => p && fs.existsSync(p));
const wsVersion = (fs.readFileSync(path.join(root, 'Cargo.toml'), 'utf8').match(/^\[workspace\.package\][^[]*?^version\s*=\s*"([^"]+)"/m) || [])[1];
const exeVersion = exe ? ((spawnSync(exe, ['--version'], { encoding: 'utf8', input: '', timeout: 20000 }).stdout || '').match(/bspice (\S+)/) || [])[1] : undefined;
const skipWhy = !exe ? 'no bspice binary: skipped'
  : exeVersion !== wsVersion ? `${exe} is bspice ${exeVersion}, the workspace is ${wsVersion}: rebuild it (cargo build --release -p bs-cli): skipped` : false;
if (skipWhy) console.log(skipWhy);

function blown(file, mutate) {
  let doc = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  if (mutate) mutate(doc);
  const tmp = path.join(process.env.TEMP || '/tmp', `hc-note-${process.pid}.bsc`);
  fs.writeFileSync(tmp, JSON.stringify(doc));
  const r = spawnSync(exe, ['tran', tmp, '--out', tmp + '.json'], { encoding: 'utf8', input: '', env: { ...process.env, BSPICE_PORT: '1' }, timeout: 60000 });
  fs.rmSync(tmp + '.json', { force: true }); fs.rmSync(tmp, { force: true });
  return [...(r.stdout + r.stderr).matchAll(/F1 blew at t\s*=\s*([\d.]+)\s*ms/g)].map(m => +m[1]);
}
const text = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')).graphics.filter(g => g.kind === 'text').map(g => g.text).join('\n');

test('scr-crowbar: the fuse opens when the note says, and with the 6.8 V zener too', { skip: skipWhy }, () => {
  const f = 'examples/protection/scr-crowbar.bsc';
  const t = text(f);
  const [a] = blown(f);
  assert.ok(t.includes(`F1 melts at ${a.toFixed(1)} ms`), `note vs ${a} ms`);
  assert.ok(t.includes(`falls to 0 at ${a.toFixed(1)} ms`));
  const [b] = blown(f, d => { d.parts.find(p => p.id === 'DZ').p.bv = 6.8; });
  assert.ok(t.includes(`the fuse opens at ${b.toFixed(1)} ms`), `note vs ${b} ms`);
});

// The app serves ui/public/examples, the installer ships examples/: the two trees are byte-identical (three files had
// drifted apart since 0.6.0).
test('every example .bsc is byte-identical in ui/public/examples', () => {
  const walk = (d, o = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!e.name.startsWith('_')) walk(p, o); } else if (e.name.endsWith('.bsc')) o.push(p); } return o; };
  const bad = [];
  for (const f of walk(path.join(root, 'examples'))) {
    const m = path.join(root, 'ui/public/examples', path.relative(path.join(root, 'examples'), f));
    if (!fs.existsSync(m) || !fs.readFileSync(f).equals(fs.readFileSync(m))) bad.push(path.relative(root, f));
  }
  assert.deepEqual(bad, []);
});
