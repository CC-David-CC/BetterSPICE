# Device types (contract for `.bsc`, engine, editor symbols)

Pin order is fixed per type. Pin currents are reported **into** the part. Defaults apply when a key is missing.

## Passive and sources

| type | pins | params (default) | notes |
|---|---|---|---|
| `res` | a, b | `r` (1000) | |
| `cap` | a, b | `c` (1e-6), `ic` (none), `esr` (0) | |
| `ind` | a, b | `l` (1e-3), `ic` (none), `dcr` (0) | |
| `wireseg` | a, b | `len` (1 m), size: `mm2` (0.5) or `awg` or `d` (m), `material` cu / al, `temp` (20 °C) | plain wire: R = ρ(T)·len/A, L = 2e-7·len·(ln(2 len/r) − 0.75); simulates and exports as L + series R |
| `pot` | a, b, wiper | `r` (10000), `pos` (0.5), `r_end` (0.005·r, at each end) | variant sets the taper: `log` (audio), `rlog` (reverse log), else linear (`lin`, `trimmer`, `slide`, `rheostat`) |
| `xfmr` | p1, p2, s1, s2 | `lp` (1e-3), `ratio` (1), `k` (0.999) | coupled inductors |
| `xfmr_wdg` | one pin per terminal of every winding (named in `windings`) | `windings` (list), `core` (`lp`, `al`, `geom`), `lp` (1e-3), `k` (0.999), `al`, `ae`, `le`, `mur`, `lg`, `bsat`, `lsat`, `knee`, `rc`, ... | transformer with any windings and taps, saturating core, leakage, DCR, capacitance, core loss: [TRANSFORMER.md](TRANSFORMER.md) |
| `switch` | a, b | `closed` (1), `ron` (0.01), `roff` (1e9) | clicking toggles |
| `vswitch` | a, b, c+, c− | `von` (1), `voff` (0), `ron` (0.01), `roff` (1e9) | smooth transition between voff and von |
| `fuse` | a, b | `irated` (1), `itrip` (minimum fusing current: 1.6 very fast, 1.9 fast / slow, 1.3 breaker × irated), `i2t` (0.15 very fast, 0.7 fast, 6.5 slow, 20 breaker × irated²), `k_body` / `tau_body` (slow 0.3 / 200 s: time-lag body node), `ibreak` (breaking capacity, none), `t_arc` (0), `replaced` (Replace fuse count), `r` (0.1/irated^1.3 cold), `r_hot` (4), `vrated` (250), `imag` (10·irated, breaker), `t_open` (98 °C; 70 thermostat), `t_close` (t_open − 15), `t_amb` (25), `rth` (50 °C/W), `tau_th` (10 s), `roff` (1e9), `blown` (0) | variant `veryfast` \| `fast` \| `slow` \| `breaker` (I²t melting, breaker also trips at once above `imag`; see DEVICES_EXT A8 for the datasheet check), `thermal` (open when `t_amb` ≥ `t_open`), `thermostat` (self-heating, recloses at `t_close`); no variant: `r` (0.01), opens at once above `itrip` (1) |
| `vdc` | +, − | `v` (5) | |
| `vsin` | +, − | `amp` (5), `freq` (50), `offset` (0), `phase` (0, degrees), `delay` (0, s) | before `delay` the value holds where the sine starts (offset + amp·sin(phase)); exports as SPICE SIN with TD |
| `vpulse` | +, − | `v1` (0), `v2` (5), `delay` (0), `rise` (1e-9), `fall` (1e-9), `width` (5e-6), `period` (1e-5) | PWM / clock; times must be ≥ 0 (E_PARAM names the key); rise + width + fall longer than the period warns `W_PARAM` with the largest width or the smallest period that fits |
| `vpwl` | +, − | `points` ([[0,0]]), `td` (0, s), `r` (unset, s) | array of [t, v]; `td` starts the list that much later (the first value holds until then); `r` (SPICE `r=`) repeats the section from time `r` to the last point forever after the last point (`r` = 0 repeats the whole list); an `r` outside the list warns `W_PARAM` and the list plays once. SPICE export `PWL(...) r= td=` |
| `vfunc` | +, − | variant / `wave` square \| sine \| triangle \| sawtooth; `freq` (1e3), `vpp` (5), `levels` from0 (0…vpp) \| centred (±vpp/2) \| custom (`offset` = mid level), `duty` (0.5: square high time at the 50 % level, triangle rising part), `rise`, `fall` (1e-9; sawtooth fall), `phase` (deg, advances), `delay` (s: every wave holds its start-of-period level until then; the sine holds the mid level) | function generator; square/triangle/sawtooth are exact PWL pulses (SPICE PULSE on export) |
| `vsquare` | +, − | `vlo` (0), `vhi` (5), `freq` (1e3), `duty` (0.5, high time at the 50 % level), `rise`, `fall` (optional, s), `delay` (0, s: low until then) | simple square wave; unset `rise` / `fall` give 1 ns edges, set ones are clamped to 1 ps … 45 % of the period and the duty stays measured at the 50 % level |
| `ifunc` | +, − | as `vfunc` with `ipp` (2e-3) | current function generator; current leaves the + pin |
| `idc` | +, − | `i` (1e-3) | current leaves the + pin into the circuit |
| `isin` | +, − | `amp` (1e-3), `freq` (50), `offset` (0), `phase` (0), `delay` (0) | as `vsin`; current leaves the + pin |
| `vcvs` | +, −, c+, c− | `gain` (1) | E |
| `vccs` | +, −, c+, c− | `gm` (1e-3) | G |
| `ccvs` | +, −, s+, s− | `rt` (1000, Ω) | H: V(+, −) = rt · I(sense). The sense port s+ → s− is a 0 V branch (an ideal ammeter): wire it in series with the branch to sense; the current into s+ is positive. Readout `i_sense`. SPICE export: `V<id>_SENSE s+ s− 0` plus `H<id> + − V<id>_SENSE rt` |
| `cccs` | +, −, s+, s− | `gain` (1) | F: gain · I(sense) flows into + and out of − through the source (as `vccs`); sense port as `ccvs`. Readout `i_sense`. SPICE export: `V<id>_SENSE` plus `F<id> + − V<id>_SENSE gain` |
| `gnd` | a | `net` (""), `r_iso` (1e9), `c_iso` (1e-11) | no name (or `GND` / `0`): joins net 0. A name (`ISO1`) makes an isolated ground domain, tied to net 0 only through `r_iso` ∥ `c_iso` (SYMBOLS.md rule 3a); variant `iso` is the library's isolated-ground symbol |
| `battery` | +, − | `v` (3.7), `r` (0.05), `capacity_ah` (2); with a chemistry variant also `soc` (0.8), `cells` (1; 3 for `lipo_pack`), `r1` (0.02), `c1` (2000 F) | variant `liion` \| `lifepo4` \| `nimh` \| `alkaline` \| `coin` \| `leadacid` \| `lipo_pack`: open-circuit voltage = cells × the chemistry's curve at `soc`, `soc` falls with the charge drawn (`capacity_ah`), polarisation `r1` ∥ `c1` in series with `r` (coin `r` 15 Ω). Setting `v` pins the voltage (no discharge). No variant: a fixed `v` behind `r` |

Inspector sliders of the waveform sources: the square and pulse types (`vsquare`, `vpulse`, `vfunc` / `ifunc` as a square) show sliders for frequency (`period` and `width` for `vpulse`), duty cycle, rise time and fall time; the sine types (`vsin`, `isin`, `vfunc` / `ifunc` as a sine) for frequency, phase and DC offset. They edit the running simulation, one undo step per drag; a typed value works as before, and the small slider button beside a label hides one.

## Semiconductors

| type | pins | params (default) | variants |
|---|---|---|---|
| `diode` | anode, cathode | `is` (1e-14), `n` (1), `rs` (0), `bv` (inf), `ibv` (1e-3), `cj0` (0), `tt` (0); plus every ngspice level-1 diode parameter (see "Full SPICE device models" below) | `rectifier`, `signal`, `schottky`, `zener`, `tvs`, `varactor` (symbol only; physics from params) |
| `led` | anode, cathode | `color` ("red"; orange, yellow, green, blue, white, uv, ir); `is`, `n`, `rs` default by colour: red 1e-18 / 1.9 / 2, orange / yellow 1e-19 / 1.9 / 2, green 1e-20 / 2.0 / 2, blue / white / uv 1e-22 / 2.6 / 2, ir 1e-16 / 1.6 / 1; plus the diode parameters | glow ∝ current |
| `npn`, `pnp` | c, b, e | `is` (1e-14), `bf` (100), `br` (1), `vaf` (inf), `rb` (0), `cje` (0), `cjc` (0); plus the full ngspice Gummel-Poon set | `darlington` (symbol) |
| `nmos`, `pmos` | d, g, s [, b] | `vto` (2 / −2), `kp` (0.1), `lambda` (0.01), `bodyDiode` (1 for power), `cgs` (0), `cgd` (0), `rds_on` (derived); `level` 1/2/3 with all ngspice MOS1/2/3 parameters, or `vdmos` (variant or param) for the ngspice VDMOS. A new part is placed with the capacitances of a real part of its class (see "Generic MOSFET and IGBT defaults" below) | `enh` (default), `dep` (depletion: vto sign flipped), `4pin` (adds bulk pin b), `power` (3-pin, body diode drawn), `gan`, `sic` (symbols) |
| `njf`, `pjf` | d, g, s | `vto` (−2 / 2), `beta` (1e-3), `lambda` (0); plus every ngspice JFET (level 1) parameter | |
| `igbt` | c, g, e | `vth` (5), `kp` (1), `vce_sat` (1.5), `cgs` (0), `cgd` (0); a new part is placed with `cgs` 0.9 nF, `cgd` 0.2 nF | |

### Generic MOSFET and IGBT defaults

The engine default of `cgs` / `cgd` is 0, and a gate without capacitance switches at once (no Miller plateau, no gate
charge). So the editor places a generic MOSFET or IGBT (library tile, hotkey, palette, an agent's `add` without the keys)
with the capacitances of a real part of its class, written into `p` (`ui/src/editor/symbols/catalog.ts`). Files saved
before keep their values and results. Each set was checked with a datasheet gate-charge test (constant gate current,
drain current clamped at VDD) in the engine and in ngspice (the two agree within 0.1 nC):

| Variant | Class (datasheet) | Values placed | Gate charge here (datasheet) |
|---|---|---|---|
| `nmos` enh, dep, 4pin | 60 V 0.2 A (2N7000: C_iss 20 pF, C_rss 4 pF at 25 V) | `cgs` 20 pF, `cgd` 6 pF (level 1) | 0.41 nC at 10 V, 25 V (not given) |
| `pmos` enh, dep, 4pin | 50 V 0.13 A (BSS84: C_iss 73 pF, C_rss 5 pF) | `cgs` 50 pF, `cgd` 10 pF (level 1) | Qgs 0.20, Qgd 0.29, Qg 0.55 nC at -5 V (0.2, 0.3, 0.9) |
| `nmos` power | 55 V 47 A logic level (IRLZ44N: C_iss 1700, C_oss 400, C_rss 150 pF at 25 V) | VDMOS: `vto` 1.5, `kp` 20, `lambda` 0.01, `rd` 7 mΩ, `rs` 3 mΩ, `rg` 1.5 Ω, `cgs` 1.55 nF, `cgdmin` 40 pF, `cgdmax` 2.9 nF, `a` 0.4, `is` 1 pA, `cjo` 1.4 nF, `vj` 0.8, `m` 0.5, `tt` 8 ns | Qgs 4.8, Qgd 18.0, Qg 31.5 nC at 5 V, 44 V, 25 A (max 8.6, 25, 48) |
| `pmos` power (also gan, sic) | -55 V -31 A (IRF5305: C_iss 1200, C_oss 520, C_rss 250 pF) | VDMOS: `vto` -3, `kp` 8, `lambda` 0.01, `rd` 25 mΩ, `rs` 5 mΩ, `rg` 1.5 Ω, `cgs` 0.95 nF, `cgdmin` 60 pF, `cgdmax` 2 nF, `a` 0.15, `is` 1 pA, `cjo` 1.5 nF, `tt` 10 ns | Qgs 5.5, Qgd 23.8, Qg 42.7 nC at -10 V (max 13, 29, 63) |
| `nmos` gan | 100 V 16 A (EPC2045: C_iss 767, C_oss 295, C_rss 3 pF at 50 V, RG 0.6 Ω) | VDMOS: `vto` 1.4, `kp` 32, `mtriode` 2, `rd` 1 mΩ, `rs` 0.3 mΩ, `rg` 0.6 Ω, `cgs` 0.76 nF, `cgdmin` 1 pF, `cgdmax` 0.2 nF, `a` 0.63, `cjo` 0.8 nF, `vj` 5, `m` 0.38, body diode made negligible (`is` 1e-28, `n` 2): reverse conduction through the channel | Qgs 1.84, Qgd 0.80, Qg 5.3 nC at 5 V, 50 V (1.9, 0.8, 6) |
| `nmos` sic | 650 V 37 A (C3M0060065D: C_iss 1020, C_oss 80, C_rss 9 pF at 600 V, RG 3 Ω) | VDMOS: `vto` 2.3, `kp` 0.5, `mtriode` 4, `rd` 12 mΩ, `rs` 5 mΩ, `rg` 3 Ω, `cgs` 1.01 nF, `cgdmin` 6 pF, `cgdmax` 1.2 nF, `a` 0.25, `is` 1e-25, `n` 3.2 (V_SD about 5 V), `cjo` 0.6 nF, `vj` 3, `m` 0.4, `tt` 5 ns | Qgs 9.8, Qg 43.8 nC from 0 to 15 V at 400 V (Qgs 14, Qg 46 from -4 to 15 V) |
| `igbt` | 600 V 20 A (IKW20N60T: C_ies 1100 pF, C_res 32 pF at 25 V) | `cgs` 0.9 nF, `cgd` 0.2 nF (the mean C_res over the collector swing) | Qg 112 nC at 15 V, 480 V, 20 A (120) |

The small-signal and IGBT parts keep fixed capacitors, so their `cgd` is the mean C_rss over the drain swing, which gives
the datasheet gate charge. The power, GaN and SiC parts run the ngspice VDMOS model (`vdmos` 1): C_rss is non-linear
(`cgdmin` / `cgdmax` / `a`), C_oss comes from the body diode junction (`cjo`, `vj`, `m`) and `rg` is the internal gate
resistance. On-resistance from the same values: 16 mΩ at 10 V and 25 mΩ at 5 V (IRLZ44N class), 48 mΩ at -10 V (IRF5305),
5.7 mΩ at 5 V (EPC2045), 60 mΩ at 15 V (C3M0060065D).

No breakdown (`bv`) is set: a generic part used above its class does not clamp. Set `bv` for avalanche.

A vendor model's live-view fit (and a `.bspart`'s datasheet values) is the whole device: placed or assigned on a power
symbol, a level-1 fit gets none of the VDMOS values, only what the power symbol always gave it where the fit sets nothing
(`vto` 1.5 V, `kp` 11.4, `cgs` 1.5 nF, `cgd` 150 pF; P: -2 V, 6, 1 nF, 100 pF; `mosFitDefaults`). The same holds for a
part added with its own level-1 values (`add` with `cgd`, `bodyDiode`, `rds_on` or `level` in `p` and no `vdmos`), so an
agent's level-1 power MOSFET simulates as before, and for a variant change of a part that runs level 1 on a power symbol
(`mosVariantPresets`). A Quick model on a VDMOS part clears the VDMOS values, since it is level 1.

The inspector shows one quiet line under the model of a generic MOSFET or IGBT ("Capacitances typical of a 55 V, 47 A
part. Larger parts have more. Draw package inductance (LG, LS, LD) as inductors, or assign a vendor model." with a link to
the manual). A part without gate capacitance (saved before) says so instead. Not shown for a part with a vendor model.

On an N-channel MOSFET the same line ends in a quiet **Set from rating** menu: it fills the VDMOS values of a real part of
the class chosen (one undo step; the symbol variant follows, and the keys of another class are cleared), and the line
then names the part. Each set is fitted to its datasheet and checked with the datasheet gate-charge test in the engine
and in ngspice (constant gate current, drain held by a clamped current source):

| Menu | Datasheet | Values | Here (datasheet) |
|---|---|---|---|
| 30 V 5 A | AO3400A (Alpha and Omega): C_iss 630, C_oss 75, C_rss 50 pF at 15 V, RG 3 Ω, 18 mΩ at 10 V | `vto` 1, `kp` 40, `rd` 10 mΩ, `rs` 5 mΩ, `rg` 3 Ω, `cgs` 0.58 nF, `cgdmin` 20 pF, `cgdmax` 0.395 nF, `a` 0.32, `cjo` 0.111 nF, `tt` 0.5 ns | Qg 5.5, Qgd 1.8 nC at 4.5 V, 15 V, 5.7 A (typ 6, 1.8); 18 / 22 / 32 mΩ at 10 / 4.5 / 2.5 V (typ 18 / 19 / 24, max 26.5 / 32 / 48) |
| 60 V 30 A | FQP30N06L (onsemi): C_iss 800, C_oss 270, C_rss 50 pF at 25 V, 27 mΩ at 10 V | `vto` 1.7, `kp` 16, `rd` 12 mΩ, `rs` 6 mΩ, `rg` 1.5 Ω, `cgs` 0.75 nF, `cgdmin` 20 pF, `cgdmax` 1.81 nF, `a` 0.93, `cjo` 1.25 nF, `tt` 3 ns | Qg 15.0, Qgd 9.2 nC at 5 V, 48 V, 32 A (typ 15, 8.5); 25 / 37 mΩ at 10 / 5 V (typ 27 / 35) |
| 100 V 50 A | IRF3710 (Infineon): C_iss 3130, C_oss 410, C_rss 72 pF at 25 V, 23 mΩ max at 10 V, gfs 32 S | `vto` 3, `kp` 18, `rd` 8 mΩ, `rs` 4 mΩ, `rg` 1.5 Ω, `cgs` 3.06 nF, `cgdmin` 40 pF, `cgdmax` 6.5 nF, `a` 3.14, `cjo` 1.92 nF, `tt` 24 ns | Qg 101, Qgd 28.5 nC at 10 V, 80 V, 28 A (max 130, 43); 20 mΩ, gm 32 S at 28 A |
| 650 V SiC 30 A | C3M0060065D (Wolfspeed), the SiC symbol's own values above | as the `nmos` sic row | as above |
| 100 V GaN 30 A | EPC2204 (EPC): C_iss 644, C_oss 304, C_rss 2.3 pF at 50 V, RG 0.4 Ω, 4.4 mΩ at 5 V | the EPC2045 fit scaled: `kp` 41, `rd` 0.77 mΩ, `rs` 0.23 mΩ, `rg` 0.4 Ω, `cgs` 0.64 nF, `cjo` 0.84 nF, the rest as the gan row | Qg 4.7, Qgd 0.78 nC at 5 V, 50 V, 16 A (typ 5.7, 0.8) |

All have `vdmos` 1, `lambda` 0.01 (not GaN or SiC), `is` 1 pA, `vj` 0.8, `m` 0.5 unless the row says otherwise.

**ngspice export.** The IGBT is written as the engine builds it: a diode from the collector to an inner node (`IS` 1 pA,
`N` from `vce_sat`), then a level-1 NMOS from that node with `vth`, `kp`, `lambda` 0.001 and the gate capacitors
(collector voltage within 0.5 % of the engine on a 100 V, 10 Ω switching test). A P-channel VDMOS with both `rb` and `bv`
fails in ngspice's own VDMOS code (time step too small at the first steps; the same values on an N-channel part, or
without `rb` or `bv`, run), so its body diode is exported as an ngspice diode from the drain to the source (`RS` = `rb`,
the same equations) and the VDMOS card keeps none of it.

## Analog ICs

| type | pins | params (default) | variants |
|---|---|---|---|
| `opamp` | in+, in−, out [, v+, v− [, null1, null2 / en]] | `gain` (1e5), `gbw` (1e6), `slew` (1e6 V/s), `vos` (0), `rail` (0 for rail-to-rail, else headroom V), `iq` (1e-3), `rout` (50) | `3pin` (ideal rails ±15 V internal), `5pin` (rails from v+/v−), `8pin` (offset null, physics: null pins unloaded), `sd` (6 pins: en pin, output off when en < v− + 0.8 V) |
| `comparator` | in+, in−, out, v+, v− | `hyst` (0), `tpd` (1e-7), `opendrain` (0) | |
| `vref` | out, gnd | `v` (2.5), `rout` (0.1) | TL431 style uses `shunt` variant (cathode, anode, ref) |
| `timer555` | gnd, trig, out, reset, ctrl, thr, dis, vcc | | behavioural: comparators at vcc/3, 2vcc/3, SR latch, discharge switch |

## Power blocks (fast behavioural, live-view friendly)

| type | pins | params (default) | physics |
|---|---|---|---|
| `reg` | in, out, gnd | `kind` ("ldo"), `vset` (5), `vdo` (0.3), `rout` (0.05), `iq` (1e-3), `ilim` (1), `psrr_db` (60), `eff` (0.9), `fsw` (5e5), `ripple` (0.02), `tau` (2e-5), `uvlo` (1, input voltage where the block turns on), `mult` (−1; charge pump out / in: −1 inverter, 2 doubler) | `ldo`: out = min(vset, vin − vdo) + PSRR-scaled input ripple; `buck`/`boost`/`buckboost`: averaged out with first-order response `tau`, triangle ripple at fsw, input current = Pout / (eff · vin); `chargepump`: out = −vin or 2·vin with rout; `iso`: isolated (gnd = output return); `ref`: precision source |

All power-block kinds limit output current at `ilim` and report thermal power `(vin − vout)·i` (LDO) or `Pout·(1/eff − 1)` (switchers).

## Digital (behavioural, threshold vdd/2, own supply param)

| type | pins | params |
|---|---|---|
| `not` | in, out | `vdd` (5), `tpd` (1e-8), `rout` (50) |
| `and`, `or`, `nand`, `nor`, `xor` | in1, in2, out | `vdd`, `tpd`, `rout` |
| `dff` | d, clk, q, qn | `vdd`, `tpd`, `rout` |
| `counter4` | clk, q0, q1, q2, q3 | `vdd`, `tpd`, `rout` |
| `jkff` | j, clk, k, set, rst, q, qn | `vdd`, `tpd`, `rout` |
| `tff` | t, clk, set, rst, q, qn | `vdd`, `tpd`, `rout` |
| `dlatch` | d, en, q, qn | `vdd`, `tpd`, `rout` |
| `srlatch` | s, r, q, qn | `vdd`, `tpd`, `rout` |

The sequential parts use the D flip-flop's electrical model: inputs switch at vdd/2, outputs are vdd or 0 behind
`rout`, each output edge starts tpd/2 after the input crossing and lasts tpd. `jkff` changes on the rising clock edge:
J K = 00 holds, 10 sets, 01 resets, 11 toggles. `tff` toggles on the rising edge while t is high. Their `set` and
`rst` are asynchronous and active high (an open pin reads low and may stay unconnected). Set and reset together drive
q and qn both high (74xx behaviour) and keep the stored bit for when they are released. `dlatch` is transparent while
en is high and holds while it is low. `srlatch` is the NOR pair: s sets, r resets, s = r = 1 drives q and qn both low.
The input released last wins. A release of both in the same instant leaves the latch reset (a real pair goes
metastable and settles either way). All power up with q low. Every logic part (gates, dff, counter4, jkff, tff,
dlatch, srlatch) goes to ngspice as XSPICE digital primitives between adc / dac bridges with the engine's threshold
(vdd / 2), delay, edge shape and rout (`crates/bs-engine/src/export_logic.rs`), so verify and vendor-model runs include
them. `crates/bs-models/tests/seq_ngspice.rs` checks them against the XSPICE d_jkff, d_tff, d_dlatch and a d_nor pair.

## Mixed-signal control (digital code drives the analog circuit)

| type | pins | params (default) | physics |
|---|---|---|---|
| `pwmgen` | ctrl, out, gnd | `freq` (1e5), `vramp_lo` (0), `vramp_hi` (1), `vhi` (5), `rout` (10), `tr` (1e-8) | analog PWM modulator: duty = clamp((v_ctrl − vramp_lo)/(vramp_hi − vramp_lo), 0, 1) compared against an internal sawtooth |
| `ctrl` | ain0 … ain(N−1), out0 … out(M−1), gnd | `inputs` (2), `outputs` (2), `fs` (1e5, update rate Hz), `bits` (12, ADC), `vref` (3.3), `vhi` (3.3, output high), `rout` (50), `tr` (1e-8, output edge time), `code` (string) | programmable controller. Every 1/fs: sample ain pins (quantized to `bits` over 0..vref, inputs are high impedance 1 MΩ to gnd), run `step`, update outputs. Outputs are voltage sources with `rout` and finite edge time `tr`. PWM edges and sample instants are engine breakpoints, so the timestep lands on them exactly. |

`ctrl` code is **Rhai** (sandboxed Rust scripting, runs in native and WASM). Contract:

```rust
fn init(s) { s.integ = 0.0; }                 // once at t = 0; `s` is persistent state (object map)
fn step(s, t, ain) {                          // every 1/fs; ain = array of sampled volts
    let err = 5.0 - ain[0] * 6.0;             // e.g. divider 1/6 on the output
    s.integ = clamp(s.integ + 0.002 * err, 0.0, 0.95);
    pwm(0, 200e3, s.integ);                   // channel, frequency (Hz), duty 0..1
    dout(1, err > 0.5);                       // digital output high/low
}
```

Built-ins: `pwm(ch, freq, duty)`, `dout(ch, bool)`, `dac(ch, volts)` (0..vhi), `clamp`, `min`, `max`, `abs`, `sqrt`, `exp`, `ln`, `sin`, `cos`, `pi()`, `log(msg)` (to the Console panel, rate-limited). Limits: 100 000 operations per `step` call. Compile and runtime errors are `E_SCRIPT` Diags with the part id, line, column and the exact Rhai message ("U3 line 4 col 18: variable 'erro' not found"). An over-budget `step` is `E_SCRIPT` "U3: step() exceeded 100 000 operations at t = 1.23 ms".

### `ctrl` peripherals (MCU-class block)

Beyond `step`, the `ctrl` block exposes MCU-style peripherals so real firmware patterns work:

- **Timers / PWM:** `timer_pwm(ch, freq, duty, opts)` with `opts = #{ complementary: ch2, deadtime: 100e-9, center_aligned: false, phase: 0.0 }`; `timer_every(period, "fn_name")` periodic callback.
- **ADC:** `adc_config(ch, #{ bits: 12, fs: 1e6, trigger: "pwm0_mid" })`, callback `fn on_adc(s, ch, v)`; sampling can be triggered mid-PWM like real current-sense ADCs.
- **Comparators:** `comp_config(ch, #{ ain: 1, threshold: 1.0, hyst: 0.05 })`, callback `fn on_comp(s, ch, high)` for cycle-by-cycle current limit.
- **GPIO edges:** `fn on_edge(s, pin, rising)` on any input treated digitally.
- **DAC:** `dac(ch, volts)`; **UART text:** `print(msg)` goes to the Console.
- Fixed-point option: `#{ q: 15 }` in `init` makes arithmetic helpers saturate like Q15 firmware.

The `mcu` part (DEVICES_EXT.md B9) runs the same Rhai API on mapped pins, or, the usual choice for new circuits, a program in the MCU language: GPIO, ADC, DAC, PWM, UART, I2C, SPI and CAN with electrical behaviour at the pins. The code can be written like Arduino code (`pin VOUT_SENSE = PA0 analog 12bit`, `setup { ... }`, `loop { ... }`, `every(50us) { ... }`, `on(BTN, FALLING, debounce: 20ms) { ... }`, `digitalWrite`, `analogRead`, `duty`, `Serial.println`, `fn`) or in the older line statements (`pin LED out`, `loop` ... `end`, `send OLED 0x3C ...`), and both run on one engine. The names the code uses become the chip's pins, with the chip pin or board name (`D13`, `A0`) as an alias. The part parameter `lang` (`auto`, `mcu`, `rhai`) fixes the language. Only the WASM engine runs it. See docs/MCU_PERIPHERALS.md. The `ctrl` block stays Rhai-only (a behavioural block without supply pins); the MCU language lives on `mcu`, which has the VDD / GND pins its drives, pull-ups and thresholds need.

## Controller and driver ICs (behavioural, parametrised from datasheets)

One engine model per control architecture; real parts are `.bspart` presets that fill the params (see `parts/library/`).

| type | variants (`variant`) | pins | key params |
|---|---|---|---|
| `pwmctl` | `vmode` (voltage mode, error amp + ramp), `cmode` (peak current mode + slope compensation), `hyst` (hysteretic), `cot` (constant on-time), `pfc_tm` (transition-mode PFC), `llc` (resonant, 50 % duty, frequency control), `qr` (quasi-resonant flyback) | VIN, GND, FB, COMP, CS, GATE, SS, EN, RT (sync variants add SW, BOOT, HO, LO) | `vref` (0.8), `fsw` (2e5), `ea_gm` (1e-3) or `ea_gain` (1e4), `ea_gbw` (1e6), `dmax` (0.9), `dmin` (0), `slope` (V/s), `cs_gain`, `cs_limit` (1.0 V), `ss_time` (1e-3), `uvlo_on` / `uvlo_off`, `deadtime` (5e-8), `gate_drive` (source/sink A), `ton` (for cot), `blanking` (1e-7) |
| `gatedrv` | `low`, `high_boot` (bootstrap), `half_bridge` (HO/LO with dead time), `isolated` | IN (or HIN, LIN), VDD, GND, OUT (or HO, HS, LO, VB) | `vdd_uvlo`, `src_a` / `snk_a` (peak currents), `tpd`, `deadtime` |
| `ledctl` | `buck_cc`, `boost_cc` | VIN, GND, CS, GATE, DIM | `vcs` (0.2), `fsw`, PWM/analog dimming |
| `chgctl` | `cccv` (Li-ion), `float` (lead-acid) | VIN, BAT, GND, CS, GATE | `ichg`, `vfloat`, `iterm`, `precharge` |
| `hbridge` | `pwm_dir`, `in1_in2` | VM, GND, IN1, IN2, OUT1, OUT2 | `rds_on`, `deadtime`, `ilim` |
| `supervisor` | `uvlo`, `reset`, `window` | VIN, GND, OUT | thresholds, hysteresis, delay |

## Mixed-signal building blocks

| type | pins | key params | notes |
|---|---|---|---|
| `adc` | ain, clk (optional), d0…d(n−1) or `bus` output, gnd | `bits` (8), `fs` (1e5; 0 = on clk edges), `vref` (vhi), `arch` (sar / sigma_delta), `tconv` (0.5/fs), `osr` (64, sigma-delta); digital I/O `vhi` (5), `vth` (vhi/2), `hyst` (0.02·vhi), `rout` (50), `tr` (1e-8) | digital bus shown in the logic analyzer |
| `dac` | d0…d(n−1) or `bus`, out, gnd | `bits`, `vref`, `tsettle` | |
| `sh` | in, ctrl, out, gnd | `tacq`, `droop` | sample and hold |
| `vco` | ctrl, out, gnd | `f0` (1e3), `kvco` (1e3 Hz/V), `fmin` (1e-3·f0), `fmax` (inf), `duty` (0.5), `vhi`, `rout`, `tr` | |
| `pfd` | ref, fb, up, dn, gnd | | phase-frequency detector for PLLs |
| `divider` | in, out, gnd | `n` | frequency divider |
| `pid` | in, sp, out, gnd | `kp`, `ki`, `kd`, `fs`, `out_min`, `out_max` | no-code discrete PID |
| `filter` | in, out, gnd | `kind` (fir / iir / biquad), `coeffs`, `fs` | digital filter block; the inspector edits `coeffs` as tables: FIR taps, IIR b and a, biquad sections b0 b1 b2 a1 a2 |
| `fsm` | inputs…, outputs…, gnd | `states`, `transitions` (JSON), `clk` | state machine, like LTspice `.machine`; the inspector edits states (name, output bits), the initial state and transitions (from, to, after, when) as tables, renaming a state renames it in the transitions |
| `lut` | in, out, gnd | `table` ([[x, y]…]), `interp` | lookup table / nonlinear map; the inspector edits `table` as an In / Out table (inputs sort themselves) |
| `deadtime` | in, outA, outB, gnd | `td` | complementary PWM with dead time |
| `softstart`, `uvlo`, `ocp` | per block | softstart `vset` (1), `tss` (1e-3), `tdis` (1e-5); uvlo `von` (4.5), `voff` (von − 0.5), `tpd` (1e-7); ocp `vth` (0.1), `tdelay` (1e-6), `latch` (1), `tretry` (1e-3), `invert` (0); all with the digital I/O keys | protection building blocks |
| `hdl` | per module ports | `source` (Verilog subset), `clk` | phase 2: Verilog-subset interpreter for logic; accurate mode via ngspice XSPICE / GHDL |

All digital outputs are sources with finite edge time; digital buses and states are recorded for the **logic analyzer** view next to the analog scope. Every block reports exact Diags (e.g. `E_PARAM` "U2 pwmctl: dmax 1.2 out of range 0..1").

## Electromechanical and switching parts (seed; full list in `docs/DEVICES_EXT.md`)

| type | variants | pins | params (default) | physics |
|---|---|---|---|---|
| `relay` | `spst_no`, `spst_nc`, `spdt`, `dpdt`, `4pdt`, `reed` | coil+, coil−, then per pole: com, no [, nc] | `vcoil` (5), `rcoil` (70), `lcoil` (0.05), `vpick` (0.75·vcoil), `vdrop` (0.1·vcoil), `ron` (0.05), `roff` (1e9), `t_op` (5e-3), `t_rel` (3e-3), `bounce` (0) | coil is R+L; contacts change after operate/release time once coil current crosses pick/drop (hysteresis) |
| `relay_latch` | `single_coil` (polarity sets/resets), `dual_coil` (set coil, reset coil) | single: coil+, coil−, poles…; dual: set+, set−, reset+, reset−, poles… | as `relay` + `pulse_min` (10e-3) | bistable: state flips only on a pulse of enough voltage and duration, keeps state with coil unpowered |
| `ssr` | `ac`, `dc` | in+, in−, out1, out2 | `vf` (1.2), `if_on` (5e-3), `ron` (0.1), `zero_cross` (1 for ac) | opto-isolated switch |
| `sw` | `spst`, `spdt`, `dpst`, `dpdt`, `push_no`, `push_nc`, `toggle`, `slide`, `dip4`, `dip8`, `rotary` (n positions) | per pole: com, a [, b] | `ron` (0.02), `roff` (1e9), `state` (0 / position), `bounce` (0) | click toggles or cycles; push buttons are momentary (held while the mouse is down) |
| `amux` | `1x8` (4051), `2x4` (4052), `3x2` (4053), `1x16`, `spst_quad` (4066) | per channel I/O pins, common pins, select pins S0…, EN (active low), VDD, VSS [, VEE for 1x8 / 2x4 / 3x2 like the real 4051/52/53] (exact order in DEVICES_EXT.md) | `ron` (100), `roff` (1e9), `vth` (vdd/2), `tsw` (1e-7) | select pins decoded each step; EN high opens all channels; on-resistance between selected channel and common |
| `opto` | `transistor`, `darlington`, `triac` | anode, cathode, collector, emitter (triac: mt1, mt2) | `ctr` (1.0), `vf` (1.2), `vce_sat` (0.2) | LED drives a CTR-scaled collector current |

## Transmission lines (full spec in `docs/DEVICES_EXT.md` B16)

| type | pins | params | physics |
|---|---|---|---|
| `tline` | A+, A−, B+, B− | variant = cross section (`ideal`, `microstrip`, `stripline`, `cpwg`, `wire`, `pair`, `coax`, `twisted`); `len`; ideal: `z0`, `vf` or `td`, `r`, `g`; geometry: `w`, `h`, `t`, `er`, `tand`, `d`, `s`, `ins`, `dout`, … | exact delay (Branin) sections, lumped losses with skin / dielectric cells, exact lossy AC; ngspice `T` / `LTRA` |
| `tline_diff` | A1, A2, B1, B2, refA, refB | variant `microstrip`, `stripline`, `twisted`, `wires`, `ideal`; `len`; ideal: `z0o`, `z0e`, `vf`; geometry as above | even / odd modes (Zdiff = 2 Zodd, Zcm = Zeven / 2), each an exact delay line |

## Generic subcircuit / IC

| type | pins | params | physics |
|---|---|---|---|
| `subckt` | from `pinout` ("name:side name:side …", sides l/r/t/b), drawn as the generic IC box. This is the one generic IC of the library (tile "Generic IC", hotkey X): edit the pin count, names and sides in the Pins field of the Inspector, the title in Title, move the pins with Move pins, attach a vendor `.subckt` with Assign model. The older chip box (`chip`, variant `generic`, "Generic (pinout)") is no longer in the library; circuits that hold one open and run as before, and the importers still create it | `title`, `model` (vendor `.subckt` name), `lib` (file), `pinmap` (our pin index → subckt node order), `pinout` | with a vendor model: runs in ngspice (accurate mode; the live view uses the behavioural equivalent if one exists for the model's kind, otherwise shows "accurate-only" and is excluded from live with a clear Diag `E_MODEL` naming the part). Without a model: no physics, pins left open, warning Diag "X3 has no model: assign one". Importers use it for unrecognised symbols. |

## Measurement (no physics)

`probe` (kind v / i / vd), `label` (net name). Both live in `.bsc` under `probes` / `labels`, not `parts`.

## Full SPICE device models (diode, BJT, MOSFET, VDMOS, JFET)

The semiconductor devices in `crates/bs-engine/src/devices/semi/` are ports of ngspice's `dio`, `bjt`, `mos1`/`mos2`/`mos3`, `vdmos` and `jfet` (BSD-3). A vendor `.model` card simulates with ngspice's equations when its parameters are put on the part under their ngspice names (lower case; aliases such as `cjo`/`cj0`, `vaf`/`va`, `vto`/`vt0`, `bex`/`mu` are accepted). The exporter writes the same card back for verification.

Shared instance parameters: `temp` (°C, default 27), `dtemp`, `tnom` (model, °C), `mult` (ngspice instance `M`; the diode and VDMOS keep `m` as the grading coefficient), `area` (diode, BJT, JFET), `areab`/`areac` (BJT), `pj` (diode), `l`, `w`, `ad`, `as`, `pd`, `ps`, `nrd`, `nrs` (MOS).

| Device | Implemented | Not implemented (cards that need these stay `approx`) |
|---|---|---|
| diode | IS/JS, N, RS, BV/IBV/NBV (knee matched with the solver reltol), IKF, IKR, ISR/NR, JSW/NS/CJP/PHP/MJSW/FCS/IKP sidewall, JTUN/JTUNSW/NTUN/XTITUN/KEG, CJO/VJ/M/FC, TT, AREA/PJ, TLEV 0/1/2, TLEVC 0/1 and every temperature coefficient | LEVEL 3 geometry, RSW, VP soft recovery, self-heating |
| BJT | Gummel-Poon: NF/NR, ISE/NE, ISC/NC, IKF/IKR/NKF, RB/IRB/RBM, RE, RC, TF/XTF/VTF/ITF, TR, CJE/CJC/XCJC, CJS/VJS/MJS, ISS/NS, SUBS, IBE/IBC, TLEV 0/1/3, TLEVC 0/1, all T* coefficients; Kull quasi-saturation RCO/VO/GAMMA/QCO/QUASIMOD (DC exact; QCO uses the continuous qco·(K−1) charge, ngspice-47 stops on its charge step; AC in quasi-saturation differs from ngspice-47 by up to 0.6 dB) | PTF excess phase, self-heating |
| MOSFET | LEVEL 1, 2, 3; RD/RS/RSH, IS/JS, CBD/CBS/CJ/CJSW/MJ/MJSW/PB/FC, Meyer caps with CGSO/CGDO/CGBO, TOX/UO/NSUB/NSS/TPG, LD; L2: DELTA, UCRIT/UEXP, VMAX, XJ, NEFF, NFS; L3: THETA, ETA, KAPPA, VMAX, XJ, NFS, DELTA, XL/WD/XW/DELVTO | BSIM and other levels |
| VDMOS | KSUBTHRES/SUBSHIFT, MTRIODE, LAMBDA, THETA, RD/RS/RG/RDS, RQ/VQ, CGS/CGDMIN/CGDMAX/A, body diode (IS/N/RB/CJO/VJ/M/FC/TT/BV/IBV/NBV/EG/XTI), temperature model | self-heating (`thermal`), VP soft recovery |
| JFET | VTO, BETA, LAMBDA, B, RD/RS, IS/N, CGS/CGD/PB/FC, TCV/VTOTC, BEX/BETATCE, XTI/EG, AREA | JFET2 (Parker-Skellern) |

Parameter ranges (`E_PARAM`, `params.rs`) accept what ngspice accepts and handles: on the VDMOS, RD/RS/RG ≤ 0 means that resistor is absent (no internal node) and KP = 0 means no channel current; on MOS levels 1–3, TOX = 0 means TOX was not given. A negative RD/RS there is still an error, because ngspice would build a negative resistor. On the BJT, VAF/VAR = 0 means no Early effect; MJE/MJC above 0.999 are clamped to 0.999 and FC above 0.9999 to 0.9999, as in ngspice `bjttemp.c`.

**Deliberate differences from ngspice.** The device ports follow ngspice's source except where ngspice is wrong and that was proven against a reference independent of both simulators. There is one:

* **MOSFET level 2 with `vmax`, between `vbin` and the threshold `von` (and no `nfs`).** ngspice's `mos2load.c` solves a quartic for `vdsat` (Grove-Frohman with velocity saturation). For `vbin < vgs < von` the only positive root of that quartic gives `vdsat < 0`, a saturation point below the source potential, and the current formulas turn it into a channel current that falls from a few tens of microamperes at `vgs = vbin` to zero at `von`. Physically there is no inversion charge at all below the threshold, so the current is zero (without `vmax` ngspice itself clamps `vdsat` at zero and conducts nothing there). BetterSPICE holds `vdsat` at zero in that region, and its derivatives with it. Effects: a CMOS output with its NMOS off reaches the rail (5.000 V, ngspice 4.964 V for the `mos_cmos_l2_tran` card, whose NMOS has `vto` 0.72 V but `vbin` -0.04 V); with `rs` in series the current has a fixed point, so transients that stopped with E_TIMESTEP at `reltol` 1e-4 and tighter run. Verification: `verification/circuits/semi/mos_cmos_l2_tran` lists the signals in its `knownDifferences` (`PASS!` in `bspice verify`), `crates/bs-engine/tests/circuits/semi/deliberate.json` records the operating point, and `crates/bs-engine/tests/df_mos2.rs` checks the current against a charge-sheet integration. Proof and numbers: `project notes`. A level-2 `.model` exported to ngspice is written with the same card, so a run in ngspice itself still shows its own (wrong) sub-threshold current.

Verification: `crates/bs-engine/tests/circuits/semi` (generated by `gen.py` from vendor cards; `golden.py` records ngspice operating points for `tests/semi_models.rs`), run with `bspice verify crates/bs-engine/tests/circuits/semi`.

