# Importer tools (`crates/bs-import/tools/`)

Scripts that generate data files for `bs-import`.

## Files

| File | What it does |
|---|---|
| `gen-symbols.mjs` | Writes `crates/bs-import/data/symbols.json` from the editor pin tables so imported parts land on the pins the editor draws. Run `node crates/bs-import/tools/gen-symbols.mjs` (Node 23.6 or later). |
