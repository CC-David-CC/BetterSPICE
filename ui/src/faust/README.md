# Faust compiler in the page (`ui/src/faust/`)

The Faust programs that File > Export Faust writes are compiled here, in the app, by libfaust compiled to WebAssembly
([faustwasm](https://github.com/grame-cncm/faustwasm), pinned in `ui/package.json`), and played. These are phases 0
to 2 of [proposals/faust-web/PROPOSAL.md](../../../proposals/faust-web/PROPOSAL.md). The dialog's Compile button
(`panels/export/ExportFaust.tsx`) compiles. Its Listen button hands the program to the Faust tab of the dock
(`panels/faust/FaustPanel.tsx`, state in `state/faust.ts`), which plays it with a test signal.

libfaust runs in a Web Worker (`compiler.worker.ts`), so a long compile never freezes the page and Stop can end it.
The worker and its 7 MB of libfaust load on the first compile, never at start-up, and the worker stops after a minute
without work. `client.ts` is the page side. libfaust loads without a `blob:` URL: Vite bundles libfaust's emscripten
script, with the export the plugin `libfaustEsm` of `ui/vite.config.ts` appends, and its `.wasm` and `.data` files are
hashed assets.

Play (`player.ts`) runs the program in faustwasm's AudioWorklet node, which faustwasm loads from a `blob:` URL: the
app's Content Security Policy allows `blob:` in `script-src` for it (`web/_headers`, `src-tauri/tauri.conf.json`). In
an exported program sample value 1.0 is 1 V, and an op-amp at its rails gives 13 V, so the graph keeps the speakers
safe. The input is set in volts. The monitor gain starts at −20 dB per volt and fades in over 50 ms. A clamp holds the
speakers at full scale, and the meters read the outputs in volts and mute a value that is not a number. Before a
program plays, the worker renders it offline for one second on the input it is about to get (`render.ts`, with
faustwasm's `FaustOfflineProcessor`). It refuses a value that is not a number, or one beyond 1 kV. A `dk` program
holds its matrices per sample rate, so Play exports it again at the audio device's rate.

The schematic stays in the loop (`links.ts`). Each slider of a program is labelled with its part, so it is linked to
that part's `pos` (a pot) or `r` (a resistor with a `sliders` range). A part moved in the circuit becomes a
`setParamValue` on the node, and a slider moved in the tab writes the part. Any other change of the circuit changes
`circuitKey`: the program is exported, compiled and checked again, and `FaustGraph.swap` replaces the node in place,
the two nodes crossing over 20 ms. The input can also be an audio file, played in a loop.

Programs compile with `-double`, as the export asks. `compile.ts` holds what does not depend on Vite or the DOM, so
`ui/tests/faust-compile.test.mjs` runs it in node: every golden export of `crates/bs-engine/tests/data/faust`
compiles with the inputs and outputs its header announces, and the live controls of an export are the program's
sliders. `ui/tests/faust-play.test.mjs` runs the test signals and the safety render in node, and the player's graph
(the swap and a file source too) in Chrome on an `OfflineAudioContext`. `ui/tests/faust-link.test.mjs` runs the links,
and compares a render with a slider set against faust-rs's `faustprobe --set`.

## Files

| File | What it does |
|---|---|
| `client.ts` | Page side of the Faust worker: `compileFaust`, `checkFaust` (the safety render), `cancelFaust`, the worker's start and idle stop, `FaustError`. |
| `compile.ts` | `instantiateLibfaust`, `makeCompiler`, `compileProgram` (`-double`) and `summarize`: the inputs, outputs and controls of a compiled program. |
| `compiler.worker.ts` | Web Worker entry: loads libfaust and compiles one program per message, or runs the safety render of a compiled one. |
| `links.ts` | The link between a program's sliders and the circuit's parts: `makeLinks`, `LinkSync`, and `circuitKey`, the circuit less the linked values. |
| `libfaust.ts` | Loads libfaust's script, `.wasm` and `.data` through Vite, without a `blob:` URL. |
| `player.ts` | `FaustGraph`: the Web Audio graph that plays a compiled program: input in volts (a test signal or a file), output routing, monitor gain, clamp, meters, and `swap`, a new program in place. |
| `protocol.ts` | Messages between the page and the Faust worker. |
| `render.ts` | `renderOffline` with faustwasm's `FaustOfflineProcessor`, and `safetyCheck`, the one-second render before a program plays. |
| `signals.ts` | The test signals: sine, logarithmic sweep, noise and impulses, as samples of peak 1, and a file's samples in a loop. |
