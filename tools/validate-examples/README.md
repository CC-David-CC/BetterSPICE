# Example circuit tools (`tools/validate-examples/`)

These scripts build, check and measure the example circuits in `examples/`. The example generators use `lib/` (`build.mjs` writes clean `.bsc` files, `check.mjs` checks geometry and connectivity, `devices.mjs` is the device table). `validate.mjs` checks every example against `docs/schema/bsc.schema.json` and the device rules, and `gen-schema.mjs` writes that schema from `lib/devices.mjs`. `build-examples.mjs` and `build-subset.mjs` write the example files and `examples/index.json` and mirror them to `ui/public/examples/`. The measuring scripts (`behave.mjs`, `measure.mjs`, `engine-check.mjs`) run examples through `bspice` or the engine and print what each probe does. Run `node tools/validate-examples/validate.mjs [--warnings] [--bspice]` to validate all examples.

## Files

| File | What it does |
|---|---|
| `apply-notes.mjs` | Writes the notes files onto the example files and their `ui/public` copies without rebuilding the layout. |
| `behave.mjs` | Runs `bspice validate` and a short `bspice tran` on examples and prints min, max, final value and edge count per probe. |
| `build-examples.mjs` | Builds every example and `examples/index.json` from the generator modules, validates each circuit and mirrors the result. |
| `build-subset.mjs` | Builds only some generator files, merges them into `examples/index.json` and never wipes a category folder. |
| `build-transformers.mjs` | A copy of `build-subset.mjs` that also knows the Transformers category. |
| `claim-profile.py` | Runs each example and writes a compact measured profile (mean, peak to peak, frequency, duty, AC gain and corners) to read next to its description. |
| `claim-triage.py` | Pulls the numbers with units out of an example's description and lists those with no matching measured quantity. |
| `claim-win.py` | Runs an example's transient and prints mean, min, max, peak to peak and frequency of series in time windows. |
| `conn-hier.mjs` | Proves that a hierarchical example has the same connectivity as its flat original by comparing the net partition of every pin. |
| `engine-check.mjs` | Runs every example through the real engine (load, validate, transient) by building and running the small Rust program in `engine-check/`. |
| `gen-schema.mjs` | Generates `docs/schema/bsc.schema.json` from `lib/devices.mjs`. |
| `geo.mjs` | Prints body and pin offsets of device symbols, given as `type[:variant[:{json params}]]`. |
| `index-sync.py` | Copies the name and description of given slugs from their `.bsc` files into both `index.json` files, order unchanged. |
| `measure.mjs` | Runs `bspice validate` and a transient on examples and prints min, max, mean, RMS and estimated frequency per probe. |
| `pins.mjs` | Prints a symbol's pins (grid offsets at rotation 0) and body box, for laying out examples. |
| `rating-scan.py` | Records the peak device currents (BJT, MOSFET, JFET, diode) of each example to compare with the real part's rating. |
| `render.py` | Renders `.bsc` files to rough PNG previews (boxes for symbols, dots for pins) so layouts can be looked at. Needs Pillow. |
| `validate.mjs` | Validates every example against the schema and the device rules (pin counts, symbol geometry, connectivity, overlaps). |
| `vendor-notes.mjs` | Writes the notes of the vendor-chip regulator examples in one column to the right of each circuit. |
| `vendor-pick.py` | Writes the vendor model choice (model, library file, source, id, pins) for each part number, so examples place the model the library lists. |

## Folders

| Folder | What it holds |
|---|---|
| `engine-check/` | The Rust program that `engine-check.mjs` builds against `bs-engine`. |
| `lib/` | Shared modules for the generators and the validator. |
