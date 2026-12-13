// Loads libfaust (faustwasm's libfaust-wasm, its .wasm and .data files) in a worker or a page without a blob: URL, so
// the app's Content Security Policy (script-src 'self' 'wasm-unsafe-eval', web/_headers and src-tauri/tauri.conf.json)
// needs nothing more: faustwasm's instantiateFaustModule takes libfaust's emscripten module, imported the ordinary way
// from its ES module form (libfaust-wasm.mjs, which Vite bundles), and the bytes of the two files, hashed assets
// fetched from 'self'. Only the Faust worker (compiler.worker.ts) imports this file, so the 7 MB of libfaust load the
// first time a Faust feature is used, never at start-up.
import FaustModule from '@grame/faustwasm/libfaust-wasm/libfaust-wasm.mjs';
import wasmUrl from '@grame/faustwasm/libfaust-wasm/libfaust-wasm.wasm?url';
import dataUrl from '@grame/faustwasm/libfaust-wasm/libfaust-wasm.data?url';
import { instantiateFaustModule, type FaustCompiler } from '@grame/faustwasm/dist/esm/index.js';
import { makeCompiler } from './compile';

async function bytes(url: string): Promise<ArrayBuffer> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Could not load the Faust compiler. ${url} answered HTTP ${r.status}.`);
  return r.arrayBuffer();
}

let compiler: Promise<FaustCompiler> | null = null;

/** The Faust compiler, loaded once. A failed load is not kept, so the next call tries again. */
export function loadCompiler(): Promise<FaustCompiler> {
  compiler ??= (async () => {
    const [wasm, data] = await Promise.all([bytes(wasmUrl), bytes(dataUrl)]);
    return makeCompiler(await instantiateFaustModule(FaustModule, { wasm, data }));
  })();
  compiler.catch(() => { compiler = null; });
  return compiler;
}
