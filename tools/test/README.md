# tools/test: the tier runner (beta suite)

    python tools/test/run_tier.py quick | prerelease | weekly   [--jobs N] [--only id,id] [--skip id] [--list] [--allow-stale] [--strict-skips]

Tiers (0.8.0): quick 29 entries, prerelease 47, weekly 52 (the full suite), 56 entries in all
(`--list` prints them). They cover bspice verify (verification/circuits 438 circuits, 791 analyses, 4892 signals;
verification/params 74, 117, 417; `verify examples --all` 193 of the 715 examples, 3415 signals), the identity check against
the previous release on both math paths, the live view against Simulate and native against WASM (tools/qa/live, about 6,300
checks at prerelease), the real-app UI suite (tools/qa/ui-suite, about 1,100 checks, 84 screenshot baselines, 25 import
fixtures), the edge and robustness suites with the MCP and document fuzzers (tools/robustness is separate), the update tests
on a mock server (U08, U09), perf P1 to P15, Linux in WSL, and the cargo and UI node tests.

Build the binaries first and point CARGO_TARGET_DIR at a folder on D: (the preflight fails on a stale binary):

    cargo build --profile quick -p bs-cli --bin bspice      # target/quick/bspice.exe, version and mtime are checked
    scripts/build-wasm.ps1                                  # ui/src/engine/wasm/pkg, checked against the engine sources

Vendor models: a bspice in target/ has no models folder beside it. Entries whose env asks for `{models}` (verify-examples) get
BSPICE_MODELS from the environment, else from the `bspice_models` line of the git-ignored local-tests.txt (the installed Model library: the folder with catalog/ and library/ in it). The preflight line `models` says which folder it passes.
Without one, the four UC3843 examples fail with "model file not found" and the message lists where it looked.

Reports: D:/BetterSPICE-temp/test-runs/<tier>-<timestamp>/report.json, report.html, run.log, logs/<id>.log.

Entries live in tiers.json plus tiers.d/<wp>.json (one file per work package). Entry fields: id, tier (lowest tier it runs in,
cumulative) or only [..], cmd (argv, placeholders {repo} {py} {node} {bspice} {target} {run} {tmp} {id} {harness_exe}), cwd, timeout_s,
lane (same lane = one after the other, lanes run in parallel up to --jobs), needs (bspice, wasm, harness, ngspice, wsl: preflight),
uses (port1_listener never overlaps port1_free; alone = after everything else, one at a time), env, parse (jsonl|cargo|node|verify|exit),
p0, est_s, doc.

A suite reports one JSON line per check, `{"id":..,"ok":true|false,"skip":bool,"ms":..,"msg":..}`, or just its exit code.
Skips are counted as skips, never as passes; a step that exits 0 but ran no check is "skipped". A test that returns early because a
folder or tool is missing must print `<reason>: skipped` (or `BS-SKIP: <reason>`) and the runner moves it from pass to skip (D22).
Failing checks that stay failing because of a real bug carry the bug id (D01...) in their message.

Exit codes: 0 ok, 1 a P0 step failed, 2 preflight failed, 3 a P0 step skipped under --strict-skips.

Parsers: `verify` counts SKIP and APPROX rows as skips; `verify-approx` reads its "N / M fixtures measured, K skipped" line
(a skipped fixture is a skip, "FAIL: no fixture was measured" a failure). A suite line whose `ms` is missing or not a number,
a command that is not a program or an output the runner cannot read is that step's error: no lane waits for ever (HO1). A
timed-out item of the live suite has its whole process tree stopped by PID (HO11).

## Parts

| file | what |
|---|---|
| run_tier.py, tiers.json, tiers.d/*.json | the runner, the base entries, one entry file per work package (wp5.json is this one) |
| selftest.py | proves the counting rules of the runner with fake entries (`python tools/test/selftest.py`) |
| cargo_tests.py, cargo-slow.json | cargo tests with the quick profile: crates touched since HEAD~1 and their dependents, slow binaries left out, or the whole workspace |
| ui_tests.py, ui-tests.json | the UI node tests in lists (quick, heavy, all, shard k/n); h1-modules is split with `H1_SHARD=k/6` |
| identity.py, identity/ | the identity check (333 rows in quick.tsv, 2 in full-long.tsv, each run on the FMA and the no-FMA path): harness crates (hcore, hnative), quick.tsv (every row has an explicit stop), full-long.tsv |
| realexe.py, realexe-list.json, harness.sh | real-app scripts in parallel apps (patched identifier and port per copy), the private harness build |
| perf.py, perf-thresholds.json | performance tests P1 to P15, repeats, min or median, quiet-machine flag, baseline compare |
| wsl.py | Linux cargo and UI tests in the throwaway distro wp5lin |

## Rules that came from bugs

* D22: a test that returns early prints `<reason>: skipped`; the runner moves it from pass to skip. `#[ignore]` counts as skip. A step that ran no check is "skipped".
* D23: the preflight compares bspice (version and mtime), the WASM package and the harness exe with the sources, and exports the fresh binary to
  every child as BSPICE_BIN, BSPICE and BSPICE_EXE, so no test falls back to an old target/release.
* D40: CLI tests that need "nothing listens" use a free port of their own; real-app scripts get their own BSPICE_PORT, never 1.
* D41: every identity row has an explicit stop; the two tline circuits run 30 ns at 20 ps in quick.tsv and at the long stop in full-long.tsv.

## Speed (quick tier under 10 minutes)

* The live suite keeps its WASM package and native driver in BS_LIVE_CACHE (default D:/BetterSPICE-temp/live-cache), keyed by HEAD and
  the working tree of the engine crates: unchanged sources 0.4 s, an engine edit about 2 min, cold about 8 min (each run built cold before).
* U08 and U09 (bs-update, the app crate) run in lane cargo-app with CARGO_TARGET_DIR {target}/app-tests, beside the cargo lane instead
  of after it. The first run fills that target (about 1.8 GB, 8 min), warm they take 15 s and 1 s.

## Timed checks under load (LV-JS1)

LV-JS1 requires the JS fallback engine to finish each example within 30 s. On a busy PC that wall time measured the other
processes as well: the heaviest runs (full-bridge-voltage-mode-regulator, about 25 s on a quiet PC, push-pull-voltage-
mode-regulator, about 22 s, and nine more at 15 to 30 s beside the suite) skipped whenever other agents ran, a flaky check. They
are now timed fairly
(tools/qa/live/tests/accuracy.mjs JS1_HEAVY, JS1_TIMING, js1Calibrated):

* A serial lane. suite.mjs runs every item marked `serial` after all other items, one at a time on a worker of its own, so
  none of the suite's own workers runs beside them.
* Calibration slices at the same moment. A slice is the same circuit's first 0.5 % of its run from a fresh load (a fixed
  amount of the same engine work), timed before the run, after every second of it and after it. The PC's slowdown is the
  median slice against the reference: the least median of earlier runs of the same circuit with the same JS engine sources
  (lib.mjs jsEngineHash) on the same CPU model and Node version, kept in BS_LIVE_CACHE/calib.json (calibRef, keepCalib).
  A slowdown below 1.1 counts as 1 (noise). The run's own wall time, slices left out, divided by the slowdown must be
  within 30 s; a run beyond that is a skip, as before, and its message gives the wall time, the slices, the reference and
  the slowdown.
* The bar never gets easier on a quiet PC: there the slowdown is 1 and the run must finish in 30 s of wall time. The first
  run of a new engine version has no reference yet: it keeps its own median and is held to the plain 30 s; the reference
  only ever goes down (a quieter run replaces it), so a busy first run makes later checks stricter, never looser.
* Every other LV-JS1 run keeps the plain 30 s wall-time limit.
