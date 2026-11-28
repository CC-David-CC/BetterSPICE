# Circuit import (`ui/src/import/`)

One file, `index.ts`, converts other tools' files into a `.bsc` document: KiCad, EasyEDA Pro, LTspice, Altium, Multisim and SPICE netlists. The converter is the `bs-import` crate. In the desktop app `importFile` calls the Tauri command `import_file` (`src-tauri/src/import.rs`), which also finds sub-sheets next to the file. In a plain browser it calls the WASM export `importFile` of `crates/bs-wasm`. Both return the same JSON: the document, a report of matched and unmatched parts, and diagnostics. `panels/import/importer.ts` is the caller behind File > Import. Test: `ui/tests/import-exts-hx3.test.mjs`.

## Files

| File | What it does |
|---|---|
| `index.ts` | `importFile`, `pickImportFile`, `IMPORT_ACCEPT` and the option and result types. |
