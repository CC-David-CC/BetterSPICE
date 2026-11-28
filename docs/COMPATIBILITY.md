# Stability in 1.x: what keeps working

This page is the promise for BetterSPICE 1.x, and how it is checked.

## Files

- **A circuit saved by any 0.x opens in every 1.x.** `.bsc` files carry `"bsc": 1`. Every file written by 0.2.1 through 0.9.0
  opens in 1.x with no error and simulates to the same numbers (within the engine's stated accuracy, see below). There are no
  known exceptions.
- **`.bspart`** files follow their own rule (docs/BSPART.md, section 1): the major number changes only when an existing field
  changes meaning. Readers accept every 1.x file and keep keys they do not know. **`.bssym`** (`"bssym": 1`) the same.
- **New in 1.0.0, optional:** a probe of kind `"q"` (a part's physical quantity, docs/ARCHITECTURE.md). Files without one
  open exactly as before (`ui/tests/physical-signals.test.mjs` opens every file of `tests/compat` and checks each probe
  keeps its kind and label); an older app shows such a probe as the part's current probe.
- **Unknown keys are kept.** A file with keys a version does not know opens, and saves them back untouched. A newer file in
  an older app loses nothing, though the older app ignores what it does not know (for example `bypass`, from 0.9.0).
- **Examples and the model library** may change in look and content between releases; every example stays a valid file.
  Model data has its own version label and updates independently of the app.

## How a format changes

1. An addition is an **optional key** inside the same version (`bsc` stays 1, `.bspart` goes 1.0 to 1.1 only when a file uses
   the new key). Older readers ignore it. The key is listed in docs/ARCHITECTURE.md or docs/BSPART.md with the release that
   added it.
2. A change of meaning or a removal needs a **new major** (`"bsc": 2`). That would be BetterSPICE 2.0. 1.x never writes it.
   A 2.x app would still open every `"bsc": 1` file, converting it on open and telling the user.
3. A reader that meets a version it does not know refuses it with a plain message (`E_PARSE`, "Unsupported .bsc version"),
   it never guesses.

## Results

"The same results" means the same circuit gives the same operating point and waveforms up to the accuracy the engine states
(it is checked against ngspice, docs/VERIFICATION.md). A release may correct a wrong model or an engine inaccuracy; that
shows in the release notes and changes a number by far less than the circuit's own tolerances, never by a different circuit.

## Command line and agent interface

Stable in 1.x, changing only by addition:

- **CLI commands and flags** documented in `bspice help`: `validate`, `op`, `tran`, `ac`, `dc`, `export-spice`, `import`,
  `render`, `report`, `verify`, `parts`, `mcp`, `tline-calc`. Exit codes: 0 ok, 1 diagnostics with errors, 2 usage error.
- **`--json` and JSON-line outputs**: existing keys keep their name, type and unit; new keys may appear. Read by key, not by
  position.
- **MCP tools and the control API** (docs/AGENT_API.md): tool names, argument names and result keys stay; new tools and
  optional arguments are added. Error codes (`E_PARSE`, `E_PARAM`, ...) keep their meaning.
- **Not covered:** log text, the exact wording of diagnostic messages (their `code` is stable, the sentence is not), the HTML
  of reports, and anything in a folder named `_` or `scratch`.

## How it is checked

`tests/compat` holds a frozen set of files: circuits saved by released versions (taken from the release tags 0.2.1 to 0.9.0,
with the version that wrote each one in its name), plus `.bspart` parts, with the operating point and a transient summary
recorded for each. `python tools/test/compat.py` opens every file with the current build (`bspice validate`, `op`, `tran`)
and the app's parse path (`ui/tests/compat-corpus.test.mjs`), and fails when a file stops opening or its numbers move.
It runs in the quick test tier. When a file must change on purpose, the reference is regenerated with
`python tools/test/compat.py --update` and the change is explained in the commit.
