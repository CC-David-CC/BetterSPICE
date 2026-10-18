// Builds the WASM engine package if it is missing or older than the engine sources.
// Runs automatically before `npm run dev` / `npm run build` in ui/.
import { existsSync, statSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = join(root, 'ui', 'src', 'engine', 'wasm', 'pkg', 'bs_wasm_bg.wasm');
const newest = dir => readdirSync(dir, { withFileTypes: true }).reduce((m, e) => {
  const p = join(dir, e.name);
  return Math.max(m, e.isDirectory() ? newest(p) : statSync(p).mtimeMs);
}, 0);
const srcTime = Math.max(...['bs-engine', 'bs-wasm', 'bs-parts', 'bs-import'].map(c => join(root, 'crates', c, 'src')).filter(existsSync).map(newest));
if (existsSync(pkg) && statSync(pkg).mtimeMs >= srcTime) process.exit(0);
console.log('[ensure-wasm] building the WASM engine (crates/bs-engine changed or package missing)...');
const isWin = process.platform === 'win32';
const r = isWin
  ? spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'scripts', 'build-wasm.ps1')], { stdio: 'inherit', cwd: root })
  : spawnSync('bash', [join(root, 'scripts', 'build-wasm.sh')], { stdio: 'inherit', cwd: root });
if (r.status !== 0) {
  console.error('[ensure-wasm] WASM build failed. The UI will fall back to the JS engine. Fix: run scripts/build-wasm.ps1 and read its error.');
}
