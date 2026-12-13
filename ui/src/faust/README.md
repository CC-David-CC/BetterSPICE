# Faust compiler in the page (`ui/src/faust/`)

The Faust programs that File > Export Faust writes are compiled here, in the app, by libfaust compiled to WebAssembly
([faustwasm](https://github.com/grame-cncm/faustwasm), pinned in `ui/package.json`). This is phase 0 of
[proposals/faust-web/PROPOSAL.md](../../../proposals/faust-web/PROPOSAL.md): the compiler only. The dialog's Compile
button (`panels/export/ExportFaust.tsx`) is its one caller so far.

libfaust runs in a Web Worker (`compiler.worker.ts`), so a long compile never freezes the page and Stop can end it.
The worker and its 7 MB of libfaust load on the first compile, never at start-up, and the worker stops after a minute
without work. `client.ts` is the page side. libfaust loads without a `blob:` URL, so the app's Content Security Policy
(`web/_headers`, `src-tauri/tauri.conf.json`) stays as it is: Vite bundles libfaust's emscripten script, with the
export the plugin `libfaustEsm` of `ui/vite.config.ts` appends, and its `.wasm` and `.data` files are hashed assets.

Programs compile with `-double`, as the export asks. `compile.ts` holds what does not depend on Vite or the DOM, so
`ui/tests/faust-compile.test.mjs` runs it in node: every golden export of `crates/bs-engine/tests/data/faust`
compiles with the inputs and outputs its header announces, and the live controls of an export are the program's
sliders.

## Files

| File | What it does |
|---|---|
| `client.ts` | Page side of the Faust worker: `compileFaust`, `cancelFaust`, the worker's start and idle stop, `FaustError`. |
| `compile.ts` | `instantiateLibfaust`, `makeCompiler`, `compileProgram` (`-double`) and `summarize`: the inputs, outputs and controls of a compiled program. |
| `compiler.worker.ts` | Web Worker entry: loads libfaust and compiles one program per message. |
| `libfaust.ts` | Loads libfaust's script, `.wasm` and `.data` through Vite, without a `blob:` URL. |
| `protocol.ts` | Messages between the page and the Faust worker. |
