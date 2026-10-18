# BetterSPICE

A circuit simulator that feels like Standard and computes like SPICE. You draw a schematic and it runs while you
draw: wires take the colour of their voltage, current dots move, and probes go to a scope. When you need numbers
you can trust, **Simulate** runs an accurate analysis. That is our own engine, plus ngspice for vendor models.
Every exact-class device is checked against ngspice point by point.

It runs as a Windows desktop app (Tauri) and in a plain browser. It opens KiCad and EasyEDA Pro schematics, and
an AI agent (Claude Code through MCP) can edit and run the same circuit while you watch.

![Main window: live schematic, library, inspector, scope](the design mockup)

## Status (2026-10-18, first overnight build)

| Area | State |
|---|---|
| Live engine (Rust → WASM in the UI) | Working. MNA + Newton with ngspice device equations; R, C, L, sources, switches, diodes, BJT, MOSFET, JFET, op-amps, controlled sources, transformers, power blocks, 555, logic, relays, mixed-signal blocks, ~150 extended part types |
| Accuracy vs ngspice | `bspice verify`: 27/27 circuits, 406/406 signals within tolerance (op ≤ 1e-6, tran ≤ 0.1 %, AC ≤ 0.01 dB) |
| Analyses | Transient, AC (Bode with margins), DC sweep, operating point, FFT, parameter step (step needs its parameter typed in, see QA report B-01) |
| Parts | Library tree with 21 families / 168 subcategories (every schematic LCSC category mapped), ~200 k indexed vendor SPICE models, 33 real parts as `.bspart`, Part Wizard with 131 templates |
| Models | Assign a library model, fit a quick model from datasheet numbers, or edit every raw parameter |
| Examples | 150 circuits in 23 categories, all validate and run |
| Import | KiCad 6–10 `.kicad_sch` / `.kicad_pro` and EasyEDA Pro `.epro` / `.epro2` / `.eprj`, with symbol and pin matching (~96 % of parts matched on the owner's projects). Most real boards import and draw. Few of them solve a DC operating point yet |
| AI collaboration | `bspice mcp` (MCP server) and a WebSocket control API. The agent edits the same document and you see "Following AI" with its cursor |
| Reports | File → Generate report: self-contained HTML (schematic, parts, op point, waveforms, measurements, verification status) |
| Tests | 386 of 389 Rust tests pass, 31/31 browser end-to-end checks, UI audit with no clipped or overlapping text |

The biggest known bugs are: the symbol editor and the
"My parts" library are built but not reachable from the menus, File → Export SPICE netlist is a placeholder in
the UI (the CLI works), and a few library families fall back to the slower JS engine.

## Quick start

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
How to use everything: [docs/USER_GUIDE.md](docs/USER_GUIDE.md).

## Screenshots

| | |
|---|---|
| ![Transient analysis](the design mockup) Transient analysis with cursors | ![Bode plot](the design mockup) AC sweep: Bode plot with −3 dB points |
| ![Examples](the design mockup) 150 examples | ![Model dialog](the design mockup) Assign a vendor model |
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
| `src-tauri` | desktop shell, control API on 127.0.0.1:47800 |
| `ui` | TypeScript + Preact UI |
| `examples` | example circuits (`.bsc`) |
| `parts` | `.bspart` library and templates |
| `verification` | the ngspice comparison suite |
| `docs` | contracts and guides (start with this README, then `docs/USER_GUIDE.md`) |
| `tools` | e2e tests, UI audit, QA sweeps, example validation, model indexer |
