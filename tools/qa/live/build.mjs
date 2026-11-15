// Build what the live suite tests from the commit under test: the WASM package (scripts/build-wasm.sh --out, the pkg in
// ui/ is git-ignored and may be stale: D23) and the native driver (crates/bs-live/examples/live_identity.rs), both into
// the suite's temp folder. Skipped when the stamp matches HEAD and the working tree of the engine crates.
//   node tools/qa/live/build.mjs [--force]      prints one JSON check line per product
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { root, TMP, PKG, NATIVE, check } from './lib.mjs';

const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 60000 });
// the key: HEAD and the working tree of the engine crates (the WASM key leaves the native driver's example out)
const keyOf = (...spec) => crypto.createHash('sha1').update(git('rev-parse', 'HEAD')).update(git('status', '--porcelain', '--', ...spec))
  .update(git('diff', 'HEAD', '--', ...spec)).digest('hex').slice(0, 16);
const keyNative = keyOf('crates', 'Cargo.toml', 'Cargo.lock');
const keyWasm = keyOf('crates', 'Cargo.toml', 'Cargo.lock', ':(exclude)crates/bs-live/examples');
const want = /\[workspace\.package\][^[]*?version\s*=\s*"([^"]+)"/s.exec(fs.readFileSync(path.join(root, 'Cargo.toml'), 'utf8'))?.[1];
const env = { ...process.env, CARGO_TARGET_DIR: path.join(TMP, 'target'), CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? '3' };
const force = process.argv.includes('--force');
fs.mkdirSync(TMP, { recursive: true });

function step(name, key, stampFile, ok, buildFn) {
  const t0 = performance.now();
  const stamp = fs.existsSync(stampFile) ? fs.readFileSync(stampFile, 'utf8') : '';
  if (!force && stamp === key && ok()) { console.log(JSON.stringify(check(`LV-BUILD:${name}`, true, `cached for ${key}`))); return; }
  try { buildFn(); } catch (e) { console.log(JSON.stringify(check(`LV-BUILD:${name}`, false, `build failed: ${String(e.stderr ?? e.message).slice(-600)}`, performance.now() - t0))); process.exit(1); }
  if (!ok()) { console.log(JSON.stringify(check(`LV-BUILD:${name}`, false, 'built, but the product is missing', performance.now() - t0))); process.exit(1); }
  fs.writeFileSync(stampFile, key);
  console.log(JSON.stringify(check(`LV-BUILD:${name}`, true, `built for ${key}`, performance.now() - t0)));
}

step('wasm', keyWasm, path.join(TMP, 'pkg.stamp'), () => fs.existsSync(path.join(PKG, 'bs_wasm_bg.wasm')),
  () => execFileSync('bash', ['scripts/build-wasm.sh', '--out', PKG], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'], timeout: 1800000 }));
step('native', keyNative, path.join(TMP, 'native.stamp'), () => fs.existsSync(NATIVE),
  () => execFileSync('cargo', ['build', '--profile', 'quick', '-p', 'bs-live', '--example', 'live_identity'], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'], timeout: 1800000 }));

// the package must report the workspace version (a stale pkg tests the wrong engine: D23)
const m = await import(new URL(`file:///${path.join(PKG, 'bs_wasm.js').replace(/\\/g, '/')}`).href);
m.initSync({ module: fs.readFileSync(path.join(PKG, 'bs_wasm_bg.wasm')) });
const v = m.version();
console.log(JSON.stringify(check('LV-BUILD:pkg-version', v.includes(` ${want} `) && v.includes('engine: linked'), `${v}, workspace ${want}`)));
