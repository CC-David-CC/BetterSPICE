# BetterSPICE

A circuit simulator that feels like Standard and computes like SPICE. You draw a schematic and it runs while you
draw: wires take the colour of their voltage, current dots move, and probes go to a scope. When you need numbers
you can trust, **Simulate** runs an accurate analysis, using our own engine plus ngspice for vendor models.

It opens KiCad and EasyEDA Pro schematics, and an AI agent (Claude Code through MCP) can edit and run the same
circuit while you watch.

![Main window: live schematic, library, inspector, scope](the design mockup)

**Current version: 0.2.2 beta.** This repository is private during the beta and will go public afterwards.

## Get it

| System | How | Updates |
|---|---|---|
| Windows | Setup from the 0.2.1 release, then updates in the app | Patch, in the app or by file |
| Ubuntu 24.04 (.deb) | Package from the installer folder | Patch, in the app or by file |
| Arch Linux | Package from the installer folder | Patch, in the app or by file |
| AppImage | App-only or Full | The whole file, in the app |
| NixOS | Flake or prebuilt closure | A new flake (the current one is 0.2.1) |
| macOS (Apple Silicon) | **Not available yet.** The build is in progress, and no Mac has run it | Planned: the whole app, in the app |

The **Full** packages include the vendor model library (about 3 GB, 207,849 files). The **App-only** ones are small
and can add the library later. The setups are not code-signed yet, so Windows SmartScreen asks once.

Releases are on the [Releases page](https://github.com/arwidcool/BetterSPICE/releases). Full installers are kept off
GitHub for now, in the owner's `BetterSpice Installer` folders.

### Updates

**Help > Check for updates** finds new versions on this repository's releases, and the app also checks about 2 seconds
after it starts. A small update is a signed patch that replaces only the files that changed: anything that fails puts
the old files back, and your circuits, settings and model library are not touched. A patch also runs by itself: double-click
it (Windows), run it with `sudo` (Linux), or use **Help > Install patch file**. One patch works from any older version
back to the one it names.

While the repository is private, a copy needs a read-only token in `update.json` to check. Without one it says so, and
patch files still work. See the `Update Access` folder beside the installers.

## What's new

**0.2.2**
- Part Wizard: each of the 132 part types now offers only the packages it really comes in. An LDO gets TO-220, SOT-223,
  SOT-89, SOT-23-5 and DFN, and no longer `0603` or diode cases. Any other name can still be typed, and an unusual package
  saved earlier stays visible with a warning.

**0.2.1**
- Updates from inside the app, and patch files for small changes.
- The scope no longer shimmers, and draws a fast signal about ten times faster.
- The Windows setups unpack the model library with their own unpacker.

**0.2.0 beta**
- First beta packages for Windows, Ubuntu, Arch and NixOS, with the vendor model library.

## What it does

| Area | State |
|---|---|
| Live engine (Rust → WASM in the UI) | MNA + Newton with ngspice device equations: passives, sources, switches, diodes, BJT, MOSFET, JFET, op-amps, controlled sources, transformers, power blocks, 555, logic, relays, mixed-signal blocks and many extended part types |
| Accuracy | `bspice verify` compares the engine with ngspice, signal by signal |
| Analyses | Transient, AC (Bode with margins), DC sweep, operating point, FFT, parameter step |
| Vendor models | 169,551 models in the catalog; assign one, fit a quick model from datasheet numbers, or edit every raw parameter |
| Parts | Library tree by family, 33 real parts as `.bspart`, Part Wizard with 132 part types, symbol editor |
| Part ratings | Package and rating on resistors, capacitors, inductors, pots, diodes and LEDs; a warning when a part runs over its rating |
| Examples | 644 circuits |
| Import | KiCad 6–10 and EasyEDA Pro, with symbol and pin matching. Most real boards import and draw; fewer solve a DC operating point |
| AI collaboration | `bspice mcp` (MCP server) and a WebSocket control API; the agent edits the same document and you see it working |
| Help | User manual (F1), guided tours |
| Reports | File → Generate report: a self-contained HTML page |

## Known limits

- PSpice-encrypted TI models need PSpice for TI, on Windows or under Wine on Linux. Without it they use fitted models, and BetterSPICE says so.
- Buzzer circuits stop with `E_SINGULAR` at a maximum time step of 5e-7 s or smaller. Use 1e-6 or more.
- Linux packages are built and tested on Ubuntu 24.04 and current Arch, on a virtual display. Other distributions, a real GPU and Wayland are not tested.
- After a patch on Arch, installing a newer package may need `--overwrite /usr/lib/BetterSPICE/update.json`.

## Build from source

```powershell
# browser UI (needs Node 20+, Rust + wasm-pack only if the engine changed)
cd ui
npm install
npm run dev            # http://localhost:5173
```

```powershell
# desktop app
cd ui
$env:TAURI_APP_PATH = "../src-tauri"
npm run tauri dev
```

Or open `BetterSPICE.code-workspace` in VS Code and run the task **App: run desktop (tauri dev)**.

First steps in the app:

1. Press **E** and open an example, or start from the circuit that loads on start (a rectifier + LDO).
2. Press **Space** to run or pause the live simulation, and **1–4** to change the speed.
3. Place parts with single keys (**R C L D Q M U V G …**), drag from a pin to draw a wire, double-click a part to
   assign a model.
4. Press **F5** to run an accurate transient, **F7** for an AC sweep, **F9** for the operating point.

Full setup (ngspice, CLI, MCP, tests): [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md).
How to use everything: [docs/USER_GUIDE.md](docs/USER_GUIDE.md) and the [user manual](docs/manual/BetterSPICE-User-Manual.pdf).

## Screenshots

These are from October, so the app looks a little different now.

| | |
|---|---|
| ![Transient analysis](the design mockup) Transient analysis with cursors | ![Bode plot](the design mockup) AC sweep: Bode plot with −3 dB points |
| ![Examples](the design mockup) Examples | ![Model dialog](the design mockup) Assign a vendor model |
| ![Quick model](the design mockup) Quick model from datasheet numbers | ![Part Wizard](the design mockup) Part Wizard → `.bspart` |
| ![Logic analyzer](the design mockup) Logic analyzer | ![Diagnostics](the design mockup) Diagnostics name the part and the fix |
| ![AI presence](the design mockup) An AI agent at work, activity log | ![Hierarchical sheet](the design mockup) Hierarchical sheets |
| ![Light theme](the design mockup) Light theme | ![Import report](the design mockup) KiCad / EasyEDA import report |

## Repository map

| Path | What |
|---|---|
| `crates/bs-engine` | simulation engine (live transient, op, tran, ac, dc), all devices |
| `crates/bs-wasm` | the engine compiled to WebAssembly for the UI |
| `crates/bs-cli` | `bspice` command line, MCP server, browser relay |
| `crates/bs-ngspice` | ngspice shared library loader |
| `crates/bs-verify` | engine vs ngspice comparison, reports |
| `crates/bs-import` | KiCad and EasyEDA Pro importers |
| `crates/bs-models` | vendor SPICE model parser and converter |
| `crates/bs-parts` | `.bspart` standard, quick-model fitting |
| `crates/bs-update` | signed patches, the update check, `bs-patch` |
| `crates/bs-unzip` | model library unpacker for the Windows setups |
| `src-tauri` | desktop shell, control API on 127.0.0.1:47800 |
| `ui` | TypeScript + Preact UI |
| `examples` | example circuits (`.bsc`) |
| `parts` | `.bspart` library and templates |
| `verification` | the ngspice comparison suite |
| `docs` | contracts and guides (start with this README, then `docs/USER_GUIDE.md`) |
| `scripts` | installers, `scripts/release/release.py` for releases |
| `nix`, `flake.nix` | the NixOS package |
| `.github/workflows` | the Mac build, started by hand |
| `tools` | e2e tests, UI audit, QA sweeps, example validation, model indexer |
