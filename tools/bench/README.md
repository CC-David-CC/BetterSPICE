# Benchmark scripts (`tools/bench/`)

Timing measurements on the larger example and verification circuits: one analysis of the same circuit through bspice's
own engine and through ngspice, after one warm-up, the median of five runs, plus the largest difference of the circuit's
main signal between the two (so a fast but wrong answer is visible) and, for the switching circuits, an edge-aware check
that says whether that difference is an edge a few ns early/late or a real level difference. The headline ratio is
solver against solver: **bspice run / ngspice run**. The export and **route (b) total** (export + ngspice run) are
their own columns, so the fixed export cost is visible next to the run ratio. The machine
is checked before every timed run: no number is taken while a build runs (any `cargo.exe`/`rustc.exe`) or while less
than 6 GB of RAM is free. Another worker's simulator process is recorded but is not a build.

## Files

| File | What it does |
|---|---|
| `large_circuits.py` | Times 18 circuits with `bspice op\|tran\|ac` and with `bspice export-spice` + `bspice ngspice` on the same deck: 12 example/verification circuits (linear, switching converter, digital/mixed, vendor model, 13-51 schematic nets) and 6 large ones from 168 to 20,001 netlist nodes (the biggest complete-deck example, generated resistor chains, an RC ladder and a mesh written as normal `.bsc` files). Prints a table, writes a JSON with the machine, the load of every run, every sample, the medians, the differences and the edge checks, and `--plot` draws time against netlist nodes for both engines. A circuit whose exported deck leaves a part out (an approximate-class part: the own engine runs it, ngspice would not) is refused, never timed: the two would run different circuits. |

## Running it

Build the command line first and point it at the binary and at ngspice (the same variables `bspice` itself uses):

    cargo build --release -p bs-cli
    set BSPICE_NGSPICE=<folder with ngspice.dll>
    set BSPICE_MODELS=<folder of the vendor model library>      (only needed for the vendor-model circuits)
    python tools/bench/large_circuits.py --bspice target\release\bspice.exe --plot target\bench\time-vs-nodes.svg

Useful options: `--runs N` (default 5), `--only TEXT` (circuits whose name contains the text), `--group small|large`
(only that group), `--min-free-gb 6` (the quiet-machine limit), `--out FILE` (default
`target/bench/large_circuits.json`), `--timeout SEC` for one bspice run, `--keep` (keep the temporary decks and
results), `--no-guard` (do not refuse a busy machine, the JSON then says the numbers are advisory), `--resume` (keep the
circuits already measured in `--out` and run only the missing ones, so a run that another build interrupted can be
finished in the next quiet window. A set measured with a different `--runs` starts fresh, and a regenerated `--plot` is
written even when nothing is left to run), `--plot FILE` (log-log SVG of time against netlist nodes, plus a CSV beside
it), `--source-commit SHA` (stamped into the JSON and every row, default `BSPICE_SOURCE`).

`BSPICE_MODELS` is read from the environment like `bspice` does. The script records whether it was set in every row
(`models_env`) and names the missing library when a vendor-model circuit fails to export without it. The ngspice library folder is read
from `BSPICE_NGSPICE`.

The script stops with exit code 2, and records no time for the circuit it was on, when a build runs (or free RAM falls below the limit). Times
already measured are kept in the JSON. Exit code 1 means a circuit failed.

## Reference series

The quiet-window series behind the load-once change, on the development PC (Windows 11, Ryzen 9 5900X, one warm-up
and six timed runs, medians). The ngspice times are the run-only medians of the earlier session.

| deck | `bspice op`, own engine (ms) | `bspice ngspice`, exported deck (ms) |
|---|---:|---:|
| chain-5000 | 48.3 | 82.7 |
| chain-20000 | 177.1 | 234.3 |
| ladder-10000 | 151.9 | 180.1 |
| mesh-64 | 242.7 | 373.2 |

The script measures both sides again on the machine it runs on, and the JSON keeps the machine, the load and every
sample, so a row of this table is a sanity check of the setup, not a budget.

## What the numbers mean

- `native_median_ms`: `bspice op|tran|ac <file.bsc> --out result.json`, the circuit as drawn, own engine. For a circuit
  with a vendor model bspice runs its accurate path in ngspice instead (the model is converted and pin-mapped). The JSON
  still reports that command, and the comparison then shows the model conversion, not an own-engine result.
- `ngspice_median_ms`: `bspice ngspice deck.cir --analysis "<card>" --out result.json` on the deck of
  `bspice export-spice`, i.e. the same exported deck the verification suite uses. `export_ms` is the median time of the
  export itself. `route_b_total_ms` = `export_ms` + `ngspice_median_ms`, i.e. what the ngspice route costs end to end.
  The headline `ratio` is `native_median_ms / ngspice_median_ms` (solver against solver, above 1 = the ngspice run is
  faster). `ratio_route_b` = `native_median_ms / route_b_total_ms` is in the JSON for the end-to-end comparison. The
  plot uses the run-only times (`native_median_ms`, `ngspice_median_ms`).
- Both commands are whole-process wall times: they include reading the file, netlisting/exporting, the run and writing
  the result JSON. To keep that a measure of the run, for `tran` both sides write the circuit's main signal only: the
  native side by `--probes <signal>`, the ngspice side by a `.save <signal>` inserted before the final `.end` of a copy of
  the exported deck (the circuit and the analysis are unchanged). `op` and `ac` results are small and are written whole.
  Without the limiter, the JSON of every step of every internal node (hundreds of MB on the switching circuits) would
  dominate the number.
- A circuit whose exported deck leaves a part out is not timed: `bspice export-spice` writes an approximate-class part
  (a behavioural logic/display/transformer block) as a comment, so the own engine would run it and ngspice would run a
  different circuit. The script checks every deck for this and stops with the reason.
- Every row carries `stamp`: the SHA-256 of the `bspice.exe` that ran it, its version, the `--source-commit` it was
  built from, and the ngspice version. `models_env` says whether `BSPICE_MODELS` was set for that row.
- `diff.max_abs`: the largest difference of the main signal over the run: volts for `op`/`tran`, dB of magnitude for
  `ac`. `tran` samples are compared by linear interpolation of the native result onto the ngspice time grid; `ac`
  magnitudes are compared on the common frequency grid. `diff.note` says when the circuit had no such signal in both
  results and the first common node was used instead.
- `edges`: for the circuits whose waveforms switch, the raw maximum alone cannot tell an edge that arrives a few ns
  early from a wrong level. The script reruns the same circuit at a finer step and reports: the number of edges, the
  median and largest time by which an edge moves (`shift_median_ns`, `shift_max_ns`), the largest level difference at the
  middle of each interval between edges after the native trace is shifted by the median edge delay (where the signal is
  settled, `settled_max_v`), how far each engine's own answer moves from its coarse step to the fine step
  (`self_change_v`), and the largest difference at the fine step (`fine_max_v`). That distinguishes an edge-timing
  difference (levels agree, edge times differ) from a real disagreement (levels differ too), and the self-change says
  which coarse answer is the one that is not converged.
- `nets` and `parts` are the circuit's size before the simulators run: nets are the electrical nets of the schematic
  with the sheets flattened (ground is not counted), parts are the placed parts (ground symbols included).
- `netlist_nodes` (the `nodes` column) is the number of node tokens in the exported deck, ground not counted: the size
  the solvers actually factor. For a lumped transmission line it is much larger than the schematic nets
  (`long-coax-cable`: 6 nets, 168 netlist nodes). It is what the time-against-nodes plot uses.
- The live view is not measured here: its steps/s needs a built WASM package and a browser (`tools/qa/perf.mjs`,
  `tools/qa/wasm-live-bench.mjs`), which is outside a data-only benchmark run.
