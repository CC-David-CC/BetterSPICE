# Example tools library (`tools/validate-examples/lib/`)

Shared modules of [tools/validate-examples](../README.md). The example generators import `build.mjs` to write `.bsc` files and `devices.mjs` for the device table. `validate.mjs` and the generators call `check.mjs`. Symbol geometry comes from the editor's own pin table: `editor-pins.mjs` loads `ui/src/editor/symbols/pins.ts` and `iclayout.ts` (Node 23.6 or later strips the TypeScript types), and `iclayout.mjs` is a port of the generic IC box layout, so example pin positions match what the editor draws. There is no separate test command. A change here is covered by running `node tools/validate-examples/validate.mjs`.

## Files

| File | What it does |
|---|---|
| `build.mjs` | The builder the example generators use: places parts by the canonical symbol geometry, writes wires as polylines and splits them at pins and wire ends. |
| `check.mjs` | Geometry, connectivity and parameter checks of one `.bsc` circuit. Returns errors and warnings that name the part, pin and grid point. |
| `devices.mjs` | The device table from `docs/DEVICES.md`: parameters with types and defaults, the source of the schema, and the geometry and pin name lookups. |
| `editor-pins.mjs` | Loads the editor's pin table so examples and the validator use the pin offsets the editor draws. |
| `iclayout.mjs` | Port of the editor's generic IC box pin layout (`iclayout.ts`), deterministic, kept in step with the editor. |
| `jsonschema.mjs` | A small JSON Schema 2020-12 validator with no dependencies, supporting the keywords the project schemas use. |
| `notes.mjs` | Reads the notes files (text on the example sheets, keyed by slug and sheet) and places them on the example circuits. |
