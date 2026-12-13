// Compiling a Faust program with libfaust (faustwasm), and what the compiled program says about itself: its inputs,
// outputs and controls. Pure: no Vite import and no DOM, so the worker (compiler.worker.ts) and the node tests share
// it. How libfaust itself is loaded is libfaust.ts (the page and the worker) or the test's own loader.
// (the ESM build by its path: node resolves the bare name to the CommonJS build, which this package's "type": "module"
// breaks; Vite would take the ESM build either way)
import { FaustCompiler, LibFaust } from '@grame/faustwasm/dist/esm/index.js';

/** libfaust's emscripten module, as LibFaust takes it. */
export type FaustModule = ConstructorParameters<typeof LibFaust>[0];

/** The emscripten factory of libfaust-wasm.js, with the two options faustwasm passes (libfaust's build takes no
 *  `print` or `printErr`: compile errors come from getErrorMessage). */
export type FaustModuleFactory = (options: {
  wasmBinary: ArrayBuffer;
  getPreloadedPackage: (name: string, size: number) => ArrayBuffer;
}) => Promise<FaustModule>;

/** The name of the file system package libfaust-wasm.js asks for (faustwasm's instantiateFaustModuleFromFile). */
const DATA_PACKAGE = 'libfaust-wasm.data';

/** Makes libfaust's module from the factory and the bytes of the .wasm and .data files, as faustwasm's
 *  instantiateFaustModuleFromFile does once it has them, but without importing the script from a blob: URL. */
export async function instantiateLibfaust(factory: FaustModuleFactory, wasm: ArrayBuffer, data: ArrayBuffer): Promise<FaustModule> {
  return factory({
    wasmBinary: wasm,
    getPreloadedPackage: name => (name === DATA_PACKAGE ? data : new ArrayBuffer(0)),
  });
}

export function makeCompiler(module: FaustModule): FaustCompiler {
  return new FaustCompiler(new LibFaust(module));
}

/** A control of a compiled program, from its JSON description. */
export interface FaustControl {
  /** faustwasm's path (`/name/P1`): the key of setParamValue. */
  path: string;
  label: string;
  kind: 'hslider' | 'vslider' | 'nentry' | 'button' | 'checkbox' | 'hbargraph' | 'vbargraph';
  init: number;
  min: number;
  max: number;
  step: number;
  /** `[unit:...]` and `[scale:...]` of the label, when the program gives them. */
  unit?: string;
  scale?: string;
}

/** What the compiled program says about itself. */
export interface FaustSummary {
  name: string;
  inputs: number;
  outputs: number;
  controls: FaustControl[];
  /** libfaust's compile options as it records them (`-double` among them). */
  options: string;
}

/** A compiled program: what faustwasm needs to run it (`module`, `json`) and what the UI shows. The module can be
 *  posted from the worker to the page and on to an AudioWorklet. */
export interface FaustCompiled {
  module: WebAssembly.Module;
  json: string;
  shaKey: string;
  summary: FaustSummary;
  /** libfaust's version, e.g. "2.95.5". */
  version: string;
  /** Time spent in libfaust, in milliseconds. */
  ms: number;
}

const CONTROL_KINDS = new Set(['hslider', 'vslider', 'nentry', 'button', 'checkbox', 'hbargraph', 'vbargraph']);

/** The inputs, outputs and controls of a compiled program's JSON (faustwasm's `factory.json`). */
export function summarize(json: string): FaustSummary {
  const d = JSON.parse(json) as { name?: string; inputs?: number; outputs?: number; compile_options?: string; ui?: unknown[] };
  const controls: FaustControl[] = [];
  const walk = (items: unknown[] | undefined) => {
    for (const it of items ?? []) {
      const x = it as { type: string; label?: string; address?: string; init?: number; min?: number; max?: number; step?: number; items?: unknown[]; meta?: Record<string, string>[] };
      if (Array.isArray(x.items)) { walk(x.items); continue; }
      if (!CONTROL_KINDS.has(x.type) || !x.address) continue;
      const meta = Object.assign({}, ...(x.meta ?? [])) as Record<string, string>;
      const c: FaustControl = {
        path: x.address, label: x.label ?? x.address, kind: x.type as FaustControl['kind'],
        init: x.init ?? 0, min: x.min ?? 0, max: x.max ?? (x.type === 'button' || x.type === 'checkbox' ? 1 : 0), step: x.step ?? 0,
      };
      if (meta.unit) c.unit = meta.unit;
      if (meta.scale) c.scale = meta.scale;
      controls.push(c);
    }
  };
  walk(d.ui);
  return { name: d.name ?? '', inputs: d.inputs ?? 0, outputs: d.outputs ?? 0, controls, options: d.compile_options ?? '' };
}

/** The arguments every BetterSPICE program compiles with: the export asks for double precision. */
export const COMPILE_ARGS = '-double';

/** A compile error: libfaust's message, with the line it names when there is one. */
export class FaustCompileError extends Error {
  readonly line: number | null;
  constructor(message: string, line: number | null) { super(message); this.name = 'FaustCompileError'; this.line = line; }
}

/** `name` is the name the program compiles under, the root of its control paths. */
export async function compileProgram(compiler: FaustCompiler, name: string, text: string, args = COMPILE_ARGS): Promise<FaustCompiled> {
  const t0 = performance.now();
  let factory: Awaited<ReturnType<FaustCompiler['createMonoDSPFactory']>> = null;
  let thrown: unknown = null;
  try { factory = await compiler.createMonoDSPFactory(name, text, args); }
  catch (e) { thrown = e; }
  const ms = performance.now() - t0;
  if (!factory) {
    const msg = (compiler.getErrorMessage() || (thrown instanceof Error ? thrown.message : thrown ? String(thrown) : '') || `libfaust could not compile ${name}.`).trim();
    // libfaust names the line as "<name> : <line> : ERROR : ..." (or "FILE : <line> : ...")
    const m = /:\s*(\d+)\s*:\s*ERROR/i.exec(msg);
    throw new FaustCompileError(msg, m ? Number(m[1]) : null);
  }
  return { module: factory.module, json: factory.json, shaKey: factory.shaKey ?? '', summary: summarize(factory.json), version: compiler.version(), ms };
}
