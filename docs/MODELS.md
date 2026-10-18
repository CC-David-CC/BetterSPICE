# Vendor SPICE models in BetterSPICE

Owner: AG11, `crates/bs-models`. Design background: docs/MODELS.md.

BetterSPICE uses the model catalog (`ui/public/catalog/models-*.json`, about 200 k models from KiCad-Spice-Library, library/raw and the local LTspice install, indexed by `tools/model-index`) in three ways:

1. **Live view, SPICE-identical.** Discrete `.model` cards (D, NPN/PNP, NMOS/PMOS level 1, NJF/PJF) map 1:1 onto our exact-class devices. They simulate live with ngspice's equations.
2. **Live view, behavioural.** Subcircuits (op-amps, comparators, regulators, references, and discretes modelled as subcircuits) get our macromodel parameters fitted from ngspice benches, with the fit error recorded.
3. **Simulate (accurate).** The real vendor model runs in ngspice (`prepare_accurate`, below).

## Pipeline

```
file -> decode -> logical cards -> Library (models, subckts, globals, diags)
     -> closure(def)            self-contained deck: the definition + what it uses
     -> convert(deck)           ngspice-native deck + rule ids + W_CONVERT / E_MODEL diags
     -> benches (class)         ngspice raw (ngbehavior=ltpsa), then converted (native)
     -> status + measurements   works | converted | encrypted | broken
     -> map / fit               model-params: exact | approx | accurate-only
```

| Stage | Module | Notes |
|---|---|---|
| Decode | `text.rs` | BOM, UTF-16LE/BE **without BOM** (by NUL-byte ratio), UTF-8, Latin-1 fallback; CR / CRLF normalised. SPICE numbers with suffixes, unit tails (`10uF`), RKM (`4k7`, `4r7`), `µ`, HSPICE `X`; decimal scales are applied in the exponent so `10u` is exactly `1e-5`. |
| Parse | `parse.rs` | `+` continuations (also across comment lines); `*`, `;`, ` $ `, `//` comments; `.lib name` / `.endl` sections; `.include`, `.inc`, `.lib file [section]` resolved next to the file, then the LTspice `lib/sub` and `lib/cmp` folders (case-insensitive); `.model` with or without parentheses, `AKO:`; `.subckt` pins, `PARAMS:`, LTspice bare `k=v`, SIMetrix `{k=v}`, PSpice `OPTIONAL:`; nested subcircuits; vendor damage: missing `.ends` (when a file has fewer `.ends` than `.subckt`, the next `.subckt` closes the open one), `.ENDS*////` and `.ENDS.SUBCKT X` glued cards, junk lines (`-`). Encrypted content: PSpice `$CDNENCSTART…$CDNENCFINISH`, LTspice "Encrypted File", HSPICE `.protect`. All problems are Diags with file, line, construct and model name. |
| Closure | `deck.rs` | The definition, the models and subcircuits it instantiates (transitively, local definitions first), AKO bases, and only the global `.param` / `.func` cards it uses (fixpoint over identifiers). A broken neighbour in the same library cannot break the bench. Every line keeps its origin (file, line), so ngspice's `netlist line no. N` / `Error on line N` maps back to the vendor file. Missing references (`X` subckt or `D/Q/M/J` model defined nowhere) are reported before ngspice runs. |
| Convert | `convert.rs`, `expr.rs` | Output is ngspice-native (runs with `ngbehavior` unset), see the rule table. |
| Map | `map.rs` | `.model` -> engine part params, class exact / approx / accurate-only. |
| Benches | `bench.rs`, `ic.rs` | One description produces both the ngspice deck and the equivalent `.bsc` for our engine. |
| Harness | `validate.rs`, `pool.rs`, `cli.rs` | Worker processes (ngspice is one global simulator per process), kill-and-restart on hangs or ngspice's "cannot recover", resumable shards. |
| Accurate | `accurate.rs` | `prepare_accurate(circuit) -> netlist` for Simulate. |

### Converter rules (ids as they appear in `rules`)

| Construct | Rule |
|---|---|
| HSPICE `'expr'` | `'expr'->{expr}` |
| `{{x}}` | `{{}}->{()}` |
| PSpice `&` / `\|` | `&/\|->&&/\|\|` |
| `IF(c,a,b)` | `if->ternary` (`(c) ? (a) : (b)`) |
| `LIMIT`, `PWR`, `PWRS`, `STP` | `limit->min/max`, `pwr->pow(abs)`, `pwrs->sgn*pow`, `stp->ternary` |
| LTspice `uplim`, `dnlim`, `buf`, `inv`, `uramp`, `table()` | expressions from ngspice's `ltspice_compat` (BSD-3), `table()->pwl()` |
| E/G `VALUE=`, HSPICE `VOL=` / `CUR=` | `E/G VALUE->B` (B-source; `I(E1)` references elsewhere are rewritten to `I(BE1)`) |
| E/G `TABLE {x} = (x,y)...` | `TABLE->pwl`, with the input clamped to the table ends (PSpice holds the end values; ngspice's `pwl` extrapolates) |
| E/G `LAPLACE {in} = {H(s)}`, LTspice B `laplace=` | `LAPLACE->state-space`: H(s) is evaluated to a rational function (parameters resolved), frequency-scaled, and realised in controllable canonical form with B-sources and capacitors. It is exact in DC, AC and transient. XSPICE `s_xfer` was rejected because its DC operating point is 0. Non-rational forms (`exp(-s*T)`, `sqrt(s)`) and improper H(s) are E_MODEL. |
| E/G `FREQ`, `POLY` | left to ngspice (always supported) |
| `CHEBYSHEV` | E_MODEL |
| PSpice VSWITCH / ISWITCH | XSPICE `aswitch` (same smooth log transition); ISWITCH controlled by `%vnam` |
| LTspice `SW` / `CSW` | native (ngspice implements hysteresis and the negative-VH smooth switch) |
| LTspice `Rser`, `Lser`, `Rpar`, `Cpar` on C/L/V/B | explicit elements |
| LTspice ideal diode (`Ron/Roff/Vfwd/...`) | XSPICE `sidiode` |
| LTspice OTA A-device | `LTspice OTA->B-source (approximate)`. Pin order (in1p in1n in2p in2n nc rail iout gnd) from the SIMetrix LTspice-device reference. I = Iout·tanh(G·vd/Iout), or G·vd when `linear` or without Iout; Vhigh/Vlow soft clamp; Rout/Cout. Noise-only OTAs (inputs shorted or G=0) are dropped. LTspice does not document the equations, so models converted this way are approximations. |
| other LTspice A-devices (SCHMITT, gates, DFLOP, VARISTOR, ...) | E_MODEL naming the device and type |
| PSpice U-devices | E_MODEL (ngspice `ps` mode handles a subset; the raw run under ltpsa still tries) |
| `.model` metadata (`mfg`, `Vds`, `Ron`, `Qg`, `Iave`, `Vpk`, `type`, `DEV/LOT`) | `metadata removed` |
| parameters ngspice's device does not have | `unknown params removed` + W_CONVERT listing them (ngspice native mode rejects them) |
| `AKO:` | expanded |
| `LPNP` | `PNP` |
| MOS `LEVEL` | PSpice 7 -> 8, HSPICE 53 -> 49, 57 -> 10 |
| PSpice RES/CAP/IND models | folded into the instance value |
| `TC=a,b`, RKM values, `OPTIONAL:` pins | `TC1/TC2`, numbers, default nets |
| `TEMP` in behavioural expressions | `temper` |
| `delay()`, `idt()`, `sdt()`, noise and random functions | E_MODEL |

## Status (`ui/public/catalog/model-status/<kind>[-n].json`)

`{ kind, generated, counts, models: { <catalog id>: record } }`. `index.json` lists the files per kind.

| `s` | Meaning |
|---|---|
| `works` | The extracted vendor definition runs unmodified in ngspice (`ngbehavior=ltpsa`) on the class benches. |
| `converted` | The raw text fails, and the converter's ngspice-native deck runs. `rules` lists what was rewritten (rules marked "approximate" are not SPICE-identical). |
| `encrypted` | PSpice `$CDNENCSTART`, LTspice encrypted file, or HSPICE `.protect`. `at` gives the place. Never decrypted. |
| `broken` | Neither runs. `reason` (ngspice's own text, deduplicated), `at` = `file:line` and `construct` = the offending card. Timeouts and ngspice crashes are named as such. |

Other fields: `m` = measurements, `xcheck` = largest relative difference between the raw and converted runs when both ran, `engine` = live-engine deviation on the same benches (direct-mapped models), `class`, `fit_err`, `ms`.

Benches (all in `bench.rs` / `ic.rs`):

| Class | Benches | Measurements |
|---|---|---|
| diode (D, 2-pin diode subckts) | forward: 0–5 V through 1 Ω; reverse: 0 to −(1.3·BV+5) V (or −100 V) through 100 Ω | `vf_1m`, `vf_10m`, `vf_100m`, `vf_1`, `ir_5v`, `vbr_1m` |
| BJT | Gummel (Vce = 2 V, Vbe 0.2–1 V); output (Ib = 100 µA, Vce 0–10 V) | `vbe_1m`, `hfe_1m`, `hfe_10m`, `ic_ib100u_5v`, `vaf_est` |
| MOSFET (level x, VDMOS, 3-pin subckts) | transfer (Vds = 5 V, or 10 V for VDMOS / subckts); output (Vgs = 5 V or 10 V) | `vth_10u` / `vth_250u`, `id_max_vgs`, `rds_on` (at Vds = 0.1 V) |
| JFET | transfer (Vds = 10 V, Vgs −10–0 V); output (Vgs = 0) | `idss`, `vgs_off` (1 % of Idss) |
| op-amp | unity buffer DC sweep (±Vs + 0.5 V, 10 kΩ load), open loop (1 GH feedback, 1 kF to ground: DC closed, AC open), open-loop Zout, ±1 V step (length from GBW and slew); ±5 V, then ±15 V, then ±2.5 V | `vos`, `iq`, `vout_max/min`, `headroom`, `a0_db`, `gbw`, `pm`, `zout`, `slew`, `vs` |
| comparator | single 5 V, In− = 2.5 V, 10 kΩ pull-up: threshold sweep and a 2.4 -> 2.6 V step | `vth`, `vol`, `voh`, `iq`, `tpd` |
| regulator | line (0–15 V, 500 Ω, LM317 240/720 Ω divider when an ADJ pin exists); load (0–100 mA at Vout + 3 V) | `vout`, `vdo`, `line_reg`, `iq`, `rout` |
| reference | shunt (2.2 kΩ from a 0–15 V sweep, ref to cathode) or series (input sweep, 10 kΩ load) | `vref`, `rout` / `line_reg` |
| other subckt | every pin to ground through 1 MΩ, `.op` | – |

Pin roles come from the vendor comment ladder above the `.subckt` (`* non-inverting input / | inverting input / ...`), then from pin names, then from the conventional orders (Boyle `+in −in V+ V− out`, the same order with the inputs swapped, ...). For op-amps, the first order and supply that make a working unity-gain buffer win, so the bench also checks the pin order. Power-MOSFET thermal pins (`Tcase`) are held at 25 V (25 °C). Unknown pins get 1 MΩ to ground.

## Live-view parameters (`ui/public/catalog/model-params/<kind>.json`)

`{ kind, generated, classes, models: { <catalog id>: { type, variant?, params, class, note?, dev?, pinmap?, fit_err? } } }`. The values are numeric parameters only, never model text.

| `class` | Meaning |
|---|---|
| `exact` | Direct map onto an exact-class device. Every parameter that changes the result is implemented with ngspice's equations; IS, BV and RS are temperature-scaled to 27 °C when TNOM differs. `dev` is the measured engine deviation on the benches: `pass` means within the verification tolerances (V: 1 µV or 1e-6 relative, I: 1 nA or 1e-6 relative), compared with ngspice at reltol 1e-6, or 1e-10 when the first comparison is off by tolerance-sized amounts. |
| `approx` | Mapped (the note lists the parameters the live device lacks: ISR, IKF, NBV, ISE, RC, ...) or fitted (subcircuits: `pinmap[k]` = subckt pin for our pin k, `fit_err` = relative error per measurement of our engine against ngspice on the same benches). |
| `accurate-only` | Not representable live (MOS LEVEL ≠ 1 / BSIM, LTspice ideal diode, expression-valued parameters); Simulate runs it in ngspice. |

Fits use `bs-parts quick_model` (the same code as the Quick tab): op-amp (gbw, slew, avol, vos, rail headroom, iq, rout), comparator (tpd), diode (vf at 10/100 mA, vbr), MOSFET (vth at 250 µA, Rds(on) at Vgs = 10 V), BJT (hFE, Vbe at 1 mA, Early voltage), JFET (Idss, Vgs(off)). Regulators and references set `reg` / `vref` params directly.

## Accurate Simulate

`bs_models::accurate::prepare_accurate(&Circuit, base_dir) -> (netlist, warnings)`. It exports the circuit with `bs_engine::export::to_spice`. Every part with `p.model` + `p.lib` (path, absolute or relative to `base_dir`), or with `p.modelId` (catalog id), is replaced:

- **subcircuit:** `X<id>` on the part's nets in subcircuit pin order (`p.pinmap`, as in model-params; default identity; unmapped subckt pins get 1 GΩ to ground plus a warning);
- **`.model` card:** the part's own element (`D`, `Q`, `M`, `J`) on the vendor card.

The vendor definitions are inlined as extracted closures rather than `.include`d whole files, so a broken neighbour cannot break the run. Missing, encrypted or unresolvable models are E_MODEL errors naming the part, model and file. `simulate_accurate(json, analysis, params, base_dir)` adds the analysis card and runs ngspice (`ngbehavior=ltpsa`).

Tauri: `simulate_accurate({ json, analysis, params?, baseDir? })` and `needs_accurate({ json })` (`src-tauri/src/models.rs`). The UI's Simulate should call `needs_accurate` first and use `simulate_accurate` when it returns true. The response is `{ engine: "ngspice", analysis, netlist, waves (NgWaves), diags }`.

## How to run

```
powershell -ExecutionPolicy Bypass -File scripts/fetch-ngspice.ps1
cargo build --release -p bs-cli
target/release/bspice models validate --kind diode,npn,opamp --jobs 24      # resumable; --force, --retry-broken, --limit N, --mpn X
target/release/bspice models stats
target/release/bspice models show 1N4148
target/release/bspice models parse <file.lib>
target/release/bspice models convert <file.lib> <name>     # ngspice-native deck, rules, diags
```

`cargo run --release -p bs-models --example scan` checks parser coverage: every catalog entry must be found at its file:line.

## Known gaps (measured) and requests

- **Diode breakdown vs ngspice at reltol 1e-6** (≈ 3 % of exact-class zener/schottky models fail the 1e-6 tolerance in the reverse bench by 1e-6 V class errors): `bs-engine` `DiodeModel::tbv` matches the breakdown current with a fixed `1e-3·IBV` tolerance; ngspice `DIOtemp` uses `reltol·IBV`. Using the solver reltol there makes them pass.
- **Live diode lacks ISR/NR, IKF, NBV, IBVL/NBVL**: most `approx` diodes (≈ 9 k zener/schottky/rectifier cards) only need these. Adding them (ngspice `dioload.c`) turns them exact.
- **Live BJT lacks the full Gummel-Poon** (NF, NR, ISE/NE, ISC/NC, IKF, IKR, RC, RE, RBM/IRB, TF/TR/XTF, CJS): ≈ 17 k BJT cards are `approx` for this alone; only ~180 cards fit the current subset.
- **VDMOS**: the live power MOSFET is level 1 + a fixed body diode; ngspice VDMOS adds subthreshold (KSUBTHRES), RD/RS/RG, body-diode IS/N/RB/BV/CJO. A VDMOS device in the engine would make the LTspice power-MOSFET library exact.
- LTspice A-devices DFLOP, SRFLOP, VARISTOR, SAMPLEHOLD, MODULATE, PHASEDET and PSpice U-devices are still E_MODEL in the converter (raw text under ltpsa still tries U-devices).
- LTspice's OTA / SCHMITT / gate equations are undocumented; their conversions are approximations and are marked as such in `rules`.

## Numbers

See the end of this file (generated from the shards after the full run).
