import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [preact()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 5173, strictPort: true, fs: { allow: ['..'] } },
  clearScreen: false,
  build: { target: 'es2022', outDir: 'dist' },
  // the live engine worker (src/engine/live/live.worker.ts) is an ES module worker: it code-splits and loads the
  // WASM package the same way as the page
  worker: { format: 'es' },
});
