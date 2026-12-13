# Proposal: render the Faust export in the browser with faustwasm

Status on 13 December 2026. This is an analysis and a plan. It describes `arwidcool/BetterSPICE` at 1.2
(commit `0a4543a7`), where File > Export Faust writes a circuit as a Faust program (`docs/FAUST_EXPORT.md`).
Paths in `code` are relative to the root of the repository.

**Progress.** Phase 0 is done on the `faust-web-render` branch: the Faust compiler runs in a worker of the page
(`ui/src/faust/`), with no change to the CSP.

- libfaust loads without a `blob:` URL, and its `.wasm` and `.data` files are hashed assets. On faustwasm
  0.24.1 this took a plugin of `ui/vite.config.ts` (`libfaustEsm`), which made libfaust's script an ES module.
  faustwasm 0.25 made the plugin useless, and it is gone (below).
- Checked in a browser on 13 December 2026: the web build served with the headers of `web/_headers`, the same
  build with the CSP of `src-tauri/tauri.conf.json`, and the dev server. The overdrive stage compiles in 95 ms,
  the Baxandall in 105 ms with its sliders P1 and P2, with no CSP violation. The worker and libfaust load on the
  first compile only. The desktop app itself was not run: its webview gets the same files under the same CSP.
- Phase 0 differs from the plan in one way: the Export Faust dialog has a **Compile** button. It compiles the
  program shown and prints libfaust's version, the compile time, the inputs, outputs and sliders, or the
  compiler's error with its line. The production builds needed a caller to be tested at all, and the button
  is useful on its own: a program that does not compile is a bug of the export.
- `ui/tests/faust-compile.test.mjs`: libfaust is the version `docs/FAUST_EXPORT.md` names (2.95.5). The 12
  golden exports compile with `-double`, with the inputs, outputs and name their text announces. The live
  controls of three `dk` and `wdf` exports are the program's sliders, each with its default inside its range.
  A compile error names its line.

**Phase 1** is done on the same branch: the dialog's **Listen** button hands the program to a **Faust** tab of
the bottom dock, which plays it.

- The tab: Play / Stop, the signal (sine with its frequency, logarithmic sweep 20 Hz to 20 kHz in 4 s, noise,
  two impulses a second) and its peak level in volts, the inputs that get it, the outputs on the left and the
  right, the monitor level in dB per volt, the program's sliders and the outputs' peak in volts. The level and
  frequency start at those of the circuit's own first source (`amp`, `freq` of a `vsin`). It shows up beside
  Console and Diagnostics once Listen was pressed, and Close releases the audio device.
- Play: a `dk` program is exported again at the device's rate. The worker compiles it, then renders it offline
  for one second on the input it is about to get (`ui/src/faust/render.ts`, `FaustOfflineProcessor`) and refuses
  a value that is not a number or one beyond 1 kV. Then `ui/src/faust/player.ts` builds the graph of point 3:
  input gain in volts, per-input switch, the Faust node, splitter to the two channels, meters, monitor gain
  faded in over 50 ms, WaveShaper clamp at ±1. The meters mute the output if a value that is not a number
  shows up while it plays.
- Phase 1 put `blob:` in `script-src` in `web/_headers` and `src-tauri/tauri.conf.json`, for faustwasm 0.24.1's
  worklet. faustwasm 0.25.0 took it out again (below).
- `ui/tests/faust-play.test.mjs`: the test signals and the safety render in Node (NaN refused, 3 kV refused,
  sliders applied). In Chrome with puppeteer-core, on an `OfflineAudioContext`: the overdrive golden through
  the player's AudioWorklet matches `FaustOfflineProcessor` to within 1e-6 of its peak, and the clamp holds a
  13 V output at ±1 with the fade-in. The Chrome cases are skipped when no Chrome is found (`CHROME`).
- Checked in a browser on 13 December 2026, the web build under the headers of `web/_headers` and under the CSP
  of `src-tauri/tauri.conf.json`: the overdrive stage and the Baxandall play at 48 kHz within 2 s of Play,
  compile included, the sliders change the sound as it plays, and the console shows no CSP violation. The macOS
  desktop app was checked later, on faustwasm 0.25.1 (below). Not checked yet: Windows and Linux (point 7).
- The viewer builds (`--mode viewer`, `single`, `mcp`) leave the Faust tab, player and worker out through
  `VIEWER_STUBS` of `ui/vite.config.ts`. That plugin took only relative and `@/` imports, but Vite 8 hands it
  `@/` imports with the alias already applied, so the existing stubs (the AI bridge, the symbol editor) let
  through what came by `@/` too. It now takes absolute paths as well: `viewer-single.html` goes from 7.60 MB to
  7.09 MB, and `tools/qa/viewer-features.mjs` gives the same results as before the change.
- Differences from the plan: the panel is a tab of the dock, shown once Listen was pressed. The safety render
  runs in the compile worker, not in the page. Sliders set in the tab are kept by label, so a new export with the
  same controls keeps them.

**Phase 2** is done on the same branch: the schematic is in the loop while the tab follows the circuit tab Listen
came from.

- `ui/src/faust/links.ts`: each slider is linked to the part its label names and the key the export made live
  (`pos` of a pot, `r` of a slider resistor). A part moved in the circuit (inspector, canvas, agent) becomes a
  `setParamValue` on the node at once. A slider moved in the tab writes the part through the inspector's live path
  (`livePush`), one write per frame and one undo step per drag, so the live simulation follows. A value is sent
  only when it changed, so the tab's own value coming back from the circuit is not sent twice.
- Any other change of the circuit changes `circuitKey` (the document less the linked values). 400 ms after the
  circuit settles, the program is exported, compiled and checked again. `FaustGraph.swap` then starts the new node
  beside the old one and crosses their gains over 20 ms. A program with other inputs or outputs gets a new graph
  after a 50 ms fade instead. Listen again while a program of the same circuit plays does the same with the new
  options. A circuit that no longer exports, a compile error or a refused check leaves the last program playing,
  with a note that goes when the circuit is back to the one that plays.
- Input from an audio file: decoded at the device's rate, its channels mixed to one, played in a loop with its
  full scale at the level in volts. The safety render takes its first second.
- Tests: `ui/tests/faust-link.test.mjs` (the links on the Baxandall: P1 moved in the document sends `/…/P1` once;
  `circuitKey` sees a resistor and ignores a turned pot; the Baxandall `dk` export at 48 kHz with P1 at 0.25,
  rendered from an impulse, matches faust-rs's `faustprobe --set P1=0.25` to within 1e-6 of its peak). In Chrome
  (`ui/tests/faust-play.test.mjs`): the swap from `*(1)` to `*(3)` in the middle of a render, and a file source
  against the looped file.
- Checked in a browser on 13 December 2026, the web build under the headers of `web/_headers`, with the
  Baxandall: P2 set in the circuit moves the tab's slider and the sound, with no new export; the tab's P1 slider
  writes P1, and one Undo puts it back; R1 doubled swaps in the new program about 100 ms after the 400 ms wait;
  R1 at 0 leaves the last program playing with the export's message, and Undo clears it; a WAV file plays; Listen
  with the linear method swaps an `sos` program in while the file plays; another circuit tab stops the following.
- Differences from the plan: circuit changes other than the sliders also swap the program, not only the dialog's
  options. A slider of a part inside a sheet changes only the sound: the tab writes parts of the open sheet.

**Phase 3** is done on the same branch: the circuit's own sources, Render and Save WAV.

- `crates/bs-engine/src/export_faust/drive.rs` and bs-wasm `faustDrive(doc, opts, sr, withTran)`: the circuit's own
  input sources at the program's rate over its simulation time, less their operating-point values (`dk::own_input`,
  which `choose_iters` now runs too: a source that holds still becomes a 1 kHz sine of 1 V, flagged). The export's model
  run in Rust on them: `DkModel::run` at the set of that rate, `WdfModel::run`, or for `sos` the new `Sos::run`, each
  section through the arithmetic of `fi.tf2s` and `fi.tf1s`. With `withTran`, the transient analysis at the same
  instants and the model's difference from it. That comparison is `verify-faust`'s own (`verify::tran_reference` and
  `verify::rel_rms`, split out of `tran_compare`). The page calls it in an analysis worker.
- The tab's **Circuit** signal plays the drive in a loop, one channel per input, in volts (the level does not apply).
- **Render** runs the program offline in the Faust worker on the drive and draws the program, the Rust model and the
  transient on one time axis (`ui/src/panels/faust/FaustScope.tsx`), with the relative RMS differences.
- **Save WAV** renders the program offline on the tab's input: 5 s of a test signal or of the circuit's sources, or a
  whole file up to 5 min. It writes every output as a channel of a 32-bit float WAV file at the device's rate
  (faustwasm's `WavEncoder`, in the worker). It goes through the Save dialog in the desktop app and is a download in
  the browser.
- Tests: in Rust (`crates/bs-engine/tests/export_faust_dk.rs`), the drive of the 11 dk audio examples is exactly the
  input of `choose_iters`, and its model's difference from the transient is exactly `against_tran`'s. The `sos`
  cascades run in Rust match the 27 sos programs rendered by `faustprobe --double` within 4.3e-14. In the page
  (`ui/tests/faust-render.test.mjs`), the 47 outputs of the 28 audio examples `verify-faust` checks with its defaults
  are within 4.6e-8 of the Rust model. Only the float32 Web Audio buffers separate them; the test holds them to 1e-6.
  With the transient, the program's difference equals the model's (Baxandall 3.6e-4, overdrive 5.3e-3). In Chrome
  (`ui/tests/faust-play.test.mjs`), the drive's channels reach their inputs.
- Checked in a browser on 13 December 2026, the web build under the headers of `web/_headers`. The Baxandall's
  Circuit signal (V1, 10 ms in a loop) plays at a peak of 100.1 mV. Render took 32 ms: the program is 3.3e-8 from the
  model, and both are 3.6e-4 from the transient. Save WAV gave a 5 s float WAV with a peak of 0.1 V. On the overdrive,
  Render shows the clipping (5.3e-3 from the transient). Circuit chosen while a sine plays takes over, and a resistor
  doubled and undone swaps the program while it plays.
- Differences from the plan: the scope is drawn in the Faust tab, not in the Analysis view, whose results, probes
  and captions belong to the engine's analyses. Save WAV renders the tab's input rather than the circuit's 10 to
  50 ms.

**Phase 4** is done on the same branch: the live input.

- The tab's **Live** signal (`ui/src/faust/live.ts`): a microphone or an audio interface from `getUserMedia`, with
  echo cancellation, noise suppression and automatic gain off, two channels when the device has them, at the context's
  rate when it can. The player takes the stream through a `MediaStreamAudioSourceNode`: the first channel, the second
  or their mean, its full scale at the level in volts. A meter reads the input's peak against that full scale and says
  when the input clips. The tab names the input and the latency the browser reports, and warns about feedback through
  the speakers. It also says when the browser keeps a processing on that it was asked to turn off.
- The input is open only while a program plays, so the browser's recording indicator says the truth. Choosing Live
  while nothing plays asks for the permission and names the inputs, then closes it. Stop releases it.
- A live program plays on an AudioContext made with `latencyHint: 'interactive'`; the other signals keep `playback`.
  Play makes the context again when the kind changes, and Live chosen while a program plays starts it again on the
  low-latency context. In headless Chrome that is 42 ms from input to output (5.3 ms of buffer, 27 ms of output and
  10 ms of input, as Chrome reports them) instead of 74 ms on the `playback` context.
- The offline check runs on white noise at the input's full scale, since the input is not known in advance. Save WAV
  is off for a live input.
- Permissions: `microphone=(self)` in `web/_headers`. The desktop app answers the webview's request for the
  microphone with Allow for the main window and leaves every other request to the webview
  (`src-tauri/src/lib.rs` `permission_for`, through Tauri's `on_permission_request`). Without it WebKitGTK refuses and
  WebView2 shows a prompt of its own; the system still asks once for the app. On Linux the main window turns on
  WebKitGTK's `enable-media-stream`, off by default, without which the page has no `navigator.mediaDevices`. The Mac
  app has `NSMicrophoneUsageDescription` (`src-tauri/Info.plist`, which Tauri merges) and the
  `com.apple.security.device.audio-input` entitlement, without which the hardened runtime refuses the input.
- Tests: in Chrome with its fake microphone (`ui/tests/faust-play.test.mjs`), the input opens with none of the voice
  processing kept and closing it ends its track. A two-channel stream of 0.2 and 0.6 at a full scale of 2 V reaches
  the program as 0.4 V, 1.2 V and 0.8 V (first, second, mean), and the input meter reads the same. In Rust
  (`src-tauri/src/tests.rs`), only the main window gets the microphone, and the usage string, the entitlement and the
  web policy are pinned. `scripts/installer/mac-sign.test.mjs` allows the audio-input entitlement and still nothing
  else.
- Checked on 13 December 2026, the web build under the headers of `web/_headers` in headless Chrome with its fake
  microphone: the overdrive's Live input lists the three fake inputs and plays at 48 kHz; the input meter shows the
  fake beep and its clipping warning; Live chosen while a sine plays starts again on the low-latency context; another
  channel and another input take over while it plays.
- The macOS desktop app on a real microphone was checked later, on faustwasm 0.25.1 (below). Not checked: the Linux
  build, whose `enable_media_stream` is compiled only on Linux. Windows and Linux were not run.

**faustwasm 0.25.1** is used on the same branch. 0.25.0 carries proposals A and B below, so the CSP is back to what
it was before this work: `script-src 'self' 'wasm-unsafe-eval'`, no `blob:`, in `web/_headers` and
`src-tauri/tauri.conf.json`.

- libfaust: `ui/src/faust/libfaust.ts` imports libfaust's ES module form (`libfaust-wasm/libfaust-wasm.mjs`) and
  calls `instantiateFaustModule(FaustModule, { wasm, data })`. The plugin `libfaustEsm` of `ui/vite.config.ts` and
  `instantiateLibfaust` of `compile.ts` are gone. 0.25.1 reaches the `fs` and `url` of its node-only
  `instantiateFaustModuleFromFile` through `process.getBuiltinModule`, so Vite has no import to resolve: the build
  prints no warning without a plugin, and `ui/vite.config.ts` has none for faustwasm.
- The player: `createNode(ctx, { name, factory, workletURL })`, with `workletURL` faustwasm's shared processor module
  (`dist/worklet/faust-processor.js`), which Vite serves as a hashed asset. One module serves every program, added
  to a context once. Its nodes have no AudioParams: sliders go by message (`setParamValue`).
- Tests: the Chrome page of `ui/tests/faust-play.test.mjs` runs under `script-src 'self' 'wasm-unsafe-eval'`. It
  checks that the page refuses a `blob:` module, so that a return to `blob:` fails every player case. A swap now
  sets the new program's slider by message before the node runs, and the output follows it from the start. The 39
  Faust UI tests pass, and `src-tauri/src/tests.rs` pins both script policies without `blob:`.
- Checked in headless Chrome under `web/_headers` and under the CSP of `src-tauri/tauri.conf.json`: Compile, Play
  of a sine and of the live input on the overdrive, with no violation of the policy (except the existing
  `ws://127.0.0.1:47800` one of the web build).
- Checked on 13 December 2026 in the macOS desktop app (WKWebView, macOS 26), a debug bundle built by
  `tauri build --debug --bundles app`. The bundle is signed ad hoc with the hardened runtime, the `audio-input`
  entitlement and the microphone usage string. The overdrive compiles with Faust 2.95.5 in 173 ms, and its sine
  plays at 48 kHz with a peak of 539.4 mV, as in Chrome. The Live input opens the MacBook Pro microphone, with a
  latency of about 18 ms, and the output follows it with the stage's gain of about 46.

## The idea

Today the Export Faust dialog shows the program and saves it as a `.dsp` file. To hear it, the user has to
leave the app: the Faust IDE, `faust2...`, a plugin build. faustwasm (libfaust compiled to WebAssembly, the
compiler of the Faust IDE) can compile the same text in the page and run it in a Web Audio graph. That makes
three features possible, in the web app and in the desktop app alike:

1. **Listen**: play the exported program live, with a test signal, an audio file or the circuit's own
   source as its input, and its sliders (the live pots and resistors) on screen and on the schematic.
2. **Render**: render the program offline at the circuit's sample rate, on the circuit's own sources, and
   show it in the scope next to the transient analysis. This is `bspice verify-faust` as a picture, and it
   checks the program the user will take away, compiled by the Faust compiler, not only the Rust model.
3. **Save audio**: write that render as a WAV file.

What the user hears is the `.dsp` file itself: the same text, compiled by the same Faust version the export
is tested with. That is the reason to use faustwasm rather than run the Rust model (`DkModel::run`) for
the sound.

## What was there before this work

### In BetterSPICE 1.2

- The export runs in the WASM engine, in the browser and on the desktop: `exportFaust` and `faustInterface`
  in `crates/bs-wasm/src/lib.rs`, wrapped by `exportFaustProgram` and `faustInterface` in
  `ui/src/engine/wasm.ts`. The dialog is `ui/src/panels/export/ExportFaust.tsx`: it already rebuilds the
  program as the options change, so a Listen view only has to take `prog.text`.
- **No audio anywhere in the UI.** There is no `AudioContext`, `AudioWorklet` or `getUserMedia` in
  `ui/src`. Everything in this proposal is new code, and nothing that exists has to change its behaviour.
- **Content Security Policy.** The hosted web app (`web/_headers`) and the desktop app
  (`src-tauri/tauri.conf.json`) both allow `script-src 'self' 'wasm-unsafe-eval'`. WebAssembly compilation
  is allowed, so compiled Faust programs can run. Scripts from `blob:` URLs are not allowed, and faustwasm
  0.24.1 used two of them (point 1).
- **Permissions-Policy** of the web app: `microphone=()`. A live input from the microphone or an audio
  interface is blocked until this header changes (phase 4 makes it `microphone=(self)`).
- No COOP/COEP headers: the page is not cross-origin isolated and has no `SharedArrayBuffer`. faustwasm
  does not need either.
- The app has four builds from one tree (desktop, browser, hosted web app, viewer/single file). The Faust
  features belong in the desktop, browser and web builds, not in the read-only viewer or the single-file
  build.

### In faustwasm

- `@grame/faustwasm` 0.25.1 (0.24.1 when this proposal was written), LGPL-2.1, ships libfaust **2.95.5**,
  the version `docs/FAUST_EXPORT.md` names
  as the one every exported program is tested with (all 508 example exports compile there). The standard
  libraries are in `libfaust-wasm.data`, `wdmodels.lib` included, so `sos`, `dk` and `wdf` programs all
  compile with no extra files.
- `FaustCompiler` + `LibFaust` compile a text to a factory: a `WebAssembly.Module` and the program's JSON
  (controls, inputs, outputs). `-double` is supported end to end: the processors read the precision from the
  JSON (`sampleSize` 8).
- `instantiateFaustModule(FaustModule, { wasm, data })` (0.25.0) loads libfaust from its ES module form,
  `libfaust-wasm.mjs`, with no `blob:`.
- `FaustMonoDspGenerator.createNode` gives an `AudioWorkletNode` whose controls are reachable by path
  (`setParamValue`, `getParams`, `getUI`). With `workletURL` (0.25.0) the node runs in faustwasm's shared
  processor module, at a URL the app serves. With `sp: true` it gives a `ScriptProcessorNode` instead, for a
  webview without AudioWorklet.
- `FaustOfflineProcessor` renders a program offline, block by block, without an `AudioContext`; faustprobe
  (`@grame/faustprobe`) uses it and measures through it.
- `WavEncoder` and `WavDecoder` write and read WAV files.

## Measurements

faustprobe 0.2.0 on faustwasm 0.24.1 (libfaust 2.95.5 in WebAssembly, Node 22 on an Apple Silicon Mac),
`--double`, 10 s of a 440 Hz sine at 48 kHz in blocks of 128 frames (one Web Audio render quantum). The
programs are the export's goldens (`crates/bs-engine/tests/data/faust/`) and three examples exported by
`bspice export-faust` with the default options. faustwasm 0.25 ships the same libfaust: its `.wasm` and `.data`
are byte for byte those of 0.24.1, so the figures hold.

| Program | Size | Compile | Render speed | Slowest block |
|---|---|---|---|---|
| `sos-mixer` | 1.5 kB | 21 ms | 391× real time | 149 % of its budget (the first) |
| `wdf-soft-limiter` | 2.3 kB | 40 ms | 233× | 160 % (the first) |
| `dk-overdrive` (17 Newton iterations) | 3.6 kB | 87 ms | 52× | 155 % (the first) |
| `baxandall-bass-treble-tone-control-op-amp` (`dk`, 2 live pots) | 35 kB | 129 ms | 570× | 79 % |
| `class-ab-complementary-emitter-follower-diode-bias` (`dk`, 4 ports, 5 states) | 48 kB | 271 ms | 66× | 132 % (the first) |

- **Loading libfaust**: 31 ms from disk in Node. In a browser, the time is the download: 3.8 MB of `.wasm`,
  3.0 MB of `.data` and 157 kB of JavaScript, about 1.1 MB with brotli. It only has to load when the user asks
  for a Faust feature, and then it stays in the browser cache.
- **Compiling**: well under a second for these programs. The export's documentation names `dk` programs
  that took 34 s in the native 2.95.5 compiler: the app compiles in a worker, which the user can cancel.
- **Running**: in WebAssembly, the programs run 50 to 570 times faster than real time, the same order as the
  native JIT figures of `docs/FAUST_EXPORT.md` (28× to 4600×). Only the first block runs over its
  budget, while the engine warms up. Render a few blocks before connecting the node to the speakers, or open
  the context with `latencyHint: 'playback'`.

## Points to settle

### 1. `blob:` scripts and the CSP (settled)

faustwasm 0.24.1 loaded two scripts from `blob:` URLs, and the policy blocked both:

- `instantiateFaustModuleFromFile` fetched `libfaust-wasm.js`, appended an `export`, and imported it from a
  `blob:` URL;
- `createNode` wrote the AudioWorklet processor (its source and the program's JSON) into a `blob:` and called
  `audioWorklet.addModule` on it, which `script-src` governs.

The branch first worked around both. In phase 0 a Vite plugin made libfaust's script an ES module, with no
change to the policy. In phase 1 `blob:` went into `script-src`, behind a comment in both files. That was a
real loosening: any script running in the page could then run code it writes into a blob.

faustwasm 0.25.0 fixed both, with proposals A and B below:

- `instantiateFaustModule(FaustModule, { wasm, data })` takes libfaust's ES module form
  (`libfaust-wasm.mjs`), which Vite bundles like any module. The plugin is gone.
- `createNode`'s `workletURL` runs every program in one shared processor module, a hashed asset of the app,
  with the program's data passed when the node is made. Its nodes have no AudioParams: controls go by
  message.

The policy is back to `script-src 'self' 'wasm-unsafe-eval'`, as before this work. The Chrome page of
`ui/tests/faust-play.test.mjs` runs under it, and `src-tauri/src/tests.rs` pins it for both builds.

### 2. The sample rate of `dk` programs

A `dk` program holds its matrices for the rates of `--sr` and runs the nearest one at any other rate, where
"every frequency of the circuit scales with the rate". An audio interface at 96 or 192 kHz, or a Mac at
44.1 kHz with a 48 kHz list, would then play the circuit out of tune. **Listen exports the program again
with `sr: [context.sampleRate]`**, whatever the dialog's choice, and says so. `sos` and `wdf` run at any
rate. The text shown and saved by the dialog stays the user's choice.

### 3. Signal level and safety

Sample value 1.0 is 1 V. The input of a guitar pedal is a few hundred millivolts, and an op-amp at its
rails gives 13 V: sent straight to the speakers, that is +22 dBFS. The graph has to be:

```
source -> input gain (V per full scale) -> Faust node -> monitor gain (full scale per V) -> clamp ±1 -> meter -> speakers
```

- the input gain is shown in volts (the peak voltage of the input); it defaults to the amplitude of the
  circuit's own source;
- the monitor gain starts low (-20 dB) and fades in over 50 ms;
- a `WaveShaperNode` clamps at ±1 whatever the program does;
- the meter (an `AnalyserNode`) shows the output's peak in volts, which is the physical figure, and mutes
  the output when it sees a value that is not finite;
- before the first connection, the worker renders one second offline (`FaustOfflineProcessor`) and refuses
  a program that gives a value that is not finite, or that grows beyond 1 kV, as `faustprobe --fail-above`
  does.

The program's outputs have their DC removed (the export's deviations), so no DC reaches the speakers.

### 4. Inputs and outputs

- **Inputs**: as many as the program's sources (`process(x_V1, x_V2)`), joined by a `ChannelMergerNode`.
  For each one the user picks: a sine (frequency and volts), a sweep, white or pink noise, an impulse train,
  an audio file (`decodeAudioData`, looped), or **the circuit's own source**. The last one needs a new
  function in `bs-wasm` that samples the source over the simulation time (the export already does this to
  choose the Newton iterations).
- **Live input** (microphone, a guitar through an interface) needs `microphone=(self)` in `web/_headers`,
  `NSMicrophoneUsageDescription` in the macOS bundle and the webview permission on each desktop platform.
  It comes last, as its own phase.
- **Outputs**: the first two outputs go to left and right; with more, the user picks two. A single output
  goes to both channels.

### 5. Controls

The program's sliders are labelled with the part id (`hslider("P1", ...)`), with the value in the file as
the default. faustwasm lists them (`getParams`, `getUI`). The Listen view shows them, and it keeps them in
step with the schematic: a change of a pot's `pos` or a slider resistor's `r` while Listen is open (in the
inspector, on the canvas, by an agent) becomes a `setParamValue` on the node, so turning the pot on the
schematic turns it in the sound. The other way, a slider of the Listen view writes the part through
`applyOps`, so the live simulation follows too.

`dk` recomputes its matrices once per block when a slider moves, and does not smooth them
(`docs/FAUST_EXPORT.md`, Live controls): a fast turn gives a step at each block. This is acceptable to
listen to. If it clicks, the fix belongs in the export (an `si.smoo` option on the slider values), not in the
UI.

### 6. Where compilation runs

The Faust compiler runs in a **module Web Worker** (`ui/src/faust/compiler.worker.ts`). The page stays
responsive during a long compile, and Cancel terminates the worker. The worker sends the factory (a
`WebAssembly.Module`, which can be posted, and the JSON) back to the page, which hands it to the worklet
through `processorOptions`, as faustwasm does. The offline renders (point 3, the Render feature) also run in
that worker.

### 7. Desktop webviews

- Windows (WebView2, Chromium) and macOS (WKWebView, AudioWorklet since Safari 14.1 / macOS 11.3): the same
  code as the browser.
- Linux (WebKitGTK): whether AudioWorklet is available depends on the WebKitGTK version. This has to be
  checked on the Ubuntu, Arch, AppImage and NixOS builds. Without it, use `createNode` with `sp: true`
  (ScriptProcessor, on the main thread, with larger buffers).
- Autoplay rules: the `AudioContext` is created or resumed in the click on Listen.

### 8. Size, loading and caching

- libfaust is loaded only when a Faust feature is first used (a dynamic `import()` of the worker). The
  start-up of the app does not change.
- Web: the three files go out as hashed assets under `/assets/` (immutable cache, already in
  `web/_headers`), each far below Cloudflare's 25 MiB limit per file. Check that Cloudflare serves the
  `.wasm` and the `.data` compressed.
- Desktop: about 7 MB more in the installers, and once in the update patch that brings them.
- Not in the viewer and single-file builds.

### 9. Licences

faustwasm and libfaust are LGPL-2.1. BetterSPICE is AGPL-3.0 with the Commons Clause. LGPL code can be
combined into an (A)GPL program, and libfaust stays separate files that a user can replace. It needs an
entry in `THIRD-PARTY-NOTICES.md` and in the web app's notices page (`vite-web.ts` writes it). The Faust
libraries the programs import are already in play since the export exists; libfaust only compiles them in the
page instead of on the user's machine.

### 10. Precision

The programs are compiled with `-double`, as the export asks. Between nodes, Web Audio carries 32-bit
floats, so the input and the output are rounded to float32, about 6e-8 relative: inaudible, and below
every tolerance of `verify-faust`. The Render feature reads the offline processor's output, not the Web
Audio graph.

## What the user sees

- In the **Export Faust** dialog, a **Listen** button next to Copy and Export .dsp. It opens a **Faust**
  panel, docked like the scope, and leaves the dialog's options as they are. The panel shows:
  - Play / Stop, the state (loading the compiler, compiling, playing), and the compile time;
  - the inputs, each with its source and level in volts, and the output choice with the monitor level;
  - the program's sliders, linked to the schematic;
  - the output meter in volts, and the notes of the export (`W_FAUST`) and of the compiler;
  - **Render to scope** and **Save WAV**.
- Changing the dialog's options while the panel plays compiles the new program and swaps the node at the
  end of a block, with a 20 ms crossfade.
- A program that does not compile shows the compiler's message with its line. That is a bug of the export,
  and the panel offers Help > Report a problem with the program attached.

## Code

| File | What it holds |
|---|---|
| `ui/src/faust/libfaust.ts` | Loads libfaust with `instantiateFaustModule`, without a `blob:` (point 1), and makes the `FaustCompiler`. |
| `ui/src/faust/compiler.worker.ts` | The worker: `compile(text, name, ['-double'])`, `render(factory, inputs, frames, sr, controls)` on `FaustOfflineProcessor`, the finite/limit check, `wav(…)` with `WavEncoder`. |
| `ui/src/faust/client.ts` | The page side of the worker: one request at a time per kind, cancel, errors as `Diag`s. |
| `ui/src/faust/player.ts` | The Web Audio graph of point 3: sources, gains, Faust node, clamp, meter, the node swap, the slider and schematic link. |
| `ui/src/state/faust.ts` | Signals: state, program, controls, meter, the last render. |
| `ui/src/panels/faust/FaustPanel.tsx` | The panel. |
| `ui/src/panels/export/ExportFaust.tsx` | The Listen button. |
| `crates/bs-wasm/src/lib.rs`, `crates/bs-engine/src/export_faust.rs` | `faustDrive(doc, opts, sr)`: the circuit's own source samples over its simulation time, and the Rust model's output on them (`DkModel::run`, `WdfModel::run`, the `sos` cascade), so the page can show the program against the model and the transient. |
| `web/_headers` | `microphone=(self)` (phase 4). The `script-src` of both policies is as before this work (point 1). |
| `src-tauri/src/lib.rs`, `src-tauri/Info.plist`, `src-tauri/macos.entitlements` | The microphone for the main window, the macOS usage string and entitlement (phase 4). |
| `THIRD-PARTY-NOTICES.md`, `ui/vite-web.ts` | faustwasm and libfaust. |
| `docs/FAUST_EXPORT.md`, `docs/USER_GUIDE.md` | "In the app" gets Listen, Render and Save WAV. |

The `@grame/faustwasm` version is pinned exactly in `ui/package.json`. A new version is taken only after the
export's 508 programs compile with it.

## Plan

Each phase ends with its tests and can be merged on its own.

### Phase 0: the compiler in the page (1 to 2 days, done)

- `@grame/faustwasm` 0.24.1 in `ui/package.json` (0.25.1 now); `libfaust.ts` and `compiler.worker.ts` with
  `compile` only.
- Check: in the dev server, the web build and the desktop app, the three goldens compile in the worker
  under the production CSP, which has not changed yet. This settles whether the Vite import of libfaust
  works (point 1).
- Test (`ui/tests/faust-compile.test.mjs`, Node): every golden compiles with `-double`, and its JSON
  has the inputs, outputs and sliders the header announces.

### Phase 1: Listen with a test signal (3 to 4 days, done)

- `player.ts` with a sine, noise, sweep and impulse input, the gains, the clamp, the meter and the safety
  render; the export again at `context.sampleRate` for `dk`.
- `blob:` in `script-src` (web and desktop), with the comment; taken out again with faustwasm 0.25.0.
- The Faust panel: Play / Stop, levels, outputs, sliders in the panel only.
- Tests: an `OfflineAudioContext` (puppeteer-core, already a dev dependency) renders the overdrive golden
  through the real worklet. It matches `FaustOfflineProcessor` on the same input within float32 rounding, the
  clamp holds a 13 V output at ±1, and a program that gives NaN is refused before it plays.
- Manual check on Windows, macOS and one Linux build (point 7).

### Phase 2: the schematic in the loop (2 days, done)

- Sliders linked both ways with the pots and slider resistors (point 5).
- The node swap when the dialog's options change, with its crossfade.
- Input from an audio file.
- Test: moving P1 of the Baxandall in the document moves `/…/P1` on the node, and the render with P1 at 0.25
  matches `faustprobe --set P1=0.25` on the same program.

### Phase 3: the circuit's own source, Render and WAV (3 days, done)

- `faustDrive` in `bs-engine` and `bs-wasm`, with a Rust test that its samples are those `choose_iters`
  uses.
- Render to scope: the program, the Rust model and the transient on one time axis, with the relative RMS
  difference of each as in `verify-faust`.
- Save WAV.
- Tests: for the audio examples that `verify-faust` passes, the in-page render matches the Rust model
  within the tolerance of `export_faust_dk.rs` (3e-14 relative RMS against `faustprobe --double`, so a
  little more for the float32 input).

### Phase 4: live input (2 days, done)

- `microphone=(self)`, the macOS usage string, the Windows and Linux permissions; the input from
  `getUserMedia` with echo cancellation, noise suppression and automatic gain off, so the signal stays
  untouched; a warning about feedback through the speakers.

### Later, optional

- The frequency response of a program against the AC analysis, with the browser-safe measures of
  `@grame/faustprobe` (`freqresp`), the in-page form of `tools/faust/verify.py`.
- Smoothing the `dk` sliders in the export, if phase 2 shows clicks.
- A Faust program as a part of the circuit (a "DSP block" between two nets) is a different project, not
  part of this one.

## Proposals for faustwasm

Both are small and would let the app keep its CSP as it is. Both are in faustwasm 0.25.0; the branch uses 0.25.1:

- **A.** Export a loader that takes the libfaust files as data or URLs and imports the emscripten module the
  normal way (`instantiateFaustModule(FaustModule, { wasm, data })`), next to
  `instantiateFaustModuleFromFile`, which needed a `blob:` import.
- **B.** Let `createNode` use a worklet module at a URL the application gives (one fixed file the app
  serves), with the program's name and JSON passed in `processorOptions` instead of written into the module.
  This removes the `blob:` from `audioWorklet.addModule` and lets one module serve every program.

## Risks and open questions

- WebKitGTK and AudioWorklet on the Linux builds (point 7): to check before phase 1 ends.
- Whether Cloudflare compresses `.wasm` and `.data` assets (point 8): otherwise 7 MB on the first Listen.
- `dk` programs that compile slowly (the 34 s cases in native) may take longer in WebAssembly: measure
  the slowest example exports in the worker during phase 0, and decide whether the panel suggests `sos`
  above a size, as the export's `W_FAUST` note already does for older compilers.
- `blob:` in `script-src` is a security trade-off. The maintainer has to accept it, or wait for proposal
  B. Resolved: faustwasm 0.25.0 has proposal B, and `blob:` is out of `script-src` again.
