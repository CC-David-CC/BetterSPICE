# Faust export tools (`tools/faust/`)

Checks of the Faust programs that `bspice export-faust` writes with the `sos` method (`crates/bs-engine/src/export_faust.rs`,
contract in `docs/FAUST_EXPORT.md`). The cargo tests prove that each cascade rebuilds the AC analysis. This folder checks
the other half: what Faust makes of the program. `verify.py` needs the `faustprobe` of faust-rs (it uses its `--freqresp`
and `--eval` options) on the PATH; it is not in a tier. The `dk` and `wdf` programs are checked by
`crates/bs-engine/tests/export_faust_dk.rs`, which renders them with the `faustprobe` of this folder (below), and against
the engine by `bspice verify-faust`.

## The tools of the tests

The Faust tests run for real on a machine that has the official Faust compiler and the `faustprobe` of this folder. Without
them each of the 6 tests that need them prints a SKIPPED line and, under `BS_REQUIRE_ALL=1` (the tier runner sets it), fails.

| Tool | Where it comes from | How the tests find it |
|---|---|---|
| `faust` | The official release of [grame-cncm/faust](https://github.com/grame-cncm/faust/releases): `Faust-<version>-win64.exe`, opened with 7-Zip (not run) into `D:/Tools/faust/<version>/` (`bin`, `include`, `lib`, `share`). The system PATH is not changed. | `BSPICE_FAUST` (the `faust.exe`, or the folder that holds it), else `faust` on the PATH. `tools/test/run_tier.py` sets it to the newest `D:/Tools/faust/<version>/bin` (root: `BS_FAUST_ROOT`). |
| `faustprobe` | Built from `faustprobe.rs` and `faustprobe_arch.rs` in this folder: `rustc -O --edition 2021 tools/faust/faustprobe.rs -o D:/Tools/faust/probe/faustprobe.exe` | `BSPICE_FAUSTPROBE`, else `faustprobe` on the PATH. The tier runner sets it to `D:/Tools/faust/probe/faustprobe.exe` when that file exists. |

`faustprobe` renders a program with the official compiler: `faust -lang rust -double` writes the code, rustc builds it with
`faustprobe_arch.rs` (an architecture file of our own), and the program runs on the input WAV with the controls set by label and
writes a float64 `.npy` file. The build is kept by the hash of the program in `BSPICE_FAUSTPROBE_CACHE` (default: `cache` next to the
exe), so a second render of the same program does not build again. It reads `--sr`, `-n`, `--in file:X.wav`, `--out X.npy`
and `--set LABEL=VALUE`; it has no `--freqresp`, `--eval` or `--time`. It needs `rustc` on the PATH.

Tier entries (`tools/test/tiers.d/ff4.json`): `faust-tests` (quick: the two Faust test files) and `faust-verify` (prerelease:
`bspice verify-faust` on `examples/audio`, each export against the engine).

## Files

| File | What it does |
|---|---|
| `faustprobe.rs`, `faustprobe_arch.rs` | The offline renderer of the tests (above): the host program and the architecture file it gives the Faust compiler. |
| `verify.py` | Exports each circuit given, renders every transfer of the program with `faustprobe --double --freqresp` and compares it with the digital response its coefficients predict (exactness) and with the analog cascade (what the bilinear transform changes at 10 and 20 kHz). Run `python3 -I tools/faust/verify.py target/debug/bspice <out-dir> examples/audio/*.bsc` from the repository root, with `SR=96000` for 96 kHz. |
