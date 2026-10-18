# Device types (contract for `.bsc`, engine, editor symbols)

Pin order is fixed per type. Pin currents are reported **into** the part. Defaults apply when a key is missing.

## Passive and sources

| type | pins | params (default) | notes |
|---|---|---|---|
| `res` | a, b | `r` (1000) | |
| `cap` | a, b | `c` (1e-6), `ic` (none), `esr` (0) | |
| `ind` | a, b | `l` (1e-3), `ic` (none), `dcr` (0) | |
| `pot` | a, b, wiper | `r` (10000), `pos` (0.5) | variant: none |
| `xfmr` | p1, p2, s1, s2 | `lp` (1e-3), `ratio` (1), `k` (0.999) | coupled inductors |
| `switch` | a, b | `closed` (1), `ron` (0.01), `roff` (1e9) | clicking toggles |
| `vswitch` | a, b, c+, c− | `von` (1), `voff` (0), `ron` (0.01), `roff` (1e9) | smooth transition between voff and von |
| `fuse` | a, b | `r` (0.01), `itrip` (1) | opens permanently above itrip |
| `vdc` | +, − | `v` (5) | |
| `vsin` | +, − | `amp` (5), `freq` (50), `offset` (0), `phase` (0, degrees) | |
| `vpulse` | +, − | `v1` (0), `v2` (5), `delay` (0), `rise` (1e-9), `fall` (1e-9), `width` (5e-6), `period` (1e-5) | PWM / clock |
| `vpwl` | +, − | `points` ([[0,0]]) | array of [t, v] |
| `idc` | +, − | `i` (1e-3) | current leaves the + pin into the circuit |
| `isin` | +, − | `amp`, `freq`, `offset` | |
| `vcvs` | +, −, c+, c− | `gain` (1) | E |
| `vccs` | +, −, c+, c− | `gm` (1e-3) | G |
| `gnd` | a | | joins net 0 |
| `battery` | +, − | `v` (3.7), `r` (0.05), `capacity_ah` (2) | voltage falls with charge, optional |

## Semiconductors

| type | pins | params (default) | variants |
|---|---|---|---|
| `diode` | anode, cathode | `is` (1e-14), `n` (1), `rs` (0), `bv` (inf), `ibv` (1e-3), `cj0` (0), `tt` (0) | `rectifier`, `signal`, `schottky`, `zener`, `tvs`, `varactor` (symbol only; physics from params) |
| `led` | anode, cathode | `is` (1e-18), `n` (1.9), `rs` (2), `color` ("red") | glow ∝ current |
| `npn`, `pnp` | c, b, e | `is` (1e-14), `bf` (100), `br` (1), `vaf` (inf), `rb` (0), `cje` (0), `cjc` (0) | `darlington` (symbol) |
| `nmos`, `pmos` | d, g, s [, b] | `vto` (2 / −2), `kp` (0.1), `lambda` (0.01), `bodyDiode` (1 for power), `cgs` (0), `cgd` (0), `rds_on` (derived) | `enh` (default), `dep` (depletion: vto sign flipped), `4pin` (adds bulk pin b), `power` (3-pin, body diode drawn), `gan`, `sic` (symbols) |
| `njf`, `pjf` | d, g, s | `vto` (−2 / 2), `beta` (1e-3), `lambda` (0) | |
| `igbt` | c, g, e | `vth` (5), `kp` (1), `vce_sat` (1.5) | |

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
| `reg` | in, out, gnd | `kind` ("ldo"), `vset` (5), `vdo` (0.3), `rout` (0.05), `iq` (1e-3), `ilim` (1), `psrr_db` (60), `noise_vrms` (0), `eff` (0.9), `fsw` (5e5), `ripple` (0.02), `tau` (2e-5) | `ldo`: out = min(vset, vin − vdo) + PSRR-scaled input ripple; `buck`/`boost`/`buckboost`: averaged out with first-order response `tau`, triangle ripple at fsw, input current = Pout / (eff · vin); `chargepump`: out = −vin or 2·vin with rout; `iso`: isolated (gnd = output return); `ref`: precision source |

All power-block kinds limit output current at `ilim` and report thermal power `(vin − vout)·i` (LDO) or `Pout·(1/eff − 1)` (switchers).

## Digital (behavioural, threshold vdd/2, own supply param)

| type | pins | params |
|---|---|---|
| `not` | in, out | `vdd` (5), `tpd` (1e-8) |
| `and`, `or`, `nand`, `nor`, `xor` | in1, in2, out | `vdd`, `tpd` |
| `dff` | d, clk, q, qn | `vdd`, `tpd` |
| `counter4` | clk, q0, q1, q2, q3 | `vdd` |

## Measurement (no physics)

`probe` (kind v / i / vd), `label` (net name). Both live in `.bsc` under `probes` / `labels`, not `parts`.
