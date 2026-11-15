// Build what the live suite tests from the commit under test: the WASM package (scripts/build-wasm.sh --out, the pkg in
// ui/ is git-ignored and may be stale: D23) and the native driver (crates/bs-live/examples/live_identity.rs), both into
// the suite's temp folder. Skipped when the stamp matches HEAD and the working tree of the engine crates.
// Each product is also kept in a cache under the same key (BS_LIVE_CACHE, default D:/BetterSPICE-temp/live-cache): the tier
// runner gives every run a fresh temp folder, so a cold WASM and native build took 560 of the 600 s of live-quick. A cached
// product is reused only for exactly the sources it was built from, and the cache's cargo target builds incrementally.
//   node tools/qa/live/build.mjs [--force]      prints one JSON check line per product
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { root, TMP, PKG, NATIVE, check } from './lib.mjs';

const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 60000 });
// the key: HEAD and the working tree of the engine crates (the WASM key leaves the native driver's example out)
// and the contents of the untracked files there: `git diff HEAD` leaves them out and `git status` names them only, so a new
// engine source edited between two runs kept its key and the suite tested the cached build of the old text (HO7)
const keyOf = (...spec) => {
  const h = crypto.createHash('sha1').update(git('rev-parse', 'HEAD')).update(git('status', '--porcelain', '--', ...spec))
    .update(git('diff', 'HEAD', '--', ...spec));
  for (const f of git('ls-files', '--others', '--exclude-standard', '-z', '--', ...spec).split('\0').filter(Boolean).sort()) {
    h.update(f + '\0');
    try { h.update(fs.readFileSync(path.join(root, f))); } catch { h.update('(unreadable)'); }
  }
  return h.digest('hex').slice(0, 16);
};
const keyNative = keyOf('crates', 'Cargo.toml', 'Cargo.lock');
const keyWasm = keyOf('crates', 'Cargo.toml', 'Cargo.lock', ':(exclude)crates/bs-live/examples');
const want = /\[workspace\.package\][^[]*?version\s*=\s*"([^"]+)"/s.exec(fs.readFileSync(path.join(root, 'Cargo.toml'), 'utf8'))?.[1];
const CACHE = process.env.BS_LIVE_CACHE || (fs.existsSync('D:/BetterSPICE-temp') ? 'D:/BetterSPICE-temp/live-cache' : path.join(os.tmpdir(), 'bspice-live-cache'));
const env = { ...process.env, CARGO_TARGET_DIR: path.join(CACHE, 'target'), CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? '3' };
const force = process.argv.includes('--force');
fs.mkdirSync(TMP, { recursive: true });
fs.mkdirSync(CACHE, { recursive: true });
const EXE = process.platform === 'win32' ? '.exe' : '';
const BUILT_NATIVE = path.join(CACHE, 'target', 'quick', 'examples', 'live_identity' + EXE);

/** Keep the newest `n` cached products of one kind (pkg-<key> folders, native-<key> files). */
function prune(prefix, n = 6) {
  const list = fs.readdirSync(CACHE).filter(f => f.startsWith(prefix) && !f.includes('.tmp-'))
    .map(f => ({ f, t: fs.statSync(path.join(CACHE, f)).mtimeMs })).sort((a, b) => b.t - a.t);
  for (const { f } of list.slice(n)) fs.rmSync(path.join(CACHE, f), { recursive: true, force: true });
}

/** Put a product built under the private name `tmp` in the cache as `dest` (a run building the same key at the same time may have won). */
function publish(tmp, dest) {
  try { fs.renameSync(tmp, dest); } catch { if (!fs.existsSync(dest)) throw new Error(`cannot move ${tmp} to ${dest}`); fs.rmSync(tmp, { recursive: true, force: true }); }
}

const fromCache = {};
function step(name, key, stampFile, ok, buildFn) {
  const t0 = performance.now();
  const stamp = fs.existsSync(stampFile) ? fs.readFileSync(stampFile, 'utf8') : '';
  if (!force && stamp === key && ok()) { console.log(JSON.stringify(check(`LV-BUILD:${name}`, true, `cached for ${key}`))); return; }
  try { buildFn(); } catch (e) { console.log(JSON.stringify(check(`LV-BUILD:${name}`, false, `build failed: ${String(e.stderr ?? e.message).slice(-600)}`, performance.now() - t0))); process.exit(1); }
  if (!ok()) { console.log(JSON.stringify(check(`LV-BUILD:${name}`, false, 'built, but the product is missing', performance.now() - t0))); process.exit(1); }
  fs.writeFileSync(stampFile, key);
  console.log(JSON.stringify(check(`LV-BUILD:${name}`, true, `${fromCache[name] ? 'from the build cache' : 'built'} for ${key}`, performance.now() - t0)));
}

// the WASM package: from the cache when it holds this key, else built under a private name and moved there
const cPkg = path.join(CACHE, `pkg-${keyWasm}`);
step('wasm', keyWasm, path.join(TMP, 'pkg.stamp'), () => fs.existsSync(path.join(PKG, 'bs_wasm_bg.wasm')), () => {
  if (force || !fs.existsSync(path.join(cPkg, 'bs_wasm_bg.wasm'))) {
    const tmp = `${cPkg}.tmp-${process.pid}`;
    fs.rmSync(tmp, { recursive: true, force: true });
    execFileSync('bash', ['scripts/build-wasm.sh', '--out', tmp], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'], timeout: 1800000 });
    if (force) fs.rmSync(cPkg, { recursive: true, force: true });
    publish(tmp, cPkg);
  } else fromCache.wasm = true;
  fs.rmSync(PKG, { recursive: true, force: true });
  fs.cpSync(cPkg, PKG, { recursive: true });
  prune('pkg-');
});
// the native driver: the same, one file per key
const cNative = path.join(CACHE, `native-${keyNative}${EXE}`);
step('native', keyNative, path.join(TMP, 'native.stamp'), () => fs.existsSync(NATIVE), () => {
  if (force || !fs.existsSync(cNative)) {
    execFileSync('cargo', ['build', '--profile', 'quick', '-p', 'bs-live', '--example', 'live_identity'], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'], timeout: 1800000 });
    const tmp = `${cNative}.tmp-${process.pid}`;
    fs.copyFileSync(BUILT_NATIVE, tmp);
    if (force) fs.rmSync(cNative, { force: true });
    publish(tmp, cNative);
  } else fromCache.native = true;
  fs.mkdirSync(path.dirname(NATIVE), { recursive: true });
  fs.copyFileSync(cNative, NATIVE);
  prune('native-');
});

// the package must report the workspace version (a stale pkg tests the wrong engine: D23)
const m = await import(new URL(`file:///${path.join(PKG, 'bs_wasm.js').replace(/\\/g, '/')}`).href);
m.initSync({ module: fs.readFileSync(path.join(PKG, 'bs_wasm_bg.wasm')) });
const v = m.version();
console.log(JSON.stringify(check('LV-BUILD:pkg-version', v.includes(` ${want} `) && v.includes('engine: linked'), `${v}, workspace ${want}`)));
