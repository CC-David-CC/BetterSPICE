# Symbols and pin positions (contract)

Generated from `ui/src/editor/symbols/pins.ts` and the symbol drawings (`ui/src/editor/symbols/`). Do not edit by hand: change the table, then regenerate with `npm run dev` → `/src/editor/dev.html?symdoc=1` (owned by the editor agent).

## Coordinates

- Grid units, x to the right, **y down** (screen), 1 unit = 20 world px. Pin offsets below are relative to the part origin at rotation 0, listed in the pin order of `docs/DEVICES.md`. A `.bsc` part stores absolute pins: `pin = origin + T(offset)`.
- Orientation `T` = optional mirror, then `r` quarter turns clockwise: mirror `(x, y) → (−x, y)`; one clockwise quarter turn `(x, y) → (−y, x)`. So r=1: `(−y, x)`, r=2: `(−x, −y)`, r=3: `(y, −x)`. The editor recovers origin and orientation from the stored pins (tries the 8 combinations, unmirrored first); pins that match none are drawn as a dashed fallback box.
- **Two-pin parts** (marked *two-pin*) are stretchable: the two pins may be any distance ≥ 2 apart along one grid axis (or even diagonal); the body is drawn centred between them and the rest is lead. Default placement length is 4.
- **Body extent** is the box (rotation 0, grid units, relative to the origin) covered by the drawing excluding the leads. Route wires around it; a wire must only touch a part at its pin points. Wires join only at endpoints (pins, wire ends, labels on the same point).

## Fixed and two-pin layouts

| type | variant | pins (name (x, y)) in DEVICES.md order | body extent |
|---|---|---|---|
| `res` | – | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.6 long × 1 wide |
| `cap` | – | *two-pin*, default a (-2, 0), b (2, 0) | centred, 0.4 long × 1.3 wide |
| `ind` | – | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.8 long × 0.6 wide |
| `pot` | – | a (-2, 0), b (2, 0), wiper (0, -2) | (-1, -0.8) – (1, 0.5) |
| `xfmr` | – | p1 (-2, -2), p2 (-2, 2), s1 (2, -2), s2 (2, 2) | (-1.2, -1.7) – (1.2, 1.7) |
| `switch` | – | *two-pin*, default a (-2, 0), b (2, 0) | centred, 2 long × 1.2 wide |
| `vswitch` | – | a (-2, 0), b (2, 0), c+ (-1, 2), c− (1, 2) | (-1.4, -1.1) – (1.4, 1.7) |
| `fuse` | – | *two-pin*, default a (-2, 0), b (2, 0) | centred, 1.5 long × 0.7 wide |
| `vdc` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1.7 wide |
| `vsin` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1.7 wide |
| `vpulse` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1.7 wide |
| `vpwl` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1.7 wide |
| `idc` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1.7 wide |
| `isin` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 1.6 long × 1.7 wide |
| `vcvs` | – | + (0, -2), − (0, 2), c+ (-2, -1), c− (-2, 1) | (-1.4, -0.95) – (0.95, 1.4) |
| `vccs` | – | + (0, -2), − (0, 2), c+ (-2, -1), c− (-2, 1) | (-1.4, -0.95) – (0.95, 1.4) |
| `gnd` | – | a (0, 0) | (-0.7, -0.1) – (0.7, 1.3) |
| `battery` | – | *two-pin*, default + (0, -2), − (0, 2) | centred, 0.8 long × 1.3 wide |
| `diode` | rectifier, signal, schottky, zener, tvs, varactor | *two-pin*, default anode (-2, 0), cathode (2, 0) | centred, 0.8 long × 1 wide |
| `led` | – | *two-pin*, default anode (-2, 0), cathode (2, 0) | centred, 0.8 long × 2.2 wide |
| `npn` | default | c (1, -2), b (-2, 0), e (1, 2) | (-0.7, -1.4) – (1.2, 1.4) |
| `npn` | darlington | c (1, -2), b (-2, 0), e (1, 2) | (-0.95, -1.4) – (1.2, 1.4) |
| `pnp` | default | c (1, -2), b (-2, 0), e (1, 2) | (-0.7, -1.4) – (1.2, 1.4) |
| `pnp` | darlington | c (1, -2), b (-2, 0), e (1, 2) | (-0.95, -1.4) – (1.2, 1.4) |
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
| `reg` | iso | `IN:l OUT:r GND:b` | IN (-4, 0), OUT (4, 0), GND (0, 3) | x ±3, y ±1.6 |
| `reg` | ref | `IN:l OUT:r GND:b` | IN (-4, 0), OUT (4, 0), GND (0, 3) | x ±3, y ±1.6 |
| | | *title = variant (LDO, BUCK, BOOST, BUCK-BOOST, Q-PUMP, ISO, REF); BUCK-BOOST widens the box to 8* | | |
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
| | | *pins depend on the variant: low / isolated, high_boot, half_bridge* | | |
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
| | | *pins from p.pinout ("name:side ..."), title = p.title or p.model* | | |
