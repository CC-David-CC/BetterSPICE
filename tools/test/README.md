# tools/test: the tier runner (beta suite)

    python tools/test/run_tier.py quick | prerelease | weekly   [--jobs N] [--only id,id] [--skip id] [--list] [--allow-stale] [--strict-skips]

Build the binaries first and point CARGO_TARGET_DIR at a folder on D: (the preflight fails on a stale binary):

    cargo build --profile quick -p bs-cli --bin bspice      # target/quick/bspice.exe, version and mtime are checked
    scripts/build-wasm.ps1                                  # ui/src/engine/wasm/pkg, checked against the engine sources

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
