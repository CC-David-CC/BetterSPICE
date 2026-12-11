# Importer test fixtures (`crates/bs-import/tests/fixtures/`)

Files that the `bs-import` tests read. `easyeda/divider.eprj` is an EasyEDA Pro local project (an SQLite file) with the
same synthetic divider as the EasyEDA test in `tests/end_to_end.rs`, written by `easyeda/make_divider_eprj.py`.

Run the tests with `cargo test -p bs-import`.

`ltspice-proj/` is a small LTspice project for the zip and include tests, with LTspice's own netlist of its top sheet
in `top.net`. `ltspice-hier/` is a two-level LTspice block design for the hierarchy tests, with its reference netlist
in `hier.net` (see its README).
