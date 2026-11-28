# Differential test circuit generator (`tools/qa/difftest/`)

This folder holds `gen.py`, a seeded generator of small circuits for differential tests. For each device kind it writes `<name>.bsc` circuits with op, dc, ac and tran analyses and a `<name>.verify.json` sidecar. Parameters are drawn log-uniform over physically sensible ranges, so the same seed always gives the same circuits. Run `python tools/qa/difftest/gen.py <out dir> <seed> <cases per kind> [kind letters]`, then `bspice verify <out dir>` compares each circuit with ngspice. The kind letters are the keys of `KINDS` in the script.

## Files

| File | What it does |
|---|---|
| `gen.py` | The generator: `KINDS` table of device kinds, seeded parameter draws, writes the `.bsc` and `.verify.json` files. |
