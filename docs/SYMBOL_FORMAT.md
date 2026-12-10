# Symbol format (`.bssym`, the `symbol` section of a `.bspart`), version 1

A symbol is the schematic drawing of a part: its pins (name, package number, side, position on the grid, electrical role) and an outline-only body drawing. Humans write it with the **Symbol editor** (Part Wizard step "Pins and package", or Library → New symbol / Edit symbol); AI agents write the same JSON directly or through the ops in §8. Custom symbols render through the same pipeline as the built-in ones (`ui/src/editor/symbols/usersym.ts` builds a normal `SymDef`): voltage-coloured leads, current dots, the collision-free id / value labels, hit testing, export.

Where a symbol lives:

| place | form |
|---|---|
| standalone file | `<id>.bssym`, one symbol, `"bssym": 1` at the top |
| inside a part | the `symbol` section of a `.bspart` (same object; `bssym` optional, `id` defaults to the MPN in lowercase) |
| inside a circuit | `.bsc` top-level `"symbols": { "<id>": { ... } }`: every symbol a part of the file uses is copied here automatically, so a `.bsc` opens anywhere |
| user library | desktop `%APPDATA%/BetterSPICE/parts/`, browser IndexedDB (`betterspice-parts`); repo parts in `parts/library/` |

## 1. Units and grid

All coordinates are **grid units** (1 unit = 20 px at zoom 1, the same grid as `.bsc` pins), y grows **down**, the symbol's own origin is `[0, 0]` (put it near the body centre). Pin connection points must be **whole** grid units (else `pins[3] "EN".at: [3.5, 1] is off the 20 px grid. Pin positions must be whole grid units`). Graphics may use fractions (0.1 steps are plenty).

## 2. Example

```json
{
  "bssym": 1,
  "id": "ap2112",
  "name": "AP2112 LDO",
  "body": [-3, -2, 3, 2],
  "title": "AP2112",
  "pins": [
    { "name": "VIN",  "number": "1", "at": [-5, -1], "side": "l", "role": "power_in" },
    { "name": "EN",   "number": "3", "at": [-5,  1], "side": "l", "role": "in" },
    { "name": "GND",  "number": "2", "at": [ 0,  4], "side": "b", "role": "power_in" },
    { "name": "NC",   "number": "4", "at": [ 5,  1], "side": "r", "role": "nc" },
    { "name": "VOUT", "number": "5", "at": [ 5, -1], "side": "r", "role": "power_out" }
  ],
  "labels": { "ref": { "at": [-3, -4.4], "align": "left" } }
}
```

No `graphics`: the body box is drawn as a rectangle. The leads run from each pin to the body edge; names are drawn inside the body, numbers above the leads.

## 3. Top-level keys

| key | type | required | meaning |
|---|---|---|---|
| `bssym` | `1` | in `.bssym` files | format version; readers reject other values |
| `id` | string | yes (in `.bspart`: defaults to the MPN) | `[a-z0-9][a-z0-9._-]*`; parts refer to it with `"symbol": "<id>"` |
| `name`, `description` | string | no | for the library |
| `body` | `[x0, y0, x1, y1]` | yes | body box; **every drawing stays inside it** (pin numbers and pin marks sit on the leads outside) |
| `title` | string \| null | no | bold text at the body centre (or at `titleAt`) |
| `titleAt` | `[x, y]` | no | title position |
| `pinNames` | `"inside"` \| `"hidden"` | no (inside) | pin names next to each pin, inside the body |
| `pinNumbers` | `"outside"` \| `"hidden"` | no (outside) | package numbers above the leads |
| `pins` | pin[] | yes, ≥ 1 | §4 |
| `graphics` | graphic[] | no | §5; when absent the body box is drawn |
| `labels.ref` | `{ "at": [x, y], "align": "left" \| "center" \| "right" }` | no | preferred top-left / top-centre / top-right corner of the part's id + value block (value on the line below the id). Used when free; otherwise the editor places the block automatically, never overlapping anything |
| `variants` | `{ "<id>": { name?, body?, pins?, graphics?, title? } }` | no | alternative drawings (e.g. `"compact"`); a variant replaces those keys. A part picks one with `"symVariant"` |

Unknown keys are kept and ignored.

## 4. Pins

| key | type | meaning |
|---|---|---|
| `name` | string | pin name (`""` allowed for passives) |
| `number` | string | package pin number, unique in the symbol (`"1"`, `"A1"`, `"tab"`); in a `.bspart` it must be a `package.pins[].number` |
| `at` | `[x, y]` whole grid units | the connection point (where wires attach) |
| `side` | `"l"` \| `"r"` \| `"t"` \| `"b"` | body side the pin sits on; the pin points away from the body. A left pin needs `x ≤ x0` and `y0 ≤ y ≤ y1`, etc. |
| `role` | `in`, `out`, `bidir`, `tristate`, `passive`, `power_in`, `power_out`, `open_collector`, `open_emitter`, `nc`, `unspecified` | electrical role (ERC, tooltips); `nc` pins get an X and no connection point |
| `length` | number ≥ 0 | lead length from `at` towards the body (default: up to the body edge). Use it when the body outline is not the box (op-amp triangle) |
| `shape` | `line` \| `inverted` \| `clock` \| `inverted_clock` | inversion bubble at the body edge and / or clock wedge inside |
| `hideName` | bool | hide this name (number still drawn) |

Two pins may not share a point. Pins on the body edge itself have no lead (warning).

## 5. Graphics (outline only)

| kind | keys |
|---|---|
| `line` | `at`, `to` |
| `polyline` | `pts` (≥ 2), `closed` |
| `rect` | `at`, `to` (opposite corners) |
| `circle` | `at` (centre), `r` |
| `arc` | `at` (centre), `r`, `start`, `end` (degrees, 0 = +x, clockwise on screen because y is down) |
| `text` | `at`, `text`, `size` (grid units, default 0.5 = 10 px), `align`, `weight`, `style` (`label` grey \| `value` strong) |

Common: `width` (stroke px at zoom 1, default 2, max 4), `dash` (bool). **No fills**: `fill` other than `"none"` is an error (design rule: symbols are outline only, so voltage colours and dots stay readable). Colours are not part of the format; the theme draws bodies in `--sch-body`, text in `--label` / `--label-value`, leads in the pin's voltage colour.

## 6. Using a symbol in a circuit (`.bsc` part fields)

```json
{ "id": "U1", "type": "reg", "variant": "ldo", "symbol": "ap2112", "symPins": ["1", "5", "2"],
  "pins": [[5, 9], [15, 9], [10, 14]], "p": { "kind": "ldo", "vset": 3.3, "model": "AP2112K-3.3TRG1" } }
```

- `type` / `variant` / `p` stay the **live device** (docs/DEVICES.md), so the engines simulate it unchanged; `pins` stay in **device pin order**.
- `symbol`: the symbol id (from `.bsc` `symbols`, the user library or `parts/library`).
- `symPins`: for each device pin (device order) the symbol pin number; a list (`["2", "tab"]`) ties several package pins to one device pin (several GND pins, exposed pad): the extra pins are real connection points of the same net (the editor joins them; the live engine input gets a label `~aux:<part>:<k>` per tie). Without `symPins` the device pins are matched to symbol pins by name, else by order.
- Symbol pins not listed (e.g. `EN` of an LDO model without enable, `nc`) are drawn grey and do not connect.
- `symVariant`: a key of the symbol's `variants`.
- Rotation / mirror: as for every multi-pin part, the orientation is found from where `pins` are (any of the 8 orientations).

A part whose symbol cannot be resolved is drawn as a dashed box with the symbol id, never dropped.

## 7. In a `.bspart`

Add the symbol object as a top-level `symbol` section (see the request to docs/BSPART.md in the report). Placing the part (Library → My parts, or `place_part`):

1. device and variant from `kind` / `model.live` (BSPART §3), parameters from `model.live.p`, else the direct datasheet mappings of BSPART §10; `p.model` = MPN;
2. no `symbol` section → the built-in symbol of the device;
3. with a `symbol` → `symPins` from `model.live.pins` (device pin → package number), else from `package.pins[].function`; every device pin must reach a symbol pin, else: `symbol: device pin "gnd" of reg (ldo) is not on the symbol. Give a package pin the function "gnd" or map it in model.live.pins`.

## 8. AI / MCP ops (`applyOps`, the agent bridge `apply`)

| op | effect |
|---|---|
| `{ "op": "create_symbol", "symbol": {...}, "replace"?: true }` | validates (§9) and stores it in the document's `symbols`; also saved to the user library |
| `{ "op": "create_part", "bspart": {...}, "replace"?: true }` | validates the `.bspart` (and its `symbol`), stores it in the document's `partDefs` (by MPN); also saved to the user library |
| `{ "op": "place_part", "partRef": "<MPN or file name>", "at": [x, y], "rot"?: 0-3 or 90/180/270, "mirror"?: bool, "id"?: "U7", "p"?: {...} }` | places a part from the document's `partDefs`, the user library or `parts/library`; embeds its definition and symbol in the document |
| `{ "op": "add", "part": { "type": "reg", "symbol": "ap2112", "symPins": [...], "at": [x, y] } }` | plain add with a custom symbol |

All ops of one call are one undo step; any error rejects the whole call with the exact message (e.g. `create_symbol: pins[1].number: duplicate pin number "2" (also pins[0])`).

## 9. Validation (exact messages, `auditSymbol` in `usersym.ts`)

Errors (the symbol is rejected):

- `id: "LM 5116" is not a valid symbol id. Use lowercase letters, digits, ".", "_" and "-" (e.g. "lm5116")`
- `body: expected [x0, y0, x1, y1] in grid units with x1 > x0 and y1 > y0, got [2, 0, 1, 3]`
- `pins: missing. A symbol needs at least one pin`
- `pins[2] "EN".number: duplicate pin number "2" (also pins[0])`
- `pins[2] "EN".number: "9" is not a package pin. Package pins are 1, 2, 3, 4, 5`
- `pins[2] "EN".at: [3.5, 1] is off the 20 px grid. Pin positions must be whole grid units`
- `pins[2] "EN".at: [1, 1] is already used by pins[0]; two pins cannot share a point`
- `pins[2] "EN".at: [-2, 1] is not on the left side of the body [-3,-2,3,2]; a left pin needs x ≤ -3 and -2 ≤ y ≤ 2`
- `pins[2] "EN".side / role / shape / length: … is not …; use one of …`
- `graphics[0].fill: "solid" is not allowed. Symbols are outline only (fill "none")`
- `graphics[1].kind: "ellipse" is not a graphic kind. Use line, polyline, rect, circle, arc or text`

Warnings (shown live by the symbol editor, reported by `create_symbol`):

- `graphics[3] (line) is drawn outside the body box [-3,-2,3,2]; grow the body or move the drawing`
- `pin name "VOUT" (pins[4]) does not fit inside the body; widen the body or shorten the name`
- `pin name "FB" (pins[1]) overlaps pin name "COMP" (pins[2]); move one of them or space the pins further apart`
- `pin numbers "3" and "4" overlap; space the pins further apart`
- `pins[0] "VIN": the pin sits on the body edge, so it has no lead. Move it one grid unit out`

Text widths are estimated from character classes (`textW` in `iclayout.ts`, the same deterministic estimate the IC boxes use), so the audit gives the same answer on every machine.

## 10. Symbols of library parts

A vendor subcircuit placed from the library (a part drawn as its own IC box) is drawn in one of two ways.

**With an LTspice symbol.** The desktop app looks for the model's `.asy` on this computer: next to the model file (also a `sym` folder beside it), then in `BSPICE_LTSPICE_LIB` and the installed LTspice's `lib/sym`. The name is the model's (`LT5400-1`), without a trailing variant number (`LT5400.asy`), or the model file's own name. The `.asy` is used when its pins are the model's pins: as many as the `.subckt` line has, with the SPICE orders 1 to n once each. The part then carries `symbol` and `symPins` as in section 6: the symbol pin `k` is node `k` of the `.subckt` line, so the pin order of the part never changes. The drawing (body, lines, arcs, text) is LTspice's, the pins sit where LTspice has them (divided by 16 to the grid), and the package numbers are drawn on the leads. The symbol is copied into the `.bsc` under `symbols` like any other, so the file opens anywhere. A `.asy` is read at run time and never shipped with the app. When no file fits (or in the browser app, which cannot read files) the part is drawn as the generated box below.

**Generated.** The box takes the pin names of the model's `.subckt` line, in its order: supply pins (`VIN`, `VCC`, `VDD` ...) on the top, ground pins (`GND`, `VSS`, `PAD` ...) at the bottom, outputs on the right, everything else (inputs, enables) on the left, and the part name in the box. A pin the model leaves unconnected (`NC`, `N.C.`, `NC1`, `DNC`) is left out of the drawing: its side in the pin list is `n` (`NC:n`), it keeps its place in the pin order and has a grid point inside the box, with no lead and no name. Pins that are numbers in the model stay numbers.

**Passive networks.** A subcircuit that is nothing but resistors and capacitors between its own pins (the LT5400 resistor networks, resistor arrays) with no `.asy` is drawn with its resistors: `p.res`, `"1-8 2-7 3-6 4-5"`, one pair of 1-based pin numbers per resistor. The first pin of a resistor goes on the left, the other on the right, a pin on no resistor (the node the package capacitors share) at the bottom, and the right-hand pins take the rows of their partners, so every resistor is a level zigzag across the box between the pin names; the capacitors are not drawn. The model's text is read from the library file at placement (desktop app and `bspice mcp`), so a model with internal nodes, sources or devices gets the plain box.

**One path.** Placing from the library, Assign model on a part already on the sheet (the symbol, the box and `p.res` follow the new model in one undo step, wires on the old pin points follow the pins), and `bspice mcp` / `bspice app` `add_part` with `p.modelId` all take this from `crates/bs-cli/src/model_symbol.rs` (`lookup`), so a part looks the same whichever way it got its model. An `add_part` writes `symbol`, `symPins`, the symbol's pin points and the `symbols` entry into the `.bsc`.

**The maker's own `.asy` at import.** `bspice models import` reads the `.asy` that came with the model file in memory (`bs_import::modelsym::symbol_from_asy`, the same `parse_asy` / `asy_symbol` as above), so a zip entry or a file the user picked works without an installed LTspice library. The fit rule is the same (as many pins as the model, `SpiceOrder` 1 to n once each); the pins are renumbered to the model's node order, the package numbers stay drawn, and the symbol id is `ltspice-<stem>`, the id the library path uses. A drawing whose pins sit exactly on the body box edge is accepted: the LTspice art has the lead there, and the on-edge pin is a warning (`W_IMPORT_SYMBOL_EDGE`, one sentence for the lot). A symbol that does not fit (pin count, order, a pin off the 16-unit grid, or no single body box) is not used: the part keeps no `symbol` section and is drawn with the built-in symbol of its device, with `W_IMPORT_SYMBOL_UNFIT`. The converted symbol is embedded in the `.bspart` (`symbol` section) and copied into the `.bsc` on `--place`.

Neither way moves a pin of a circuit saved before: a saved IC box keeps the pins its pin list gave it, and a pin list without `n` lays out as it always did.
