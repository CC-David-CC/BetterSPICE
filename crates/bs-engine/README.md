# bs-engine, the simulation engine (`crates/bs-engine/`)

The simulation core of BetterSPICE: pure Rust, no unsafe code, and it builds for `wasm32-unknown-unknown`. It reads a `.bsc` circuit, builds the nets from geometry, checks it and solves it with modified nodal analysis, Newton iteration and an adaptive transient. The entry points are `bs_engine::load` and `load_path` (parse, net list and checks, in `lib.rs`), `analysis::op`, `analysis::tran`, `analysis::ac`, `analysis::dc_sweep` (batch analyses), `Live` (the stepping engine of the live view), `noise`, `pz` and `loopgain` (small-signal analyses), `tf` (the DC transfer function), `sens` (the DC sensitivity of one output to every part parameter), `four` and its one period-locked Fourier core `fourier` (the engine's one FFT, window set, harmonic sum and THD path), `tolerance` and `measure` (the `thd`/`thdn` kinds take their percent or dB values from the Fourier core at a fundamental of `f0`, `fund` or the run's own dominant tone, with the optional THD+N band, and carry the `W_FOUR_WINDOW`/`W_FOUR_STEP` guards), `failure_modes` (the built-in failure-mode table, the overstress table that stage 2 of the failure analysis uses, and the fault transforms), `fmea` (the failure analysis: one fault at a time, then the cascade a destroyed part's overstress mode starts), `wavemath` (a signal name that is an expression: `ddt`, `integ`, `avg`, `rms`, `db`, `xy`), `probability` (the first-order failure probability over a mission time: the counted-row rate, `1 - exp(-lambda x T x 1e-9)` per part and the series system product), and `to_spice` (ngspice netlist export, used for verification). `stress` holds the rating checks (overstress warnings) and the derating report: `DeratingState`, `DeratingRow`, `DeratingSummary` and `derate`, every part against each rating its kind carries with PASS / DERATE / SMOKE. Every problem it finds is a `Diag` with a message and a one-line fix. All transcendental functions go through `math.rs`, which calls [pxfm-fma](../pxfm-fma/) and the `pxfm` crate, so results have the same bits on every platform and in the live view. The contract is in [ARCHITECTURE.md](../../docs/ARCHITECTURE.md) and [DEVICES.md](../../docs/DEVICES.md) (ratings: [Ratings and the derating report](../../docs/DEVICES.md#ratings-and-the-derating-report)). `bs-cli`, `bs-import`, `bs-live`, `bs-models`, `bs-verify`, `bs-wasm` and `src-tauri` depend on it. It depends on `bs-cols`, `pxfm`, `pxfm-fma`, `serde` and `serde_json`, and on `rhai` for the `ctrl` part when the default feature `script` is on. Test it with `cargo test -p bs-engine`.

## Hierarchical netlist export (`src/export_hier.rs`)

`export_hier::to_spice_hier(src, base) -> Result<String, Vec<Diag>>` writes the ngspice netlist of a `.bsc` circuit with its sheets kept: one `.subckt` per distinct sheet content and one `X` line per placement (a sheet placed twice is one definition and two `X` lines, two sheets with the same name and different content get `Stage` and `Stage_2`), nested definitions side by side with the inner `X` line inside its parent's body, a global label or power flag used inside a sheet as an extra port `G_<name>` on every definition it crosses (no `.global` is written), and the isolated-ground barrier and power-flag sources hoisted once at the top level. `src` is the file's raw text (loading flattens the sheets away) and `base` is the folder its `file` sheets are relative to (`Path::new(".")` when they are all embedded). The deck has no analysis lines and no `.end`, like `to_spice`. The caller appends what it needs.

A vendor model or a `subckt` part anywhere is refused with `E_MODEL` naming the part and the sheet: hierarchical export does not write vendor models (the accurate deck stays flat). A sheet pin that shadows a global label, power flag or domain of its sheet is refused too, as are two placements of one definition with different pin sets, duplicate pin names, a child port with no parent pin, and duplicate or empty sheet ids. The flat `to_spice*` path is unchanged and stays the default. Tests: `cargo test -p bs-engine export_hier` (the module's unit tests) and `cargo test -p bs-engine --test it p17_hier::` (the fixtures in `tests/circuits/p17/`).

## Waveform math (`src/wavemath.rs`)

`wavemath::parse(src) -> Result<Expr, Vec<Diag>>` and `wavemath::eval(run, name) -> Result<Wave, Vec<Diag>>` turn a
signal name that is an expression into a waveform, on one finished `Waves`: `ddt(x)` (second order on the real,
non-uniform steps, one-sided second order at the ends, the secant for two samples), `integ(x)` (cumulative trapezoid
from the first sample. `C` for a current, `V*s` for a voltage), `avg(x)` and `rms(x)` (running from the run's first
sample, so at the last sample they equal the `mean`/`rms` measurement), `db(x)` (`20 log10 |x|`, the sign dropped, a
`-400 dB` floor at zero so JSON can carry it, the identity on an AC series that is already in dB) and `xy(a,b)` (a
curve of pairs, `Wave::Xy`, with no x axis). The parser allows 32 levels in total: a bracket, a unary minus, a call
and each `+ - * /` operator take one level of the same counter, so `db(ddt(V(OUT)))`, `((V(OUT)))`, `--V(OUT)` and a
`V(OUT)+V(OUT)+...` chain are measured the same way, and a 40 KB string (or a 500-term sum) is one `E_PARAM`, never a
stack overflow. The arithmetic layer works around the calls, and `xy` of two numbers is refused (a curve reads no
signal). An exact series name is tried before the parser, so every name that worked before means the same series.
`Expr::refs()` lists the series an expression reads (`bspice tran --probes` keeps them before the run). Every failure is
one `E_PARAM` `Diag` naming the bad function, name or axis and a fix. An empty run, a one-sample run and a NaN column are
a `Diag` or a NaN value, never a panic. `measure`'s `efficiency` expressions run through the same parser
(`eval_columns`), including its time-axis rule, so the two cannot drift. Tests: the 18 cases in `tests/it/wave_math.rs`
and the module's own unit tests: `cargo test -p bs-engine --test it wave_math` and `cargo test -p bs-engine --lib
wavemath` (or `cargo test -p bs-engine wave` for both).

## Files

| File | What it does |
|---|---|
| `Cargo.toml` | Package manifest: dependencies and the `script` feature that pulls in Rhai for the `ctrl` part. |

## Folders

| Folder | What it holds |
|---|---|
| `data/` | The built-in failure-mode table `failure-modes.json` (kinds, variants, families, shares, sources, rates) and its `overstress` map (the failure mode a destroyed part takes per kind and rating key, each with a source), embedded and validated by `src/failure_modes.rs`. |
| `examples/` | Small programs for profiling, sweeping and debugging the engine on circuit files. |
| `src/` | The engine: circuit model, solver, analyses, export and the device models. |
| `tests/` | Integration tests: devices against hand calculations, the live view, diagnostics, export and odd inputs. |
