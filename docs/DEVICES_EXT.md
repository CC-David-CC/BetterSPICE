# Extended device types (contract, part coverage)

Extends `docs/DEVICES.md` with every type a PCB schematic needs (see `docs/PART_COVERAGE.md` for the LCSC category matrix and `docs/CATEGORIES.md` for the taxonomy). Same rules as DEVICES.md: pin order is fixed per type and variant, pin currents are reported **into** the part, params are SI plain numbers, a missing key takes its default. Pin positions live in `ui/src/editor/symbols/ext-pins.ts` (SYMBOLS.md picks them up).

Where a type already appears in DEVICES.md (the electromechanical seed: `relay`, `relay_latch`, `ssr`, `sw`, `amux`, `opto`, and `fuse`, `pot`, `battery`, `xfmr`), this file is the **precise** spec and wins on detail; it never changes a seed pin order.

## 0. Conventions for every extended type

### 0.1 Tiers

Every type lists its parameters with a tier letter:

- **B** (Basic): the 2–4 fields shown on a freshly placed draft part, prefilled with the typical default. The part simulates with only these.
- **Q** (Quick): datasheet basics. The Quick tab asks for datasheet quantities (named in the type's *Quick fields* list) and `bs-parts::quick_model(kind, fields)` maps them to params; the mapping is given per type.
- **A** (Advanced): every remaining raw parameter.

Switching tier never loses values: Basic and Quick only write params, Advanced shows all of them.

### 0.2 Simulation level

Each type is one of:

| level | meaning |
|---|---|
| **exact** | built from exact-class primitives (R, C, L, K, diode, BJT, MOSFET, switch) with ngspice equations; exported to ngspice 1:1 by `bspice export-spice` |
| **behavioural** | event / state-machine or algebraic model in the engine (`crates/bs-engine/src/devices/ext`); exported to ngspice as a B-source / XSPICE equivalent where one exists, else marked "accurate-only on our engine" |
| **pass-through** | no physics: pins are plain net nodes (connectors, test points, mounting holes); `mate` joining rules below |
| **placeholder** | no functional model: supply current between named supply pins, high-impedance inputs with ESD clamps, outputs idle (released). Used for memories, complex digital ICs, RF modules until a model is assigned |

### 0.3 Shared physics building blocks

These are referenced by many types; the engine implements each once.

- **Contact** `contact(ron, roff)`: resistor that is `ron` when closed, `roff` when open. A state change is an engine breakpoint; the resistance changes over `t_edge` = 1 µs (log-linear in R) so Newton never sees a step. With `bounce` > 0 every *closing* is followed by three bounce openings inside the window `[t_close, t_close + bounce]`: open over 10–25 %, 45–55 % and 75–80 % of the window. Openings do not bounce.
- **Armature** `a ∈ [0, 1]`: mechanical position of a relay / solenoid / switch actuator. It moves toward its target at rate `1/t_op` (towards 1) or `1/t_rel` (towards 0). Contacts derive from `a`: normally-closed contacts are closed while `a < 0.4`, normally-open contacts are closed while `a > 0.95` (break-before-make, as real form-C contacts).
- **Thermal node** `T`: `cth · dT/dt = P_self − (T − t_amb)/rth`, with `t_amb` (default = circuit temperature `sim.temp`, 25 °C) a live-editable param. `P_self` is the part's own dissipation. State is kept across `Live::edit`.
- **Optical input** `light`: optical parts (LDR, photodiode, phototransistor, solar cell, IR receiver, light sensors) take illuminance `lux` (live slider) **plus** an optional `link` = id of an `led` / `opto`-style emitter part in the same circuit: `lux_total = lux + link_gain · I(link)` with `link_gain` (default 1e5 lx/A, i.e. 10 mA → 1000 lx). This lets an LED drive an LDR or a phototransistor without an opto package.
- **Digital input** `din(v, family)`: logic level from the input voltage using the family's VIL / VIH with hysteresis (Schmitt variants) or a mid-band snap at (VIL + VIH)/2 otherwise. Input load: `cin` (3.5 pF) to the IC's ground pin, leakage 1 µA max, ESD clamp diodes (`is` 1e-14, n 1) to the supply and ground pins unless the family is "tolerant" (`lvc`, `ttl`).
- **Digital output** `dout(level)`: push-pull source tied to the IC's **own supply pins**: high = supply pin through `rout_h`, low = ground pin through `rout_l`, edges are linear ramps of `tr`. Output current is drawn from / returned to the supply pins (KCL holds: the supply pin carries what the outputs source plus the quiescent `icc`). Open-drain outputs have no high side. Tri-state = both sides off (`roff` 1e9).
- **Supply pins**: an IC with VCC / VDD / VIN / GND / VSS pins draws `icc` (quiescent) between them. Below `vmin` (the family minimum) outputs go high-impedance and a Warning `W_SUPPLY` names the part and its supply voltage.
- **Readouts** (`Frame.extra[part]`): every behavioural type reports named live values (listed per type, e.g. `rpm`, `angle`, `T`, `state`). The editor shows them next to the symbol and the inspector lists them.
- **Interaction**: types marked *clickable* react to a click on the symbol in the live view (toggle, press-and-hold, step a knob). A click is an edit op `set_param(part, 'state', …)`, so an AI can do the same.

### 0.4 New diagnostic codes

| code | severity | when |
|---|---|---|
| `W_RATING` | Warning | a part exceeds a rating it was given (contact current, fuse voltage, coil voltage > 1.5 × nominal, motor stall time, Vce > BVceo…); names the part, the quantity, value and limit |
| `W_FUSE_BLOWN` | Warning | a fuse / breaker opened: "F1 blew at t = 12.3 ms (I = 3.1 A, I²t = 0.69 A²s)"; fix: "Click F1 to replace it, or raise irated" |
| `W_LATCH_MARGIN` | Warning | a latching relay switched on a pulse shorter than its datasheet minimum `pulse_min` |
| `W_LATCH_BOTH` | Warning | both coils of a dual-coil latching relay energised at once |
| `W_SUPPLY` | Warning | an IC's supply is below its minimum or above its absolute maximum |
| `W_NO_MODEL` | Warning | a placeholder part has no functional model (it only loads its supply) |

### 0.5 Logic families (used by every digital type with a `family` param)

| family | Vcc range | VIL / VIH | rout_h / rout_l (Ω, at 5 V) | tr | tpd (typ) | icc | notes |
|---|---|---|---|---|---|---|---|
| `hc` (default) | 2–6 V | 0.3 / 0.7 · Vcc | 50 / 40 | 6 ns | 9 ns | 2 µA | CMOS, clamps to Vcc |
| `hct` | 4.5–5.5 V | 0.8 / 2.0 V | 50 / 40 | 6 ns | 12 ns | 2 µA | TTL-compatible inputs |
| `ahc` | 2–5.5 V | 0.3 / 0.7 · Vcc | 25 / 20 | 3 ns | 5 ns | 2 µA | |
| `lvc` | 1.65–5.5 V | 0.35 / 0.65 · Vcc (≥ 2.7 V: 0.8 / 2.0 V) | 15 / 12 | 2 ns | 4 ns | 1 µA | inputs 5 V tolerant (no Vcc clamp) |
| `cd4000` | 3–18 V | 0.3 / 0.7 · Vdd | 500 · 5/Vdd | 50 ns · 5/Vdd | 100 ns · 5/Vdd | 1 µA | CD4xxx series |
| `ls` | 4.75–5.25 V | 0.8 / 2.0 V | 100 (VOH = Vcc − 1.5 V) / 25 | 8 ns | 10 ns | 4 mA | input low current −0.4 mA, tolerant |

Each digital type also takes `tpd` (overrides the family value), `vcc` (only for parts **without** supply pins, default 5) and `schmitt` (0/1, hysteresis 0.15 · Vcc around the thresholds).

---

# A. Priority types (implemented first by the engine)

## A1. `relay` — electromechanical relay (refines the DEVICES.md seed)

| variant | pins (in order) |
|---|---|
| `spdt` (default, 1 form C) | coil+, coil−, com, no, nc |
| `spst_no` (1 form A) | coil+, coil−, com, no |
| `spst_nc` (1 form B) | coil+, coil−, com, nc |
| `dpst_no` (2 form A) | coil+, coil−, com1, no1, com2, no2 |
| `dpdt` (2 form C) | coil+, coil−, com1, no1, nc1, com2, no2, nc2 |
| `4pdt` | coil+, coil−, com1, no1, nc1, … com4, no4, nc4 |
| `reed` | coil+, coil−, com, no (same physics, fast defaults below) |

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `vcoil` | 5 | V | B | nominal coil voltage |
| `rcoil` | 70 | Ω | B | coil resistance |
| `ron` | 0.05 | Ω | B | contact resistance |
| `t_op` | 5e-3 | s | B | operate time (armature travel to closed) |
| `t_rel` | 3e-3 | s | Q | release time |
| `vpick` | 0.75 · vcoil | V | Q | must-operate voltage |
| `vdrop` | 0.1 · vcoil | V | Q | must-release voltage |
| `lcoil` | 0.05 | H | A | coil inductance (armature open) |
| `lcoil_closed` | 1.5 · lcoil | H | A | coil inductance with the armature closed (L follows `a` linearly) |
| `roff` | 1e9 | Ω | A | open contact |
| `bounce` | 0 | s | A | contact bounce window (reed default 0.2e-3, power relay realistic 1e-3) |
| `diode` | 0 | 0/1 | Q | built-in coil suppression diode (cathode at coil+): makes the coil polarised |
| `polar` | 0 | 0/1 | A | polarised (magnet-biased) coil: only current coil+ → coil− operates |
| `imax` | 10 | A | Q | contact current rating (W_RATING) |
| `vmax` | 250 | V | A | contact voltage rating (W_RATING) |
| `state` | 0 | 0/1 | A | initial armature position (0 released) |

Reed defaults: `rcoil` 500, `vcoil` 5, `t_op` 0.5e-3, `t_rel` 0.1e-3, `ron` 0.15, `imax` 0.5, `lcoil` 5e-3.

**Physics (behavioural, coil exact).** The coil is `rcoil` in series with `L(a) = lcoil + (lcoil_closed − lcoil)·a` between coil+ and coil− (exact R + L; the L change is a param update at the armature breakpoints). Pick and drop are judged on coil **current**: `ipick = vpick/rcoil`, `idrop = vdrop/rcoil`, using |i| (or signed i when `polar` or `diode`). The armature target is 1 while |i| ≥ ipick, 0 while |i| ≤ idrop, unchanged in between (hysteresis). `a` moves per 0.3: NC contacts open at 0.4 · t_op after pick, NO contacts close at t_op (plus bounce), on release NO opens at 0.05 · t_rel and NC recloses at 0.6 · t_rel. A coil pulse shorter than the travel time reverses the armature mid-way (no NO closure). All poles move together. The suppression diode is a standard diode (is 1e-12, n 1.8) in parallel with the coil. Release with a diode is slower because the current decays through L/R — this emerges from the circuit, not from a param.

Readouts: `state` (0/1), `a`, `i_coil`. Clickable: no (drive the coil). W_RATING when contact current > imax or coil voltage > 1.5 · vcoil.

Quick fields (datasheet "Coil data" and "Contact data"): nominal voltage → `vcoil`; coil resistance → `rcoil` (or nominal power P → `rcoil = vcoil²/P`); must-operate voltage → `vpick`; must-release voltage → `vdrop`; operate / release time → `t_op` / `t_rel`; contact resistance → `ron`; rated load current → `imax`; contact form (1A / 1B / 1C / 2A / 2C) → variant.

## A2. `relay_latch` — bistable latching relay

| variant | pins (in order) |
|---|---|
| `single_coil` (default, SPDT) | coil+, coil−, com, no, nc |
| `single_coil_2p` (DPDT) | coil+, coil−, com1, no1, nc1, com2, no2, nc2 |
| `dual_coil` (SPDT) | set+, set−, reset+, reset−, com, no, nc |
| `dual_coil_2p` (DPDT) | set+, set−, reset+, reset−, com1, no1, nc1, com2, no2, nc2 |

"Set" = com–no closed (a = 1). "Reset" = com–nc closed (a = 0).

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `vcoil` | 5 | V | B | nominal set / reset voltage |
| `rcoil` | 125 | Ω | B | resistance of each coil |
| `t_op` | 3e-3 | s | B | set / reset (armature travel) time |
| `pulse_min` | 10e-3 | s | B | datasheet minimum pulse width (W_LATCH_MARGIN) |
| `state` | 0 | 0/1 | B | initial state (0 reset) |
| `vpick` | 0.75 · vcoil | V | Q | must set / must reset voltage |
| `ron` | 0.05 | Ω | Q | contact resistance |
| `lcoil` | 0.03 | H | A | coil inductance |
| `roff` | 1e9 | Ω | A | |
| `bounce` | 0 | s | A | |
| `imax` | 2 | A | Q | contact rating |

**Physics (behavioural, coils exact R + L).** `ipick = vpick/rcoil`. Single coil: current coil+ → coil− ≥ ipick drives `a` toward 1 (set), current ≤ −ipick drives toward 0 (reset); |i| < ipick: no drive. Dual coil: set current (set+ → set−) ≥ ipick drives toward 1, reset current ≥ ipick toward 0; currents of the wrong polarity do nothing (polarised magnet). `a` moves at 1/t_op while driven. **When the drive stops** with `a` mid-travel, the permanent magnet finishes the move to the nearer end: `a ≥ 0.5` continues to 1, `a < 0.5` falls back to 0 (so a too-short pulse does not switch, a just-long-enough one does). With no coil current the state is held indefinitely. If a pulse switched the relay but lasted less than `pulse_min`: `W_LATCH_MARGIN` "K2 set on a 4.1 ms pulse; datasheet minimum is 10 ms". Both coils driven at once: no movement and `W_LATCH_BOTH`. Contacts per 0.3 (NC opens at a = 0.4, NO closes at a = 0.95).

Readouts: `state`, `a`. Clickable: yes (manual toggle, like the test lever on real latching relays).

Quick fields: set / reset voltage → `vcoil`; coil resistance → `rcoil`; set time → `t_op`; minimum pulse width → `pulse_min`; contact resistance → `ron`; coil type (single / dual) and contact form → variant.

## A3. `ssr` — solid-state relay

Pins (all variants): in+, in−, out1, out2.

| variant | output | physics |
|---|---|---|
| `dc` (default) | MOSFET, out1 = drain (+), out2 = source (−) | on: `ron`; off: `roff`; reverse: body diode (is 1e-12, n 1.3) out2 → out1 |
| `ac` | triac (out1 = MT2, out2 = MT1), zero-cross | turns on only when the input is on **and** \|v_out\| < `vzc`; once on, conducts (on-state drop `vtm` + `ron`, both polarities) until \|i\| < `ih` **and** the input is off |
| `photomos` | two series MOSFETs (AC/DC, AQY21x-class) | on: `ron` both polarities; off: `roff` |

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `if_on` | 5e-3 | A | B | input current that turns the output on (datasheet "LED operate current", max) |
| `ron` | 0.1 | Ω | B | on resistance (ac: dynamic resistance above vtm) |
| `vf` | 1.2 | V | Q | input LED forward voltage at 10 mA |
| `if_off` | 0.4 · if_on | A | A | input current below which the output turns off |
| `t_on` | 1e-4 | s | Q | turn-on delay (dc / photomos; ac waits for zero cross) |
| `t_off` | 1e-4 | s | Q | turn-off delay |
| `vtm` | 1.0 | V | Q | ac on-state voltage (at low current) |
| `ih` | 50e-3 | A | A | ac holding current |
| `vzc` | 15 | V | A | ac zero-cross window |
| `roff` | 1e7 | Ω | A | off-state leakage (ac default 1e6: snubber leakage) |
| `imax` | 2 | A | Q | load current rating |

Input: an LED diode (n 2, `is` fitted so that V(10 mA) = vf) between in+ and in−. On / off by input current with hysteresis `if_on` / `if_off`, delays `t_on` / `t_off`. Readouts: `state`.

Quick fields: input trigger current, input forward voltage, load voltage, load current, on-resistance or on-state voltage drop, turn-on / turn-off time, zero-cross yes/no → variant.

## A4. `sw` — mechanical switches (refines the DEVICES.md seed)

| variant | pins (in order) | behaviour |
|---|---|---|
| `spst` (default) | com, a | latching toggle |
| `spdt` | com, a, b | state 0: com–a, 1: com–b |
| `toggle`, `slide` | com, a, b | as spdt (toggle lever / slide symbol) |
| `dpst` | com1, a1, com2, a2 | both poles together |
| `dpdt` | com1, a1, b1, com2, a2, b2 | both poles together |
| `push_no` | com, a | momentary: closed while pressed |
| `push_nc` | com, a | momentary: open while pressed |
| `tact4` | a1, a2, b1, b2 | tactile 6×6 / 12×12: a1–a2 always joined, b1–b2 always joined; pressed joins a to b |
| `micro` | com, nc, no | momentary SPDT (micro / limit switch): released com–nc, pressed com–no |
| `reed` | com, a | normally open, closed while "magnet present" (click toggles; `b_field` param optional) |
| `dip1`…`dip10` | com1, a1, com2, a2, … | n independent SPST; `state` is a bit mask (bit k = switch k+1 on) |
| `rotary` | com, p1 … p8 | single pole, `positions` (2–8) used; state 0…positions−1 joins com–p(state+1); break-before-make |

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `state` | 0 | – | B | position / bit mask |
| `ron` | 0.02 | Ω | B | contact resistance |
| `roff` | 1e9 | Ω | A | |
| `bounce` | 0 | s | Q | bounce window on closing (tactile realistic 2e-3) |
| `positions` | 8 | – | B (rotary) | number of rotary positions |
| `b_close` | 1e-3 | T | A (reed) | field that closes a reed switch when `b_field` ≥ it (release at 0.6 ×) |
| `b_field` | 0 | T | A (reed) | applied field (live) |
| `imax` | 0.05 / 3 | A | Q | rating: tact/push/dip 0.05, others 3 (W_RATING) |
| `t_break` | 1e-3 | s | A | break-before-make gap for spdt / rotary transitions |

Physics: contacts per 0.3. Clickable: toggles, cycles (rotary), holds while pressed (push_*, tact4, micro); a DIP click toggles the switch under the pointer. Readouts: `state`.

Quick fields: contact rating (V, A), contact resistance, bounce time, positions, form (SPST / SPDT / DPDT, NO / NC, momentary / latching) → variant.

## A5. `encoder` — mechanical quadrature rotary encoder (EC11-class)

| variant | pins |
|---|---|
| `3pin` (default) | A, C, B |
| `5pin` | A, C, B, S1, S2 (push switch, NO) |

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `ppr` | 20 | – | B | pulses per revolution per channel |
| `pos` | 0 | detents | B | shaft position (live) |
| `detents` | 20 | – | Q | detents per revolution |
| `rpm` | 0 | rpm | A | if ≠ 0 the shaft turns continuously (demo / test stimulus); sign = direction |
| `ron` | 2 | Ω | A | contact resistance |
| `roff` | 1e9 | Ω | A | |
| `bounce` | 0 | s | A | |
| `push` | 0 | 0/1 | A | push switch state (5pin) |

Physics: shaft angle θ (rad). Phase φ = frac(θ · ppr / 2π). A–C closed while φ ∈ [0.25, 0.75), B–C closed while frac(φ + 0.25) ∈ [0.25, 0.75); at a detent (φ = 0) both are open. One click or scroll step moves `pos` by ±1 detent and turns θ smoothly over 20 ms, so the A/B edges appear in the right order and time. S1–S2 is a push_no contact. Clickable: yes (left = CW, right = CCW, middle press = push). Readouts: `pos`, `angle`.

Quick fields: pulses per revolution, detents, switch yes/no → variant, contact rating.

## A6. `amux` — analog switches and multiplexers (refines the DEVICES.md seed)

| variant | pins (in order) | function |
|---|---|---|
| `1x8` (default, 4051) | Y0…Y7, Z, S0, S1, S2, EN, VDD, VSS, VEE | Z ↔ Y(S2 S1 S0) |
| `1x4` | Y0…Y3, Z, S0, S1, EN, VDD, VSS | Z ↔ Y(S1 S0) |
| `1x16` (4067) | Y0…Y15, Z, S0…S3, EN, VDD, VSS | Z ↔ Y(S3…S0) |
| `2x4` (4052) | X0…X3, Y0…Y3, X, Y, S0, S1, EN, VDD, VSS, VEE | X ↔ X(S1 S0) and Y ↔ Y(S1 S0) |
| `3x2` (4053) | X0, X1, Y0, Y1, Z0, Z1, X, Y, Z, S0, S1, S2, EN, VDD, VSS, VEE | X ↔ X(S0), Y ↔ Y(S1), Z ↔ Z(S2) |
| `spst_quad` (4066) | Y0, Z0, C0, Y1, Z1, C1, Y2, Z2, C2, Y3, Z3, C3, VDD, VSS | Yk ↔ Zk while Ck high |
| `spst` (TS5A3166-class) | NO, COM, IN, VDD, GND | COM ↔ NO while IN high (`nc` = 1 inverts) |
| `spdt` (TS5A3159-class) | NO, NC, COM, IN, VDD, GND | IN low: COM ↔ NC, high: COM ↔ NO |
| `dual_spdt` | NO1, NC1, COM1, IN1, NO2, NC2, COM2, IN2, VDD, GND | two independent SPDT |

EN is **active low** (`en_high` = 1 makes it active high); EN inactive opens every channel. VSS is the logic ground; **VEE** is the most negative analog rail (4051/4052/4053; tie to VSS for single supply). Variants without VEE use VSS as the analog rail.

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `ron` | 100 | Ω | B | on resistance at the supply where it was specified |
| `family` | `hc` | – | B | logic thresholds (§0.5); `cd4000` for CD405x/4066 |
| `roff` | 1e9 | Ω | A | off resistance (leakage) |
| `ron_vdd` | 5 | V | Q | supply at which `ron` is specified; ron scales by (ron_vdd / (VDD − VEE))^0.8 |
| `ron_flat` | 0.3 | – | A | on-resistance rise at the rails: ron(v) = ron · (1 + ron_flat · (2(v − vmid)/(VDD − VEE))²) |
| `tsw` | 1e-7 | s | Q | switching time (ton/toff) |
| `t_bbm` | 1e-8 | s | A | break-before-make gap |
| `cs` | 5e-12 | F | A | channel capacitance (each Y/X/NO/NC pin to VSS) |
| `cd` | 25e-12 | F | A | common pin capacitance |
| `qinj` | 2e-12 | C | A | charge injected into the common pin at each switch event |
| `icc` | 1e-6 | A | A | supply current |
| `en_high` | 0 | 0/1 | A | EN polarity |
| `nc` | 0 | 0/1 | A | spst: normally closed |

Physics (behavioural): select and enable pins pass through `din` (§0.3, thresholds relative to VSS with the VDD supply); the decoded channel(s) are joined to the common pin by `contact(ron(v), roff)` with the transition per `tsw` and `t_bbm`. Signals outside [VEE, VDD] are clamped by ESD diodes. Supply current `icc` VDD → VSS. Readouts: `ch` (selected channel per section).

Quick fields: Ron (and the supply it is given at), supply range, ton/toff, charge injection, channel capacitance, logic family (CD4000 / HC / LV).

## A7. `opto` — optocouplers and opto-interrupters (refines the DEVICES.md seed)

| variant | pins (in order) |
|---|---|
| `transistor` (default, PC817 / EL357) | anode, cathode, collector, emitter |
| `transistor_b` (4N25 / 4N35, base brought out) | anode, cathode, collector, emitter, base |
| `darlington` (4N32 / TLP627) | anode, cathode, collector, emitter |
| `triac` (MOC3021 random phase) | anode, cathode, mt1, mt2 |
| `triac_zc` (MOC3041 zero cross) | anode, cathode, mt1, mt2 |
| `logic` (6N137 / HCPL-2601, open-collector, active low) | anode, cathode, vcc, out, gnd, en |
| `slot` (photo-interrupter, ITR9608) | anode, cathode, collector, emitter |
| `reflective` (TCRT5000 / ITR20001) | anode, cathode, collector, emitter |

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `ctr` | 1.0 | A/A | B | current transfer ratio at `if_test` (100 %); darlington 5, slot 0.2, reflective 0.05 |
| `vf` | 1.2 | V | B | LED forward voltage at `if_test` |
| `if_test` | 10e-3 | A | Q | current at which ctr and vf are specified |
| `bf` | 300 | – | A | output transistor current gain (photocurrent = ctr · if / bf into its base) |
| `tr` | 4e-6 | s | Q | output rise/fall time (photocurrent low-pass τ = tr / 2.2); darlington 60e-6 |
| `iceo` | 1e-8 | A | A | dark current |
| `bvceo` | 70 | V | A | W_RATING |
| `ctr_exp` | 0 | – | A | CTR nonlinearity: ctr(if) = ctr · (if / if_test)^ctr_exp |
| `blocked` | 0 | 0/1 | B (slot) | slot interrupted (clickable) |
| `reflect` | 1 | 0…1 | B (reflective) | reflectance of the target (live slider) |
| `ift` | 10e-3 | A | B (triac) | LED trigger current |
| `ih` | 1e-4 | A | A (triac) | holding current |
| `vtm` | 1.8 | V | A (triac) | on-state voltage (at 100 mA) |
| `vinh` | 20 | V | A (triac_zc) | zero-cross inhibit voltage |
| `if_th` | 5e-3 | A | B (logic) | LED threshold for the logic output |
| `tp` | 50e-9 | s | A (logic) | propagation delay |

**Physics.** Input: LED diode (n 2, `is` fitted to vf @ if_test) anode → cathode, plus junction capacitance 30 pF. The LED current is low-pass filtered (τ = tr/2.2) into `if_f`.
- *transistor / transistor_b / slot / reflective*: the output is an NPN (Gummel-Poon subset, `is` 1e-14, `bf`, `br` 1, cjc 5 pF) whose base receives photocurrent `i_ph = ctr(if_f) · if_f / bf · k` with k = 1 (transistor), `(1 − blocked)` (slot), `reflect` (reflective), plus `iceo / bf`. Without a base pin the base is internal (open). Saturation, Vce(sat) ≈ 0.1–0.2 V and the speed-up from a base resistor (transistor_b) emerge from the BJT model.
- *darlington*: two NPNs in Darlington; photocurrent into the first base, `ctr` measured at the output.
- *triac / triac_zc*: output triac between mt1 and mt2 (§B thyristor model `triac` with igt replaced by the LED condition): fires when if_f ≥ ift (zc: only while |v(mt2) − v(mt1)| < vinh), stays on until |i| < ih; on-state = antiparallel diodes with drop `vtm` at 100 mA.
- *logic*: an open-collector output (NPN to gnd, `vce_sat` 0.4 V) on while if_f ≥ if_th **and** en is high (or open: 10 kΩ internal pull-up to vcc), after `tp`. vcc → gnd draws 7 mA.

Readouts: `if`, `ic` (or `state`). Clickable: slot (blocks / unblocks).

Quick fields: CTR (min / typ at IF and VCE), IF test current, VF at IF, VCE(sat), tr/tf, isolation voltage (info), BVCEO; triac: IFT, IH, VTM, zero cross yes/no.

## A8. `fuse` — fuses and breakers (refines the DEVICES.md entry)

Pins: a, b (two-pin, stretchable). Variants: none (legacy: instantaneous above `itrip`), `fast`, `slow`, `breaker`, `thermal` (thermal cut-off, one-shot on temperature).

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `irated` | 1 | A | B | rated current In |
| `r` | 0.1 / irated^1.3 | Ω | Q | cold resistance (legacy default 0.01) |
| `itrip` | 1.5 · irated | A | A | steady-state melting current (legacy key, legacy default 1) |
| `i2t` | fast 0.7 · irated², slow 20 · irated² | A²s | Q | melting I²t (adiabatic) |
| `vrated` | 250 | V | Q | voltage rating (W_RATING if exceeded after blowing) |
| `r_hot` | 4 | × | A | resistance ratio at the melting point |
| `roff` | 1e9 | Ω | A | blown |
| `imag` | 10 · irated | A | Q (breaker) | magnetic (instant) trip current |
| `t_open` | 98 | °C | B (thermal) | thermal cut-off temperature (uses `T` of a linked part or `t_amb`) |
| `link` | – | part id | A (thermal) | part whose temperature the thermal cut-off senses (e.g. a transformer or resistor with a thermal node) |
| `blown` | 0 | 0/1 | A | state (click resets) |

**Physics (behavioural).** Melting energy state W (A²s): `dW/dt = i² · r(W)/r − W/τ` with `τ = i2t / itrip²`; the fuse blows when W ≥ i2t, i.e. never below `itrip` in steady state, after t ≈ i2t / i² for large overloads (adiabatic). Resistance rises with heating: `r(W) = r · (1 + (r_hot − 1) · W / i2t)`. Blowing switches to `roff` over 1 µs and issues `W_FUSE_BLOWN`. `breaker`: the same thermal element plus instant trip at |i| ≥ imag; resettable. Legacy (no variant): opens when |i| > itrip, as in DEVICES.md. Clicking a blown fuse or breaker replaces / resets it (`blown` = 0, W = 0). Readouts: `w` (fraction of i2t), `blown`.

Quick fields (fuse datasheet "Electrical characteristics"): rated current, rated voltage, cold resistance (or voltage drop at In), nominal melting I²t, speed (F / T) → variant, breaking capacity (info).

## A9. `pptc` — resettable PTC fuse (polyfuse)

Pins: a, b (two-pin, stretchable). Variants: none.

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `ihold` | 0.5 | A | B | hold current at 25 °C |
| `itrip` | 1.0 | A | B | trip current at 25 °C |
| `r_min` | 0.15 | Ω | Q | initial resistance (min) |
| `r1max` | 0.6 | Ω | Q | resistance 1 h after a trip (max) |
| `t_trip` | 0.1 | s | Q | time to trip at `i_ttrip` |
| `i_ttrip` | 8 · itrip | A | Q | current for `t_trip` |
| `vmax` | 15 | V | Q | W_RATING |
| `t_sw` | 125 | °C | A | switching temperature of the polymer |
| `t_amb` | 25 | °C | A | |

**Physics (behavioural, thermal).** Thermal node per 0.3. Resistance: `log R(T) = log r_ref + 5 · log(10) · σ((T − t_sw)/3 K)` (a five-decade rise over ~10 K, σ = logistic), with `r_ref = (r_min + r1max)/2`. Derived thermal constants: `rth = (t_sw − 6 − t_amb) / (((ihold + itrip)/2)² · r_ref)`, `cth = i_ttrip² · r_ref · t_trip / (t_sw − t_amb)`. Tripping, the low tripped current (P = (T − t_amb)/rth ≈ 0.5–1 W) and reset after the fault is removed all follow from the thermal loop; the device resets slowly as it cools. Readouts: `T`, `r`, `tripped` (R > 100 · r_ref).

Quick fields: Ihold, Itrip, Vmax, Imax (info), Rmin, R1max, time to trip (s at A), Pd typ (info).

## A10. `ntc` — NTC thermistor

Pins: a, b (two-pin). Variants: `sensor` (default), `icl` (power NTC inrush-current limiter).

| param | default (sensor / icl) | unit | tier | meaning |
|---|---|---|---|---|
| `r25` | 10000 / 5 | Ω | B | resistance at `t_ref` |
| `beta` | 3950 / 2800 | K | B | B-constant (B25/50 or B25/85) |
| `t_amb` | 25 | °C | B | ambient temperature (live slider) |
| `dissipation` | 2e-3 / 0.012 | W/K | Q | dissipation constant δ (rth = 1/δ) |
| `tau` | 10 / 60 | s | Q | thermal time constant (cth = tau · δ) |
| `t_ref` | 25 | °C | A | |
| `sh_a`, `sh_b`, `sh_c` | 0 | – | A | Steinhart–Hart coefficients; used instead of beta when sh_b ≠ 0: 1/T = a + b·ln R + c·ln³R |
| `pmax` | 0.2 / 2.5 | W | A | W_RATING |

Physics: `R(T) = r25 · exp(beta · (1/T − 1/T_ref))` (kelvin), thermal node per 0.3 with self-heating `P = v²/R`. Inrush limiting (icl) emerges: cold R limits the first surge, self-heating lowers R. Readouts: `T`, `r`.

Quick fields: R25, B-value (and its temperature pair), tolerance (info), dissipation constant, thermal time constant, max power.

## A11. `ptc` — PTC thermistor (ceramic switching and silicon linear)

Pins: a, b (two-pin). Variants: `switching` (default, ceramic BaTiO3 / PTC heater / overcurrent PTC), `linear` (silicon KTY81/82, KTY83).

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `r25` | 100 (switching) / 1000 (linear) | Ω | B | resistance at 25 °C |
| `t_amb` | 25 | °C | B | |
| `t_c` | 80 | °C | B (switching) | reference (Curie / switching) temperature where R = 2 · r_min |
| `slope` | 0.15 | 1/K | Q (switching) | logarithmic slope above t_c: R rises by e per 1/slope K |
| `r_max_ratio` | 1e4 | × | A (switching) | ceiling R / r25 |
| `alpha` | 7.88e-3 | 1/K | Q (linear) | KTY: R = r25 · (1 + α ΔT + β ΔT²), ΔT = T − 25 °C |
| `beta2` | 1.937e-5 | 1/K² | Q (linear) | |
| `dissipation` | 5e-3 | W/K | Q | |
| `tau` | 20 | s | Q | |

Physics: switching: `R(T) = r25 · exp(−0.01·(T − 25))` below t_c (slight NTC region, r_min ≈ r25 at t_c), `R = 2·r_min·exp(slope·(T − t_c))` above, capped at r_max_ratio · r25; thermal node with self-heating (so a series PTC limits current, a PTC heater self-regulates). Linear: polynomial above, thermal node. Readouts: `T`, `r`.

## A12. `rtd` — platinum / nickel RTD

Pins: a, b (two-pin; 3/4-wire sensing is drawn with extra wires to the same pins). Variants: `pt100` (default), `pt1000`, `ni1000`.

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `r0` | 100 / 1000 / 1000 | Ω | B | resistance at 0 °C |
| `t_amb` | 25 | °C | B | measured temperature (live) |
| `cvd_a` | 3.9083e-3 | 1/K | A | Callendar–Van Dusen A (Ni1000: 5.485e-3) |
| `cvd_b` | −5.775e-7 | 1/K² | A | (Ni1000: 6.65e-6) |
| `cvd_c` | −4.183e-12 | 1/K⁴ | A | below 0 °C only (Ni1000: 0) |
| `dissipation` | 2e-3 | W/K | A | self-heating |
| `tau` | 3 | s | A | |

Physics: `R = r0 · (1 + A·T + B·T² + C·(T − 100)·T³)` (C term below 0 °C), thermal node. Readouts: `T`, `r`.

## A13. `tcouple` — thermocouple

Pins: +, − (two-pin, vertical). Variants: `K` (default), `J`, `T`, `E`, `N`.

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `t_hot` | 100 | °C | B | measuring-junction temperature (live) |
| `t_cold` | 25 | °C | B | reference (cold) junction temperature |
| `r` | 10 | Ω | A | loop resistance |

Physics: voltage source `E(t_hot) − E(t_cold)` (NIST ITS-90 reference polynomials for the type, mV → V) in series with `r`. Type K ≈ 41 µV/K near room temperature.

## A14. `xtal` — quartz crystal (Butterworth–Van Dyke)

| variant | pins (in order) |
|---|---|
| `2pin` (default, HC-49 / 2-pad SMD / 32.768 kHz tuning fork) | x1, x2 |
| `4pin` (3225 / 2520 / 2016 SMD, pads 1/3 crystal, 2/4 case) | x1, x2, case1, case2 |

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `freq` | 16e6 | Hz | B | nominal frequency (at load capacitance `cl`) |
| `cl` | 18e-12 | F | B | load capacitance the frequency is specified at |
| `esr` | 40 | Ω | B | equivalent series resistance (motional R1) |
| `c0` | 3e-12 | F | Q | shunt capacitance |
| `cm` | 7e-15 | F | Q | motional capacitance C1 (32.768 kHz preset: 2.5e-15, esr 50e3, c0 1.2e-12, cl 12.5e-12) |
| `ppm` | 0 | ppm | A | frequency offset (tolerance / stability) |
| `drive_max` | 100e-6 | W | A | maximum drive level (W_RATING) |
| `i0` | 0 | A | A | initial motional current (start-up kick for the live view; 0 = noise start) |
| `ccase` | 0.5e-12 | F | A | each crystal pin to case (4pin) |

**Physics (exact).** BVD network between x1 and x2: `c0` in parallel with series `Lm, cm, esr`. `fs = freq·(1 + ppm·1e-6) / (1 + cm / (2·(c0 + cl)))` (so the crystal oscillates at `freq` when loaded with `cl`), `Lm = 1 / ((2π fs)² · cm)`. 4pin adds `ccase` from x1 and x2 to the case pins. Q = 1/(2π fs cm esr) is typically 10⁴–10⁵, so start-up takes thousands of cycles: the live view starts the motional branch with `i0` (default: automatic, 1 % of the steady-state current estimate, flagged in the inspector as "kick-started") and the engine uses ≥ 40 points per period. Readouts: `f_osc` (measured from zero crossings of the motional current), `p_drive`.

Quick fields: nominal frequency, load capacitance CL, ESR (max), shunt capacitance C0, motional capacitance C1 (if given), frequency tolerance and stability (ppm), drive level.

## A15. `resonator` — ceramic resonator

| variant | pins (in order) |
|---|---|
| `2pin` | a, b |
| `3pin` (default, built-in load caps, CSTCE / CSTLS-G) | in, gnd, out |

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `freq` | 8e6 | Hz | B | oscillation frequency |
| `rm` | 10 | Ω | Q | motional resistance |
| `c0` | 20e-12 | F | Q | shunt capacitance |
| `cm` | 2e-12 | F | A | motional capacitance |
| `cl_int` | 15e-12 | F | B (3pin) | each built-in load capacitor (in–gnd, out–gnd) |
| `tol` | 0.5 | % | A | |

Physics (exact): BVD as `xtal` between a / in and b / out (`Lm` from `freq` with the internal or external load), 3pin adds `cl_int` from in and out to gnd. Q ≈ 1000 so start-up is fast.

## A16. `xo` — oscillator module (XO / TCXO / VCXO / MEMS)

IC box. Pins: `xo`, `tcxo`, `mems`: EN, GND, OUT, VDD (package order 1–4); `vcxo`: VC, GND, OUT, VDD.

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `freq` | 25e6 | Hz | B | output frequency |
| `vdd_min` | 1.6 | V | Q | minimum supply |
| `idd` | 5e-3 | A | Q | supply current (at freq; scales with freq) |
| `ppm` | 0 | ppm | A | offset |
| `duty` | 0.5 | – | A | |
| `tr` | 2e-9 | s | Q | output edge time (xo / mems) |
| `rout` | 30 | Ω | A | output resistance |
| `startup` | 2e-3 | s | Q | start-up time after VDD / EN |
| `en_mode` | 1 | – | A | 1 = EN high enables, tri-state when low; 0 = EN ignored |
| `vpp` | 0.8 | V | B (tcxo) | clipped-sine amplitude (DC-coupled at VDD/2) |
| `pull` | 100 | ppm | B (vcxo) | pull range at VC = 0 / VDD (linear around VDD/2) |
| `jitter` | 0 | s rms | A | period jitter |

Physics (behavioural): when V(VDD) ≥ vdd_min and EN enabled, after `startup`, OUT is a square wave (xo, mems) with `tr` edges or a clipped sine (tcxo) through `rout`, referenced to VDD / GND; supply current `idd` plus the output load current. Edges are engine breakpoints. vcxo: `f = freq · (1 + pull·1e-6 · (V(VC) − VDD/2)/(VDD/2))`. Readouts: `f`.

## A17. `dcmotor` — brushed DC motor (and fans, vibration motors, gear motors)

Pins: +, − (two-pin, vertical, stretchable). Variants: `brushed` (default), `fan`, `vibration`, `gear`.

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `v_rated` | 12 | V | B | rated voltage |
| `rpm_noload` | 3000 | rpm | B | no-load speed at v_rated |
| `i_stall` | 1.0 | A | B | stall current at v_rated |
| `i_noload` | 0.05 | A | Q | no-load current at v_rated |
| `l` | 1e-3 | H | Q | armature inductance |
| `tau_mech` | 0.05 | s | Q | mechanical time constant (start-up to 63 %) |
| `t_load` | 0 | N·m | B | load torque (live slider; fan: load ∝ ω², see below) |
| `gear` | 1 | – | B (gear) | gear ratio (output speed = motor speed / gear) |
| `ripple` | 0 | – | A | commutation current ripple depth (0…0.3) |
| `segments` | 3 | – | A | commutator segments (ripple at segments·2·rpm/60 Hz) |
| `i_max` | 2 · i_stall | A | A | W_RATING (stalled too long: > 2 s at > 0.8 · i_stall) |

Derived (exact equations from the Basic / Quick fields): `R = v_rated / i_stall`, `ω0 = rpm_noload · 2π/60`, `ke = kt = (v_rated − i_noload·R) / ω0`, viscous friction `b = kt · i_noload / ω0`, inertia `J = tau_mech · (b + ke·kt/R)`.

**Physics (behavioural, electrical part exact).** `v = R·i + L·di/dt + ke·ω`, `J·dω/dt = kt·i − b·ω − T_load`, with `T_load = t_load · sign(ω)` (brushed / gear / vibration) or `t_load_fan = (kt·i_noload)·(ω/ω0)²` extra aerodynamic load (fan, so a fan at rated voltage draws its rated current). Reversing the voltage reverses the motor; the back-EMF is a real generator (spinning the motor via `rpm` forcing is not supported in Basic). `ripple` adds `i·ripple·sin(segments·2·θ)` to the back-EMF term. Readouts: `rpm` (output shaft), `torque`, `p_mech`, `eff`. The symbol rotates its rotor mark at the live speed.

Quick fields: rated voltage, no-load speed and current, rated (load) speed / torque / current (fits `b`, optional), stall torque and current, terminal resistance (overrides `R`), armature inductance, rotor inertia (overrides `J`), gear ratio.

## A18. `stepper` — stepper motor

| variant | pins (in order) |
|---|---|
| `bipolar` (default, 4 wire, NEMA 17) | a+, a−, b+, b− |
| `unipolar6` (6 wire) | a1, acom, a2, b1, bcom, b2 |
| `unipolar5` (5 wire, 28BYJ-48; common joined) | com, a1, b1, a2, b2 |

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `steps` | 200 | per rev | B | full steps per revolution (28BYJ-48: 32 with gear 63.68) |
| `r_phase` | 2.8 | Ω | B | winding resistance (unipolar: per half winding) |
| `i_rated` | 1.0 | A | B | rated phase current |
| `t_hold` | 0.4 | N·m | Q | holding torque (two phases at i_rated) |
| `l_phase` | 3e-3 | H | Q | winding inductance |
| `j` | 5.4e-6 | kg·m² | Q | rotor inertia |
| `t_detent` | 0.02 | N·m | A | detent torque |
| `b` | 1e-4 | N·m·s | A | viscous damping |
| `t_load` | 0 | N·m | B | load torque (live) |
| `gear` | 1 | – | Q | gear ratio |

**Physics (behavioural, windings exact R + L).** Two phases A, B; rotor electrical angle `θe = Nr·θ`, `Nr = steps/4`. Phase current: bipolar `iA = i(a+)`, unipolar `iA = i(a1) − i(a2)` (centre-tapped half windings each `r_phase`, `l_phase`, mutually coupled k = 0.99). `kt = t_hold / (√2 · i_rated)`. Back-EMF `eA = −kt·ω·sin θe`, `eB = kt·ω·cos θe` (per full winding; halves get half). Torque `T = kt·(−iA·sin θe + iB·cos θe) − t_detent·sin(4θe)`. `J·dω/dt = T − b·ω − t_load·sign(ω)`. Full / half / micro-stepping, resonance, missed steps at high rate and the current drop at speed (L/R) all emerge. Readouts: `angle` (deg, output shaft), `rpm`, `step` (rounded electrical position), `missed` (steps lost vs. commanded, for drivers that report a command).

Quick fields: step angle (1.8° → steps 200), rated current, phase resistance, phase inductance, holding torque, detent torque, rotor inertia, gear ratio, wiring (bipolar / unipolar 5 or 6 wire) → variant.

## A19. `servo` — RC hobby servo

Pins: sig, vcc, gnd (box). Variants: `analog` (default), `digital`, `continuous` (360°).

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `range` | 180 | ° | B | travel for pw_min → pw_max |
| `speed` | 600 | °/s | B | slew rate at no load (0.1 s / 60°) |
| `pw_min` | 1e-3 | s | Q | pulse width at 0° |
| `pw_max` | 2e-3 | s | Q | pulse width at full range |
| `v_min` | 4.0 | V | Q | minimum supply |
| `i_idle` | 6e-3 | A | Q | idle supply current |
| `i_stall` | 0.8 | A | Q | stall current |
| `angle` | 90 | ° | A | initial angle |
| `vth` | 1.5 | V | A | signal threshold (3.3 V and 5 V logic both work) |
| `deadband` | 4e-6 | s | A | |

Physics (behavioural): measures each high pulse on sig (threshold vth, 10 kΩ input); target `= (pw − pw_min)/(pw_max − pw_min) · range` (continuous: speed ∝ (pw − 1.5 ms)); the horn moves toward the target at up to `speed · (V(vcc)/5 V)` with a P loop. Supply current from vcc to gnd: `i_idle + i_stall · min(1, |error| / 10°)` while moving (analog servos relax when pulses stop for > 25 ms; digital ones hold, drawing `i_idle + 0.1 · i_stall`). Below v_min it stops and W_SUPPLY. Readouts: `angle`, `target`.

## A20. `bldc` — brushless DC motor (3-phase, sensorless or Hall)

Pins: u, v, w [, ha, hb, hc, hvcc, hgnd] (box). Variants: `sensorless` (default), `hall` (adds the Hall outputs, open drain, powered from hvcc/hgnd).

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `kv` | 1000 | rpm/V | B | velocity constant |
| `r_phase` | 0.1 | Ω | B | phase resistance (line-to-line / 2) |
| `poles` | 14 | – | B | magnet poles |
| `l_phase` | 20e-6 | H | Q | |
| `j` | 2e-6 | kg·m² | Q | |
| `t_load` | 0 | N·m | B | |
| `emf` | `trap` | – | A | back-EMF shape: `trap` or `sine` |

Physics: three star-connected phases R + L + back-EMF `e_k = ke·ω·f(θe − k·120°)`, ke = 60/(2π·kv), torque = Σ e_k·i_k / ω; Hall outputs from θe (120° spacing). Readouts: `rpm`, `torque`.

## A21. `solenoid` — linear solenoid, valve, lock

Pins: +, − (two-pin). Variants: `pull` (default), `push`, `valve`, `lock` (same physics, different symbol and readout label).

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `v_rated` | 12 | V | B | |
| `r` | 24 | Ω | B | coil resistance |
| `stroke` | 5e-3 | m | B | travel |
| `l_out` | 20e-3 | H | Q | inductance, plunger out |
| `l_in` | 60e-3 | H | Q | inductance, plunger in |
| `t_move` | 10e-3 | s | Q | pull-in travel time at v_rated |
| `i_pull` | 0.7 · v_rated / r | A | Q | pull-in current |
| `i_release` | 0.3 · v_rated / r | A | A | drop-out current (spring) |

**Physics (behavioural, coil exact).** Plunger position x ∈ [0, stroke]. Flux linkage `λ = L(x)·i`, `L(x) = l_out + (l_in − l_out)·x/stroke`; `v = r·i + dλ/dt = r·i + L·di/dt + i·L'·dx/dt`, which produces the characteristic current dip when the plunger moves. Force `F = ½ i² L'` against a spring with preload `F0 = ½ i_pull² L'` and stiffness set so that at full stroke the hold force equals `½ i_release² L'`. Mass from `t_move`: `m = F_net · t_move² / (2·stroke)` at v_rated. End stops are inelastic. Readouts: `x` (mm), `state` (in / out).

## A22. `buzzer` — buzzers and sounders

Pins: +, − (two-pin, vertical). Variants: `magnetic` (default, passive electromagnetic transducer), `piezo` (passive piezo element), `active` (self-oscillating, magnetic), `active_piezo`.

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `f0` | 2700 / 4000 | Hz | B | resonant (or internal) frequency |
| `v_rated` | 5 | V | B | rated voltage (active) |
| `i_rated` | 30e-3 | A | B | rated current (active; magnetic: at rated square drive) |
| `r` | 16 | Ω | Q | magnetic: coil resistance |
| `l` | 1.5e-3 | H | A | magnetic: coil inductance |
| `c` | 20e-9 | F | Q | piezo: capacitance |
| `q` | 8 | – | A | mechanical Q of the resonance |
| `v_min` | 3 | V | A | active: minimum operating voltage |

Physics: *magnetic*: `r` + `l` in series with a motional parallel RLC tuned to `f0` with quality `q` (electrical equivalent of the diaphragm). *piezo*: BVD network (C0 = `c`, motional branch at f0, Q = q). *active / active_piezo*: polarised; reverse = open (internal diode); above v_min it draws `i_rated · (V/v_rated)` as a resistor with a 2 % ripple at f0 (the internal oscillator). All variants report `spl` (relative sound level from the AC current component near f0, 0…1) and `f` (dominant frequency); the app may play the tone.

## A23. `speaker` — moving-coil loudspeaker

Pins: +, − (two-pin, vertical).

| param | default | unit | tier | meaning |
|---|---|---|---|---|
| `z` | 8 | Ω | B | nominal impedance |
| `re` | 0.8 · z | Ω | Q | DC voice-coil resistance |
| `le` | 0.1e-3 | H | Q | voice-coil inductance |
| `fs` | 150 | Hz | B | resonance frequency |
| `qms` | 3 | – | A | mechanical Q |
| `qes` | 0.8 | – | A | electrical Q |
| `p_rated` | 1 | W | B | W_RATING |

Physics (exact network, Thiele–Small electrical equivalent): `re + le` in series with a parallel `Res ∥ Lces ∥ Cmes` where `Res = re·qms/qes`, `Lces = Res / (2π fs qms)`, `Cmes = qms / (2π fs Res)`. Readouts: `p` (real power), `spl` relative.

## A24. Electromechanical summary table

| type | variants | pins | key params | physics |
|---|---|---|---|---|
| `relay` | spdt, spst_no, spst_nc, dpst_no, dpdt, 4pdt, reed | coil+, coil−, per pole com, no [, nc] | vcoil, rcoil, ron, t_op | coil R + L, current pick/drop hysteresis, armature with break-before-make, bounce |
| `relay_latch` | single_coil, single_coil_2p, dual_coil, dual_coil_2p | coil± or set±, reset±, poles | vcoil, rcoil, t_op, pulse_min, state | bistable armature, magnet finishes the move, holds unpowered |
| `ssr` | dc, ac, photomos | in+, in−, out1, out2 | if_on, ron | LED input with hysteresis; MOSFET / zero-cross triac / bidirectional MOSFET output |
| `sw` | spst … rotary (20) | com, a [, b] per pole | state, ron | contacts, momentary / latching, bounce, break-before-make |
| `encoder` | 3pin, 5pin | A, C, B [, S1, S2] | ppr, pos | quadrature contacts from shaft angle |
| `amux` | 1x8, 1x4, 1x16, 2x4, 3x2, spst_quad, spst, spdt, dual_spdt | channels, common, selects, EN, supplies | ron, family | decoded selects, ron(v), clamps, charge injection |
| `opto` | transistor, transistor_b, darlington, triac, triac_zc, logic, slot, reflective | anode, cathode, outputs | ctr, vf | LED → filtered photocurrent → BJT base / triac trigger / logic |
| `fuse` | fast, slow, breaker, thermal | a, b | irated, i2t | I²t thermal melting with cooling, hot resistance, click to replace |
| `pptc` | – | a, b | ihold, itrip | polymer PTC thermal loop, trips and resets |
| `ntc`, `ptc`, `rtd`, `tcouple` | see above | a, b / +, − | r25, beta / r0 / type | R(T) with self-heating; thermocouple EMF |
| `xtal`, `resonator`, `xo` | see above | x1, x2 [, case] / in, gnd, out / EN, GND, OUT, VDD | freq, cl, esr | BVD exact; oscillator module behavioural |
| `dcmotor`, `stepper`, `servo`, `bldc`, `solenoid` | see above | | | electrical exact + mechanical ODE |
| `buzzer`, `speaker` | see above | +, − | f0 / z, fs | electrical equivalents of the transducers |
