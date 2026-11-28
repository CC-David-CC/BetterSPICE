# Shared test fixtures (`tests/fixtures/`)

Input files that several test suites read.

| Path | What it holds |
|---|---|
| `import/` | Small schematics in the formats of KiCad (`.kicad_sch`), EasyEDA Pro (`.epro`) and LTspice (`.asc`, `.asy`), broken files for the error paths, and `expected.json` with the numbers each circuit must give after import. `make_fixtures.py` writes them. Read by the real-app UI suite (`tools/qa/ui-suite/f11-files.mjs`) and by `tools/test/compat.py`. |
| `ui-baseline/` | Reference screenshots of the app's panels at fixed window sizes, compared by `tools/qa/ui-suite/f16-baselines.mjs`. |
| `part-names.json` | Plain part numbers and the vendor models they must find, read by `ui/tests/part-names.test.mjs` and by `crates/bs-models/src/partname.rs`. |

The frozen 1.x compatibility corpus is in `tests/compat/` ([tests/compat/README.md](../compat/README.md)).
