#!/usr/bin/env bash
# Rebuild bspice and rerun every verification: suite (report.html + status.json), examples (--all),
# vendor models, approximate class. Usage (repository root): bash verification/tools/run_all.sh
set -u
cargo build --release -p bs-cli 2>&1 | tail -1
B=target/release/bspice
echo "== suite";       $B verify verification/circuits --html verification/report.html 2>/dev/null | tail -2
echo "== examples";    $B verify examples --all 2>/dev/null | tail -1
echo "== vendor";      $B verify-vendor --html verification/vendor-report.html 2>/dev/null | tail -1
echo "== approximate"; $B verify-approx 2>/dev/null | grep "approximate ±"
