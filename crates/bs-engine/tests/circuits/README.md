# Engine test circuits (`crates/bs-engine/tests/circuits/`)

`.bsc` circuits that the integration tests in `crates/bs-engine/tests/` load by name (for example `api.rs` reads
`tests/circuits/<name>` under `CARGO_MANIFEST_DIR`). The top level holds small circuits for single behaviours: a
floating capacitor, a circuit with no ground, a high-Q LC tank, a 200-stage RC ladder, live edits of a module and others.
`hier/` holds hierarchical sheets. `p17/` holds the fixtures of the hierarchical SPICE export (P17): `sheet-twice.bsc`
places `amp.bsc` twice (one `.subckt`, two `X` lines), `nested.bsc` has a sheet in a sheet, `global-in-sheet.bsc` and
`power-in-sheet.bsc` have a global label and a power flag inside a sheet, `same-name-twice.bsc` has two different sheets
named Stage, `vendor-in-sheet.bsc` and `port-name-collides.bsc` are the two refusal cases (a vendor part; a pin that
shadows a global), and `flat-plain.bsc` is the flat control. `semi/` holds semiconductor test circuits with
`.verify.json` sidecars, which the semiconductor tests compare with ngspice. `p2/` holds the `.sens` fixtures of P2 part 2 (the divider, the difference
output, the VCCS, the diode, the op-amp stage and the capacitor deck, translated from W43/W89's ngspice decks).

Run the tests that use them with `cargo test -p bs-engine`.
