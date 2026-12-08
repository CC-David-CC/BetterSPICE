# Circuit import (`ui/src/import/`)

One file, `index.ts`, converts other tools' files into a `.bsc` document: KiCad, EasyEDA Pro, LTspice, Altium, Multisim and SPICE netlists. The converter is the `bs-import` crate. In the desktop app `importFile` calls the Tauri command `import_file` (`src-tauri/src/import.rs`), which also finds sub-sheets next to the file. In a plain browser it calls the WASM export `importFile` of `crates/bs-wasm`. Both return the same JSON: the document, a report of matched and unmatched parts, and diagnostics. `panels/import/importer.ts` is the caller behind File > Import. `importFile(src, options, extra)` also takes the files picked with the schematic (`.asy` parts, `.lib` models, sub-sheets) as neighbours, in the browser through the extra arguments of the WASM `importFile`, in the desktop app through `extra` of `import_file`; `chooseRoot(files)` picks the schematic of a set of files (a project file, else the first by name). Tests: `ui/tests/import-exts-hx3.test.mjs`, `tools/qa/import-multi-file.mjs`.

## Files

| File | What it does |
|---|---|
| `index.ts` | `importFile`, `pickImportFile`, `IMPORT_ACCEPT` and the option and result types. |
