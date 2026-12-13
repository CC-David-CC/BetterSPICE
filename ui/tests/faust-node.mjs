// libfaust in Node for the Faust tests (faust-compile, faust-play), loaded as the Faust worker loads it (src/faust/
// libfaust.ts): the emscripten script with `export default FaustModule` appended (vite.config.ts libfaustEsm), here
// with the node prelude faustwasm's own node loader adds. Needs register('./ts-hooks.mjs') first.
import { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const lib = path.join(here, '..', 'node_modules', '@grame', 'faustwasm', 'libfaust-wasm');

async function loadFactory() {
  const js = fs.readFileSync(path.join(lib, 'libfaust-wasm.js'), 'utf8');
  assert.match(js, /^var FaustModule\s*=/, 'libfaust-wasm.js no longer starts with `var FaustModule =` (vite.config.ts libfaustEsm relies on it)');
  const prelude = [
    'import * as path from "path";', 'import { createRequire } from "module";', 'import { fileURLToPath } from "url";',
    'const __dirname = path.dirname(fileURLToPath(import.meta.url));', 'const __filename = fileURLToPath(import.meta.url);',
    'const require = createRequire(import.meta.url);',
  ].join('\n');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-libfaust-'));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'libfaust-wasm.mjs');
  fs.writeFileSync(file, `${prelude}\n${js}\nexport default FaustModule;\n`);
  return (await import(pathToFileURL(file).href)).default;
}
const buf = f => { const b = fs.readFileSync(path.join(lib, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

/** The compile module (src/faust/compile.ts) and a compiler on libfaust. */
export async function faustCompiler() {
  const C = await import('../src/faust/compile.ts');
  const compiler = C.makeCompiler(await C.instantiateLibfaust(await loadFactory(), buf('libfaust-wasm.wasm'), buf('libfaust-wasm.data')));
  return { C, compiler };
}
