# LTspice hierarchy fixture (`tests/fixtures/ltspice-hier/`)

A two-level LTspice design, hand-written in LTspice's `.asc` / `.asy` format, for the hierarchy tests in
`tests/ltspice.rs`. LTspice is never run on it: the reference netlist is written by hand in `hier_reference()`.

| File | What it is |
|---|---|
| `top.asc` | V1 (10 V) on IN, block X1 (`stage`) from IN to OUT, R1 2k from OUT to ground, R3 1k from a separate net MID to ground. |
| `stage.asy` / `stage.asc` | Block with ports IN and OUT: R1 1k from IN to its own MID, block X5 (`leaf`) from MID to OUT, R2 1k from OUT to ground. |
| `leaf.asy` / `leaf.asc` | Block with ports A and B: R1 2k between them. |

Hand calculation: 1k + 2k in series with 1k parallel 2k (667 ohm) across 10 V gives 2.727 mA, so V(OUT) = 1.818 V,
V(X1 MID) = 7.273 V, and the top sheet's MID = 0 V (the block's MID is local to the block).
