# Analog Workbench for WebOS

Open **Apps → Electronics → Analog Workbench** to start a blank schematic. The editor, live simulation and analysis run on your device. Open a sample from **Examples** or build a circuit with the part library, then use **Simulate** or **Analysis** to run it. Press **Ctrl+Alt+Enter** in the editor to run a transient simulation.

Use **File → Open** or double-click a `.bsc` in Files to edit it. Use **Open With → Analog Workbench** for SPICE `.cir`, LTspice `.asc`, or a supported KiCad `.kicad_sch` file. Save the conversion to a new `.bsc` and use **File → Import report** to review the import findings.

Use **File → Save** or **Ctrl+S** to save the schematic to WebOS Files. **File → Save as** saves a separate copy. Use **Export CSV** in the Analysis view to save the plotted data. Guest Files are scoped to the current browser tab. Download files you want to keep across sessions.

## Build and browser QA

From a pinned, clean BetterSPICE checkout, with Node, npm, Rust and the wasm32-unknown-unknown target available, run:

```sh
npm ci --prefix ui
bash scripts/build-wasm.sh
node webos/package.mjs /absolute/path/to/analog-package
```

From the WebOS parent checkout at the matching app revision, assemble a disposable preview:

```sh
node scripts/build_viewer.mjs --output /absolute/path/to/new-viewer \
  --profile files-preview --analog-workbench-site /absolute/path/to/analog-package
WEBOS_VIEWER_ORIGIN=http://127.0.0.1:8080 node tests/analog_workbench_browser.mjs
```

The browser test opens a QA circuit from Files, edits it in the Inspector, runs the standard AC analysis, exports CSV, and checks that a fresh session can reopen the saved circuit. The test registers a disposable account. The signed-in window exposes the general `inspect` and `save` commands.
