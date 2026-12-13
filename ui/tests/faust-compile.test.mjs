// The page's Faust compiler (src/faust/compile.ts, libfaust from faustwasm; proposals/faust-web/PROPOSAL.md, phase 0):
// it is the Faust version the export is tested with, every golden export compiles with -double and its compiled JSON
// has the inputs and outputs its header announces, a program with live controls gives one slider per control the
// export made live, and a compile error carries the line libfaust names.
// libfaust is loaded as the Faust worker loads it (libfaust.ts): the emscripten script with `export default
// FaustModule` appended (vite.config.ts libfaustEsm), here with the node prelude faustwasm's own node loader adds.
// Run: node --test ui/tests/faust-compile.test.mjs   (the slider case needs ui/src/engine/wasm/pkg: scripts/ensure-wasm.mjs)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'node:module';
register('./ts-hooks.mjs', import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..', '..');
const lib = path.join(here, '..', 'node_modules', '@grame', 'faustwasm', 'libfaust-wasm');
const C = await import('../src/faust/compile.ts');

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
const compiler = C.makeCompiler(await C.instantiateLibfaust(await loadFactory(), buf('libfaust-wasm.wasm'), buf('libfaust-wasm.data')));

test('libfaust is the Faust version docs/FAUST_EXPORT.md says the export is tested with', () => {
  const doc = fs.readFileSync(path.join(repo, 'docs', 'FAUST_EXPORT.md'), 'utf8');
  const tested = /tested with Faust (\d+\.\d+\.\d+)/.exec(doc)?.[1];
  assert.ok(tested, 'docs/FAUST_EXPORT.md names no tested Faust version');
  assert.equal(compiler.version(), tested);
});

/** The inputs and outputs a golden's text announces: the `input k:` and `output k:` lines of a dk or wdf header, or
 *  the transfers `h_<input>_<output>` of a sos cascade. */
function announced(text) {
  const ins = (text.match(/^\/\/ {3}input \d+:/gm) ?? []).length;
  const outs = (text.match(/^\/\/ {3}output \d+:/gm) ?? []).length;
  if (ins || outs) return { inputs: ins, outputs: outs };
  const h = [...text.matchAll(/\bh_([A-Za-z0-9]+)_([A-Za-z0-9]+)\b/g)];
  return { inputs: new Set(h.map(m => m[1])).size, outputs: new Set(h.map(m => m[2])).size };
}

const goldens = path.join(repo, 'crates', 'bs-engine', 'tests', 'data', 'faust');
const files = fs.readdirSync(goldens).filter(f => f.endsWith('.dsp')).sort();

test('the golden exports (sos, dk and wdf at four rates) are there', () => {
  assert.equal(files.length, 12, files.join(', '));
  for (const m of ['sos', 'dk', 'wdf']) assert.equal(files.filter(f => f.startsWith(m + '-')).length, 4, m);
});

for (const f of files) {
  test(`${f} compiles with -double, with the inputs and outputs its header announces`, async () => {
    const text = fs.readFileSync(path.join(goldens, f), 'utf8');
    const r = await C.compileProgram(compiler, f.replace(/\.dsp$/, ''), text);
    assert.ok(r.module instanceof WebAssembly.Module);
    assert.match(r.summary.options, /-double/);
    const want = announced(text);
    assert.ok(want.inputs > 0 && want.outputs > 0, `${f}: no inputs or outputs found in the text`);
    assert.equal(r.summary.inputs, want.inputs, `${f}: inputs`);
    assert.equal(r.summary.outputs, want.outputs, `${f}: outputs`);
    assert.equal(r.summary.name, /^declare name "([^"]*)";/m.exec(text)?.[1], `${f}: name`);
    assert.deepEqual(r.summary.controls, [], `${f}: the goldens have no live control`);
  });
}

test('a compile error is a FaustCompileError with the line libfaust names', async () => {
  await assert.rejects(C.compileProgram(compiler, 'broken', 'import("stdfaust.lib");\n\nprocess = fi.tf2s(1, 2;\n'), e => {
    assert.ok(e instanceof C.FaustCompileError, String(e));
    assert.equal(e.line, 3, e.message);
    return true;
  });
});

// The sliders: the export's live controls (prog.controls) are the compiled program's controls, labelled with the part
// id, each with its default inside its range. Needs the WASM engine package for exportFaust.
const pkg = path.join(here, '..', 'src', 'engine', 'wasm', 'pkg');
const haveWasm = fs.existsSync(path.join(pkg, 'bs_wasm.js'));
const SLIDER_CASES = [
  ['audio', 'baxandall-bass-treble-tone-control-op-amp'],
  ['audio', 'pot-dual-log-stereo-volume-control'],
  ['audio', 'guitar-pickup-volume-tone-controls-resonance-sweep'],
];
test('the live controls of a dk and a wdf export are the program\'s sliders', { skip: haveWasm ? false : 'no WASM engine package (scripts/ensure-wasm.mjs)' }, async () => {
  const { createServer } = await import('vite');
  globalThis.__bsWasm = async () => fs.readFileSync(path.join(pkg, 'bs_wasm_bg.wasm'));
  const vite = await createServer({ root: path.join(here, '..'), appType: 'custom', logLevel: 'silent', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  after(() => vite.close());
  const W = await vite.ssrLoadModule('/src/engine/wasm.ts');
  for (const [dir, name] of SLIDER_CASES) {
    const doc = JSON.parse(fs.readFileSync(path.join(repo, 'examples', dir, name + '.bsc'), 'utf8'));
    for (const method of ['dk', 'wdf']) {
      let prog;
      try { prog = await W.exportFaustProgram(doc, { method, sourceName: name + '.bsc' }); }
      catch (e) { if (method === 'wdf') continue; throw e; } // wdf takes series-parallel circuits only
      assert.ok(prog.controls.length > 0, `${name} ${method}: the export made no control live`);
      const r = await C.compileProgram(compiler, name, prog.text);
      const sliders = r.summary.controls.filter(c => c.kind === 'hslider');
      assert.deepEqual(sliders.map(c => c.label).sort(), [...prog.controls].sort(), `${name} ${method}: sliders`);
      for (const c of sliders) {
        assert.ok(c.min < c.max && c.init >= c.min && c.init <= c.max, `${name} ${method} ${c.label}: ${c.min} <= ${c.init} <= ${c.max}`);
        assert.ok(c.path.endsWith('/' + c.label), `${name} ${method}: path ${c.path}`);
      }
    }
  }
});
