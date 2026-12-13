// Loads libfaust (faustwasm's libfaust-wasm.js, .wasm and .data) in the page or a worker, without a blob: URL, so the
// app's Content Security Policy (script-src 'self' 'wasm-unsafe-eval', web/_headers and src-tauri/tauri.conf.json)
// stays as it is. faustwasm's own loader (instantiateFaustModuleFromFile) fetches the script, appends an export to it
// and imports it from a blob: URL; here Vite bundles the script instead, the plugin `libfaustEsm` of vite.config.ts
// appending the same export at build time, and the .wasm and .data files are hashed assets fetched from 'self'.
// Only the Faust worker (compiler.worker.ts) imports this file, so the 7 MB of libfaust load the first time a Faust
// feature is used, never at start-up.
import libfaustFactory from '@grame/faustwasm/libfaust-wasm/libfaust-wasm.js';
import wasmUrl from '@grame/faustwasm/libfaust-wasm/libfaust-wasm.wasm?url';
import dataUrl from '@grame/faustwasm/libfaust-wasm/libfaust-wasm.data?url';
import type { FaustCompiler } from '@grame/faustwasm/dist/esm/index.js';
import { instantiateLibfaust, makeCompiler, type FaustModuleFactory } from './compile';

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
    return makeCompiler(await instantiateLibfaust(libfaustFactory as unknown as FaustModuleFactory, wasm, data));
  })();
  compiler.catch(() => { compiler = null; });
  return compiler;
}
