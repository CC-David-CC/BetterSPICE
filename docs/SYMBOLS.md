# Symbols and pin positions (contract)

Generated from `ui/src/editor/symbols/pins.ts` and the symbol drawings (`ui/src/editor/symbols/`). Do not edit by hand: change the table, then regenerate with `npm run dev` → `/src/editor/dev.html?symdoc=1` (owned by the editor agent).

## Coordinates

- Grid units, x to the right, **y down** (screen), 1 unit = 20 world px. Pin offsets below are relative to the part origin at rotation 0, listed in the pin order of `docs/DEVICES.md`. A `.bsc` part stores absolute pins: `pin = origin + T(offset)`.
- Orientation `T` = optional mirror, then `r` quarter turns clockwise: mirror `(x, y) → (−x, y)`; one clockwise quarter turn `(x, y) → (−y, x)`. So r=1: `(−y, x)`, r=2: `(−x, −y)`, r=3: `(y, −x)`. The editor recovers origin and orientation from the stored pins (tries the 8 combinations, unmirrored first); pins that match none are drawn as a dashed fallback box.
- **Two-pin parts** (marked *two-pin*) are stretchable: the two pins may be any distance ≥ 2 apart along one grid axis (or even diagonal); the body is drawn centred between them and the rest is lead. Default placement length is 4.
- **Body extent** is the box (rotation 0, grid units, relative to the origin) covered by the drawing excluding the leads. Route wires around it; a wire must only touch a part at its pin points. Wires join only at endpoints (pins, wire ends, labels on the same point).

## Connectivity rules

The editor (`ui/src/engine/topology.ts`, `ui/src/editor/flatten.ts`) and the Rust netlister implement exactly these rules.

1. **Points.** Part pins, wire endpoints, local labels, global labels, power flags, sheet ports and sheet pins are connection points. Everything on the same grid point is one net. Wires join only at their endpoints (a point lying inside a wire does not connect; the editor splits wires at such T-junctions when editing).
2. **Names (per sheet).** Local labels (`labels`), global labels (`globals`), power flags (`power`, by `net`) and sheet ports (`ports`) share **one name namespace inside a sheet**: equal names join their nets.
3. **Ground.** Every `gnd` part without a name joins net 0 (the main ground). A power flag is ground when its `style` is `gnd` or its `net` is `GND` or `0` (case-insensitive); `chassis` and other names (VSS, AGND, …) are ordinary named nets.
3b. **Power flags with a voltage.** A power flag (not a ground) with a number `v` (volts, any sign) is an ideal DC source from its net to net 0, added while netlisting as a `vdc` part `PWR_<net>`; every flag of the same name shares it. Different `v` on one net is error `E_PARAM` naming both flags; a second source on the net is `E_VSRC_LOOP` / `E_VSRC_SHORT` as for any two sources. A flag without `v` only names the net. The editor shows the name and the signed value ("+3.3V", "-3.3V"); typing "+5V", "-3.3V" or "12V" as the name fills `v`.
3a. **Isolated grounds.** A `gnd` part whose `p.net` is a name other than empty, `GND` or `0` (`ISO1`, `PGND_SEC`) is an isolated ground domain: it is a named point of that global net, like a power flag of the same name (it joins the flags, global labels and the labels of that name in its sheet, and names the net), and it does not join net 0. The first symbol of each domain carries the isolation barrier from the domain to net 0: `r_iso` (default 1 GΩ) in parallel with `c_iso` (default 10 pF), taken from the first symbol of the domain that sets each. Transformers, optocouplers, isolators, the isolated DC/DC (`reg` kind `iso`: GND1 input return, GND2 output return) and the isolated gate driver (`gatedrv` variant `isolated`: GND1, GND2) couple domains, each side on its own ground pin, the two grounds tied inside the part only by its own `r_iso` ∥ `c_iso`; a wire or label that joins a domain to net 0 or to another domain is warning `W_ISO_TIED`.
4. **Across sheets.** Global labels and power flags are global: the same name is the same net in every sheet. Local labels and ports are local to their sheet instance. A child port named `X` connects to the parent sheet symbol pin named `X` (pin position: left `[x, y + offset]`, right `[x + w, y + offset]`, top `[x + offset, y]`, bottom `[x + offset, y + h]` with sheet `at = [x, y]`, `size = [w, h]`).
5. **Flattening.** Each sheet instance gets the prefix of its path (`S1/`, `S1/S2/`). Part ids, local label names and probe labels / part references are prefixed (`S1/R3`, `S1/VOUT`); globals, power flags and `gnd` keep their meaning. Child port `X` of instance `S1` and the parent pin `X` of sheet `S1` both become the local name `S1:X`. The live editor flattens this way before handing the circuit to the engine (each instance in its own coordinate block), so engine results map back by prefix.
6. **Graphics** (`graphics`) never connect.
8. **Buses.** `buses` (bus wire segments) and `busEntries` are drawing aids: they never connect anything by geometry. A label whose name is a vector (`D[0..7]`, `D[7:0]`) is a bus label: it names the bus it sits on and is **not** a net name. Bus members join by their ordinary net labels (`D3` on a wire joins every other `D3` in the same name namespace, rule 2); a bus label `D[0..7]` declares the members `D0`…`D7` for grouping (logic analyzer).
7. **Net names** (results, cross-probing): a net with a label / power / global name uses that name (local names with the sheet prefix, e.g. `S1/VOUT`); the ground net is `0`; any other net is `N@x,y` (with the sheet prefix) where `x,y` is its lexicographically smallest connection point in that sheet (smallest x, then smallest y). Parts use their flat id (`S1/R3`).
9. **Custom symbols** (`"symbol"` on a part, docs/SYMBOL_FORMAT.md). The part’s `pins` stay the device pins in device order. A `symPins` entry that lists several symbol pins (`["2", "tab"]`) makes the extra package pins connection points of the **same net** as the device pin (the editor joins them; the live engine input gets one label `~aux:<part>:<k>` per tie). Symbol pins not listed in `symPins` (and `nc` pins) are drawn but never connect.

## Fixed and two-pin layouts

| type | variant | pins (name (x, y)) in DEVICES.md order | body extent |
|---|---|---|---|
| `res` | – | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.6 long × 1 wide |
| `cap` | ideal, ceramic, polarized, tantalum, polymer, film, supercap, trimmer, safety_x, safety_y | *two-pin*, default a (-2, 0), b (2, 0) | centred, 0.4 long × 1.3 wide |
| `ind` | ideal, power, rf, adjustable | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.8 long × 0.6 wide |
| `pot` | lin, log, rlog, trimmer, slide, rheostat | a (-2, 0), b (2, 0), wiper (0, -2) | (-1, -0.8) – (1, 0.5) |
| `xfmr` | – | p1 (-2, -2), p2 (-2, 2), s1 (2, -2), s2 (2, 2) | (-1.2, -1.7) – (1.2, 1.7) |
| `switch` | – | *two-pin*, default a (-2, 0), b (2, 0) | centred, 2 long × 1.2 wide |
| `vswitch` | – | a (-2, 0), b (2, 0), c+ (-1, 2), c− (1, 2) | (-1.4, -1.1) – (1.4, 1.7) |
| `fuse` | fast, slow, breaker, thermal | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.5 long × 0.7 wide |
| `vdc` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1.7 wide |
| `vsin` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1.7 wide |
| `vpulse` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1.7 wide |
| `vpwl` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1.7 wide |
| `idc` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1.7 wide |
| `isin` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1.7 wide |
| `vcvs` | – | + (0, -2), − (0, 2), c+ (-2, -1), c− (-2, 1) | (-1.4, -0.95) – (0.95, 1.4) |
| `vccs` | – | + (0, -2), − (0, 2), c+ (-2, -1), c− (-2, 1) | (-1.4, -0.95) – (0.95, 1.4) |
| `ccvs` | – | + (0, -2), − (0, 2), s+ (-2, -1), s− (-2, 1) | (-1.8, -1.1) – (0.95, 1.4) |
| `cccs` | – | + (0, -2), − (0, 2), s+ (-2, -1), s− (-2, 1) | (-1.8, -1.1) – (0.95, 1.4) |
| `vcvs` | `poly2` | + (0, -3), − (0, 3), c1+ (-2, -2), c1− (-2, -1), c2+ (-2, 1), c2− (-2, 2) | (-0.8, -2.5) – (0.8, 2.5) |
| `vcvs` | `poly3` | + (0, -4), − (0, 4), c1+ (-2, -3), c1− (-2, -2), c2+ (-2, -1), c2− (-2, 1), c3+ (-2, 2), c3− (-2, 3) | (-0.8, -3.5) – (0.8, 3.5) |
| `vcvs` | `poly4` | + (0, -5), − (0, 5), c1+ (-2, -4), c1− (-2, -3), c2+ (-2, -2), c2− (-2, -1), c3+ (-2, 1), c3− (-2, 2), c4+ (-2, 3), c4− (-2, 4) | (-0.8, -4.5) – (0.8, 4.5) |
| `vccs` | `poly2` | + (0, -3), − (0, 3), c1+ (-2, -2), c1− (-2, -1), c2+ (-2, 1), c2− (-2, 2) | (-0.8, -2.5) – (0.8, 2.5) |
| `vccs` | `poly3` | + (0, -4), − (0, 4), c1+ (-2, -3), c1− (-2, -2), c2+ (-2, -1), c2− (-2, 1), c3+ (-2, 2), c3− (-2, 3) | (-0.8, -3.5) – (0.8, 3.5) |
| `vccs` | `poly4` | + (0, -5), − (0, 5), c1+ (-2, -4), c1− (-2, -3), c2+ (-2, -2), c2− (-2, -1), c3+ (-2, 1), c3− (-2, 2), c4+ (-2, 3), c4− (-2, 4) | (-0.8, -4.5) – (0.8, 4.5) |
| `ccvs` | `poly2` | + (0, -3), − (0, 3), s1+ (-2, -2), s1− (-2, -1), s2+ (-2, 1), s2− (-2, 2) | (-0.8, -2.5) – (0.8, 2.5) |
| `ccvs` | `poly3` | + (0, -4), − (0, 4), s1+ (-2, -3), s1− (-2, -2), s2+ (-2, -1), s2− (-2, 1), s3+ (-2, 2), s3− (-2, 3) | (-0.8, -3.5) – (0.8, 3.5) |
| `ccvs` | `poly4` | + (0, -5), − (0, 5), s1+ (-2, -4), s1− (-2, -3), s2+ (-2, -2), s2− (-2, -1), s3+ (-2, 1), s3− (-2, 2), s4+ (-2, 3), s4− (-2, 4) | (-0.8, -4.5) – (0.8, 4.5) |
| `cccs` | `poly2` | + (0, -3), − (0, 3), s1+ (-2, -2), s1− (-2, -1), s2+ (-2, 1), s2− (-2, 2) | (-0.8, -2.5) – (0.8, 2.5) |
| `cccs` | `poly3` | + (0, -4), − (0, 4), s1+ (-2, -3), s1− (-2, -2), s2+ (-2, -1), s2− (-2, 1), s3+ (-2, 2), s3− (-2, 3) | (-0.8, -3.5) – (0.8, 3.5) |
| `cccs` | `poly4` | + (0, -5), − (0, 5), s1+ (-2, -4), s1− (-2, -3), s2+ (-2, -2), s2− (-2, -1), s3+ (-2, 1), s3− (-2, 2), s4+ (-2, 3), s4− (-2, 4) | (-0.8, -4.5) – (0.8, 4.5) |
| `gnd` | – | a (0, 0) | (-0.7, -0.1) – (0.7, 1.3) |
| `battery` | liion, lifepo4, nimh, alkaline, coin, leadacid, lipo_pack | *two-pin*, default + (0, -2), − (0, 2) | centred, 0.8 long × 1.3 wide |
| `diode` | rectifier, signal, schottky, zener, tvs, varactor, tvs_bi, switching, fast | *two-pin*, default anode (-2, 0), cathode (2, 0) | centred, 0.8 long × 1 wide |
| `led` | standard, laser | *two-pin*, default anode (-2, 0), cathode (2, 0) | centred, 0.8 long × 2.2 wide |
| `npn` | default | c (1, -2), b (-2, 0), e (1, 2) | (-0.7, -1.4) – (1.2, 1.4) |
| `npn` | darlington | c (1, -2), b (-2, 0), e (1, 2) | (-0.95, -1.4) – (1.2, 1.4) |
| `npn` | prebias | c (1, -2), b (-2, 0), e (1, 2) | (-1.9, -1.4) – (1.2, 1.4) |
| `pnp` | default | c (1, -2), b (-2, 0), e (1, 2) | (-0.7, -1.4) – (1.2, 1.4) |
| `pnp` | darlington | c (1, -2), b (-2, 0), e (1, 2) | (-0.95, -1.4) – (1.2, 1.4) |
| `pnp` | prebias | c (1, -2), b (-2, 0), e (1, 2) | (-1.9, -1.4) – (1.2, 1.4) |
| `nmos` | enh, dep | d (1, -2), g (-2, 0), s (1, 2) | (-0.9, -1.2) – (1.2, 1.2) |
| `nmos` | 4pin | d (1, -2), g (-2, 0), s (1, 2), b (2, 0) | (-0.9, -1.2) – (1.2, 1.2) |
| `nmos` | power | d (1, -2), g (-2, 0), s (1, 2) | (-0.9, -1.2) – (2.2, 1.2) |
| `nmos` | gan, sic | d (1, -2), g (-2, 0), s (1, 2) | (-1.8, -1.2) – (1.2, 1.2) |
| `pmos` | enh, dep | d (1, -2), g (-2, 0), s (1, 2) | (-0.9, -1.2) – (1.2, 1.2) |
| `pmos` | 4pin | d (1, -2), g (-2, 0), s (1, 2), b (2, 0) | (-0.9, -1.2) – (1.2, 1.2) |
| `pmos` | power | d (1, -2), g (-2, 0), s (1, 2) | (-0.9, -1.2) – (2.2, 1.2) |
| `pmos` | gan, sic | d (1, -2), g (-2, 0), s (1, 2) | (-1.8, -1.2) – (1.2, 1.2) |
| `njf` | – | d (1, -2), g (-2, 0), s (1, 2) | (-1.4, -1.2) – (1.2, 1.2) |
| `pjf` | – | d (1, -2), g (-2, 0), s (1, 2) | (-1.4, -1.2) – (1.2, 1.2) |
| `igbt` | – | c (1, -2), g (-2, 0), e (1, 2) | (-0.9, -1.4) – (1.2, 1.4) |
| `opamp` | 3pin | in+ (-3, 1), in− (-3, -1), out (3, 0) | (-2.1, -2.1) – (2.15, 2.1) |
| `opamp` | 5pin | in+ (-3, 1), in− (-3, -1), out (3, 0), v+ (0, -2), v− (0, 2) | (-2.1, -2.1) – (2.15, 2.1) |
| `opamp` | 8pin | in+ (-3, 1), in− (-3, -1), out (3, 0), v+ (0, -2), v− (0, 2), null1 (-1, 3), null2 (1, 2) | (-2.1, -2.1) – (2.15, 2.1) |
| `opamp` | sd | in+ (-3, 1), in− (-3, -1), out (3, 0), v+ (0, -2), v− (0, 2), en (1, 2) | (-2.1, -2.1) – (2.15, 2.1) |
| `comparator` | – | in+ (-3, 1), in− (-3, -1), out (3, 0), v+ (0, -2), v− (0, 2) | (-2.1, -2.1) – (2.15, 2.1) |
| `vref` | default | out (0, -2), gnd (0, 2) | (-1, -0.9) – (1, 0.9) |
| `vref` | shunt | cathode (0, -2), anode (0, 2), ref (-2, 0) | (-0.8, -0.7) – (0.7, 0.6) |
| `not` | – | in (-3, 0), out (3, 0) | (-1.2, -0.95) – (1.4, 0.95) |
| `and` | – | in1 (-3, -1), in2 (-3, 1), out (3, 0) | (-1.5, -1.45) – (1.4, 1.45) |
| `or` | – | in1 (-3, -1), in2 (-3, 1), out (3, 0) | (-1.5, -1.45) – (1.6, 1.45) |
| `nand` | – | in1 (-3, -1), in2 (-3, 1), out (3, 0) | (-1.5, -1.45) – (1.8, 1.45) |
| `nor` | – | in1 (-3, -1), in2 (-3, 1), out (3, 0) | (-1.5, -1.45) – (2, 1.45) |
| `xor` | – | in1 (-3, -1), in2 (-3, 1), out (3, 0) | (-1.9, -1.45) – (1.6, 1.45) |
| `relay` | spdt | coil+ (-2, -3), coil− (-2, 3), com (2, 3), no (3, -3), nc (1, -3) | (-2.8, -1.4) – (4, 1.4) |
| `relay` | spst_no, reed | coil+ (-2, -3), coil− (-2, 3), com (2, 3), no (2, -3) | (-2.8, -1.4) – (3, 1.4) |
| `relay` | spst_nc | coil+ (-2, -3), coil− (-2, 3), com (2, 3), nc (2, -3) | (-2.8, -1.4) – (3, 1.4) |
| `relay` | dpst_no | coil+ (-2, -3), coil− (-2, 3), com1 (2, 3), no1 (2, -3), com2 (6, 3), no2 (6, -3) | (-2.8, -1.4) – (7, 1.4) |
| `relay` | dpdt | coil+ (-2, -3), coil− (-2, 3), com1 (2, 3), no1 (3, -3), nc1 (1, -3), com2 (6, 3), no2 (7, -3), nc2 (5, -3) | (-2.8, -1.4) – (8, 1.4) |
| `relay` | 4pdt | coil+ (-2, -3), coil− (-2, 3), com1 (2, 3), no1 (3, -3), nc1 (1, -3), com2 (6, 3), no2 (7, -3), nc2 (5, -3), com3 (10, 3), no3 (11, -3), nc3 (9, -3), com4 (14, 3), no4 (15, -3), nc4 (13, -3) | (-2.8, -1.4) – (16, 1.4) |
| `relay_latch` | single_coil | coil+ (-2, -3), coil− (-2, 3), com (2, 3), no (3, -3), nc (1, -3) | (-2.8, -1.4) – (4, 1.4) |
| `relay_latch` | single_coil_2p | coil+ (-2, -3), coil− (-2, 3), com1 (2, 3), no1 (3, -3), nc1 (1, -3), com2 (6, 3), no2 (7, -3), nc2 (5, -3) | (-2.8, -1.4) – (8, 1.4) |
| `relay_latch` | dual_coil | set+ (-4, -3), set− (-4, 3), reset+ (-2, -3), reset− (-2, 3), com (2, 3), no (3, -3), nc (1, -3) | (-4.8, -1.4) – (4, 2) |
| `relay_latch` | dual_coil_2p | set+ (-4, -3), set− (-4, 3), reset+ (-2, -3), reset− (-2, 3), com1 (2, 3), no1 (3, -3), nc1 (1, -3), com2 (6, 3), no2 (7, -3), nc2 (5, -3) | (-4.8, -1.4) – (8, 2) |
| `ssr` | dc, ac, photomos | in+ (-3, -1), in− (-3, 1), out1 (3, -1), out2 (3, 1) | (-2.1, -1.7) – (2.1, 1.7) |
| `sw` | spst, reed | com (-2, 0), a (2, 0) | (-1.9, -1.1) – (1.9, 0.8) |
| `sw` | spdt, toggle, slide | com (-2, 0), a (2, -1), b (2, 1) | (-1.9, -2.1) – (1.9, 1.8) |
| `sw` | dpst | com1 (-2, -2), a1 (2, -2), com2 (-2, 2), a2 (2, 2) | (-1.9, -3.1) – (1.9, 2.8) |
| `sw` | dpdt | com1 (-2, -2), a1 (2, -3), b1 (2, -1), com2 (-2, 2), a2 (2, 1), b2 (2, 3) | (-1.9, -4.1) – (1.9, 3.8) |
| `sw` | push_no, push_nc | com (-2, 0), a (2, 0) | (-1.9, -1.7) – (1.9, 0.8) |
| `sw` | tact4 | a1 (-2, -1), a2 (-2, 1), b1 (2, -1), b2 (2, 1) | (-1.9, -2.1) – (1.9, 1.8) |
| `sw` | micro | com (-2, 0), nc (2, -1), no (2, 1) | (-1.9, -2.1) – (1.9, 1.8) |
| `sw` | dip1 | com1 (-2, 0), a1 (2, 0) | (-1.9, -1.1) – (1.9, 0.8) |
| `sw` | dip2 | com1 (-2, -1), a1 (2, -1), com2 (-2, 1), a2 (2, 1) | (-1.9, -2.1) – (1.9, 1.8) |
| `sw` | dip3 | com1 (-2, -2), a1 (2, -2), com2 (-2, 0), a2 (2, 0), com3 (-2, 2), a3 (2, 2) | (-1.9, -3.1) – (1.9, 2.8) |
| `sw` | dip4 | com1 (-2, -3), a1 (2, -3), com2 (-2, -1), a2 (2, -1), com3 (-2, 1), a3 (2, 1), com4 (-2, 3), a4 (2, 3) | (-1.9, -4.1) – (1.9, 3.8) |
| `sw` | dip5 | com1 (-2, -4), a1 (2, -4), com2 (-2, -2), a2 (2, -2), com3 (-2, 0), a3 (2, 0), com4 (-2, 2), a4 (2, 2), com5 (-2, 4), a5 (2, 4) | (-1.9, -5.1) – (1.9, 4.8) |
| `sw` | dip6 | com1 (-2, -5), a1 (2, -5), com2 (-2, -3), a2 (2, -3), com3 (-2, -1), a3 (2, -1), com4 (-2, 1), a4 (2, 1), com5 (-2, 3), a5 (2, 3), com6 (-2, 5), a6 (2, 5) | (-1.9, -6.1) – (1.9, 5.8) |
| `sw` | dip8 | com1 (-2, -7), a1 (2, -7), com2 (-2, -5), a2 (2, -5), com3 (-2, -3), a3 (2, -3), com4 (-2, -1), a4 (2, -1), com5 (-2, 1), a5 (2, 1), com6 (-2, 3), a6 (2, 3), com7 (-2, 5), a7 (2, 5), com8 (-2, 7), a8 (2, 7) | (-1.9, -8.1) – (1.9, 7.8) |
| `sw` | dip10 | com1 (-2, -9), a1 (2, -9), com2 (-2, -7), a2 (2, -7), com3 (-2, -5), a3 (2, -5), com4 (-2, -3), a4 (2, -3), com5 (-2, -1), a5 (2, -1), com6 (-2, 1), a6 (2, 1), com7 (-2, 3), a7 (2, 3), com8 (-2, 5), a8 (2, 5), com9 (-2, 7), a9 (2, 7), com10 (-2, 9), a10 (2, 9) | (-1.9, -10.1) – (1.9, 9.8) |
| `sw` | rotary | com (-2, 0), p1 (2, -7), p2 (2, -5), p3 (2, -3), p4 (2, -1), p5 (2, 1), p6 (2, 3), p7 (2, 5), p8 (2, 7) | (-1.9, -8.1) – (1.9, 7.8) |
| `opto` | transistor, darlington, slot, reflective | anode (-3, -1), cathode (-3, 1), collector (3, -1), emitter (3, 1) | (-2.1, -1.7) – (2.1, 1.7) |
| `opto` | transistor_b | anode (-3, -1), cathode (-3, 1), collector (3, -1), emitter (3, 1), base (1, 3) | (-2.1, -1.7) – (2.1, 1.7) |
| `opto` | triac, triac_zc | anode (-3, -1), cathode (-3, 1), mt1 (3, -1), mt2 (3, 1) | (-2.1, -1.7) – (2.1, 1.7) |
| `opto` | logic | anode (-3, -1), cathode (-3, 1), vcc (1, -3), out (3, 0), gnd (1, 3), en (-1, -3) | (-2.1, -1.7) – (2.1, 1.7) |
| `pptc` | – | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.6 long × 1.4 wide |
| `ntc` | sensor, icl | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.6 long × 1.4 wide |
| `ptc` | switching, linear | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.6 long × 1.4 wide |
| `rtd` | pt100, pt1000, ni1000 | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.6 long × 1.4 wide |
| `ldr` | – | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.6 long × 2.2 wide |
| `ferrite` | – | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.4 long × 0.9 wide |
| `mov` | – | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.6 long × 1.6 wide |
| `diac` | diac, sidac, tss | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1 long × 1.2 wide |
| `crd` | – | *two-pin*, default anode (-2, 0), cathode (2, 0) | centred, 1 long × 1.2 wide |
| `strain` | – | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.6 long × 1 wide |
| `photodiode` | pin, ir, uv | *two-pin*, default anode (-2, 0), cathode (2, 0) | centred, 0.8 long × 2.2 wide |
| `lamp` | lamp, neon | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.4 long × 1.4 wide |
| `tcouple` | K, J, T, E, N | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.4 long × 1.4 wide |
| `dcmotor` | brushed, fan, vibration, gear | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.8 long × 1.8 wide |
| `solenoid` | pull, push, valve, lock | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.8 long × 1.4 wide |
| `buzzer` | magnetic, piezo, active, active_piezo | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.5 long × 1.6 wide |
| `speaker` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.2 long × 1.8 wide |
| `solar` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 0.8 long × 2.2 wide |
| `peltier` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1 wide |
| `xtal` | 2pin | x1 (-2, 0), x2 (2, 0) | (-0.6, -0.9) – (0.6, 0.9) |
| `xtal` | 4pin | x1 (-2, 0), x2 (2, 0), case1 (0, -2), case2 (0, 2) | (-0.9, -1.2) – (0.9, 1.2) |
| `resonator` | 3pin | in (-2, 0), gnd (0, 2), out (2, 0) | (-1.5, -0.9) – (1.5, 1.5) |
| `resonator` | 2pin | a (-2, 0), b (2, 0) | (-0.6, -0.9) – (0.6, 0.9) |
| `pot_dual` | lin, log | a1 (-2, -1), b1 (2, -1), w1 (0, -3), a2 (-2, 3), b2 (2, 3), w2 (0, 1) | (-1, -1.7) – (1, 3.4) |
| `rnet` | iso4 | a1 (-2, -3), b1 (2, -3), a2 (-2, -1), b2 (2, -1), a3 (-2, 1), b3 (2, 1), a4 (-2, 3), b4 (2, 3) | (-1.2, -3.6) – (1.2, 3.6) |
| `rnet` | iso2 | a1 (-2, -1), b1 (2, -1), a2 (-2, 1), b2 (2, 1) | (-1.2, -1.6) – (1.2, 1.6) |
| `rnet` | iso8 | a1 (-2, -7), b1 (2, -7), a2 (-2, -5), b2 (2, -5), a3 (-2, -3), b3 (2, -3), a4 (-2, -1), b4 (2, -1), a5 (-2, 1), b5 (2, 1), a6 (-2, 3), b6 (2, 3), a7 (-2, 5), b7 (2, 5), a8 (-2, 7), b8 (2, 7) | (-1.2, -7.6) – (1.2, 7.6) |
| `rnet` | bus4 | com (0, -2), r1 (-3, 2), r2 (-1, 2), r3 (1, 2), r4 (3, 2) | (-3.5, -1.2) – (3.5, 1.2) |
| `rnet` | bus8 | com (0, -2), r1 (-7, 2), r2 (-5, 2), r3 (-3, 2), r4 (-1, 2), r5 (1, 2), r6 (3, 2), r7 (5, 2), r8 (7, 2) | (-7.5, -1.2) – (7.5, 1.2) |
| `cmc` | – | a1 (-2, -2), b1 (2, -2), a2 (-2, 2), b2 (2, 2) | (-1.2, -2.5) – (1.2, 2.5) |
| `cap3` | – | in (-2, 0), out (2, 0), gnd (0, 2) | (-1.1, -0.3) – (1.1, 0.9) |
| `xfmr_multi` | ct | p1 (-2, -2), p2 (-2, 2), s1 (2, -2), sct (2, 0), s2 (2, 2) | (-1.3, -2.4) – (1.3, 2.4) |
| `xfmr_multi` | ct_pri | p1 (-2, -2), pct (-2, 0), p2 (-2, 2), s1 (2, -2), s2 (2, 2) | (-1.3, -2.4) – (1.3, 2.4) |
| `xfmr_multi` | dual | p1 (-2, -2), p2 (-2, 2), s1 (2, -3), s2 (2, -1), s3 (2, 1), s4 (2, 3) | (-1.3, -3.4) – (1.3, 3.4) |
| `xfmr_multi` | flyback | p1 (-2, -3), p2 (-2, -1), a1 (-2, 1), a2 (-2, 3), s1 (2, -3), s2 (2, 3) | (-1.3, -3.4) – (1.3, 3.4) |
| `xfmr_multi` | current | p1 (-2, -2), p2 (2, -2), s1 (-1, 2), s2 (1, 2) | (-1.5, -2.7) – (1.5, 1.5) |
| `jumper` | open, closed, link0 | a (-2, 0), b (2, 0) | (-0.9, -0.6) – (0.9, 0.6) |
| `jumper` | 3way | a (-2, 0), b (2, 0), c (0, 2) | (-1, -0.6) – (1, 0.6) |
| `net_tie` | 2 | a (-1, 0), b (1, 0) | (-0.7, -0.4) – (0.7, 0.5) |
| `net_tie` | 3 | a (-1, 0), b (1, 0), c (0, 1) | (-0.7, -0.4) – (0.7, 0.5) |
| `bridge` | – | ac1 (-2, 0), ac2 (2, 0), + (0, -2), − (0, 2) | (-1.5, -1.9) – (1.5, 1.9) |
| `diode2` | cc | a1 (-2, -1), a2 (-2, 1), k (2, 0) | (-1.4, -1.5) – (1.4, 1.5) |
| `diode2` | ca | k1 (-2, -1), k2 (-2, 1), a (2, 0) | (-1.4, -1.5) – (1.4, 1.5) |
| `diode2` | series | a (-2, 0), mid (0, 2), k (2, 0) | (-1.4, -1.5) – (1.4, 1.5) |
| `diode2` | dual | a1 (-2, -1), k1 (2, -1), a2 (-2, 1), k2 (2, 1) | (-1.4, -1.5) – (1.4, 1.5) |
| `scr` | – | anode (-2, 0), cathode (2, 0), gate (1, 2) | (-0.7, -0.7) – (0.8, 0.8) |
| `triac` | – | mt1 (2, 0), mt2 (-2, 0), gate (1, 2) | (-0.7, -0.8) – (0.8, 0.8) |
| `gdt` | 2pin | a (-2, 0), b (2, 0) | (-1, -0.8) – (1, 0.8) |
| `gdt` | 3pin | a (-2, 0), b (2, 0), gnd (0, 2) | (-1, -0.8) – (1, 0.8) |
| `led_rgb` | cc, ca | r (-2, -2), g (-2, 0), b (-2, 2), com (2, 0) | (-0.9, -2.8) – (1.1, 2.6) |
| `led_bar` | 10 | a1 (-2, -9), k1 (2, -9), a2 (-2, -7), k2 (2, -7), a3 (-2, -5), k3 (2, -5), a4 (-2, -3), k4 (2, -3), a5 (-2, -1), k5 (2, -1), a6 (-2, 1), k6 (2, 1), a7 (-2, 3), k7 (2, 3), a8 (-2, 5), k8 (2, 5), a9 (-2, 7), k9 (2, 7), a10 (-2, 9), k10 (2, 9) | (-1.1, -9.7) – (1.1, 9.7) |
| `led_bar` | 8 | a1 (-2, -7), k1 (2, -7), a2 (-2, -5), k2 (2, -5), a3 (-2, -3), k3 (2, -3), a4 (-2, -1), k4 (2, -1), a5 (-2, 1), k5 (2, 1), a6 (-2, 3), k6 (2, 3), a7 (-2, 5), k7 (2, 5), a8 (-2, 7), k8 (2, 7) | (-1.1, -7.7) – (1.1, 7.7) |
| `led_bar` | 4 | a1 (-2, -3), k1 (2, -3), a2 (-2, -1), k2 (2, -1), a3 (-2, 1), k3 (2, 1), a4 (-2, 3), k4 (2, 3) | (-1.1, -3.7) – (1.1, 3.7) |
| `phototr` | 2pin | collector (1, -2), emitter (1, 2) | (-1.3, -1.4) – (1.6, 1.4) |
| `phototr` | 3pin | collector (1, -2), emitter (1, 2), base (-2, 0) | (-1.3, -1.4) – (1.6, 1.4) |
| `gate` | and2, nand2, or2, nor2, xor2, xnor2 | in1 (-3, -1), in2 (-3, 1), out (3, 0) | (-1.8, -1.8) – (1.85, 1.8) |
| `gate` | and2_p, nand2_p, or2_p, nor2_p, xor2_p, xnor2_p | in1 (-3, -1), in2 (-3, 1), out (3, 0), VCC (-1, -3), GND (-1, 3) | (-1.8, -1.8) – (1.85, 1.8) |
| `gate` | and3, nand3, or3, nor3 | in1 (-3, -2), in2 (-3, 0), in3 (-3, 2), out (3, 0) | (-1.8, -2.8) – (1.85, 2.8) |
| `gate` | and3_p, nand3_p, or3_p, nor3_p | in1 (-3, -2), in2 (-3, 0), in3 (-3, 2), out (3, 0), VCC (-1, -4), GND (-1, 4) | (-1.8, -2.8) – (1.85, 2.8) |
| `gate` | and4, nand4, or4, nor4 | in1 (-3, -3), in2 (-3, -1), in3 (-3, 1), in4 (-3, 3), out (3, 0) | (-1.8, -3.8) – (1.85, 3.8) |
| `gate` | and4_p, nand4_p, or4_p, nor4_p | in1 (-3, -3), in2 (-3, -1), in3 (-3, 1), in4 (-3, 3), out (3, 0), VCC (-1, -5), GND (-1, 5) | (-1.8, -3.8) – (1.85, 3.8) |
| `gate` | and8, nand8, or8, nor8 | in1 (-3, -7), in2 (-3, -5), in3 (-3, -3), in4 (-3, -1), in5 (-3, 1), in6 (-3, 3), in7 (-3, 5), in8 (-3, 7), out (3, 0) | (-1.8, -7.8) – (1.85, 7.8) |
| `gate` | and8_p, nand8_p, or8_p, nor8_p | in1 (-3, -7), in2 (-3, -5), in3 (-3, -3), in4 (-3, -1), in5 (-3, 1), in6 (-3, 3), in7 (-3, 5), in8 (-3, 7), out (3, 0), VCC (-1, -9), GND (-1, 9) | (-1.8, -7.8) – (1.85, 7.8) |
| `gate` | buf, inv, buf_st, inv_st | in (-3, 0), out (3, 0) | (-1.8, -1.2) – (1.85, 1.2) |
| `gate` | buf_p, inv_p, buf_st_p, inv_st_p | in (-3, 0), out (3, 0), VCC (-1, -3), GND (-1, 3) | (-1.8, -1.2) – (1.85, 1.2) |
| `gate` | tri_buf, tri_inv | in (-3, 0), oe (0, -2), out (3, 0) | (-1.8, -1.2) – (1.85, 1.2) |
| `gate` | tri_buf_p, tri_inv_p | in (-3, 0), oe (0, -2), out (3, 0), VCC (-1, -3), GND (-1, 3) | (-1.8, -1.2) – (1.85, 1.2) |
| `tp` | pad, loop | tp (0, 0) | (-0.5, -1.3) – (0.5, -0.2) |
| `mhole` | pad | mh (0, 0) | (-0.7, -1.7) – (0.7, -0.2) |
| `mhole` | np | anchor (0, 0) | (-0.7, -0.7) – (0.7, 0.7) |
| `fiducial` | global, local | anchor (0, 0) | (-0.65, -0.65) – (0.65, 0.65) |
| `antenna` | mono | feed (0, 2) | (-0.9, -1.6) – (0.9, 0.2) |
| `antenna` | dipole | feed+ (-1, 2), feed− (1, 2) | (-1.8, -0.3) – (1.8, 0.3) |
| `antenna` | chip, pcb | feed (0, 2), gnd (2, 2) | (-0.4, -1.6) – (2.3, 0.3) |
| `tline` | ideal, microstrip, stripline, cpwg, wire, pair, coax, twisted | A+ (-3, -1), A− (-3, 1), B+ (3, -1), B− (3, 1) | (-2.6, -1.3) – (2.6, 1.3) |
| `tline_diff` | microstrip, stripline, twisted, wires, ideal | A1 (-3, -1), A2 (-3, 1), B1 (3, -1), B2 (3, 1), refA (-2, 2), refB (2, 2) | (-2.6, -1.3) – (2.6, 1.8) |

## Generic IC boxes

Types drawn as a labelled box (timer555, reg, pwmgen, ctrl, pwmctl, gatedrv, ledctl, chgctl, hbridge, supervisor, adc, dac, sh, vco, pfd, divider, pid, filter, fsm, lut, deadtime, softstart, uvlo, ocp, dff, counter4) are laid out by one formula from a pin table (`name:side`, side = l / r / t / b, in DEVICES.md pin order):

1. Group the pins by side, keeping table order within each side. Left and right pins run top to bottom, top and bottom pins run left to right.
2. Pitch is 2. A side with n pins puts pin k (0-based) at offset `2k − (n − 1)` along that side (so n odd has a pin at 0; n = 2 gives −1, +1).
3. Width W (grid, even, ≥ 4, or the type's minimum: reg uses 6). With Ll, Lr = the longest pin name (characters) on the left / right side, cl, cr = the same but only when that side has an odd pin count (else 0), Lt = title length, and px widths `ℓ = 6.5·chars` for names, `τ = 8·Lt` for the title:
   - title shares the centre row when cl or cr > 0 and the box has top pins or only one row; it gets its own top row when cl or cr > 0, there are no top pins and rows > 1; otherwise it sits at the centre alone.
   - need = max(6 + ℓ(Ll) + 10 + ℓ(Lr) + 6, shared ? 6 + ℓ(cl) + 10 + τ + 10 + ℓ(cr) + 6 : τ + 12)
   - W = max(minW, 2·ceil(need / 40), top/bottom present ? 2·(max(nt, nb) − 1) + 2 : 0, top/bottom present ? 2·ceil(max(nt, nb)·(ℓ(longest top/bottom name) + 6) / 40) : 0)
4. Left pins at x = −(W/2 + 1), right pins at x = W/2 + 1 (one unit of lead outside the box edge x = ±W/2).
5. Box half height in px: hy = rows·20 with rows = max(nl, nr, 1), plus 12 if there are top pins, plus 12 if bottom pins, plus 16 when the title has its own top row; if no side has a centre pin and rows is even and > 1, hy = max(hy, (rows − 1)·20 + 22); then round hy up to an even number. Top pins at y = −(ceil(hy / 20) + 1), bottom pins at y = ceil(hy / 20) + 1.
6. Body extent = the box, x ∈ [−W/2, W/2], y ∈ [−hy/20, hy/20].

### Worked example: timer555

Pin table: `GND:b TRIG:l OUT:r RESET:t CTRL:b THR:l DIS:l VCC:t`, title "555".

Result: box x ∈ [-3, 3], y ∈ [-4.2, 4.2]; pins:

| # | pin | side | offset |
|---|---|---|---|
| 1 | GND | b | (-1, 6) |
| 2 | TRIG | l | (-4, -2) |
| 3 | OUT | r | (4, 0) |
| 4 | RESET | t | (-1, -6) |
| 5 | CTRL | b | (1, 6) |
| 6 | THR | l | (-4, 0) |
| 7 | DIS | l | (-4, 2) |
| 8 | VCC | t | (1, -6) |

### Worked example: ctrl with inputs = 2, outputs = 2

Pin table: `ain0:l ain1:l out0:r out1:r gnd:b`, title "CTRL".

Result: box x ∈ [-2, 2], y ∈ [-2.6, 2.6]; pins:

| # | pin | side | offset |
|---|---|---|---|
| 1 | ain0 | l | (-3, -1) |
| 2 | ain1 | l | (-3, 1) |
| 3 | out0 | r | (3, -1) |
| 4 | out1 | r | (3, 1) |
| 5 | gnd | b | (0, 4) |

### All IC types (default parameters)

| type | variant | pin table | pins (offsets) | box |
|---|---|---|---|---|
| `timer555` | – | `GND:b TRIG:l OUT:r RESET:t CTRL:b THR:l DIS:l VCC:t` | GND (-1, 6), TRIG (-4, -2), OUT (4, 0), RESET (-1, -6), CTRL (1, 6), THR (-4, 0), DIS (-4, 2), VCC (1, -6) | x ±3, y ±4.2 |
| `reg` | ldo | `IN:l OUT:r GND:b` | IN (-4, 0), OUT (4, 0), GND (0, 3) | x ±3, y ±1.6 |
| `reg` | buck | `IN:l OUT:r GND:b` | IN (-4, 0), OUT (4, 0), GND (0, 3) | x ±3, y ±1.6 |
| `reg` | boost | `IN:l OUT:r GND:b` | IN (-4, 0), OUT (4, 0), GND (0, 3) | x ±3, y ±1.6 |
| `reg` | buckboost | `IN:l OUT:r GND:b` | IN (-5, 0), OUT (5, 0), GND (0, 3) | x ±4, y ±1.6 |
| `reg` | chargepump | `IN:l OUT:r GND:b` | IN (-4, 0), OUT (4, 0), GND (0, 3) | x ±3, y ±1.6 |
| `reg` | iso | `IN:l OUT:r GND1:l GND2:r` | IN (-4, -1), OUT (4, -1), GND1 (-4, 1), GND2 (4, 1) | x ±3, y ±2.1 |
| `reg` | ref | `IN:l OUT:r GND:b` | IN (-4, 0), OUT (4, 0), GND (0, 3) | x ±3, y ±1.6 |
| | | *title = variant (LDO, BUCK, BOOST, BUCK-BOOST, Q-PUMP, ISO, REF); BUCK-BOOST widens the box to 8, iso has IN, GND1 on the left and OUT, GND2 on the right (a 3-pin iso in a file keeps IN OUT GND)* | | |
| `pwmgen` | – | `ctrl:l out:r gnd:b` | ctrl (-4, 0), out (4, 0), gnd (0, 3) | x ±3, y ±1.6 |
| `ctrl` | – | `ain0:l ain1:l out0:r out1:r gnd:b` | ain0 (-3, -1), ain1 (-3, 1), out0 (3, -1), out1 (3, 1), gnd (0, 4) | x ±2, y ±2.6 |
| | | *N = p.inputs, M = p.outputs* | | |
| `pwmctl` | vmode | `VIN:l GND:b FB:l COMP:l CS:r GATE:r SS:l EN:l RT:l` | VIN (-3, -5), GND (0, 8), FB (-3, -3), COMP (-3, -1), CS (3, -1), GATE (3, 1), SS (-3, 1), EN (-3, 3), RT (-3, 5) | x ±2, y ±6.6 |
| `pwmctl` | cmode | `VIN:l GND:b FB:l COMP:l CS:r GATE:r SS:l EN:l RT:l` | VIN (-3, -5), GND (0, 8), FB (-3, -3), COMP (-3, -1), CS (3, -1), GATE (3, 1), SS (-3, 1), EN (-3, 3), RT (-3, 5) | x ±2, y ±6.6 |
| `pwmctl` | hyst | `VIN:l GND:b FB:l COMP:l CS:r GATE:r SS:l EN:l RT:l` | VIN (-3, -5), GND (0, 8), FB (-3, -3), COMP (-3, -1), CS (3, -1), GATE (3, 1), SS (-3, 1), EN (-3, 3), RT (-3, 5) | x ±2, y ±6.6 |
| `pwmctl` | cot | `VIN:l GND:b FB:l COMP:l CS:r GATE:r SS:l EN:l RT:l` | VIN (-3, -5), GND (0, 8), FB (-3, -3), COMP (-3, -1), CS (3, -1), GATE (3, 1), SS (-3, 1), EN (-3, 3), RT (-3, 5) | x ±2, y ±6.6 |
| `pwmctl` | pfc_tm | `VIN:l GND:b FB:l COMP:l CS:r GATE:r SS:l EN:l RT:l` | VIN (-3, -5), GND (0, 8), FB (-3, -3), COMP (-3, -1), CS (3, -1), GATE (3, 1), SS (-3, 1), EN (-3, 3), RT (-3, 5) | x ±2, y ±6.6 |
| `pwmctl` | llc | `VIN:l GND:b FB:l COMP:l CS:r GATE:r SS:l EN:l RT:l` | VIN (-3, -5), GND (0, 8), FB (-3, -3), COMP (-3, -1), CS (3, -1), GATE (3, 1), SS (-3, 1), EN (-3, 3), RT (-3, 5) | x ±2, y ±6.6 |
| `pwmctl` | qr | `VIN:l GND:b FB:l COMP:l CS:r GATE:r SS:l EN:l RT:l` | VIN (-3, -5), GND (0, 8), FB (-3, -3), COMP (-3, -1), CS (3, -1), GATE (3, 1), SS (-3, 1), EN (-3, 3), RT (-3, 5) | x ±2, y ±6.6 |
| | | *p.sync = 1 appends SW, BOOT, HO, LO on the right* | | |
| `gatedrv` | low | `IN:l VDD:t GND:b OUT:r` | IN (-4, 0), VDD (0, -4), GND (0, 4), OUT (4, 0) | x ±3, y ±2.2 |
| `gatedrv` | high_boot | `IN:l VDD:t GND:b HO:r HS:r VB:t` | IN (-3, 0), VDD (-1, -5), GND (0, 5), HO (3, -1), HS (3, 1), VB (1, -5) | x ±2, y ±3.2 |
| `gatedrv` | half_bridge | `HIN:l LIN:l VDD:t GND:b HO:r HS:r LO:r VB:t` | HIN (-3, -1), LIN (-3, 1), VDD (-1, -6), GND (0, 6), HO (3, -2), HS (3, 0), LO (3, 2), VB (1, -6) | x ±2, y ±4.2 |
| `gatedrv` | isolated | `IN:l VDD1:t GND1:b OUT:r GND2:b VDD2:t` | IN (-5, 0), VDD1 (-1, -4), GND1 (-1, 4), OUT (5, 0), GND2 (1, 4), VDD2 (1, -4) | x ±4, y ±2.2 |
| | | *pins depend on the variant: low, high_boot, half_bridge, isolated (two grounds, a 4-pin isolated in a file keeps the low layout)* | | |
| `ledctl` | buck_cc | `VIN:l GND:b CS:r GATE:r DIM:l` | VIN (-3, -1), GND (0, 4), CS (3, -1), GATE (3, 1), DIM (-3, 1) | x ±2, y ±2.6 |
| `chgctl` | cccv | `VIN:l BAT:r GND:b CS:r GATE:r` | VIN (-3, 0), BAT (3, -2), GND (0, 6), CS (3, 0), GATE (3, 2) | x ±2, y ±4.4 |
| `hbridge` | pwm_dir | `VM:t GND:b IN1:l IN2:l OUT1:r OUT2:r` | VM (0, -5), GND (0, 5), IN1 (-3, -1), IN2 (-3, 1), OUT1 (3, -1), OUT2 (3, 1) | x ±2, y ±3.2 |
| `supervisor` | uvlo | `VIN:l GND:b OUT:r` | VIN (-4, 0), GND (0, 3), OUT (4, 0) | x ±3, y ±1.6 |
| `adc` | – | `ain:l clk:l d0:r d1:r d2:r d3:r d4:r d5:r d6:r d7:r gnd:b` | ain (-3, -1), clk (-3, 1), d0 (3, -7), d1 (3, -5), d2 (3, -3), d3 (3, -1), d4 (3, 1), d5 (3, 3), d6 (3, 5), d7 (3, 7), gnd (0, 10) | x ±2, y ±8.6 |
| | | *n = p.bits data pins d0..d(n-1)* | | |
| `dac` | – | `d0:l d1:l d2:l d3:l d4:l d5:l d6:l d7:l out:r gnd:b` | d0 (-3, -7), d1 (-3, -5), d2 (-3, -3), d3 (-3, -1), d4 (-3, 1), d5 (-3, 3), d6 (-3, 5), d7 (-3, 7), out (3, 0), gnd (0, 11) | x ±2, y ±9.4 |
| | | *n = p.bits data pins d0..d(n-1)* | | |
| `sh` | – | `in:l ctrl:l out:r gnd:b` | in (-3, -1), ctrl (-3, 1), out (3, 0), gnd (0, 5) | x ±2, y ±3.4 |
| `vco` | – | `ctrl:l out:r gnd:b` | ctrl (-4, 0), out (4, 0), gnd (0, 3) | x ±3, y ±1.6 |
| `pfd` | – | `ref:l fb:l up:r dn:r gnd:b` | ref (-3, -1), fb (-3, 1), up (3, -1), dn (3, 1), gnd (0, 4) | x ±2, y ±2.6 |
| `divider` | – | `in:l out:r gnd:b` | in (-4, 0), out (4, 0), gnd (0, 3) | x ±3, y ±1.6 |
| `pid` | – | `in:l sp:l out:r gnd:b` | in (-3, -1), sp (-3, 1), out (3, 0), gnd (0, 5) | x ±2, y ±3.4 |
| `filter` | – | `in:l out:r gnd:b` | in (-4, 0), out (4, 0), gnd (0, 3) | x ±3, y ±1.6 |
| `fsm` | – | `in0:l in1:l out0:r out1:r gnd:b` | in0 (-3, -1), in1 (-3, 1), out0 (3, -1), out1 (3, 1), gnd (0, 4) | x ±2, y ±2.6 |
| | | *N = p.inputs, M = p.outputs* | | |
| `lut` | – | `in:l out:r gnd:b` | in (-4, 0), out (4, 0), gnd (0, 3) | x ±3, y ±1.6 |
| `deadtime` | – | `in:l outA:r outB:r gnd:b` | in (-3, 0), outA (3, -1), outB (3, 1), gnd (0, 5) | x ±2, y ±3.4 |
| `softstart` | – | `en:l out:r gnd:b` | en (-4, 0), out (4, 0), gnd (0, 3) | x ±3, y ±1.6 |
| `uvlo` | – | `in:l out:r gnd:b` | in (-4, 0), out (4, 0), gnd (0, 3) | x ±3, y ±1.6 |
| `ocp` | – | `cs:l out:r gnd:b` | cs (-4, 0), out (4, 0), gnd (0, 3) | x ±3, y ±1.6 |
| `dff` | – | `D:l CLK:l Q:r QN:r` | D (-3, -1), CLK (-3, 1), Q (3, -1), QN (3, 1) | x ±2, y ±2.1 |
| `counter4` | – | `CLK:l Q0:r Q1:r Q2:r Q3:r` | CLK (-3, 0), Q0 (3, -3), Q1 (3, -1), Q2 (3, 1), Q3 (3, 3) | x ±2, y ±4.8 |
| `subckt` | – | `1:l 2:l 3:r 4:r` | 1 (-3, -1), 2 (-3, 1), 3 (3, -1), 4 (3, 1) | x ±2, y ±2.1 |
| | | *pins from p.pinout ("name:side ..."), title = p.title or p.model; p.res "1-8 2-7" draws the resistors of a passive network (rows aligned)* | | |
| `encoder` | 3pin | `A:l C:l B:l` | A (-3, -2), C (-3, 0), B (-3, 2) | x ±2, y ±3.8 |
| `encoder` | 5pin | `A:l C:l B:l S1:r S2:r` | A (-3, -2), C (-3, 0), B (-3, 2), S1 (3, -1), S2 (3, 1) | x ±2, y ±3.8 |
| | | *variant 5pin adds the push switch S1, S2* | | |
| `amux` | 1x8 | `Y0:l Y1:l Y2:l Y3:l Y4:l Y5:l Y6:l Y7:l Z:r S0:r S1:r S2:r EN:r VDD:t VSS:b VEE:b` | Y0 (-4, -7), Y1 (-4, -5), Y2 (-4, -3), Y3 (-4, -1), Y4 (-4, 1), Y5 (-4, 3), Y6 (-4, 5), Y7 (-4, 7), Z (4, -4), S0 (4, -2), S1 (4, 0), S2 (4, 2), EN (4, 4), VDD (0, -11), VSS (-1, 11), VEE (1, 11) | x ±3, y ±9.2 |
| `amux` | 1x4 | `Y0:l Y1:l Y2:l Y3:l Z:r S0:r S1:r EN:r VDD:t VSS:b` | Y0 (-3, -3), Y1 (-3, -1), Y2 (-3, 1), Y3 (-3, 3), Z (3, -3), S0 (3, -1), S1 (3, 1), EN (3, 3), VDD (0, -7), VSS (0, 7) | x ±2, y ±5.2 |
| `amux` | 1x16 | `Y0:l Y1:l Y2:l Y3:l Y4:l Y5:l Y6:l Y7:l Y8:l Y9:l Y10:l Y11:l Y12:l Y13:l Y14:l Y15:l Z:r S0:r S1:r S2:r S3:r EN:r VDD:t VSS:b` | Y0 (-3, -15), Y1 (-3, -13), Y2 (-3, -11), Y3 (-3, -9), Y4 (-3, -7), Y5 (-3, -5), Y6 (-3, -3), Y7 (-3, -1), Y8 (-3, 1), Y9 (-3, 3), Y10 (-3, 5), Y11 (-3, 7), Y12 (-3, 9), Y13 (-3, 11), Y14 (-3, 13), Y15 (-3, 15), Z (3, -5), S0 (3, -3), S1 (3, -1), S2 (3, 1), S3 (3, 3), EN (3, 5), VDD (0, -19), VSS (0, 19) | x ±2, y ±17.2 |
| `amux` | 2x4 | `X0:l X1:l X2:l X3:l Y0:l Y1:l Y2:l Y3:l X:r Y:r S0:r S1:r EN:r VDD:t VSS:b VEE:b` | X0 (-4, -7), X1 (-4, -5), X2 (-4, -3), X3 (-4, -1), Y0 (-4, 1), Y1 (-4, 3), Y2 (-4, 5), Y3 (-4, 7), X (4, -4), Y (4, -2), S0 (4, 0), S1 (4, 2), EN (4, 4), VDD (0, -11), VSS (-1, 11), VEE (1, 11) | x ±3, y ±9.2 |
| `amux` | 3x2 | `X0:l X1:l Y0:l Y1:l Z0:l Z1:l X:r Y:r Z:r S0:r S1:r S2:r EN:r VDD:t VSS:b VEE:b` | X0 (-4, -5), X1 (-4, -3), Y0 (-4, -1), Y1 (-4, 1), Z0 (-4, 3), Z1 (-4, 5), X (4, -6), Y (4, -4), Z (4, -2), S0 (4, 0), S1 (4, 2), S2 (4, 4), EN (4, 6), VDD (0, -10), VSS (-1, 10), VEE (1, 10) | x ±3, y ±8.2 |
| `amux` | spst_quad | `Y0:l Z0:r C0:b Y1:l Z1:r C1:b Y2:l Z2:r C2:b Y3:l Z3:r C3:b VDD:t VSS:b` | Y0 (-6, -3), Z0 (6, -3), C0 (-4, 7), Y1 (-6, -1), Z1 (6, -1), C1 (-2, 7), Y2 (-6, 1), Z2 (6, 1), C2 (0, 7), Y3 (-6, 3), Z3 (6, 3), C3 (2, 7), VDD (0, -7), VSS (4, 7) | x ±5, y ±5.2 |
| `amux` | spst | `NO:l COM:r IN:b VDD:t GND:b` | NO (-4, 0), COM (4, 0), IN (-1, 4), VDD (0, -4), GND (1, 4) | x ±3, y ±2.2 |
| `amux` | spdt | `NO:l NC:l COM:r IN:b VDD:t GND:b` | NO (-4, -1), NC (-4, 1), COM (4, 0), IN (-1, 5), VDD (0, -5), GND (1, 5) | x ±3, y ±3.2 |
| `amux` | dual_spdt | `NO1:l NC1:l COM1:r IN1:b NO2:l NC2:l COM2:r IN2:b VDD:t GND:b` | NO1 (-4, -3), NC1 (-4, -1), COM1 (4, -1), IN1 (-2, 7), NO2 (-4, 1), NC2 (-4, 3), COM2 (4, 1), IN2 (0, 7), VDD (0, -7), GND (2, 7) | x ±3, y ±5.2 |
| | | *pins per variant: 1x4, 1x8 (4051), 1x16 (4067), 2x4 (4052), 3x2 (4053), spst_quad (4066), spst, spdt, dual_spdt* | | |
| `xo` | xo | `EN:l GND:b OUT:r VDD:t` | EN (-4, 0), GND (0, 4), OUT (4, 0), VDD (0, -4) | x ±3, y ±2.2 |
| `xo` | tcxo | `EN:l GND:b OUT:r VDD:t` | EN (-4, 0), GND (0, 4), OUT (4, 0), VDD (0, -4) | x ±3, y ±2.2 |
| `xo` | vcxo | `VC:l GND:b OUT:r VDD:t` | VC (-4, 0), GND (0, 4), OUT (4, 0), VDD (0, -4) | x ±3, y ±2.2 |
| `xo` | mems | `EN:l GND:b OUT:r VDD:t` | EN (-4, 0), GND (0, 4), OUT (4, 0), VDD (0, -4) | x ±3, y ±2.2 |
| `stepper` | bipolar | `a+:l a−:l b+:l b−:l` | a+ (-3, -3), a− (-3, -1), b+ (-3, 1), b− (-3, 3) | x ±2, y ±4.1 |
| `stepper` | unipolar6 | `a1:l acom:l a2:l b1:l bcom:l b2:l` | a1 (-3, -5), acom (-3, -3), a2 (-3, -1), b1 (-3, 1), bcom (-3, 3), b2 (-3, 5) | x ±2, y ±6.1 |
| `stepper` | unipolar5 | `com:l a1:l b1:l a2:l b2:l` | com (-3, -4), a1 (-3, -2), b1 (-3, 0), a2 (-3, 2), b2 (-3, 4) | x ±2, y ±5.8 |
| `servo` | analog | `sig:l vcc:t gnd:b` | sig (-4, 0), vcc (0, -4), gnd (0, 4) | x ±3, y ±2.2 |
| `bldc` | sensorless | `u:l v:l w:l` | u (-3, -2), v (-3, 0), w (-3, 2) | x ±2, y ±3.8 |
| `bldc` | hall | `u:l v:l w:l ha:r hb:r hc:r hvcc:t hgnd:b` | u (-4, -2), v (-4, 0), w (-4, 2), ha (4, -2), hb (4, 0), hc (4, 2), hvcc (0, -6), hgnd (0, 6) | x ±3, y ±4.2 |
| `esd` | 2ch | `io1:l io2:l gnd:b` | io1 (-3, -1), io2 (-3, 1), gnd (0, 4) | x ±2, y ±2.6 |
| `esd` | 1ch | `io:l gnd:b` | io (-3, 0), gnd (0, 3) | x ±2, y ±1.6 |
| `esd` | 4ch | `io1:l io2:l io3:l io4:l gnd:b` | io1 (-3, -3), io2 (-3, -1), io3 (-3, 1), io4 (-3, 3), gnd (0, 6) | x ±2, y ±4.6 |
| `esd` | 2ch_vbus | `io1:l io2:l vbus:t gnd:b` | io1 (-3, -1), io2 (-3, 1), vbus (0, -5), gnd (0, 5) | x ±2, y ±3.2 |
| `esd` | 4ch_vbus | `io1:l io2:l io3:l io4:l vbus:t gnd:b` | io1 (-3, -3), io2 (-3, -1), io3 (-3, 1), io4 (-3, 3), vbus (0, -7), gnd (0, 7) | x ±2, y ±5.2 |
| `esd` | usblc6 | `io1a:l gnd:b io2a:l io2b:r vbus:t io1b:r` | io1a (-3, -1), gnd (0, 5), io2a (-3, 1), io2b (3, -1), vbus (0, -5), io1b (3, 1) | x ±2, y ±3.2 |
| `darr` | uln2003 | `in1:l in2:l in3:l in4:l in5:l in6:l in7:l gnd:b com:t out7:r out6:r out5:r out4:r out3:r out2:r out1:r` | in1 (-5, -6), in2 (-5, -4), in3 (-5, -2), in4 (-5, 0), in5 (-5, 2), in6 (-5, 4), in7 (-5, 6), gnd (0, 10), com (0, -10), out7 (5, -6), out6 (5, -4), out5 (5, -2), out4 (5, 0), out3 (5, 2), out2 (5, 4), out1 (5, 6) | x ±4, y ±8.2 |
| `darr` | uln2803 | `in1:l in2:l in3:l in4:l in5:l in6:l in7:l in8:l gnd:b com:t out8:r out7:r out6:r out5:r out4:r out3:r out2:r out1:r` | in1 (-3, -7), in2 (-3, -5), in3 (-3, -3), in4 (-3, -1), in5 (-3, 1), in6 (-3, 3), in7 (-3, 5), in8 (-3, 7), gnd (0, 11), com (0, -11), out8 (3, -7), out7 (3, -5), out6 (3, -3), out5 (3, -1), out4 (3, 1), out3 (3, 3), out2 (3, 5), out1 (3, 7) | x ±2, y ±9.2 |
| `loadsw` | loadsw | `VIN:l VOUT:r ON:l GND:b` | VIN (-3, -1), VOUT (3, 0), ON (-3, 1), GND (0, 5) | x ±2, y ±3.4 |
| `loadsw` | efuse | `VIN:l VOUT:r EN:l ILIM:r GND:b` | VIN (-3, -1), VOUT (3, -1), EN (-3, 1), ILIM (3, 1), GND (0, 4) | x ±2, y ±2.6 |
| `loadsw` | ideal_diode | `IN:l OUT:r CE:l GND:b` | IN (-3, -1), OUT (3, 0), CE (-3, 1), GND (0, 5) | x ±2, y ±3.4 |
| `loadsw` | hiside | `IN:l OUT:r ON:l GND:b` | IN (-3, -1), OUT (3, 0), ON (-3, 1), GND (0, 5) | x ±2, y ±3.4 |
| `hbridge2` | in_in | `AIN1:l AIN2:l BIN1:l BIN2:l AOUT1:r AOUT2:r BOUT1:r BOUT2:r VM:t GND:b nSLEEP:l` | AIN1 (-4, -4), AIN2 (-4, -2), BIN1 (-4, 0), BIN2 (-4, 2), AOUT1 (4, -3), AOUT2 (4, -1), BOUT1 (4, 1), BOUT2 (4, 3), VM (0, -8), GND (0, 8), nSLEEP (-4, 4) | x ±3, y ±6.2 |
| `hbridge2` | pwm_dir | `AIN1:l AIN2:l PWMA:l BIN1:l BIN2:l PWMB:l STBY:l AO1:r AO2:r BO1:r BO2:r VM:t VCC:t GND:b` | AIN1 (-4, -6), AIN2 (-4, -4), PWMA (-4, -2), BIN1 (-4, 0), BIN2 (-4, 2), PWMB (-4, 4), STBY (-4, 6), AO1 (4, -3), AO2 (4, -1), BO1 (4, 1), BO2 (4, 3), VM (-1, -10), VCC (1, -10), GND (0, 10) | x ±3, y ±8.2 |
| `stepdrv` | a4988 | `EN:l MS1:l MS2:l MS3:l RST:l SLP:l STEP:l DIR:l VMOT:t GND:b 1A:r 1B:r 2A:r 2B:r VDD:t VREF:r` | EN (-4, -7), MS1 (-4, -5), MS2 (-4, -3), MS3 (-4, -1), RST (-4, 1), SLP (-4, 3), STEP (-4, 5), DIR (-4, 7), VMOT (-1, -11), GND (0, 11), 1A (4, -4), 1B (4, -2), 2A (4, 0), 2B (4, 2), VDD (1, -11), VREF (4, 4) | x ±3, y ±9.2 |
| `stepdrv` | drv8825 | `EN:l MS1:l MS2:l MS3:l RST:l SLP:l STEP:l DIR:l VMOT:t GND:b 1A:r 1B:r 2A:r 2B:r VDD:t VREF:r` | EN (-4, -7), MS1 (-4, -5), MS2 (-4, -3), MS3 (-4, -1), RST (-4, 1), SLP (-4, 3), STEP (-4, 5), DIR (-4, 7), VMOT (-1, -11), GND (0, 11), 1A (4, -4), 1B (4, -2), 2A (4, 0), 2B (4, 2), VDD (1, -11), VREF (4, 4) | x ±3, y ±9.2 |
| `inamp` | rg | `in+:l in−:l rg1:l rg2:l ref:b out:r v+:t v−:b` | in+ (-3, -3), in− (-3, -1), rg1 (-3, 1), rg2 (-3, 3), ref (-1, 7), out (3, 0), v+ (0, -7), v− (1, 7) | x ±2, y ±5.2 |
| `inamp` | fixed | `in+:l in−:l ref:b out:r v+:t v−:b` | in+ (-3, -1), in− (-3, 1), ref (-1, 5), out (3, 0), v+ (0, -5), v− (1, 5) | x ±2, y ±3.2 |
| `inamp` | diff | `in+:l in−:l ref:b out:r v+:t v−:b` | in+ (-4, -1), in− (-4, 1), ref (-1, 5), out (4, 0), v+ (0, -5), v− (1, 5) | x ±3, y ±3.2 |
| `csa` | uni | `IN+:l IN−:l OUT:r VS:t GND:b` | IN+ (-3, -1), IN− (-3, 1), OUT (3, 0), VS (0, -5), GND (0, 5) | x ±2, y ±3.2 |
| `csa` | bidir | `IN+:l IN−:l OUT:r VS:t GND:b REF:r` | IN+ (-3, -1), IN− (-3, 1), OUT (3, -1), VS (0, -5), GND (0, 5), REF (3, 1) | x ±2, y ±3.2 |
| `csa` | hs | `IN+:l IN−:l OUT:r VS:t GND:b REF1:r REF2:r` | IN+ (-4, -1), IN− (-4, 1), OUT (4, -2), VS (0, -6), GND (0, 6), REF1 (4, 0), REF2 (4, 2) | x ±3, y ±4.2 |
| `isense_hall` | – | `ip+:l ip−:l vcc:t gnd:b out:r filt:r` | ip+ (-3, -1), ip− (-3, 1), vcc (0, -5), gnd (0, 5), out (3, -1), filt (3, 1) | x ±2, y ±3.2 |
| `mult` | – | `x1:l x2:l y1:l y2:l z:r w:r v+:t v−:b` | x1 (-3, -3), x2 (-3, -1), y1 (-3, 1), y2 (-3, 3), z (3, -1), w (3, 1), v+ (0, -7), v− (0, 7) | x ±2, y ±5.2 |
| `ota` | – | `in+:l in−:l iabc:b out:r v+:t v−:b` | in+ (-3, -1), in− (-3, 1), iabc (-1, 5), out (3, 0), v+ (0, -5), v− (1, 5) | x ±2, y ±3.2 |
| `audioamp` | btl | `IN+:l IN−:l OUT+:r OUT−:r VDD:t GND:b SD:l` | IN+ (-3, -2), IN− (-3, 0), OUT+ (3, -1), OUT− (3, 1), VDD (0, -6), GND (0, 6), SD (-3, 2) | x ±2, y ±4.2 |
| `audioamp` | se | `IN:l OUT:r VDD:t GND:b SD:l` | IN (-3, -1), OUT (3, 0), VDD (0, -5), GND (0, 5), SD (-3, 1) | x ±2, y ±3.2 |
| `audioamp` | lm386 | `GAIN1:t IN−:l IN+:l GND:b OUT:r VS:t BYP:b GAIN8:t` | GAIN1 (-2, -5), IN− (-4, -1), IN+ (-4, 1), GND (-1, 5), OUT (4, 0), VS (0, -5), BYP (1, 5), GAIN8 (2, -5) | x ±3, y ±3.2 |
| `ldo` | fixed3 | `IN:l GND:b OUT:r` | IN (-4, 0), GND (0, 3), OUT (4, 0) | x ±3, y ±1.6 |
| `ldo` | adj3 | `ADJ:b OUT:r IN:l` | ADJ (0, 3), OUT (5, 0), IN (-5, 0) | x ±4, y ±1.6 |
| `ldo` | en5 | `IN:l GND:b EN:l NC:b OUT:r` | IN (-3, -1), GND (-1, 5), EN (-3, 1), NC (1, 5), OUT (3, 0) | x ±2, y ±3.4 |
| `ldo` | en_pg | `IN:l OUT:r EN:l PG:r GND:b` | IN (-3, -1), OUT (3, -1), EN (-3, 1), PG (3, 1), GND (0, 4) | x ±2, y ±2.6 |
| `ldo` | neg3 | `GND:t IN:l OUT:r` | GND (0, -3), IN (-5, 0), OUT (5, 0) | x ±4, y ±1.6 |
| `ldo` | ams1117 | `GND:b OUT:r IN:l` | GND (0, 3), OUT (5, 0), IN (-5, 0) | x ±4, y ±1.6 |
| `buckic` | async | `VIN:l SW:r GND:b FB:r EN:l BST:t` | VIN (-3, -1), SW (3, -1), GND (0, 5), FB (3, 1), EN (-3, 1), BST (0, -5) | x ±2, y ±3.2 |
| `buckic` | sync | `VIN:l SW:r GND:b FB:r EN:l BST:t PG:l` | VIN (-4, -2), SW (4, -1), GND (0, 6), FB (4, 1), EN (-4, 0), BST (0, -6), PG (-4, 2) | x ±3, y ±4.2 |
| `boostic` | async | `SW:r GND:b FB:r EN:l VIN:l` | SW (3, -1), GND (0, 4), FB (3, 1), EN (-3, -1), VIN (-3, 1) | x ±2, y ±2.6 |
| `boostic` | sync | `SW:t GND:b FB:r EN:l VIN:l VOUT:r` | SW (0, -5), GND (0, 5), FB (3, -1), EN (-3, -1), VIN (-3, 1), VOUT (3, 1) | x ±2, y ±3.2 |
| `charger` | tp4056 | `TEMP:l PROG:l GND:b VCC:t BAT:r STDBY:r CHRG:r CE:l` | TEMP (-5, -2), PROG (-5, 0), GND (0, 6), VCC (0, -6), BAT (5, -2), STDBY (5, 0), CHRG (5, 2), CE (-5, 2) | x ±4, y ±4.2 |
| `charger` | mcp73831 | `STAT:r VSS:b VBAT:r VDD:t PROG:l` | STAT (5, -1), VSS (0, 5), VBAT (5, 1), VDD (0, -5), PROG (-5, 0) | x ±4, y ±3.2 |
| `batprot` | – | `OD:r CS:l OC:r TD:l VCC:t GND:b` | OD (3, -1), CS (-3, -1), OC (3, 1), TD (-3, 1), VCC (0, -5), GND (0, 5) | x ±2, y ±3.2 |
| `psu_module` | dcdc | `VIN:l GND:b VOUT:r EN:l` | VIN (-3, -1), GND (0, 5), VOUT (3, 0), EN (-3, 1) | x ±2, y ±3.4 |
| `psu_module` | dcdc_iso | `VIN+:l VIN−:l VOUT+:r VOUT−:r` | VIN+ (-4, -1), VIN− (-4, 1), VOUT+ (4, -1), VOUT− (4, 1) | x ±3, y ±2.1 |
| `psu_module` | acdc | `L:l N:l V+:r V−:r` | L (-3, -1), N (-3, 1), V+ (3, -1), V− (3, 1) | x ±2, y ±2.1 |
| `offline` | buck | `D:t S:b FB:l BP:l` | D (0, -5), S (0, 5), FB (-3, -1), BP (-3, 1) | x ±2, y ±3.2 |
| `seg7` | cc | `a:l b:l c:l d:l e:l f:l g:l dp:l com:r` | a (-3, -7), b (-3, -5), c (-3, -3), d (-3, -1), e (-3, 1), f (-3, 3), g (-3, 5), dp (-3, 7), com (3, 0) | x ±2, y ±8.8 |
| `seg7x4` | cc | `a:l b:l c:l d:l e:l f:l g:l dp:l d1:r d2:r d3:r d4:r` | a (-3, -7), b (-3, -5), c (-3, -3), d (-3, -1), e (-3, 1), f (-3, 3), g (-3, 5), dp (-3, 7), d1 (3, -3), d2 (3, -1), d3 (3, 1), d4 (3, 3) | x ±2, y ±8.1 |
| `ledmatrix` | row_anode | `r1:l r2:l r3:l r4:l r5:l r6:l r7:l r8:l c1:b c2:b c3:b c4:b c5:b c6:b c7:b c8:b` | r1 (-9, -7), r2 (-9, -5), r3 (-9, -3), r4 (-9, -1), r5 (-9, 1), r6 (-9, 3), r7 (-9, 5), r8 (-9, 7), c1 (-7, 10), c2 (-5, 10), c3 (-3, 10), c4 (-1, 10), c5 (1, 10), c6 (3, 10), c7 (5, 10), c8 (7, 10) | x ±8, y ±8.6 |
| `ws2812` | ws2812b | `VDD:t DOUT:r GND:b DIN:l` | VDD (0, -4), DOUT (5, 0), GND (0, 4), DIN (-5, 0) | x ±4, y ±2.2 |
| `irrx` | – | `OUT:r GND:b VS:t` | OUT (4, 0), GND (0, 4), VS (0, -4) | x ±3, y ±2.2 |
| `display` | hd44780 | `VSS:b VDD:t V0:l RS:l RW:l E:l D0:l D1:l D2:l D3:l D4:l D5:l D6:l D7:l A:r K:r` | VSS (0, 15), VDD (0, -15), V0 (-3, -11), RS (-3, -9), RW (-3, -7), E (-3, -5), D0 (-3, -3), D1 (-3, -1), D2 (-3, 1), D3 (-3, 3), D4 (-3, 5), D5 (-3, 7), D6 (-3, 9), D7 (-3, 11), A (3, -1), K (3, 1) | x ±2, y ±13.2 |
| `display` | oled_i2c | `GND:b VCC:t SCL:l SDA:l` | GND (0, 5), VCC (0, -5), SCL (-3, -1), SDA (-3, 1) | x ±2, y ±3.2 |
| `display` | oled_spi | `GND:b VCC:t D0:l D1:l RES:l DC:l CS:l` | GND (0, 8), VCC (0, -8), D0 (-4, -4), D1 (-4, -2), RES (-4, 0), DC (-4, 2), CS (-4, 4) | x ±3, y ±6.2 |
| `display` | tft_spi | `VCC:t GND:b CS:l RESET:l DC:l SDI:l SCK:l LED:r SDO:r` | VCC (0, -8), GND (0, 8), CS (-4, -4), RESET (-4, -2), DC (-4, 0), SDI (-4, 2), SCK (-4, 4), LED (4, -1), SDO (4, 1) | x ±3, y ±6.2 |
| `display` | epaper | `VCC:t GND:b DIN:l CLK:l CS:l DC:l RST:l BUSY:r` | VCC (0, -8), GND (0, 8), DIN (-5, -4), CLK (-5, -2), CS (-5, 0), DC (-5, 2), RST (-5, 4), BUSY (5, 0) | x ±4, y ±6.2 |
| `hall` | switch | `VCC:t GND:b OUT:r` | VCC (0, -4), GND (0, 4), OUT (4, 0) | x ±3, y ±2.2 |
| `hall` | linear | `VCC:t GND:b OUT:r` | VCC (0, -4), GND (0, 4), OUT (4, 0) | x ±3, y ±2.2 |
| `asensor` | temp | `VCC:t GND:b OUT:r` | VCC (0, -4), GND (0, 4), OUT (4, 0) | x ±3, y ±2.2 |
| `asensor` | pressure | `VCC:t GND:b OUT:r` | VCC (0, -4), GND (0, 4), OUT (4, 0) | x ±3, y ±2.2 |
| `asensor` | humidity | `VCC:t GND:b OUT:r` | VCC (0, -4), GND (0, 4), OUT (3, 0) | x ±2, y ±2.2 |
| `asensor` | light | `VCC:t GND:b OUT:r` | VCC (0, -4), GND (0, 4), OUT (4, 0) | x ±3, y ±2.2 |
| `asensor` | accel | `VCC:t GND:b OUT:r` | VCC (0, -4), GND (0, 4), OUT (4, 0) | x ±3, y ±2.2 |
| `asensor` | generic | `VCC:t GND:b OUT:r` | VCC (0, -4), GND (0, 4), OUT (4, 0) | x ±3, y ±2.2 |
| `bridge_sensor` | loadcell | `exc+:t exc−:b out+:r out−:r` | exc+ (0, -5), exc− (0, 5), out+ (3, -1), out− (3, 1) | x ±2, y ±3.2 |
| `gas` | mq2 | `h1:l h2:l a:r b:r` | h1 (-3, -1), h2 (-3, 1), a (3, -1), b (3, 1) | x ±2, y ±2.1 |
| `gas` | mq135 | `h1:l h2:l a:r b:r` | h1 (-3, -1), h2 (-3, 1), a (3, -1), b (3, 1) | x ±2, y ±2.1 |
| `gas` | mq7 | `h1:l h2:l a:r b:r` | h1 (-3, -1), h2 (-3, 1), a (3, -1), b (3, 1) | x ±2, y ±2.1 |
| `mic` | electret | `out:r gnd:b` | out (3, 0), gnd (0, 3) | x ±2, y ±1.6 |
| `mic` | mems_analog | `VDD:t GND:b OUT:r` | VDD (0, -4), GND (0, 4), OUT (3, 0) | x ±2, y ±2.2 |
| `mic` | mems_pdm | `VDD:t GND:b CLK:l DATA:r LR:l` | VDD (0, -5), GND (0, 5), CLK (-4, -1), DATA (4, 0), LR (-4, 1) | x ±3, y ±3.2 |
| `touch` | – | `Q:r VSS:b I:l AHLB:l VDD:t TOG:l` | Q (4, 0), VSS (0, 6), I (-4, -2), AHLB (-4, 0), VDD (0, -6), TOG (-4, 2) | x ±3, y ±4.2 |
| `pir` | – | `VCC:t OUT:r GND:b` | VCC (0, -4), OUT (3, 0), GND (0, 4) | x ±2, y ±2.2 |
| `ultrasonic` | – | `VCC:t TRIG:l ECHO:r GND:b` | VCC (0, -4), TRIG (-5, 0), ECHO (5, 0), GND (0, 4) | x ±4, y ±2.2 |
| `logic` | 14 | `1A:l 1Y:r 2A:l 2Y:r 3A:l 3Y:r GND:b 4Y:r 4A:l 5Y:r 5A:l 6Y:r 6A:l VCC:t` | 1A (-3, -5), 1Y (3, -5), 2A (-3, -3), 2Y (3, -3), 3A (-3, -1), 3Y (3, -1), GND (0, 9), 4Y (3, 1), 4A (-3, 1), 5Y (3, 3), 5A (-3, 3), 6Y (3, 5), 6A (-3, 5), VCC (0, -9) | x ±2, y ±7.2 |
| `logic` | 32 | `1A:l 1B:l 1Y:r 2A:l 2B:l 2Y:r GND:b 3Y:r 3A:l 3B:l 4Y:r 4A:l 4B:l VCC:t` | 1A (-3, -7), 1B (-3, -5), 1Y (3, -3), 2A (-3, -3), 2B (-3, -1), 2Y (3, -1), GND (0, 11), 3Y (3, 1), 3A (-3, 1), 3B (-3, 3), 4Y (3, 3), 4A (-3, 5), 4B (-3, 7), VCC (0, -11) | x ±2, y ±9.2 |
| `logic` | 74 | `1nCLR:l 1D:l 1CLK:l 1nPRE:l 1Q:r 1nQ:r GND:b 2nQ:r 2Q:r 2nPRE:l 2CLK:l 2D:l 2nCLR:l VCC:t` | 1nCLR (-3, -7), 1D (-3, -5), 1CLK (-3, -3), 1nPRE (-3, -1), 1Q (3, -3), 1nQ (3, -1), GND (0, 11), 2nQ (3, 1), 2Q (3, 3), 2nPRE (-3, 1), 2CLK (-3, 3), 2D (-3, 5), 2nCLR (-3, 7), VCC (0, -11) | x ±2, y ±9.2 |
| `logic` | 86 | `1A:l 1B:l 1Y:r 2A:l 2B:l 2Y:r GND:b 3Y:r 3A:l 3B:l 4Y:r 4A:l 4B:l VCC:t` | 1A (-3, -7), 1B (-3, -5), 1Y (3, -3), 2A (-3, -3), 2B (-3, -1), 2Y (3, -1), GND (0, 11), 3Y (3, 1), 3A (-3, 1), 3B (-3, 3), 4Y (3, 3), 4A (-3, 5), 4B (-3, 7), VCC (0, -11) | x ±2, y ±9.2 |
| `logic` | 123 | `1nA:l 1B:l 1nCLR:l 1nQ:r 2Q:r 2CEXT:t 2REXT:t GND:b 2nA:l 2B:l 2nCLR:l 2nQ:r 1Q:r 1CEXT:t 1REXT:t VCC:t` | 1nA (-6, -5), 1B (-6, -3), 1nCLR (-6, -1), 1nQ (6, -3), 2Q (6, -1), 2CEXT (-4, -9), 2REXT (-2, -9), GND (0, 9), 2nA (-6, 1), 2B (-6, 3), 2nCLR (-6, 5), 2nQ (6, 1), 1Q (6, 3), 1CEXT (0, -9), 1REXT (2, -9), VCC (4, -9) | x ±5, y ±7.2 |
| `logic` | 125 | `1nOE:l 1A:l 1Y:r 2nOE:l 2A:l 2Y:r GND:b 3Y:r 3A:l 3nOE:l 4Y:r 4A:l 4nOE:l VCC:t` | 1nOE (-3, -7), 1A (-3, -5), 1Y (3, -3), 2nOE (-3, -3), 2A (-3, -1), 2Y (3, -1), GND (0, 11), 3Y (3, 1), 3A (-3, 1), 3nOE (-3, 3), 4Y (3, 3), 4A (-3, 5), 4nOE (-3, 7), VCC (0, -11) | x ±2, y ±9.2 |
| `logic` | 138 | `A:l B:l C:l nG2A:l nG2B:l G1:l nY7:r GND:b nY6:r nY5:r nY4:r nY3:r nY2:r nY1:r nY0:r VCC:t` | A (-3, -5), B (-3, -3), C (-3, -1), nG2A (-3, 1), nG2B (-3, 3), G1 (-3, 5), nY7 (3, -7), GND (0, 11), nY6 (3, -5), nY5 (3, -3), nY4 (3, -1), nY3 (3, 1), nY2 (3, 3), nY1 (3, 5), nY0 (3, 7), VCC (0, -11) | x ±2, y ±9.2 |
| `logic` | 151 | `D3:l D2:l D1:l D0:l Y:r nW:r nG:l GND:b C:l B:l A:l D7:l D6:l D5:l D4:l VCC:t` | D3 (-3, -11), D2 (-3, -9), D1 (-3, -7), D0 (-3, -5), Y (3, -1), nW (3, 1), nG (-3, -3), GND (0, 15), C (-3, -1), B (-3, 1), A (-3, 3), D7 (-3, 5), D6 (-3, 7), D5 (-3, 9), D4 (-3, 11), VCC (0, -15) | x ±2, y ±13.2 |
| `logic` | 157 | `S:l 1A:l 1B:l 1Y:r 2A:l 2B:l 2Y:r GND:b 3Y:r 3B:l 3A:l 4Y:r 4B:l 4A:l nG:l VCC:t` | S (-3, -9), 1A (-3, -7), 1B (-3, -5), 1Y (3, -3), 2A (-3, -3), 2B (-3, -1), 2Y (3, -1), GND (0, 13), 3Y (3, 1), 3B (-3, 1), 3A (-3, 3), 4Y (3, 3), 4B (-3, 5), 4A (-3, 7), nG (-3, 9), VCC (0, -13) | x ±2, y ±11.2 |
| `logic` | 161 | `nCLR:l CLK:l A:l B:l C:l D:l ENP:l GND:b nLOAD:l ENT:l QD:r QC:r QB:r QA:r RCO:r VCC:t` | nCLR (-5, -8), CLK (-5, -6), A (-5, -4), B (-5, -2), C (-5, 0), D (-5, 2), ENP (-5, 4), GND (0, 12), nLOAD (-5, 6), ENT (-5, 8), QD (5, -4), QC (5, -2), QB (5, 0), QA (5, 2), RCO (5, 4), VCC (0, -12) | x ±4, y ±10.2 |
| `logic` | 164 | `A:l B:l QA:r QB:r QC:r QD:r GND:b CLK:l nCLR:l QE:r QF:r QG:r QH:r VCC:t` | A (-3, -3), B (-3, -1), QA (3, -7), QB (3, -5), QC (3, -3), QD (3, -1), GND (0, 11), CLK (-3, 1), nCLR (-3, 3), QE (3, 1), QF (3, 3), QG (3, 5), QH (3, 7), VCC (0, -11) | x ±2, y ±9.2 |
| `logic` | 165 | `SH_nLD:l CLK:l E:l F:l G:l H:l nQH:r GND:b QH:r SER:l A:l B:l C:l D:l CLK_INH:l VCC:t` | SH_nLD (-4, -11), CLK (-4, -9), E (-4, -7), F (-4, -5), G (-4, -3), H (-4, -1), nQH (4, -1), GND (0, 15), QH (4, 1), SER (-4, 1), A (-4, 3), B (-4, 5), C (-4, 7), D (-4, 9), CLK_INH (-4, 11), VCC (0, -15) | x ±3, y ±13.2 |
| `logic` | 244 | `1nOE:l 1A1:l 2Y4:r 1A2:l 2Y3:r 1A3:l 2Y2:r 1A4:l 2Y1:r GND:b 2A1:l 1Y4:r 2A2:l 1Y3:r 2A3:l 1Y2:r 2A4:l 1Y1:r 2nOE:l VCC:t` | 1nOE (-3, -9), 1A1 (-3, -7), 2Y4 (3, -7), 1A2 (-3, -5), 2Y3 (3, -5), 1A3 (-3, -3), 2Y2 (3, -3), 1A4 (-3, -1), 2Y1 (3, -1), GND (0, 13), 2A1 (-3, 1), 1Y4 (3, 1), 2A2 (-3, 3), 1Y3 (3, 3), 2A3 (-3, 5), 1Y2 (3, 5), 2A4 (-3, 7), 1Y1 (3, 7), 2nOE (-3, 9), VCC (0, -13) | x ±2, y ±11.2 |
| `logic` | 245 | `DIR:l A1:l A2:l A3:l A4:l A5:l A6:l A7:l A8:l GND:b B8:r B7:r B6:r B5:r B4:r B3:r B2:r B1:r nOE:l VCC:t` | DIR (-3, -9), A1 (-3, -7), A2 (-3, -5), A3 (-3, -3), A4 (-3, -1), A5 (-3, 1), A6 (-3, 3), A7 (-3, 5), A8 (-3, 7), GND (0, 13), B8 (3, -7), B7 (3, -5), B6 (3, -3), B5 (3, -1), B4 (3, 1), B3 (3, 3), B2 (3, 5), B1 (3, 7), nOE (-3, 9), VCC (0, -13) | x ±2, y ±11.2 |
| `logic` | 573 | `nOE:l D1:l D2:l D3:l D4:l D5:l D6:l D7:l D8:l GND:b LE:l Q8:r Q7:r Q6:r Q5:r Q4:r Q3:r Q2:r Q1:r VCC:t` | nOE (-3, -9), D1 (-3, -7), D2 (-3, -5), D3 (-3, -3), D4 (-3, -1), D5 (-3, 1), D6 (-3, 3), D7 (-3, 5), D8 (-3, 7), GND (0, 13), LE (-3, 9), Q8 (3, -7), Q7 (3, -5), Q6 (3, -3), Q5 (3, -1), Q4 (3, 1), Q3 (3, 3), Q2 (3, 5), Q1 (3, 7), VCC (0, -13) | x ±2, y ±11.2 |
| `logic` | 574 | `nOE:l D1:l D2:l D3:l D4:l D5:l D6:l D7:l D8:l GND:b CLK:l Q8:r Q7:r Q6:r Q5:r Q4:r Q3:r Q2:r Q1:r VCC:t` | nOE (-3, -9), D1 (-3, -7), D2 (-3, -5), D3 (-3, -3), D4 (-3, -1), D5 (-3, 1), D6 (-3, 3), D7 (-3, 5), D8 (-3, 7), GND (0, 13), CLK (-3, 9), Q8 (3, -7), Q7 (3, -5), Q6 (3, -3), Q5 (3, -1), Q4 (3, 1), Q3 (3, 3), Q2 (3, 5), Q1 (3, 7), VCC (0, -13) | x ±2, y ±11.2 |
| `logic` | 595 | `QB:r QC:r QD:r QE:r QF:r QG:r QH:r GND:b QH':r nSRCLR:l SRCLK:l RCLK:l nOE:l SER:l QA:r VCC:t` | QB (5, -8), QC (5, -6), QD (5, -4), QE (5, -2), QF (5, 0), QG (5, 2), QH (5, 4), GND (0, 12), QH' (5, 6), nSRCLR (-5, -4), SRCLK (-5, -2), RCLK (-5, 0), nOE (-5, 2), SER (-5, 4), QA (5, 8), VCC (0, -12) | x ±4, y ±10.2 |
| `logic` | 4017 | `Q5:r Q1:r Q0:r Q2:r Q6:r Q7:r Q3:r VSS:b Q8:r Q4:r Q9:r CO:r CLK_INH:l CLK:l RST:l VDD:t` | Q5 (5, -10), Q1 (5, -8), Q0 (5, -6), Q2 (5, -4), Q6 (5, -2), Q7 (5, 0), Q3 (5, 2), VSS (0, 14), Q8 (5, 4), Q4 (5, 6), Q9 (5, 8), CO (5, 10), CLK_INH (-5, -2), CLK (-5, 0), RST (-5, 2), VDD (0, -14) | x ±4, y ±12.2 |
| `logic` | 4040 | `Q12:r Q6:r Q5:r Q7:r Q4:r Q3:r Q2:r VSS:b Q1:r CLK:l RST:l Q9:r Q8:r Q10:r Q11:r VDD:t` | Q12 (3, -11), Q6 (3, -9), Q5 (3, -7), Q7 (3, -5), Q4 (3, -3), Q3 (3, -1), Q2 (3, 1), VSS (0, 15), Q1 (3, 3), CLK (-3, -1), RST (-3, 1), Q9 (3, 5), Q8 (3, 7), Q10 (3, 9), Q11 (3, 11), VDD (0, -15) | x ±2, y ±13.2 |
| `logic` | 4060 | `Q12:r Q13:r Q14:r Q6:r Q5:r Q7:r Q4:r VSS:b PHO:r PHOB:r PHI:l RST:l Q9:r Q8:r Q10:r VDD:t` | Q12 (3, -11), Q13 (3, -9), Q14 (3, -7), Q6 (3, -5), Q5 (3, -3), Q7 (3, -1), Q4 (3, 1), VSS (0, 15), PHO (3, 3), PHOB (3, 5), PHI (-3, -1), RST (-3, 1), Q9 (3, 7), Q8 (3, 9), Q10 (3, 11), VDD (0, -15) | x ±2, y ±13.2 |
| `logic` | 4511 | `B:l C:l nLT:l nBL:l LE:l D:l A:l VSS:b e:r d:r c:r b:r a:r g:r f:r VDD:t` | B (-4, -6), C (-4, -4), nLT (-4, -2), nBL (-4, 0), LE (-4, 2), D (-4, 4), A (-4, 6), VSS (0, 10), e (4, -6), d (4, -4), c (4, -2), b (4, 0), a (4, 2), g (4, 4), f (4, 6), VDD (0, -10) | x ±3, y ±8.2 |
| `logic` | 00 | `1A:l 1B:l 1Y:r 2A:l 2B:l 2Y:r GND:b 3Y:r 3A:l 3B:l 4Y:r 4A:l 4B:l VCC:t` | 1A (-3, -7), 1B (-3, -5), 1Y (3, -3), 2A (-3, -3), 2B (-3, -1), 2Y (3, -1), GND (0, 11), 3Y (3, 1), 3A (-3, 1), 3B (-3, 3), 4Y (3, 3), 4A (-3, 5), 4B (-3, 7), VCC (0, -11) | x ±2, y ±9.2 |
| `logic` | 08 | `1A:l 1B:l 1Y:r 2A:l 2B:l 2Y:r GND:b 3Y:r 3A:l 3B:l 4Y:r 4A:l 4B:l VCC:t` | 1A (-3, -7), 1B (-3, -5), 1Y (3, -3), 2A (-3, -3), 2B (-3, -1), 2Y (3, -1), GND (0, 11), 3Y (3, 1), 3A (-3, 1), 3B (-3, 3), 4Y (3, 3), 4A (-3, 5), 4B (-3, 7), VCC (0, -11) | x ±2, y ±9.2 |
| `logic` | 02 | `1Y:r 1A:l 1B:l 2Y:r 2A:l 2B:l GND:b 3A:l 3B:l 3Y:r 4A:l 4B:l 4Y:r VCC:t` | 1Y (3, -3), 1A (-3, -7), 1B (-3, -5), 2Y (3, -1), 2A (-3, -3), 2B (-3, -1), GND (0, 11), 3A (-3, 1), 3B (-3, 3), 3Y (3, 1), 4A (-3, 5), 4B (-3, 7), 4Y (3, 3), VCC (0, -11) | x ±2, y ±9.2 |
| `logic` | 04 | `1A:l 1Y:r 2A:l 2Y:r 3A:l 3Y:r GND:b 4Y:r 4A:l 5Y:r 5A:l 6Y:r 6A:l VCC:t` | 1A (-3, -5), 1Y (3, -5), 2A (-3, -3), 2Y (3, -3), 3A (-3, -1), 3Y (3, -1), GND (0, 9), 4Y (3, 1), 4A (-3, 1), 5Y (3, 3), 5A (-3, 3), 6Y (3, 5), 6A (-3, 5), VCC (0, -9) | x ±2, y ±7.2 |
| `logic` | 1g00 | `A:l B:l GND:b Y:r VCC:t` | A (-3, -1), B (-3, 1), GND (0, 5), Y (3, 0), VCC (0, -5) | x ±2, y ±3.2 |
| `logic` | 1g08 | `A:l B:l GND:b Y:r VCC:t` | A (-3, -1), B (-3, 1), GND (0, 5), Y (3, 0), VCC (0, -5) | x ±2, y ±3.2 |
| `logic` | 1g32 | `A:l B:l GND:b Y:r VCC:t` | A (-3, -1), B (-3, 1), GND (0, 5), Y (3, 0), VCC (0, -5) | x ±2, y ±3.2 |
| `logic` | 1g86 | `A:l B:l GND:b Y:r VCC:t` | A (-3, -1), B (-3, 1), GND (0, 5), Y (3, 0), VCC (0, -5) | x ±2, y ±3.2 |
| `logic` | 1g04 | `NC:l A:l GND:b Y:r VCC:t` | NC (-3, -1), A (-3, 1), GND (0, 5), Y (3, 0), VCC (0, -5) | x ±2, y ±3.2 |
| `logic` | 1g14 | `NC:l A:l GND:b Y:r VCC:t` | NC (-3, -1), A (-3, 1), GND (0, 5), Y (3, 0), VCC (0, -5) | x ±2, y ±3.2 |
| `logic` | 1g125 | `nOE:l A:l GND:b Y:r VCC:t` | nOE (-3, -1), A (-3, 1), GND (0, 5), Y (3, 0), VCC (0, -5) | x ±2, y ±3.2 |
| | | *pins in package order, see DEVICES_EXT.md* | | |
| `lvlshift` | txs2 | `VCCA:t VCCB:t OE:l GND:b A1:l A2:l B1:r B2:r` | VCCA (-1, -6), VCCB (1, -6), OE (-3, -2), GND (0, 6), A1 (-3, 0), A2 (-3, 2), B1 (3, -1), B2 (3, 1) | x ±2, y ±4.2 |
| `lvlshift` | txs8 | `VCCA:t VCCB:t OE:l GND:b A1:l A2:l A3:l A4:l A5:l A6:l A7:l A8:l B1:r B2:r B3:r B4:r B5:r B6:r B7:r B8:r` | VCCA (-1, -12), VCCB (1, -12), OE (-4, -8), GND (0, 12), A1 (-4, -6), A2 (-4, -4), A3 (-4, -2), A4 (-4, 0), A5 (-4, 2), A6 (-4, 4), A7 (-4, 6), A8 (-4, 8), B1 (4, -7), B2 (4, -5), B3 (4, -3), B4 (4, -1), B5 (4, 1), B6 (4, 3), B7 (4, 5), B8 (4, 7) | x ±3, y ±10.2 |
| `lvlshift` | 1t45 | `VCCA:t GND:b A:l B:r DIR:l VCCB:t` | VCCA (-1, -5), GND (0, 5), A (-3, -1), B (3, 0), DIR (-3, 1), VCCB (1, -5) | x ±2, y ±3.2 |
| `lvlshift` | 2t45 | `VCCA:t A1:l A2:l GND:b DIR:l B2:r B1:r VCCB:t` | VCCA (-1, -6), A1 (-4, -2), A2 (-4, 0), GND (0, 6), DIR (-4, 2), B2 (4, -1), B1 (4, 1), VCCB (1, -6) | x ±3, y ±4.2 |
| `rs485` | – | `RO:l nRE:l DE:l DI:l GND:b A:r B:r VCC:t` | RO (-3, -3), nRE (-3, -1), DE (-3, 1), DI (-3, 3), GND (0, 7), A (3, -1), B (3, 1), VCC (0, -7) | x ±2, y ±5.2 |
| `can` | 5v | `TXD:l GND:b VCC:t RXD:l VREF:r CANL:r CANH:r S:l` | TXD (-4, -2), GND (0, 6), VCC (0, -6), RXD (-4, 0), VREF (4, -2), CANL (4, 0), CANH (4, 2), S (-4, 2) | x ±3, y ±4.2 |
| `rs232` | max232 | `C1+:t V+:r C1−:t C2+:t C2−:t V−:r T2OUT:r R2IN:r R2OUT:l T2IN:l T1IN:l R1OUT:l R1IN:r T1OUT:r GND:b VCC:t` | C1+ (-4, -9), V+ (6, -5), C1− (-2, -9), C2+ (0, -9), C2− (2, -9), V− (6, -3), T2OUT (6, -1), R2IN (6, 1), R2OUT (-6, -3), T2IN (-6, -1), T1IN (-6, 1), R1OUT (-6, 3), R1IN (6, 3), T1OUT (6, 5), GND (0, 9), VCC (4, -9) | x ±5, y ±7.2 |
| `rs232` | max3232 | `C1+:t V+:r C1−:t C2+:t C2−:t V−:r T2OUT:r R2IN:r R2OUT:l T2IN:l T1IN:l R1OUT:l R1IN:r T1OUT:r GND:b VCC:t` | C1+ (-4, -9), V+ (6, -5), C1− (-2, -9), C2+ (0, -9), C2− (2, -9), V− (6, -3), T2OUT (6, -1), R2IN (6, 1), R2OUT (-6, -3), T2IN (-6, -1), T1IN (-6, 1), R1OUT (-6, 3), R1IN (6, 3), T1OUT (6, 5), GND (0, 9), VCC (4, -9) | x ±5, y ±7.2 |
| `isolator` | 2ch | `VCC1:t INA:l INB:l GND1:b GND2:b OUTB:r OUTA:r VCC2:t` | VCC1 (-1, -5), INA (-3, -1), INB (-3, 1), GND1 (-1, 5), GND2 (1, 5), OUTB (3, -1), OUTA (3, 1), VCC2 (1, -5) | x ±2, y ±3.2 |
| `isolator` | 4ch | `VCC1:t GND1:b INA:l INB:l INC:l IND:l EN2:r GND2:b OUTD:r OUTC:r OUTB:r OUTA:r VCC2:t` | VCC1 (-1, -8), GND1 (-1, 8), INA (-4, -3), INB (-4, -1), INC (-4, 1), IND (-4, 3), EN2 (4, -4), GND2 (1, 8), OUTD (4, -2), OUTC (4, 0), OUTB (4, 2), OUTA (4, 4), VCC2 (1, -8) | x ±3, y ±6.2 |
| `isolator` | i2c | `VCC1:t SDA1:l SCL1:l GND1:b GND2:b SCL2:r SDA2:r VCC2:t` | VCC1 (-1, -5), SDA1 (-3, -1), SCL1 (-3, 1), GND1 (-1, 5), GND2 (1, 5), SCL2 (3, -1), SDA2 (3, 1), VCC2 (1, -5) | x ±2, y ±3.2 |
| `chip` | generic | `1:l 2:l 3:r 4:r` | 1 (-3, -1), 2 (-3, 1), 3 (3, -1), 4 (3, 1) | x ±2, y ±2.1 |
| `chip` | eeprom | `A0:l A1:l A2:l VSS:b SDA:r SCL:r WP:l VCC:t` | A0 (-3, -3), A1 (-3, -1), A2 (-3, 1), VSS (0, 7), SDA (3, -1), SCL (3, 1), WP (-3, 3), VCC (0, -7) | x ±2, y ±5.2 |
| `chip` | spi_flash | `nCS:l DO:r nWP:l GND:b DI:l CLK:l nHOLD:l VCC:t` | nCS (-4, -4), DO (4, 0), nWP (-4, -2), GND (0, 8), DI (-4, 0), CLK (-4, 2), nHOLD (-4, 4), VCC (0, -8) | x ±3, y ±6.2 |
| `chip` | i2c_dev | `VDD:t GND:b SCL:l SDA:l INT:r ADDR:l` | VDD (0, -6), GND (0, 6), SCL (-4, -2), SDA (-4, 0), INT (4, 0), ADDR (-4, 2) | x ±3, y ±4.2 |
| `chip` | spi_dev | `VDD:t GND:b SCK:l MOSI:l MISO:r CS:l INT:r` | VDD (0, -6), GND (0, 6), SCK (-4, -2), MOSI (-4, 0), MISO (4, -1), CS (-4, 2), INT (4, 1) | x ±3, y ±4.2 |
| `chip` | usb_uart | `GND:b TXD:r RXD:l V3:t UD+:l UD−:l NC1:l NC2:l CTS:l DSR:l RI:l DCD:l DTR:r RTS:r R232:l VCC:t` | GND (0, 13), TXD (4, -2), RXD (-4, -9), V3 (-1, -13), UD+ (-4, -7), UD− (-4, -5), NC1 (-4, -3), NC2 (-4, -1), CTS (-4, 1), DSR (-4, 3), RI (-4, 5), DCD (-4, 7), DTR (4, 0), RTS (4, 2), R232 (-4, 9), VCC (1, -13) | x ±3, y ±11.2 |
| `chip` | rtc | `32K:r VCC:t INT:r RST:l GND:b VBAT:t SDA:l SCL:l` | 32K (3, -1), VCC (-1, -6), INT (3, 1), RST (-3, -2), GND (0, 6), VBAT (1, -6), SDA (-3, 0), SCL (-3, 2) | x ±2, y ±4.2 |
| | | *variant tables, or p.pinout ("name:side ...") for generic* | | |
| `mcu` | generic | `VDD:t GND:b PA0:l PA1:l PB0:r PB1:r` | VDD (0, -5), GND (0, 5), PA0 (-3, -1), PA1 (-3, 1), PB0 (3, -1), PB1 (3, 1) | x ±2, y ±3.2 |
| `mcu` | atmega328p_tqfp32 | `PD3:l PD4:l GND_3:b VCC_4:t GND_5:b VCC_6:t PB6:l PB7:l PD5:l PD6:l PD7:l PB0:l PB1:l PB2:l PB3:l PB4:l PB5:l AVCC:t ADC6:r AREF:t GND_21:b ADC7:r PC0:r PC1:r PC2:r PC3:r PC4:r PC5:r PC6:r PD0:r PD1:r PD2:r` | PD3 (-6, -12), PD4 (-6, -10), GND_3 (-2, 16), VCC_4 (-3, -16), GND_5 (0, 16), VCC_6 (-1, -16), PB6 (-6, -8), PB7 (-6, -6), PD5 (-6, -4), PD6 (-6, -2), PD7 (-6, 0), PB0 (-6, 2), PB1 (-6, 4), PB2 (-6, 6), PB3 (-6, 8), PB4 (-6, 10), PB5 (-6, 12), AVCC (1, -16), ADC6 (6, -11), AREF (3, -16), GND_21 (2, 16), ADC7 (6, -9), PC0 (6, -7), PC1 (6, -5), PC2 (6, -3), PC3 (6, -1), PC4 (6, 1), PC5 (6, 3), PC6 (6, 5), PD0 (6, 7), PD1 (6, 9), PD2 (6, 11) | x ±5, y ±14.2 |
| `mcu` | attiny85_dip8 | `PB5:l PB3:l PB4:l GND:b PB0:r PB1:r PB2:r VCC:t` | PB5 (-5, -2), PB3 (-5, 0), PB4 (-5, 2), GND (0, 6), PB0 (5, -2), PB1 (5, 0), PB2 (5, 2), VCC (0, -6) | x ±4, y ±4.2 |
| `mcu` | stm32f103c8_lqfp48 | `VBAT:t PC13:l PC14:l PC15:l PD0:l PD1:l NRST:l VSSA:b VDDA:t PA0:l PA1:l PA2:l PA3:l PA4:l PA5:l PA6:l PA7:l PB0:l PB1:l PB2:l PB10:l PB11:l VSS_1:b VDD_1:t PB12:l PB13:r PB14:r PB15:r PA8:r PA9:r PA10:r PA11:r PA12:r PA13:r VSS_2:b VDD_2:t PA14:r PA15:r PB3:r PB4:r PB5:r PB6:r PB7:r BOOT0:r PB8:r PB9:r VSS_3:b VDD_3:t` | VBAT (-4, -23), PC13 (-6, -19), PC14 (-6, -17), PC15 (-6, -15), PD0 (-6, -13), PD1 (-6, -11), NRST (-6, -9), VSSA (-3, 23), VDDA (-2, -23), PA0 (-6, -7), PA1 (-6, -5), PA2 (-6, -3), PA3 (-6, -1), PA4 (-6, 1), PA5 (-6, 3), PA6 (-6, 5), PA7 (-6, 7), PB0 (-6, 9), PB1 (-6, 11), PB2 (-6, 13), PB10 (-6, 15), PB11 (-6, 17), VSS_1 (-1, 23), VDD_1 (0, -23), PB12 (-6, 19), PB13 (6, -18), PB14 (6, -16), PB15 (6, -14), PA8 (6, -12), PA9 (6, -10), PA10 (6, -8), PA11 (6, -6), PA12 (6, -4), PA13 (6, -2), VSS_2 (1, 23), VDD_2 (2, -23), PA14 (6, 0), PA15 (6, 2), PB3 (6, 4), PB4 (6, 6), PB5 (6, 8), PB6 (6, 10), PB7 (6, 12), BOOT0 (6, 14), PB8 (6, 16), PB9 (6, 18), VSS_3 (3, 23), VDD_3 (4, -23) | x ±5, y ±21.2 |
| | | *presets, or p.pinout ("name:side ...") for generic* | | |
| `timer556` | – | `DIS1:l THR1:l CTRL1:l RST1:t OUT1:r TRIG1:l GND:b TRIG2:l OUT2:r RST2:t CTRL2:l THR2:l DIS2:l VCC:t` | DIS1 (-4, -7), THR1 (-4, -5), CTRL1 (-4, -3), RST1 (-2, -11), OUT1 (4, -1), TRIG1 (-4, -1), GND (0, 11), TRIG2 (-4, 1), OUT2 (4, 1), RST2 (0, -11), CTRL2 (-4, 3), THR2 (-4, 5), DIS2 (-4, 7), VCC (2, -11) | x ±3, y ±9.2 |
| `digipot` | updown | `nINC:l U_nD:l VH:r VSS:b VW:r VL:r nCS:l VCC:t` | nINC (-4, -2), U_nD (-4, 0), VH (4, -2), VSS (0, 6), VW (4, 0), VL (4, 2), nCS (-4, 2), VCC (0, -6) | x ±3, y ±4.2 |
| `digipot` | spi | `nCS:l SCK:l SDI_SDO:l VSS:b P0A:r P0W:r P0B:r VDD:t` | nCS (-5, -2), SCK (-5, 0), SDI_SDO (-5, 2), VSS (0, 6), P0A (5, -2), P0W (5, 0), P0B (5, 2), VDD (0, -6) | x ±4, y ±4.2 |
| `digipot` | i2c | `VDD:t VSS:b SCL:l SDA:l W:r B:r` | VDD (0, -5), VSS (0, 5), SCL (-3, -1), SDA (-3, 1), W (3, -1), B (3, 1) | x ±2, y ±3.2 |
| `conn` | 1xN | `1:l 2:l 3:l 4:l` | 1 (-3, -3), 2 (-3, -1), 3 (-3, 1), 4 (-3, 3) | x ±2, y ±4.1 |
| `conn` | 2xN | `1:l 2:r 3:l 4:r 5:l 6:r 7:l 8:r` | 1 (-3, -3), 2 (3, -3), 3 (-3, -1), 4 (3, -1), 5 (-3, 1), 6 (3, 1), 7 (-3, 3), 8 (3, 3) | x ±2, y ±4.1 |
| `conn` | usb_c | `VBUS:l GND:l CC1:l CC2:l D+:l D-:l SBU1:l SBU2:l SHIELD:b` | VBUS (-3, -7), GND (-3, -5), CC1 (-3, -3), CC2 (-3, -1), D+ (-3, 1), D- (-3, 3), SBU1 (-3, 5), SBU2 (-3, 7), SHIELD (0, 10) | x ±2, y ±8.6 |
| `conn` | usb_micro | `VBUS:l D-:l D+:l ID:l GND:l SHIELD:b` | VBUS (-3, -4), D- (-3, -2), D+ (-3, 0), ID (-3, 2), GND (-3, 4), SHIELD (0, 8) | x ±2, y ±6.4 |
| `conn` | usb_a | `VBUS:l D-:l D+:l GND:l SHIELD:b` | VBUS (-3, -3), D- (-3, -1), D+ (-3, 1), GND (-3, 3), SHIELD (0, 6) | x ±2, y ±4.6 |
| `conn` | barrel | `TIP:l SLEEVE:l SW:l` | TIP (-3, -2), SLEEVE (-3, 0), SW (-3, 2) | x ±2, y ±3.8 |
| `conn` | trs_sw | `T:l R:l S:l TN:l RN:l` | T (-3, -4), R (-3, -2), S (-3, 0), TN (-3, 2), RN (-3, 4) | x ±2, y ±5.8 |
| `conn` | rj45 | `1:l 2:l 3:l 4:l 5:l 6:l 7:l 8:l SHIELD:b` | 1 (-3, -7), 2 (-3, -5), 3 (-3, -3), 4 (-3, -1), 5 (-3, 1), 6 (-3, 3), 7 (-3, 5), 8 (-3, 7), SHIELD (0, 10) | x ±2, y ±8.6 |
| `conn` | sma | `SIG:l GND:b` | SIG (-3, 0), GND (0, 3) | x ±2, y ±1.6 |
| `conn` | microsd | `DAT2:l DAT3:l CMD:l VDD:l CLK:l VSS:l DAT0:l DAT1:l CD:l SHIELD:b` | DAT2 (-3, -8), DAT3 (-3, -6), CMD (-3, -4), VDD (-3, -2), CLK (-3, 0), VSS (-3, 2), DAT0 (-3, 4), DAT1 (-3, 6), CD (-3, 8), SHIELD (0, 12) | x ±2, y ±10.4 |
| `conn` | bat_holder | `+:l −:l` | + (-3, -1), − (-3, 1) | x ±2, y ±2.1 |
| `conn` | banana | `P:l` | P (-3, 0) | x ±2, y ±1 |
| | | *1xN / 2xN pins from p.n; named variants per DEVICES_EXT.md B12* | | |
| `saw` | – | `IN:l OUT:r GND:b` | IN (-4, 0), OUT (4, 0), GND (0, 3) | x ±3, y ±1.6 |
| `balun` | 1:1 | `UNBAL:l GND:b BAL+:r BAL−:r` | UNBAL (-4, 0), GND (0, 5), BAL+ (4, -1), BAL− (4, 1) | x ±3, y ±3.4 |
| `rfamp` | – | `IN:l OUT:r VCC:t GND:b` | IN (-4, 0), OUT (4, 0), VCC (0, -4), GND (0, 4) | x ±3, y ±2.2 |
| `attenuator` | – | `IN:l OUT:r GND:b` | IN (-4, 0), OUT (4, 0), GND (0, 3) | x ±3, y ±1.6 |
