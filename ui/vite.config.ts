import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';

// public/catalog/model-status (139 MB) is the `bspice models validate` cache: the pipeline reads it from
// ui/public/catalog on disk and the page never fetches it. Copied into dist it doubled the bundle and was embedded
// (compressed) into the desktop exe, adding minutes to every release build.
function dropPipelineData(): Plugin {
  let outDir = 'dist';
  return {
    name: 'betterspice-drop-pipeline-data',
    apply: 'build',
    configResolved(c) { outDir = resolve(c.root, c.build.outDir); },
    closeBundle() { rmSync(join(outDir, 'catalog', 'model-status'), { recursive: true, force: true }); },
  };
}

export default defineConfig({
  plugins: [preact(), dropPipelineData()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 5173, strictPort: true, fs: { allow: ['..'] } },
  clearScreen: false,
  // the app shell is one 725 kB chunk, loaded from disk by the desktop app: the 500 kB default is meant for web pages
  build: { target: 'es2022', outDir: 'dist', chunkSizeWarningLimit: 1000 },
  // the live engine worker (src/engine/live/live.worker.ts) is an ES module worker: it code-splits and loads the
  // WASM package the same way as the page
  worker: { format: 'es' },
});
