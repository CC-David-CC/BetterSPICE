# Analog Workbench for WebOS

Open **Apps → Electronics → Analog Workbench**. BetterSPICE’s schematic editor, live solver and AC analysis worker run in the window on the user’s device. Use **Full editor** for the part library, inspector, scopes, examples and other analyses. The included *MCU pot to PWM fan speed* example has a programmable controller that reads a simulated analog pin and sets the duty cycle on a 25 kHz PWM output. [Example circuit](../examples/digital-control/mcu-pot-pwm-fan.bsc)

## First assignment

Change the low-pass filter so its cutoff falls within 1% of 800 Hz. Keep the 1 kΩ resistor. Save your circuit and show the sweep.

1. Run the starting circuit with **C1 = 100 nF**. The measured cutoff is **1,591.5 Hz**.
2. Change **C1** to **200 nF** while the circuit runs, finish editing the field, then select **Run sweep**. The measured cutoff is **795.9 Hz**. The passing interval is **792–808 Hz**.
3. Use **Save** or **Ctrl+S** to name the schematic. **Export CSV** creates a separate Files document with 321 rows of frequency, output gain and phase from 10 Hz to 100 kHz. Tap or click the plot to inspect individual samples.
4. Close the window and double-click the saved `.bsc` in Files. Run the sweep again to reproduce the result.

The sweep uses V1 as its AC stimulus and measures the net labeled OUT. The displayed cutoff interpolates the half-power crossing relative to the first sample on a logarithmic frequency axis. [Editable solution](qualification/filter-200nF.bsc) · [Measured CSV](qualification/filter-sweep.csv) · [Reopened desktop schematic and plot](qualification/desktop-reopened.png)

## Saving and importing

Guests can open, simulate, save and export for zero coins. Guest Files live in the current WebOS tab. To keep a circuit or CSV after leaving, select it in **Files → Download**. Use **Files → Upload** in another session to bring the device copy back. A signed-in session uses account Files and rejects an overwrite when another writer has changed the file. **Save As** can preserve the pending edits in a new document.

Double-click a `.bsc` in Files to edit it. Use **Open With → Analog Workbench** for SPICE `.cir`, LTspice `.asc`, or a supported KiCad `.kicad_sch` file. Save the conversion to a new `.bsc`. Its import report records the source name, matches, approximations and missing parts reported by the importer. Reopen the saved file and choose **Import report** to see those findings again.

## Release checks

| Workflow | Running desktop or physical device | Result |
| --- | --- | --- |
| Guest file cycle | Linux Chromium 158.0.8127.36, 1400 × 920 | Saved with Ctrl+S, exported 321 samples, reopened at 795.9 Hz. Downloaded both files and opened the device copy in a fresh guest session. |
| Account file cycle | Two isolated browser sessions using the same disposable account | Reopened from account Files after a fresh sign-in at 795.9 Hz. A stale write returned HTTP 409, retained the other writer’s bytes, and allowed Save As. |
| Import and reopen | Files upload and Open With, using one fixture per format | SPICE, LTspice and KiCad preserved the original file hashes and reproduced their reports after conversion. The SPICE fixture included an unknown subcircuit. |
| Agent assignment | WebOS desktop command registry | Set C1 to 200 nF, measured 795.8795 Hz, saved the schematic and exported the 321-point sweep by path. |
| Independent windows | Two open workbenches running live and AC simulation | Closing the first destroyed its live and analysis workers. Both workers in the second survived and its simulated time advanced. |
| Touch and file cycle | Galaxy S10+ (SM-G975U1), Android 12, Chrome 158.0.8127.92 over USB | Entered 100 and 200 nF on the phone keyboard, ran both sweeps, and tapped the plot in restored 287 × 540 and maximized 411 × 724 CSS-pixel windows. Saved the passing circuit, exported CSV and reopened from Files on the phone. |

The physical phone checks cover the filter assignment and file cycle in portrait. [Restored Galaxy window](qualification/galaxy-restored.png) · [Maximized Galaxy window](qualification/galaxy-maximized.png)

## Build and rerun

From a pinned, clean BetterSPICE checkout, with Node, npm, Rust and the wasm32-unknown-unknown target available, run the following commands. The package destination must be a new directory outside the checkout.

```sh
npm ci --prefix ui
bash scripts/build-wasm.sh
node webos/package.mjs /absolute/path/to/analog-package
```

In the WebOS parent at the corresponding app pin, install the viewer dependencies and assemble with the package. The assembler verifies its revision and asset hashes. The development desktop and account service are required for the browser release test. Point the test at a disposable instance because it creates a test account.

```sh
node scripts/build_viewer.mjs --output /absolute/path/to/new-viewer \
  --profile files-preview --analog-workbench-site /absolute/path/to/analog-package
WEBOS_VIEWER_ORIGIN=http://127.0.0.1:8080 node tests/analog_workbench_browser.mjs
```

The workbench registers `inspect`, `set-capacitance` (nanofarads), `run-sweep`, `save`, and `export-sweep` on its signed-in WebOS window. Supply `{path: "filter.bsc"}` or `{path: "sweep.csv"}` to create new Files documents through the same storage path as the human controls.
