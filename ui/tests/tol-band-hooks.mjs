// Module hook for tests that run the WASM live engine in node:
// - wasm.ts finds its package with Vite's import.meta.glob, which node does not have: here the glob is the one package
//   file (bs_wasm.js). The bytes come from globalThis.__bsWasm (as in the single-file export).
// - node strips types but does not turn TypeScript parameter properties (`constructor(private x)`), enums or namespaces
//   into code, so files with them are compiled first (rolldown's TypeScript transform, from Vite).
import { transformSync } from 'rolldown/experimental';

// `../wasm` is both a folder (the package) and wasm.ts: Vite takes the file, so do the same
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); }
  catch (e) { if (e.code === 'ERR_UNSUPPORTED_DIR_IMPORT' && specifier.startsWith('.')) return next(specifier + '.ts', context); throw e; }
}

export async function load(url, context, next) {
  const r = await next(url, context);
  if (!url.endsWith('.ts') || !url.includes('/src/')) return r;
  let src = String(r.source);
  if (url.endsWith('/src/engine/wasm.ts')) src = src.replace("import.meta.glob('./wasm/pkg/*.js')", "({ './wasm/pkg/bs_wasm.js': () => import('./wasm/pkg/bs_wasm.js') })");
  // other globs (optional extra files): none here
  src = src.replace(/import\.meta\.glob\(/g, '((..._g) => ({}))(');
  // node's strip-only mode refuses parameter properties, enums (j6/loadsw.ts: const enum) and namespaces
  if (!/constructor\((\s*)(private|public|protected|readonly)\s|\benum\s+\w+\s*\{|\bnamespace\s+\w+\s*\{/.test(src)) return src === String(r.source) ? r : { ...r, source: src };
  const out = transformSync(new URL(url).pathname, src);
  if (out.errors?.length) throw new Error(`transform ${url}: ${out.errors.map(e => e.message).join('; ')}`);
  return { format: 'module', source: out.code, shortCircuit: true };
}
