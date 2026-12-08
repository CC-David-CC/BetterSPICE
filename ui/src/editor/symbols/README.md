# Part symbols (`ui/src/editor/symbols/`)

The symbol library of the editor. `pins.ts` is the single source of truth for pin positions of every type (and generates [SYMBOLS.md](../../../../docs/SYMBOLS.md) through `symdoc.ts`). `catalog.ts` names every type with its id prefix, default parameters and variants (see [DEVICES.md](../../../../docs/DEVICES.md)). The drawing files (`analog.ts`, `digital.ts`, `passive.ts`, `semis.ts`, `sources.ts`, `tline-draw.ts`, `xfmr-draw.ts`, `ext-draw.ts`) each give a `SymDef` and draw through the `Pen` of `pen.ts`, which has a Canvas2D and an SVG backend. `index.ts` collects them (`symbolDef`, with a fallback box). Types with an `ic` pin table are drawn by the generic box in `ic.ts` and `iclayout.ts`. `usersym.ts` turns user symbols into the same `SymDef`. Tests include `ui/tests/part-symbol.test.mjs` and `ha-symbol-ic.test.mjs`.

## Files

| File | What it does |
|---|---|
| `analog.ts` | Analog ICs as classic symbols: op-amps, comparator, voltage references. |
| `catalog.ts` | Part catalog: names, id prefixes, default parameters and variants for every type. |
| `digital.ts` | Logic gate symbols: not, and, or, nand, nor, xor. |
| `ext-draw.ts` | Drawings for the fixed-pin and two-pin extension types listed in `ext-pins.ts`. |
| `ext-pins.ts` | Pin tables of the extension types (see [DEVICES_EXT.md](../../../../docs/DEVICES_EXT.md)), merged into `pins.ts`. |
| `fromBuiltin.ts` | Makes a part's own symbol from what the part shows now, so its pins can be moved in the symbol editor. |
| `ic.ts` | Generic IC box symbol for any type with an `ic` pin table; draws the internal resistors of a passive network (`p.res`, P23). |
| `iclayout.ts` | Layout of the IC box from a pin table: pin grid points and a box that fits the names; `res` pairs put resistor partners on one row. |
| `index.ts` | Symbol library entry: one `SymDef` per type, the IC box, a fallback box and the SVG renderer for library tiles. |
| `mcu-code.ts` | What the editor knows about the code of an `mcu` part: language, declared pins, board names. Mirrors the engine. |
| `passive.ts` | Passive symbols: resistor, capacitor, inductor, pot, transformer, switches, fuse. |
| `pen.ts` | The drawing API for symbols with a Canvas2D and an SVG backend. |
| `pins.ts` | Pin layouts: where every pin of every type sits, in grid units. |
| `seg7mux.ts` | Which segment of a multiplexed 4-digit 7-segment display is lit, from the pin currents. |
| `semis.ts` | Semiconductor symbols: diodes, LED, bipolar and MOS transistors, JFETs, IGBT. |
| `sources.ts` | Source symbols: voltage and current sources with the waveform glyph, battery, controlled sources, ground. |
| `symdoc.ts` | Generates [SYMBOLS.md](../../../../docs/SYMBOLS.md) (`symbolsMarkdown`). |
| `tline-draw.ts` | Transmission-line symbols, drawn by cross section. |
| `types.ts` | Types of the symbol layer: `SymState`, `Lead`, `SymDef` and drawing helpers. |
| `usersym.ts` | Turns a user symbol (JSON, see [SYMBOL_FORMAT.md](../../../../docs/SYMBOL_FORMAT.md)) into a `SymDef`. |
| `xfmr-draw.ts` | Symbol of the multi-winding transformer. |
