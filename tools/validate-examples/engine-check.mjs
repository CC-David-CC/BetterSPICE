#!/usr/bin/env node
// Runs every example through the real engine: bs_engine::load, bs_engine::validate and a transient
// (sim.simulate.stop / maxStep), printing the engine's Diags and min..max of every labelled net over the
// last 20 % of the run (a quick "does it do what the description says" check).
// Usage: node tools/validate-examples/engine-check.mjs [--no-tran] [files...]
// The engine crate defaults to crates/bs-engine in this checkout; set BS_ENGINE_DIR to use another one
// (e.g. the engine agent's worktree). Builds a small harness in the OS temp folder (cargo, release).
import { mkdirSync, writeFileSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const engine = resolve(process.env.BS_ENGINE_DIR || join(root, 'crates', 'bs-engine')).replace(/[\\]/g, '/');
const dir = join(tmpdir(), 'bs-engine-check');
mkdirSync(join(dir, 'src'), { recursive: true });
writeFileSync(join(dir, 'Cargo.toml'), `[package]\nname = "bs-engine-check"\nversion = "0.1.0"\nedition = "2021"\n[dependencies]\nbs-engine = { path = "${engine}" }\nserde_json = "1"\n[workspace]\n`);
writeFileSync(join(dir, 'src', 'main.rs'), readFileSync(join(here, 'engine-check', 'main.rs'), 'utf8'));
const b = spawnSync('cargo', ['build', '--release', '-q'], { cwd: dir, encoding: 'utf8', env: { ...process.env, CARGO_TARGET_DIR: join(dir, 'target') } });
if (b.status !== 0) { console.log(b.stdout + b.stderr); process.exit(2); }
const exe = join(dir, 'target', 'release', process.platform === 'win32' ? 'bs-engine-check.exe' : 'bs-engine-check');

function walk(d, out = []) {
  for (const n of readdirSync(d)) {
    if (n.startsWith('_')) continue;
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p, out); else if (n.endsWith('.bsc')) out.push(p);
  }
  return out;
}
const args = process.argv.slice(2);
const files = args.filter(a => !a.startsWith('--'));
const list = files.length ? files : walk(join(root, 'examples'));
let bad = 0;
for (const f of list) {
  const r = spawnSync(exe, [...args.filter(a => a.startsWith('--')), f], { encoding: 'utf8', timeout: 300000 });
  const out = (r.stdout || '') + (r.stderr || '');
  process.stdout.write(out || `${f}: no output (exit ${r.status}${r.signal ? ', ' + r.signal : ''})\n`);
  if (r.status !== 0 || /: (LOAD|VALIDATE Error|TRAN) /.test(out)) bad++;
}
console.log(`${list.length} circuits through the engine at ${engine}, ${bad} with errors`);
process.exit(bad ? 1 : 0);
