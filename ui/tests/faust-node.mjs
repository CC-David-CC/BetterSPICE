// libfaust in Node for the Faust tests (faust-compile, faust-play, faust-link, faust-render), loaded as the Faust worker
// loads it (src/faust/libfaust.ts): faustwasm's instantiateFaustModule with libfaust's ES module form
// (libfaust-wasm.mjs, which needs Node 20.16 or later) and the bytes of its .wasm and .data files. Needs
// register('./ts-hooks.mjs') first.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const lib = path.join(here, '..', 'node_modules', '@grame', 'faustwasm', 'libfaust-wasm');
const buf = f => { const b = fs.readFileSync(path.join(lib, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

/** The compile module (src/faust/compile.ts) and a compiler on libfaust. */
export async function faustCompiler() {
  const C = await import('../src/faust/compile.ts');
  const { instantiateFaustModule } = await import('@grame/faustwasm/dist/esm/index.js');
  const { default: FaustModule } = await import('@grame/faustwasm/libfaust-wasm/libfaust-wasm.mjs');
  const compiler = C.makeCompiler(await instantiateFaustModule(FaustModule, { wasm: buf('libfaust-wasm.wasm'), data: buf('libfaust-wasm.data') }));
  return { C, compiler };
}
