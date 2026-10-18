#!/usr/bin/env bash
# Verify examples/ category by category (auto spec), one JSON per category in $OUT, a heartbeat line
# per batch. Usage: bash verification/tools/examples_batches.sh <out dir> [heartbeat file]
OUT=${1:-verification/out}; HB=${2:-}
mkdir -p "$OUT"
for d in examples/*/; do
  n=$(basename "$d"); [ "$n" = "_src" ] && continue
  timeout ${BATCH_TIMEOUT:-900} target/release/bspice verify "$d" --all --json "$OUT/$n.json" > "$OUT/$n.txt" 2>/dev/null
  line=$(tail -1 "$OUT/$n.txt")
  echo "$n: $line"
  [ -n "$HB" ] && echo "$(date -Iseconds) | examples batch $n: $line | blocked: no" >> "$HB"
done
