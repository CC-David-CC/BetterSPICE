# Export dialogs (`ui/src/panels/export/`)

File > Export image. `ExportImage.tsx` is the dialog: SVG or PNG of the schematic, light, dark or the current theme, with or without live colours. The drawing comes from `../../editor/export.ts`.

File > Export Faust program. `ExportFaust.tsx` previews the circuit as a Faust program and saves it as `<name>.dsp`: method (auto, sos, dk), inputs, outputs, live sliders and sample rates, from `faustInterface` and `exportFaust` in `../../engine/wasm.ts`. Compile runs the program through the Faust compiler in the app (`../../faust/`) and shows its inputs, outputs and sliders, or the compiler's error. Listen hands the program to the Faust tab of the dock (`../faust/`), which plays it. The method is described in [docs/FAUST_EXPORT.md](../../../../docs/FAUST_EXPORT.md).

File > Export bill of materials (desktop app). `ExportBom.tsx` shows the parts to buy as a table and saves or copies the CSV that `bspice bom --format csv` writes. `bom.ts` calls the `bom_build` command (`src-tauri/src/bom.rs` over `crates/bs-cli/src/bom.rs`, where the rules live once) and turns its answer into the shown columns, the left-out counts and the one warning line. The browser build has no entry.

## Files

| File | What it does |
|---|---|
| `ExportImage.tsx` | The image export dialog. |
| `ExportFaust.tsx` | The Faust export dialog. |
| `ExportNetlist.tsx` | The SPICE netlist dialog: Flat or Hierarchical, the Subcircuits table, what was written, the preview, Copy and Export .cir. |
| `ExportBom.tsx` | The bill of materials dialog. |
| `ExportSchematic.tsx` | The EasyEDA Pro and KiCad export dialog: parts, the Left out list, the file name and Save. |
| `bom.ts` | The `bom_build` call and the dialog's columns, counts and warning. |
| `schName.ts` | The file name the schematic export offers. |
