# Numeric parameter kinds generator (`tools/param-kinds/`)

`gen.mjs` reads the editor's part catalog and writes `crates/bs-cli/src/param_kinds.json`, the list of part parameters that are numbers (a parameter whose default, or a variant's preset, is a number). The CLI's doc ops in `crates/bs-cli/src/doc.rs` use it: an engineering text such as "10n" or "100k" written to one of these parameters is stored as the number the engine reads, and text that is not a number is refused. The app reads the catalog itself (`paramNumber` in `ui/src/editor/docops.ts`). Run `cd ui && node ../tools/param-kinds/gen.mjs`, or add `--check` to fail when the stored file is out of date.

## Files

| File | What it does |
|---|---|
| `gen.mjs` | The generator and its `--check` mode. |
