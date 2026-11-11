# Vendor SPICE models in BetterSPICE

Owner: AG11, `crates/bs-models`. Design background: docs/MODELS.md.

BetterSPICE uses the model catalog (`ui/public/catalog/models-*.json`, deduplicated models from KiCad-Spice-Library, `library/raw` (vendor downloads and community collections) and the local LTspice install, indexed by `tools/model-index`; see "Catalog sources and coverage") in three ways:

1. **Live view, SPICE-identical.** Discrete `.model` cards (D, NPN/PNP Gummel-Poon, NMOS/PMOS levels 1-3, VDMOS, NJF/PJF) map 1:1 onto our exact-class devices. They simulate live with ngspice's equations.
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
| Closure | `deck.rs` | The definition, the models and subcircuits it instantiates (transitively, local definitions first), AKO bases, binned models (`name.0`, `name.1`, ...), and only the global `.param` / `.func` cards it uses (fixpoint over identifiers). A broken neighbour in the same library cannot break the bench. Every line keeps its origin (file, line), so ngspice's `netlist line no. N` / `Error on line N` maps back to the vendor file. Missing references (`X` subckt or `D/Q/M/J` model defined nowhere) are reported before ngspice runs. |
| Resolve | `resolve.rs` | Dependencies a definition uses but its file does not define (see "Dependency resolution"). `closure_full` = closure + resolver; validation, `check` and Simulate all use it. |
| Convert | `convert.rs`, `expr.rs` | Output is ngspice-native (runs with `ngbehavior` unset), see the rule table. |
| Map | `map.rs` | `.model` -> engine part params, class exact / approx / accurate-only. |
| Benches | `bench.rs`, `ic.rs` | One description produces both the ngspice deck and the equivalent `.bsc` for our engine. |
| Harness | `validate.rs`, `pool.rs`, `cli.rs` | Worker processes (ngspice is one global simulator per process), kill-and-restart on hangs or ngspice's "cannot recover", resumable shards. |
| Accurate | `accurate.rs` | `prepare_accurate(circuit) -> netlist` for Simulate. |
| PSpice | `pspice.rs`, `pspice_proc.rs`, `pspice_validate.rs` | Cadence-encrypted models: the whole circuit in the owner's PSpice (invisible batch runs), validation and live-view fits through PSpice benches (below). |

### Dependency resolution (`resolve.rs`)

Vendor and community files often use a model or subcircuit they do not define: eSim subcircuits put `.include PNP.lib` inside the `.subckt` body, KiCad `spice_complete` libraries use models of a neighbouring file, PSpice examples expect `Q2N2222` / `Dbreak` from the simulator's standard library, PDK cells (sky130) need the PDK's global parameters. `deck::closure_full` resolves each name the closure reports missing, in this order, and stops at the first file that defines it as the right card (`.subckt` for `X`, a `.model` of a fitting type for `D` / `Q` / `M` / `J`, a top-level `.param` for a parameter):

1. `.include` cards inside the subcircuit bodies (loaded as ordinary includes; in the deck they become `* .include ... (inlined by bspice)`);
2. LTspice's implicit standard libraries (`lib/cmp/standard.*`, as before);
3. the files of the definition's own folder (a file named after the model first), then of each parent folder up to the collection root (`library/raw/<collection>`, the KiCad `Models` folder, the LTspice `lib` folder; a file outside these: its own folder only);
4. the whole collection when it has at most 3,000 files (one author's library: `CMOS/2x4_decoder/2x4.lib` uses `not` from `CMOS/NOT/not.lib`);
5. the collection's standard libraries (`STANDARD_LIBS`: eSim `deviceModelLibrary` and `SubcircuitLibrary`);
6. for subcircuits, LTspice's `lib/sub`;
7. `crates/bs-models/data/generic.lib`: standard-library cards (PSpice eval / breakout: `Q2N2222`, `Q2N2907A`, `Q2N3904`, `D1N4148`, `J2N3819`, `Dbreak`, ...; LTspice `1N4148`; the sky130 Monte Carlo switches), each copied unchanged from the file it names;
8. `crates/bs-models/data/global-deps.tsv`: part numbers that vendor files use without shipping them (TI benches use `MBR340`, Zetex subcircuits use `BSS138/ZTX`, old LTspice `level.2`), each mapped to the catalog file of the entry of that part that validates (`tools/model-index/global_deps.py` generates it from the check report; reviewed: an `EXCLUDE` list removes vendor internals that only share a name). A row with `ti` in the 7th column is a TI PSpice helper block (`delay`, `osc`, `one_shot`, `srlatchrhp_basic_gen`, `d_d1`, the PLD gates `and2` / `xor`, ...) that only TI files borrow: the TI exports leave these blocks out of some downloads and keep them in others, always with the same pins; the manual rows live in `MANUAL` in `global_deps.py`.

Rules that keep it honest: a part-local placeholder name (`DR`, `DX`, `DF`, `DMOD`, `D1`, `QN`, `NMOS`, `DSUB`, ...: `resolve::placeholder`) is only taken from the definition's own folder, never from a parent folder or the collection (every Diodes Inc zener defines its own `DR`); a file that defines the name more than once at top level is ambiguous and skipped; a model nested in another subcircuit is never borrowed. The binding (name -> file) is stored in the `Library` (`dep_files`, `dep_binds`; plain name lookups skip resolver files), so a worker that reuses the library for the next entry, `check` and Simulate (`accurate.rs` adds a warning naming each borrowed definition and its file) resolve identically. `bspice models convert <file> <name>` prints `resolved: NAME from FILE (how)`.

PDK parameters: identifiers with `__` (`sky130_fd_pr__nfet_01v8__toxe_slope`) and `mc_*_switch` that nothing in the deck defines are resolved the same way to top-level `.param` cards (typical-corner files first: `tt`, `typical`, `invariant`, `nom`); the closure then takes only the parameter cards it uses from those files.

TI HSPICE netlists whose body is scrambled without a marker (`X9=pu$\/ %FdD\%8` card soup in `ti-pspice/SC*/*.inc`) used to look like instances of undefined subcircuits; they are reported as `encrypted` ("scrambled netlist").

### Converter rules (ids as they appear in `rules`)

| Construct | Rule |
|---|---|
| HSPICE `'expr'` | `'expr'->{expr}` |
| `{{x}}` | `{{}}->{()}` |
| PSpice `&` / `\|` | `&/\|->&&/\|\|` |
| `IF(c,a,b)` | `if->ternary` (`(c) ? (a) : (b)`) |
| `LIMIT`, `PWR`, `PWRS`, `STP` | `limit->min/max`, `pwr->pow(abs)`, `pwrs->sgn*pow`, `stp->ternary` |
| LTspice `uplim`, `dnlim`, `buf`, `inv`, `uramp`, `table()` / `tbl()` | expressions from ngspice's `ltspice_compat` (BSD-3); `table()->pwl()` of the input clamped to the table ends (LTspice holds the end values, ngspice's `pwl` extrapolates: pwl(5, 0,0, 1,1, 2,3) = 9); tables with non-literal points (ngspice: "only *literal* points") and tables inside `.param` (numparam has no pwl) become a chain of ternaries that interpolates the same way |
| E/G `VALUE=`, HSPICE `VOL=` / `CUR=` | `E/G VALUE->B` (B-source; `I(E1)` references elsewhere are rewritten to `I(BE1)`) |
| E/G `TABLE {x} = (x,y)...` | `TABLE->pwl`, with the input clamped to the table ends (PSpice holds the end values; ngspice's `pwl` extrapolates). Also the 4-node forms `G n+ n- nc+ nc- table(x y ...)`, `TABLE=(...)`, `TABLE={((-l),(l),0,0,...)}`, pairs written `(0, 0)(1,2m)`, and a stray word after the last pair (`+ VT`) |
| E/G `LAPLACE {in} = {H(s)}`, LTspice B `laplace=` | `LAPLACE->state-space`: H(s) is evaluated to a rational function (parameters resolved), frequency-scaled, and realised in controllable canonical form with B-sources and capacitors. It is exact in DC, AC and transient. XSPICE `s_xfer` was rejected because its DC operating point is 0. `K/sqrt(s)` (EPCOS SIMID skin effect) becomes a 52-pole ladder, two poles per decade from 2π·1 nHz to 2π·100 PHz (`LAPLACE K/sqrt(s)->pole ladder (approximate)`, within 0.04 % from 0.1 Hz to 1 THz). The LTspice 4-node form `E1 o 0 i 0 laplace(H)` takes V(i,0). Other non-rational forms (`exp(-s*T)`) and improper H(s) are E_MODEL. |
| E/G `FREQ`, `POLY` | left to ngspice; `POLY(n)` with a single coefficient gets a 0 appended (XSPICE poly needs two) |
| LTspice E/G `vto=` / `dir=` (one-sided transconductance) and `max=` / `min=` limits | B-source (`LTspice E/G max/min/vto->B-source`; vto/dir are undocumented: `(approximate)`) |
| `CHEBYSHEV` | E_MODEL |
| PSpice VSWITCH / ISWITCH | B-source with PSpice's switch law R = exp(Lm + Lr·(1.5u − 2u³)), u = (Vc − Vm)/Vd held to ±1/2 (RON/ROFF beyond the thresholds, continuous slope). The former XSPICE `aswitch` keeps interpolating beyond the thresholds in ngspice 47 (measured: 1e-9 Ω at twice VON, 3e32 Ω below VOFF) |
| LTspice `SW` / `CSW` | native (ngspice implements hysteresis and the negative-VH smooth switch) |
| LTspice `Rser`, `Lser`, `Rpar`, `Cpar` on C/L/V/B | explicit elements |
| LTspice ideal diode (`Ron/Roff/Vfwd/...`) | XSPICE `sidiode` |
| LTspice OTA A-device | `LTspice OTA->B-source (approximate)`. Pin order (in1p in1n in2p in2n nc rail iout gnd) from the SIMetrix LTspice-device reference. I = Iout·tanh(G·vd/Iout), or G·vd when `linear` or without Iout; Vhigh/Vlow soft clamp; Rout/Cout. Noise-only OTAs (inputs shorted or G=0) are dropped. LTspice does not document the equations, so models converted this way are approximations. Simulate runs the converted text from the start (`NGSPICE_REQUIRED_RULES`): ngspice has no OTA model, the raw text of the UC3842 / UC3843 family stops on its `powerup=` parameter and the failed first run left the process unable to run the converted text (an access violation in about half of the runs). |
| LTspice digital A-devices DFLOP, SRFLOP, COUNTER, AND/OR/XOR/BUF/INV (`digital.rs`) | XSPICE `d_dff` / `d_srlatch` / `d_fdiv` / `d_and`... with Td as the delay; inputs through `adc_bridge` at `Ref` (default 0.5 V, as LTspice) above the common pin, inputs tied to the common pin ignored, pin 6 = inverted output; outputs Vlow..Vhigh above the common pin through Rout (default 1 Ω), Trise/Tfall as the bridge edges, Tau/Cout as a capacitor. Gate-to-gate nodes stay digital (no bridges). |
| LTspice SCHMITT | ngspice hysteresis switch (approximate, `convert.rs`) |
| LTspice MODULATOR, SAMPLEHOLD, VARISTOR (`digital.rs`, pins from LTspice's symbols) | MODULATOR: f = space + V(FM)·(mark-space) integrated on a 1 F phase capacitor, SIN/COS = V(AM)·sin/cos; SAMPLEHOLD: V(in+,in-) on a 10 pF hold capacitor through a switch, closed while S/H > Ref or for 5 ns after each rising CLK edge; VARISTOR: clamps out-com at V(noninvin,invin) through rclamp. Approximate (LTspice documents pins and parameters, not equations). |
| LTspice PHASEDET | E_MODEL naming the device and type |
| PSpice U-devices (`digital.rs`) | XSPICE digital primitives in native mode. ngspice's own `ps` translation only finds timing models defined inside the same subcircuit (vendor libraries define them after `.ends`), ignores IO models and the digital supply (outputs 0-3.3 V, inputs at 1.65 V) and needs `ngbehavior=ps`. Converted: gates, arrays, AO/OA/AOI/OAI, tristate gates, DFF/JKFF (negative edge)/SRFF/DLTCH, PULLUP/PULLDN, DLYLINE, LOGICEXP (`~ & ^ \|`), PINDLY (CASE delays: the TRN_LH / TRN_HL branch, else the largest; TRISTATE enables), one-bit STIM (PWL + bridge; Z = released), CONSTRAINT / WDTHCK / SUHDCK dropped (timing checks only). Delays from ugate/utgate/ueff/ugff/udly (typical; MN/MX by PSpice's 0.4 / 1.6 scale; `MNTYMXDLY=1\|3` picks min/max). Analogue boundary from the IO model (`uio` DRVH/DRVL when in the deck, else the family's dig_io.lib values): input thresholds TTL 1.4 V, CMOS half supply, ECL VCC-1.29 V; outputs pull to DPWR / DGND through DRVH / DRVL (TTL high 1.4 V below the supply), `_OC` only sinks, tristate outputs switch off. `$G_DPWR`/`$G_DGND`/`$G_CD4000_VDD`... become local 5 V / 0 V sources (`$` starts a comment in native mode), `$D_HI`/`$D_LO`/`$D_NC` constants. X cards that connect a callee's OPTIONAL: pins explicitly drop those nodes (the converted header has only the regular pins). RAM/ROM, PLDs (JEDEC), ADC/DAC U-devices stay E_MODEL. |
| LTspice digital-library symbol parameters (74HC_v, CD4000_v: `vcc1={vcc}`) | header defaults naming an undefined `vcc*`/`vdd*`/`speed*`/`tripdt*` get the symbol's default (5 / 1 / 1n); `{x}` inside an unbraced expression -> one braced expression (vendor typo `(vdd1}` closed) |
| Bordodynov 74HC / 74HCT / CD4000 supply (`74hc.lib`, `74hct.lib`, `74Hc_Don`, `cd4000.lib`, `CD4000_Don`, `CD4001_NEU`, `74HC_NV`, `pll.lib` ...) | those cells took the output swing (`E out VGND ctl 0 {vcc3}`) and the input scaling (`gain=1/{vcc3}`) from the `vcc` parameter (default 5) and never used the `VCC` pin, so a gate on 3.3 V swung 5 V and on 2 V never switched. In a subcircuit that has a `VCC` / `VDD` pin and a `vccN` / `vddN` header parameter, an `E` source gained by the parameter (or by a parameter that is 1 / the parameter) becomes a `B` source scaled by `V(VCC,VGND)`, and `*{gain}` becomes `/max(V(VCC,VGND),1)` (the forms the author left as comments in the files; `74HC_v` / `CD4000_v` already had them in the input / output cells). **The pin sets output levels and input thresholds; the `vcc1=` parameter now only scales the delays, rise times and output resistance** (numbers fixed when the netlist is read: `vcc1=3.3` for 3.3 V timing). A pin and a parameter that disagree never fight: the pin wins for levels. Subcircuits without a supply pin keep the parameter. Both this rule and the symbol-default rule are in `NGSPICE_REQUIRED_RULES`: the raw text stops on `Undefined parameter [vcc]`, so Simulate runs the converted text straight away |
| LTspice `C Q=f(x)`, `L flux=f(x)` | exact charge / flux networks: a B voltage source Q(V) on a 1 F capacitor whose current a CCCS feeds back (flux: a 1 H inductor), so DC, AC and transient are right (B-source `ddt()` has no AC part in ngspice) |
| LTspice `I n+ n- tbl=(v i ...)` | B-source current as a table of the voltage across it (also run converted from the start: the raw `table={...}` form of the UC3525A stops ngspice) |
| `idt(x[, ic])`, `sdt(x[, ic])`, PSpice `SDT(x)` | XSPICE `int` (output ic at DC) fed by a B-source; reset arguments stay E_MODEL |
| `delay(x, td)`, `absdelay(x, td)` with constant td | matched lossless line driven by an ideal source (exact delay, AC exp(−s·td)); variable delays stay E_MODEL |
| Monte-Carlo functions `mc(v, tol)`, `gauss(σ)`, `agauss(nom, ...)`, `gauss(nom, ...)`, `unif`, `aunif`, `flat` | nominal value (ngspice would draw random numbers) |
| `.model` metadata (`mfg`, `Vds`, `Ron`, `Qg`, `Iave`, `Vpk`, `type`, `DEV/LOT`) | `metadata removed` |
| parameters ngspice's device does not have | `unknown params removed` + W_CONVERT listing them (ngspice native mode rejects them) |
| `AKO:` | expanded |
| `LPNP` | `PNP` |
| MOS `LEVEL` | levels ngspice 47 lacks (probed: it has 1-6, 8-10, 14, 49, 54-58, 68, 73, 100-103) go to the same family in every dialect: 7 -> 8, 53 -> 49, 47 -> 8, 13 -> 4, 39 -> 5; HSPICE 57 -> 10 |
| PSpice RES/CAP/IND models | folded into the instance value; `R a b .78 RMODE` (value first) -> `R a b RMODE .78`; a model named like its element is renamed |
| `TC=a,b` (R, C, L), `TC a b`, RKM values, `OPTIONAL:` pins, `R ... inf` | `TC1/TC2`, numbers, default nets, 1e30 |
| `TEMP` | `temper` in behavioural expressions, R/C/L values and `.model` parameters (ngspice re-evaluates those per temperature); V/I sources `{TEMP}` become B-sources; `.param` / `.func` / X parameters use 27 |
| `pi`, `boltz`, `echarge`, `planck`, `kelvin` in parameter expressions | their values |
| `white()`, `rand()`, reset integrators, variable delays | E_MODEL |
| subcircuit with parameters (header or body `.param`) whose name has `-`, `.`, `/` | renamed to an identifier; a parameterless wrapper keeps the vendor name (ngspice 47: "unknown subckt" in every compat mode; ~1,650 Würth / EPCOS / SIOV entries) |
| LTspice undeclared instance parameters (`X1 1 2 3 Triodo MU=60` into `.subckt Triodo 1 2 3`) | added to the header with the first numeric value seen |
| parameters named like numparam functions (`var`, `exp`, `ln`, `min`, ...) | renamed `<name>_p` in declarations and expressions (`.model` keys untouched) |
| PSpice `$G_x` / `$N_x` nodes | `dlr_x` (ngspice reads `$` as a comment), `$G_` nets get `.global` |
| nested `{}` in values, values made of several groups, `.param` values with spaces, `.PARAM name value`, numbers with a trailing point | one brace group, `name=value`, number (behavioural lines keep their `{p}` groups) |
| `{{P}*{S}}` (one group holding two inner groups) | `{(P)*(S)}` (the pair-by-pair `{{`->`{(` rewrite gave `{(P}*{S)}`) |
| subcircuit header parameters (agent PARSE2) | unbraced expressions (`wo=2*pi*fo`, `d=small`) get braces; `pi`, `temper` and the physical constants become numbers; RKM values (`rpl=2k5`) numbers; a value ending in `))` keeps its parentheses (`parse_params` trimmed them); a SIMetrix group `{A=1 B=2}` is several parameters; `params: N 10 Ae 31e-6` (name, value) pairs; `{LEN=???}` (Micro-Cap "must be given") defaults to 1 (`required parameter ??? (no default)->1`); `FS={FS}` naming itself: dropped when a global `.param FS` exists, else 1 |
| `.PARAM MAXICC = maxICC` (TI SN74AHC / HCS logic: the template placeholder is never filled) | `MAXICC=0` when no header or global parameter has the name (the supply-current term of the model drops out, the logic function stays) |
| SIMetrix `table[x1, y1, ...](arg)` | `table(arg, x1, y1, ...)` (then the clamped `pwl()`); parameter names inside a converter-written `pwl()` expression get braces (a bare name there fails ngspice's parse-tree check) |
| SIMetrix / Micro-Cap `FREQ` in a B-source | `hertz`; a ternary chain without its last else gets `: 0` (Coilcraft skin-effect inductors) |
| LTspice `K L1 L2 L3 k` | one K per pair of inductors |
| `rg a b (.6*1077/aw)` (parenthesised value, no braces) | `{(.6*1077/aw)}` |
| `.func f(x) (expr}` | `.func f(x) {expr}` (Panjit TVS typo) |
| `.model` card with `lmin lmax wmin wmax` before `level=54` (SkyWater RF cells) | `level` and `version` first (ngspice reads the card in order; before that the card is level 1 and no bin matches) |
| `.Model Diff d_dt` | `out_lower_limit=-1e30 out_upper_limit=1e30 limit_range=1e-6` added (no default in ngspice) |
| `T A1 A2 B1 B2 RG6/U len=1` on a `TRN(R L G C)` model | floating TXL line: VCVS / CCCS pairs lift both ports off ground, `.model ... txl(R L G C length)` |
| LTspice `I ... load`, `R ... T=x` | flag removed, `tc1=x` |
| SkyWater leaf geometry pre-scale (x1e-6 / x1e-12) | applied only to micron numbers: `l={((l)>1e-3)?((l)*1e-6):(l)}` (the RF cells pass SI values, `l = 0.15u`) |
| gf180mcu / IHP SG13 global parameters (`fnoicor`, `sw_stat_global`, `nfet_03v3_tox`) | resolved from the `design.ngspice` next to the cell file, like the sky130 ones (`.ngspice` files are scanned by the resolver) |
| numeric `.model` names (`40236`) | `m_<name>` (`Converted::model_renames`; the benches instantiate the new name) |
| positional diode area (`D1 a k DN 1000`), signed / exponent BJT area (`+1.60e+02`) | `area=` / plain number (ngspice 47 diodes take an optional thermal node) |
| 3-terminal MOSFET on an NMOS/PMOS card, HSPICE `nrg`/`nrb`, duplicate element names, `.backanno`, unresolved `.lib`, `.IC V(n )`, empty `.model` key (`LEVEL= TNOM=27`), `A` element on a VSWITCH model, `PSW2{k=v}` glued to the name | bulk = source, dropped, `_dupN`, removed, removed, `V(n)`, dropped, switch, split |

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
| MOSFET `.model` (level x, VDMOS) | transfer (Vds = 5 V, or 10 V for VDMOS); output (Vgs = 5 V or 10 V; VDMOS cards with `ksubthres` are driven below ngspice's exp() overflow, see below) | `vth_10u` / `vth_250u`, `id_max_vgs`, `rds_on` (at Vds = 0.1 V) |
| MOSFET subckt (power macros) | transfer: drain fed from 10 V through 10 Ω, Vgs 0–10 V; output: Vgs = 10 V, Vds 0–2 V; both polarities tried; thermal boundary pins (`Tcase`, `Tsolder_joint`, `Tamb`, ...) at 25 V = 25 °C, `Tj` on 1 MΩ | same |
| JFET | transfer (Vds = 10 V, Vgs −10–0 V); output (Vgs = 0) | `idss`, `vgs_off` (1 % of Idss) |
| op-amp | unity buffer DC sweep (rails + 0.5 V, 10 kΩ load), open loop (1 GH feedback, 1 kF to ground: DC closed, AC open), open-loop Zout, step (length from GBW and slew); supplies ±5, ±15, ±2.5 V, single 0–5 V, ±0.9 V, ±40 V, input at mid-supply | `vos`, `iq`, `vout_max/min` (from mid-supply), `headroom`, `a0_db`, `gbw`, `pm`, `zout`, `slew`, `vs`, `single_supply` |
| comparator | supplies 5 V, ±5 V, 12 V, 3.3 V, 1.8 V; In− at mid-supply (0 V split), 10 kΩ pull-up to V+ (open-drain outputs): threshold sweep ±0.5 V and a ±0.1 V step | `vth`, `vol`, `voh`, `iq`, `tpd`, `vp`, `vn` |
| regulator | line (0 to ±15 V, 500 Ω, LM317 240/720 Ω divider on an ADJ / FB pin); load (0–100 mA at Vout + 3 V); pins by name: EN / CE / SHDN to the input, active-low enables (`ON/OFF`-bar, `INH`, `EN_N`) to ground, `SENSE` to the output, power-good / flag pulled up 100 kΩ, SS / NR / BYP floating (1 GΩ), numbered copies (`VIN_0`, `GND2`) share the role | `vout`, `vdo`, `line_reg`, `iq`, `rout`, `vnom`, `negative` |
| reference | shunt (2.2 kΩ from a 0–15 V sweep, ref to cathode) or series (input sweep, 10 kΩ load); series parts named by 8-pin package pins use 2 = VIN, 4 = GND, 6 = VOUT (pin 3 SLEEP / TEMP floating or tied to VIN) | `vref`, `rout` / `line_reg` |
| logic (`dbench.rs`) | supplies tied by pin name (VCC/VDD/DPWR 5 V, GND/VSS/VEE/DGND 0 V); outputs = pins driven by the U / A devices (`digital::output_pins`), else pins that resist a 100 kΩ pull-down or pull-up in two `.op` runs, else by name; transient with the inputs driven through 1 kΩ by a binary count (input i toggles every 2^(i mod 6) µs, 64 states), outputs pulled up by 10 kΩ. Broken when the transient fails, the outputs sit between 1.5 and 2.4 V in more than half the samples, or a gate named by its part number (74x00/02/04/08/10/11/20/21/27/32/86..., CD4001/11/69/70/71/81...) misses its truth table | `n_in`, `n_out`, `levels_ok`, `toggles`, `tpd` (median, s), `tt` (truth table met), `edge` (flip-flops: share of output changes on a rising clock edge) |
| timer (`dbench.rs`) | 555 astable when the pins are named (RA 1 kΩ, RB 10 kΩ, 10 nF, RESET at VCC, CV 10 nF, 5 V, OUT 10 kΩ), `.tran 3m uic`; broken when OUT does not oscillate or f is off by more than 2x of 6.86 kHz; other timers: generic | `f`, `f_expected`, `duty` |
| other subckt | every pin to ground through 1 MΩ, `.op` | – |

Pin roles come from explicit designations in the comments above or right inside the `.subckt` (`* 5 --> - SUPPLY (VEE)`, Maxim `* 1 = IN+`), then the vendor comment ladder above the `.subckt` (`* non-inverting input / | inverting input / ...`), then from pin names, then from the conventional orders (Boyle `+in −in V+ V− out`, the same order with the inputs swapped, ...). For op-amps, comparators and regulators the first order and supply that behave win, so the bench also checks the pin order; a convergence failure of one order does not end the search (only a netlist error does, it does not depend on the pins). Unknown pins get 1 MΩ to ground.

### Sanity: a pass needs device behaviour

Running is not enough. An entry that runs in ngspice but does not behave like its class in any pin order and supply is `broken` with a reason that starts with `Runs (works|converted), but ...`:

| class | must show |
|---|---|
| MOSFET subckt | off at Vgs = 0 (< 1 % of the maximum), at least 1 mA at a 10 V gate drive, no unphysical current (> 100 kA), Id not falling by more than 5 % while the gate drive rises, Vth(250 µA) 0.05–12 V |
| BJT subckt | current gain above 1.5 (Gummel hFE, or Ic/Ib on the 100 µA output bench for pre-biased and Darlington parts that never reach 1 mA in the Gummel sweep) |
| JFET subckt | Idss 0.1 µA–1 kA |
| diode subckt | a forward drop of 0.05–5 V at 1–10 mA, or a reverse breakdown (numbered 2-pin macros are tried in both orientations) |
| op-amp | unity follower: Vout within 0.2 V of Vin at mid-supply and ±0.5 V (±0.25 V below 3 V supply), gain 0.9–1.1 |
| comparator | high output above 80 % of V+, swing above 60 % of V+, threshold within 100 mV of the reference |
| regulator | Vout 0.5–14 V, line regulation < 5 %/V, and within 10 % of the voltage in a fixed part's name (`LP5907_3P8` 3.8 V, `LT1963-1.5`, `LP2985-33` 3.3 V); switching regulators and controllers (SW / LX / BOOT / COMP pins) cannot regulate in a DC bench without their inductor and are named as such |
| reference | 0.5–12 V and holding it: shunt dynamic resistance < 100 Ω, series line regulation < 5 %/V |

**Pin and drive search before a verdict (agent KIND2).** A bench only calls a part "not of this kind" after it has looked for the kind's behaviour where a vendor could have put it:

- *Op-amp / comparator pins* (`ic::role_search`): when the named and conventional pin orders do not buffer / switch at ±5 V, the pins are found electrically. Pins whose names say a role keep it (`VCC`, `-INA` / `+INA` / `OUTA`, `vout1` / `vout2`, `InPos` / `InNeg` / `GndPin`; `NC`, `NULL`, `MUTE` never take a core role; `vin11` / `vin12` are inputs of unknown polarity). The supply pair comes from the quiescent current of every pin pair (most plausible about 1 mA first), then every (output, inverting input, non-inverting input) assignment of the remaining pins runs through a three-point follower sweep (op-amp: ±5 V split, then 0-5 V; and an open-loop AC point that needs gain above 10, because a follower ties the inverting input and the output together and cannot tell them apart) or the threshold sweep (comparator). Pass 1 uses fast ngspice options (reltol 1e-3, itl 100/50) on the whole space, pass 2 the default options on the three best supply pairs; 60 s per model. A found order goes through the normal full benches at every supply. The reason of a failed part says how many probes ran and whether the search was stopped by the time limit; only a finished search is a verdict.
- *Swing sweep that does not converge past the rails*: the first guess (and a found order) is retried with a sweep that stays 0.3 V inside the rails, then ±1.5 V around mid-supply; the output-swing numbers (`vout_max/min`, `headroom`) are then dropped and `swing_narrow` is recorded.
- *MOSFET / BJT subcircuits* (`validate_discrete_subckt_inner`): polarity, then 20 V gate drive (SiC), the voltage a PDK cell is rated for (`bench::rated_drive`: `sky130_fd_pr__nfet_01v8` 1.8 V, `..._g5v0d10v5` gate 5 V / drain 10.5 V), depletion mode (Vgs -6..+4 V, threshold below zero allowed), then the first three pins in any order (Diotec `Q E B C` in a subcircuit with pins `E B C` is a transistor with its collector and emitter swapped). Names resolve `D1`/`D2` (first drain), `In`/`Out`/`Gnd` (bias-resistor transistors: base / collector / emitter). The reason of a part that passes through a variant says so (`Passes with 20 V gate drive`, `pins reordered`); one that fails lists the number of variants run.
- *References*: three-pin parts try all twelve role orders; `V+`/`V-` shunt pins, `EN`, `VREF` are recognised.

An op-amp, comparator, regulator or reference subcircuit whose pins give no roles for its bench (only an operating point could run, mostly building blocks filed under an IC kind) is broken the same way. `.model` cards (ngspice's own device equations) are not sanity-checked: a card with IC-scale W/L defaults is a valid card.

### Kind rules and `other` (agent KIND2)

The kind is a placement promise, so `index.py` (`classify_subckt` + `refine_kind`) lets the pins overrule a name or a transistor inside: a subcircuit with IC pins (`VDD`, `VOUT`, `GND`, `EN`, `VIN`, `GATEH`, ...) is no MOSFET (Rohm BD45xx1 / BU48xx voltage detectors, gate drivers, half-bridge power stages; `C G E` is an IGBT), an op-amp / comparator candidate with switching-converter pins (`SW`, `LX`, `BOOT`, `ISEN`, ...) is a regulator, with supervisor pins (`RESET_N`, `MR_N`, `WDI`) or clock pins is `other`, a fully differential amplifier (`OUT+` / `OUT-`) is `other`. Name patterns: TI `TLV70212` / `TLV74128P` LDOs (five digits) are regulators and only the four-digit `TLV7011` / `TLV3201` are comparators; `MCP6H01` / `MCP6V06` are op-amps; `LTC665x` references; `TLC55x` timers; `pfet` names are P-channel. `tools/model-index/test_kinds.py` has a case per fix.

Zeners, TVS, capacitor models and Infineon MOSFETs (catalog clean-up 2026-11-11): a zener subcircuit holds only plain `D` models, a tantalum RC ladder holds a leakage diode, and Infineon OptiMOS / CoolMOS / CoolSiC models call their level model with an X card, so contents alone filed them as diodes and `other`. `index.py` now files a two-pin subcircuit of plain diodes as `zener` when its name is a zener or TVS family (`ZENER_TVS_NAME`) or the comment block above it says so (`*SYM=HZEN`, `*SRC=...;Zener...`, zener / TVS), a two-pin subcircuit with three or more C elements, at most one diode and nothing active as `other` (`capacitor_body`), and a subcircuit whose pins are one MOSFET's (`drain gate source` or `d g s`, plus only Kelvin source, sense, bulk and thermal pins: `mosfet_pins`) as `nmos` / `pmos` (polarity from the transistor model it uses, else `mos_polarity_by_name`: CoolMOS / CoolSiC `<V>R<mOhm>` names are N-channel, Infineon `...SP` / `...P` small-signal parts P-channel, sky130 `nfet` / `pfet`). `tools/model-index/rekind_rules.py` applied the same rules to the catalog in place (overrides with `why` starting `rule:` in `kind-overrides.json`, live-view equivalents moved with them), then `bspice models reshard`, `validate --ids` and `rekind_rules.py --settle` (a move whose new bench says broken while the old one did not goes back). `tools/model-index/test_rekind_rules.py` tests it. The library splits the zener kind into Diodes > Zener, Protection > TVS and Protection > ESD by family (`ui/src/panels/library/kindsplit.ts`).

What no rule catches is decided by the benches: an entry that runs but whose kind's bench finished its search (above) without finding that kind's behaviour is something else (current-sense and instrumentation amplifiers, fixed-gain buffers, analog switches, detectors). `tools/model-index/rekind.py` (rebuild step `rekind`, after `validate`) files those under `other` in `tools/model-index/kind-overrides.json` (applied by `index.py`, so the next index run files them there from the start) and `rebuild.py` validates them again with the `other` bench (every pin to ground through 1 MΩ, `.op`). They stay only if they run there; nothing is passed under the old kind. Only finished verdicts move: a search that hit the time limit, a bench without a search, regulators (a switching regulator is a bench question) and encrypted entries are never moved. `tools/model-index/test_rekind.py` tests it.

### Convergence retries and hangs

Every bench runs on a ladder (`bench::relaxed`, `Worker::run_bench`); a convergence failure (not a netlist error, not a timeout) moves to the next level, and the level that made the entry pass is stored in the status record as `relax`:

| level | change |
|---|---|
| L0 | the bench as written (reltol 1e-4 for subcircuits, 1e-6 for discretes, itl1 500, itl2 200) |
| L1 | `method=gear`, gmin 1e-10, rshunt 1e12, reltol ≥ 1e-3, abstol 1e-10, vntol 1e-5, itl1 1000, itl2 500, itl4 50 |
| L2 | as L1 with gmin 1e-9 and rshunt 1e9; DC sweeps run from the other end (the plot is turned back), transients with a 10x smaller step |
| L4 | DC sweeps split at the swept source's own DC value (mid-supply) and run outward to both ends with the L1 options |
| L3 | after a hang: as L1 with reltol 3e-3, 4x coarser DC sweep / 5x coarser time step, 1.5x the timeout |

Op-amp / comparator / regulator pin searches give the first guess the whole ladder and every other order and supply L0 + L1. A hung ngspice (the worker's per-bench timeout, 12 s for discretes, 20 s for subcircuits, 30 s for discrete subcircuits; or the pool's 150 s per job) kills the worker; the pool then reruns the job once in a fresh worker starting at L3 (`Job::relax`), and only that run's result is final.

### ngspice-intolerant vendor values (`repair.rs`)

Applied to the converter's ngspice-native deck (one-line hook at the end of `convert::convert`; the rules appear in `rules`):

| construct | repair |
|---|---|
| diode `BV=0` (Micro-Cap / PSpice "no breakdown") | dropped; ngspice took it literally and its breakdown-current fit never finished (Skyworks SMV varactors) |
| MOS `NSUB=0` ("not given") | dropped; ngspice stopped with "Nsub < Ni" |
| diode `N` below 0.05 (Maxim ideal clamps `D(n=0.1M)` = 1e-4) | raised to 0.05 (1.3 mV per e-fold, still an ideal clamp at bench currents); ngspice's junction limiting could not follow the knee and every operating point failed |
| division by a parameter that is exactly 0 (Infineon CoolMOS charge models: `cdsa3={0p*act}`, `... /cdsC3_0`) | divisor `(P+1e-30)`: PSpice's ABM division is finite, ngspice's NaN failed every operating point |
| RKM number in a `.model` card (`Lambda=1m2`, `Is=6f32`, `Cgs=71p2`: J2SK389BL) | LTspice reads 1.2m / 6.32f / 71.2p; ngspice and PSpice read the text as 1m / 6f / 71p. LTspice and generic files (no dialect evidence: KiCad / community collections, mostly LTspice-made) are written out as decimal numbers (rule `RKM number in a .model card (LTspice 1m2 = 1.2m)`, one of `NGSPICE_REQUIRED_RULES`: the raw text runs but means another value, so validation and the accurate path use the converted text and the entry is `converted`); PSpice and HSPICE files stay as written and the live view reads the number as ngspice does (`convert::model_number_text`). A stray suffix (`VTO=-5.00-5`, 2N3993 / 2N3994 / JN3993 family) is not RKM: both ngspice and the converter read the leading number (-5.00) instead of the expression -10 |

ngspice limitation found on the way: the VDMOS subthreshold model overflows exp() when (Vgs − Vto) / `ksubthres` passes about 709 and then never finishes (AOS cards with ksubthres = 0.01 hang at Vgs = 10 V, run at 9 V). The converter raises a VDMOS `ksubthres` below 0.04 to 0.04 (rule `VDMOS ksubthres raised (ngspice exp() overflow)`, `convert::VDMOS_KSUBTHRES_MIN`): the exp() argument then stays below 709 up to Vgs − Vto = 28 V, the current above threshold is unchanged and the knee at threshold is rounded over about 0.1 V. 27 of AOS's 79 VDMOS cards in LTspice's standard.mos (88 catalog entries with their mirrors) give 0.01, 0.001, 0.0001 or 0; 20 of them failed in ngspice at a 10 V gate (AO4614B_N and AOD4185 at any Vgs above Vto + 0.07 V) and all 27 run converted, with Rds(on) at their datasheet labels. The live engine gets the same value (`map.rs`), and the benches drive a card up to Vto + 690·ksubthres of the value the converter writes.

## Live-view parameters (`ui/public/catalog/model-params/<kind>[-n].json`)

Sharded like `model-status` once a kind passes 7.5 MB (`npn-1.json`, `npn-2.json`, ...; each shard has `part` / `parts`). `{ kind, generated, classes, part, parts, models: { <catalog id>: { type, variant?, params, class, note?, dev?, pinmap?, fit_err? } } }`. The values are numeric parameters only, never model text.

| `class` | Meaning |
|---|---|
| `exact` | Direct map onto an exact-class device. Every parameter that changes the result is implemented with ngspice's equations. Diode, BJT, MOS level 1-3 and VDMOS cards pass through whole under their canonical ngspice names (aliases folded, last assignment wins; TNOM in °C, no pre-scaling: the engine does the ngspice temperature update itself). PSpice model-card L/W become the instance `l`/`w`; MOS `m`, RG/RB/RDS/N are never passed (not level 1-3 parameters). Keys ngspice does not know are listed in `note` and ignored, as ngspice ignores them. `dev` is the measured engine deviation on the benches: `pass` means within the verification tolerances (V: 1 µV or 1e-6 relative, I: 1 nA or 1e-6 relative), compared with ngspice at reltol 1e-6, or 1e-10 when the first comparison is off by tolerance-sized amounts. |
| `approx` | Mapped (the note lists what the live device lacks: diode LEVEL 3 geometry, RSW, VP, RTH0, PSpice IBVL/NBVL; BJT PTF, Kull quasi-saturation RCO/VO/GAMMA/QCO, RTH0; VDMOS self-heating RTHJC/CTHJ, body-diode VP; JFET RD/RS/ISR/caps; a fitted `.model` card keeps that list after `Direct map:`) or fitted (subcircuits: `pinmap[k]` = subckt pin for our pin k, `fit_err` = relative error per measurement of our engine against ngspice on the same benches). |
| `accurate-only` | Not representable live (MOS LEVEL > 3 / BSIM, BJT LEVEL ≠ 1, LTspice ideal diode, expression-valued parameters); Simulate runs it in ngspice. |

Fits use `bs-parts quick_model` (the same code as the Quick tab): op-amp (gbw, slew, avol, vos, rail headroom, iq, rout), comparator (tpd), diode (vf at 10/100 mA, vbr), MOSFET (vth at 250 µA, Rds(on) at Vgs = 10 V), BJT (hFE, Vbe at 1 mA, Early voltage), JFET (Idss, Vgs(off)). Regulators and references set `reg` / `vref` params directly.

The UI applies these records (`ui/src/panels/library/fits.ts`): placing a catalog model from the library or the command palette, and Assign model, merge `params` (and `pinmap`; the record's `type` / `variant` when placing) into the part next to `model`, `lib`, `libSource` and `modelId`, so the live view runs the vendor model's behaviour rather than the generic defaults. Values from a `.bspart` win over the record; `accurate-only` records add nothing. The fit file of a kind loads lazily (prefetched when the library lists that kind; placement waits for it otherwise). The agent's `add_part` with `p.modelId` gets the same values (given values win), and the KiCad / EasyEDA import gives typed parts that name a project model (`p.model` + `p.lib`) the record of the best-ranked catalog model of that name for the live view (an `I_MODEL_FIT` note in the import report; Simulate keeps using the project's file).

## Key figures (`ui/public/catalog/model-figures/<kind>.json`, `ui/src/panels/library/key-figures.json`)

The Inspector, the model dialog, the library card and `bspice models info` / the `model_info` tool show the figures that matter for a model's kind (op-amp GBW and slew rate, MOSFET Rds(on), regulator dropout...), each marked `bench`, `measured`, `fit`, `card` or `datasheet`. Parts of it:

| File | What |
|---|---|
| `ui/src/panels/library/key-figures.json` | the table: per kind, the rows (label, unit, scale, bench key `m`, model parameter `p`, calculation `calc`, datasheet key `ds`, test condition) and what the bench does not measure. Read by `keyfigures.ts` (UI) and `crates/bs-models/src/info.rs` (CLI, MCP). `ui/tests/keyfigures.test.mjs` writes golden lines from the TypeScript reader, `info::tests` checks the Rust reader writes the same ones |
| `ui/public/catalog/model-figures/<kind>.json` | `{kind, total, models: {id: {bench results}}}`, written by `python tools/model-index/figures.py` from `model-status` (the `m` of each record, 6 digits, `_sim` when the simulator was PSpice). 0.02 to 1.5 MB per kind, where the status shards are up to 70 MB. Generated with the catalog and not committed. Without it the section shows what it can (datasheet rows) and says there is no stored result |
| `ui/src/panels/library/datasheet-figures.json`, `tools/model-index/datasheet-figures.json` | the maker's figures for about 350 well-known parts, built by `python tools/model-index/datasheet_figures.py` from the audit tables (op-amp GBW and slew, MOSFET Vth and Rds(on), JFET Idss and Vgs(off), comparator output type) and a hand table. `read`: `fetched` (read from the maker PDF), `audit` (re-read in the model audit), `remembered` (typical value from memory of the datasheet, not re-read) |

What the stored figures mean (they are the bench results of `bspice models validate`):

| Kind | Figures and how they are measured |
|---|---|
| op-amp | supply +-5 V (or the first supply that works), 10 kOhm load. GBW and phase margin at the open-loop gain crossing 0 dB, slew from a unity-gain step (20 % to 80 %), Vos in the follower at mid-supply, Iq at mid-supply minus the load current, swing to each rail from a DC sweep (`vout_max` / `vout_min` relative to mid-supply), Zout open loop at 100 Hz. `input_bias` is the input level the follower was held at when it does not work at mid-supply, not a current |
| comparator | 5 V, reference at 2.5 V, 10 kOhm pull-up. Threshold from a DC sweep, delay from a 100 mV step |
| regulator | input swept, 500 Ohm load: `vout` (median of the top tenth of the sweep), `vdo` (input minus output where the output is 98 % of nominal, at Vout/500), `iq` (input current minus Vout/500 at Vout + 3 V), `line_reg` (V/V at the top of the sweep), `rout` (0 to 100 mA). Adjustable parts use a 240 Ohm / 720 Ohm divider: its 5 mA is in `iq`, so the section leaves `iq` out for them |
| reference | shunt: 2.2 kOhm from a swept supply, `rout` over the top third; series: 10 kOhm load, `line_reg`, `vin_min` |
| MOSFET | `vth_250u` (Id = 250 uA, VDMOS cards and subcircuits) or `vth_10u`, `rds_on` at Vgs = 10 V, Vds = 0.1 V (the drive of the rated-voltage cells differs) |
| BJT | hFE at Ic = 1 mA, 10 mA, 1 A (Vce = 2 V), Vbe at 1 mA, `vaf_est` from Ic at Vce = 5 V and 10 V with Ib = 100 uA, `vce_sat_1a` for power transistors |
| diode, Zener, Schottky, LED | Vf at 1 mA, 10 mA, 100 mA, 1 A, `ir_5v`, `vbr_1m` (reverse voltage at 1 mA). A Zener below 5.5 V has no leakage row: the current at 5 V is its breakdown current |
| JFET | `idss` at Vgs = 0, Vds = 10 V; `vgs_off` where Id is 1 % of Idss |
| timer, logic | astable frequency and duty; delay, output levels, truth table |

Share of the catalog with stored figures (2026-11-08): op-amp 98.1 % (6 238 of 6 357), comparator 97.3 %, reference 97.4 %, N-MOSFET 99.3 %, P-MOSFET 98.8 %, NPN 99.8 %, PNP 99.7 %, JFET 99.2 %, Zener 94.1 %, LED 95.6 %, Schottky 88.6 %, diode 80.9 %, logic 36.5 %, regulator 30.2 %, timer 13.2 %. The `other` kind (about 97 000 passives and unclassified models) has none. The regulators, timers and gates without a result are mostly switching regulators, controllers and gate-level blocks: the bench has nothing to read on them, so measuring them on demand finds nothing either.

`bspice models info <id|part number> [--kind K] [--lines]` prints the figures from the catalog. `bspice models measure <id> [--timeout 60] [--cache DIR]` runs the bench on one model in a worker process (the same code as `validate`; about 0.1 s for a MOSFET, 1.5 s for an op-amp) and keeps the result in `--cache`. The desktop app's `model_measure` command is that, with the cache in the app's data folder.

## Live-view equivalents of vendor subcircuits (`ui/public/catalog/model-equiv/<kind>[-n].json`)

A vendor `.subckt` with no model-params fit used to be a generic IC box whose pins the live view left open. The engine's `subckt` part can run **one engine part in its place**: `p.equiv = {type, variant?, p, pins?}` (`pins[k]` = the subcircuit pin that feeds pin k of the engine part; `crates/bs-engine/src/devices/subckt.rs`, `equiv_part`). `bspice models equiv` fits that part for every **two-terminal** subcircuit that runs in ngspice and has no fit (about 74 000 entries: Murata / TDK / Wurth / Kemet / Vishay / Coilcraft capacitors, inductors, ferrite beads, varistors, plus diode macros), `crates/bs-models/src/equiv.rs`:

| Family | Measurement | Engine part | Error |
|---|---|---|---|
| capacitor | 1 A AC sweep, 10 Hz to 3 GHz, 10 points per decade: Z(f) | `cap` `c`, `esr`, `esl` (series R-L-C) | RMS of \|ln(Zmodel / Zvendor)\| (complex log ratio: magnitude and phase together) over 100 Hz to twice the self-resonance |
| inductor, ferrite bead | the same | `ind` `l`, `dcr`, `cp`, `rp`: Z = (DCR + sL) \|\| 1/(s Cp) \|\| Rp (a bead is this with a lossy Rp) | the same, 100 Hz to twice the first reactance zero |
| resistor-like (links, thermistors at 25 °C) | the same | `res` `r` | the same, 100 Hz to 1 MHz |
| varistor, bidirectional TVS | the same I-V sweep when both branches pass 1 mA at alike voltages (at least 1.5 V), plus the zero-bias capacitance | `mov` `v1ma`, `alpha` (2 to 100), `c` | worst relative voltage error at 0.1 / 0.3 / 1 / 3 / 10 / 30 / 50 mA (a steep part is judged by where it clamps) |
| diode-like (diode macros, Zener, TVS, Schottky, LED) | DC sweep of both branches, 0 to 6 V / 60 V / 600 V / 1500 V in segments until 50 mA flows, plus the zero-bias capacitance at 1 MHz | `diode` `is`, `n`, `rs`, `bv`, `cj0`, anode on the pin that conducts (`pins: [1, 0]` when it is the second) | worst relative current error between 1 mA and 100 mA |

A DC probe at +-1 V sorts the part first (through 1 mOhm when an ideal inductor or link makes the plain probe singular): current proportional to voltage goes to the AC fit; below 1 uA a look to +-1500 V follows (a model that hangs there, the Siemens SIOV varistors, has no equivalent), and a part that only leaks in proportion to the voltage is a capacitor; anything else goes to the I-V fit, except a part whose low-frequency capacitance is 20 nF or more, which stays a capacitor (polarised tantalum / niobium-oxide models conduct one way at 1 V; their leakage is not modelled). Each AC family is fitted by Levenberg-Marquardt on the complex log ratio from several starting points built from the data (C from the capacitive low end, ESL from the self-resonance, L and DCR from the inductive low end, Cp from the impedance peak), then simplified (ESR / ESL, Rp / Cp / DCR that change the error by less than 3 % are dropped) and refitted without them. The simplest part that is nearly as good wins (`res` over `cap` / `ind` within 0.02; a capacitive low end prefers `cap`, an inductive one `ind`). A fit is **kept** at RMS error up to 0.30 and worst point up to 1.5 (impedance), 0.40 current error (diode) or 0.15 voltage error (`mov`); beyond that, and for sources, tubes, models that do not converge or hang in ngspice and anything that does not run there, the entry has no equivalent and stays a box with open pins. The raw vendor text runs first (`ngbehavior=ltpsa`), the converted deck when that fails.

Result of the first full run (2026-11-01, 73 845 two-terminal subcircuits that run and had no fit): 70 749 equivalents (95.8 %): 46 656 `cap`, 19 579 `ind`, 2 461 `res`, 1 333 `mov`, 720 `diode`; median error 0.8 % (`cap`), 0 % (`ind`: most vendor inductor models are exactly the fitted network), 1.5 % (`res`), 2.4 % (`mov`), 0.3 % (`diode`). Details and what is left: `project notes`.

Record: `{equiv: {type, p, pins?}, err, max, band, how}`; `how` is the sentence the live view shows ("capacitor 100 nF, ESR 30 mOhm, ESL 500 pH, impedance fit within 3 % (100 Hz to 6 MHz)"). Files are sharded like model-params, `index.json` lists the kinds, `_rejected.json` (id, reason class and sentence, best error) and `_stats.json` (counts and error percentiles per family, rejection classes, mean time) stay next to them. The run is resumable (`--out` keeps the results; `--force` redoes them).

`cap` gained `esl`, `ind` gained `cp` and `rp` for this (`devices/passive.rs`; the ngspice export writes the extra elements). The UI (`panels/library/equivs.ts`) attaches the record as `p.equiv` (`approx: true`, `err`, `how` added) when a model is placed or assigned (`ModelDialog.tsx` `placementOf`) and, for a circuit opened or a part an agent adds with a `modelId` and no `equiv`, in the background without an undo step (`watchEquivs.ts`). The engine reports it as `W_LIVE_GENERIC` ("... runs in the live view as an approximation: <how>. Simulate runs the vendor model."). **Simulate ignores `equiv`**: the accurate path keys on `p.model` / `p.lib` / `p.modelId` and instantiates the vendor subcircuit.

### Multi-pin parts (`bspice models equiv --family multi`, `crates/bs-models/src/equiv_multi.rs`)

The same record format covers subcircuits of three or more pins that the engine's pin-name families (`auto_equiv`: gate drivers, optocouplers, thyristors, fixed regulators) do not already map. Six families, tried in this order, each falling back to the N-port:

| Family | Recognised by | Measurement | Engine part | Error |
|---|---|---|---|---|
| power MOSFET | pins drain / gate / source (+ Kelvin source, sense, bulk, thermal pins Tj / Tcase held at 25) | Id(Vgs) at Vds 0.1 V, Id(Vds) at three gate voltages, Ciss / Crss / Coss at 0.4 BV (5 to 100 V) at 1 MHz, the body diode from the reverse I-V, the breakdown | `nmos` / `pmos` variant `power`: `vto`, `kp`, `lambda`, `rd`, `cgs`, `cgd`, `cbd` and the bulk junction `is` as the body diode (`bodyDiode` 0) | RMS of (Imodel - Ivendor) / (Ivendor + 3 % of the curve maximum) over the three curves, kept at 35 % or less, and on-resistance within 35 % |
| logic gate | a 54/74 function code in the part name (00 NAND, 02 NOR, 04 / 14 inverter, 07 buffer, 08 AND, 32 OR, 86 XOR) or a generic name (AND2 ...), and A / B / Y pins plus supply | the vendor truth table at the family's supply (5 V, 3.3 V for LV), the delay of the A edge at 1 pF | `not`, `and` (a buffer is an `and` with both inputs on one pin), `or`, `nand`, `nor`, `xor` with `vdd`, `tpd` | all rows of the truth table must agree, else the part falls to the N-port |
| gate with 3 to 8 inputs | pins A B C (D ...) / IN1 IN2 IN3 / 1A 1B 1C / I0 I1 I2 + one output Y / OUT / Q / F + supply and ground | the measured truth table (every combination up to 5 inputs, a structured subset above) must be exactly AND, NAND, OR or NOR at the family's supply (the part name gives the family: HC, HCT, AC / AHC, LV, LS / TTL, CD4000); delay of input 1 at 1 pF | engine `gate` `and3` / `and4` / `and8` ... `nor8` (5 to 7 inputs use the 8-input block with copies of input 1), `_p` variant (supply from the VCC / GND pins) when the part has both, else the internal `vcc`; `family`, `tpd` | an AND-OR-INVERT or any other table falls to the N-port |
| D flip-flop | pins D, CLK (CP, CK, C), Q and QN (QBAR), optional set / reset / clear / enable pins, supply | transient: 8 rising edges with the data inverted 30 ns after each edge; both half periods must show the captured bit and QN the complement; the set / reset pins are held at the level (guessed from the name, else tried) that makes it work; clock-to-Q delay | `dff` (`vdd`, `tpd`), pins D CLK Q QN | the live block has no asynchronous inputs: the record says which pins do nothing. A latch, falling-edge, JK or Q-only part falls to the N-port |
| 4-bit binary counter | pins CLK + QA..QD / Q0..Q3, optional clear / load / enable / parallel data / carry out | transient: 20 clock periods, after every rising edge the count must be the previous plus one (mod 16) and stay put at the falling edge; clear pulsed at the start when there is one; controls held idle (guessed from the name, else tried) | `counter4` (`vdd`, `tpd`), pins CLK Q0..Q3 | clear / load / enable / carry pins do nothing in the live block (named in the record). Decade, up / down, falling-edge counters fall to the N-port |
| JK flip-flop, D latch, multi-unit register (`seq`) | JK: pins J, K (JBAR / KBAR), CLK / CP / C, Q and QN (QBAR); latch: D + C / G / E / EN / LE / LAT; register: D1..Dn or 1D..nD (D0..), Q1..Qn, optional QBAR per bit; set / reset (PRE, CLR, MR, SD, RD ... with BAR / N), output enable (OC, OE), clock enable (CE, G); a package of several units shares the clock and the controls | transient: 16 periods of pseudo-random data on every unit (JK: all four J K combinations with the output low and high); the edge (rising / falling) or the latch phase is found by judging both; each set and reset pin is then pulsed alone with the clock idle and must force the outputs (and a flip-flop keeps them after the release); the control pins are tried at the levels the names suggest, then the other combinations | `gate` variants `ff_jk`, `ff_d`, `latch_d` with `_s _r _oe _nq _p` (see DEVICES_EXT.md); one unit = a `gate` record, several = `{type: "multi", units: [{type: "gate", variant, p, pins}, ...]}`, each unit with its own pin map | a set / reset pin that does not force the outputs in the bench is left out (the record says so); the output-enable pin releases the live outputs (the vendor model's released state is not measured); clock-enable pins do nothing in the live block; a single JK flip-flop with several J / K inputs (J1 J2 J3, JBAR) maps to `ff_jk2` / `ff_jk3` with `jmask` / `kmask`; the 8-bit packages with supply pins are N-ports |
| Counter, shift register (`reg.rs`) | counters: CLK (CPU / CPD, UP / DOWN for two clocks), 2 to 16 outputs QA.. / Q0.. / Q1.., optional U/D, enables (ENP, ENT, CE ...), clear, load + data, carry pins (left open); shift registers: SER (A / B, DSA / DSB, DS ...), DSL, S0 / S1, clear, load + data, stage outputs or QH + complement | transient: 70 slots of 2 us with pseudo-random controls and data, outputs sampled before and after the clock pulse of each slot; the same events are replayed on the engine's own step function for every reading (edge, modulus 2^N or 10, synchronous or asynchronous clear / load, polarity of each control) and one reading must reproduce every sample; the controls' idle levels are tried as the names suggest, then flipped | `gate` variants `cnt<N>[_dn][_ud][_en][_en2][_clr][_ld][_p]` and `sr<N>[_ser2][_sl][_m2][_en][_clr][_ld][_last][_p]` (see DEVICES_EXT.md) | carry / borrow / terminal-count pins stay open; two-unit packages (393, 4520, 4518), outputs with gaps (4020), decoded outputs (4017), 595 / 299 shift registers with output latches or bidirectional pins, and counters whose model does not run in ngspice stay N-ports |
| generic N-port | everything else | `.op` at 5 V (3.3 V) with inputs at half supply: supply current; a `.dc` of +-0.1 V on each signal pin: input conductance | `equiv.type` `nport`: conductances `g<a>_<b>` between pins (supply to ground, input to ground) on the box's own pins | none: it loads the pins and does not compute the part's function |

The N-port keeps pins from being left open and the supply rail from being unloaded; an output pin (a source in the model, more than 100 uS) is left open on purpose, since a resistor on it would load the circuit. All three report `W_LIVE_GENERIC` ("runs in the live view as an approximation ... Simulate runs the vendor model"). The logic blocks have no supply pin: their output swings between 0 and the record's `vdd`.

## Accurate Simulate

`bs_models::accurate::prepare_accurate(&Circuit, base_dir) -> (netlist, warnings)`. It exports the circuit with `bs_engine::export::to_spice`. Every part with `p.model` + `p.lib` (path, absolute or relative to `base_dir`), or with `p.modelId` (catalog id), is replaced:

- the definition: `p.modelLine` (the catalog line, set when placing from the library) picks it in files that define the name more than once (2,873 catalog entries), else the first definition of `p.model`;
- **subcircuit:** `X<id>` on the part's nets in subcircuit pin order (`p.pinmap`, as in model-params; default identity; unmapped subckt pins get 1 GΩ to ground plus a warning);
- **`.model` card:** the part's own element (`D`, `Q`, `M`, `J`) on the vendor card.

The vendor definitions are inlined as extracted closures rather than `.include`d whole files, so a broken neighbour cannot break the run. Missing, encrypted or unresolvable models are E_MODEL errors naming the part, model and file. `simulate_accurate(json, analysis, params, base_dir)` adds the analysis card and runs ngspice (`ngbehavior=ltpsa`).

When the raw vendor text fails in ngspice, `simulate_accurate` runs the deck again with the converter's ngspice-native text of every vendor definition (`converted` status: about 36 k catalog entries, e.g. LTspice `Rser=` on inductors inside subcircuits, PSpice `TABLE`) and adds a warning saying so; before, every `converted` model failed in Simulate. Unmapped subcircuit pins named `Tcase` / `Tc` / `Tamb` (Infineon power-MOSFET thermal nodes, volts = °C) are held at 25 V like the validation benches instead of floating on 1 GΩ (those models diverged to 1e10 V).

Tauri: `simulate_accurate({ json, analysis, params?, baseDir? })` and `needs_accurate({ json })` (`src-tauri/src/models.rs`). The UI's Simulate should call `needs_accurate` first and use `simulate_accurate` when it returns true. The response is `{ engine: "ngspice", analysis, netlist, waves (NgWaves), diags }`.

## Cadence-encrypted models through PSpice (`pspice.rs`, `pspice_proc.rs`, `pspice_validate.rs`)

44,894 catalog entries are encrypted; 9,020 of their files are Cadence PSpice (`$CDNENCSTART`), most of them TI. BetterSPICE never decrypts them and never reads an encrypted block (the parser keeps one marker card per block). Instead, on the desktop, it hands them to the owner's own **PSpice** installation, which decrypts its models internally as it is meant to.

**Finding PSpice.** `BSPICE_PSPICE` (pspice.exe or its install folder; `0` / `off` disables), then the registry's App Paths entry for pspice.exe, then `C:\Cadence\PSpiceTI\tools\bin\pspice.exe` (PSpice for TI) and `C:\Cadence\*\tools\bin\pspice.exe`.

**One engine per run.** When any part of a circuit has a Cadence-encrypted model (`pspice::needs_pspice`: the part's definition or anything it instantiates holds a `$CDNENC` block), Simulate (F5) and every analysis built on it (op, tran, ac, dc, and the UI's parameter step and FFT, which run the native transient) run the **whole** circuit in PSpice. Otherwise nothing changes (native engine, or ngspice for vendor models). One circuit is never split across two simulators. `accurate::simulate_accurate` makes the switch, so the desktop `simulate` command, MCP `simulate` and the AI bridge all follow; the result is the ngspice path's shape (`{engine: "pspice", analysis, netlist, waves, diags}`, waves as NgWaves with the same names: `V(NET)`, `I(R1)`), so plotting, probes, cross-probe, measurements and CSV export are unchanged. The UI treats `engine: "pspice"` like `"ngspice"` (accurate-mode run) and the progress bar says "Simulating in PSpice (encrypted vendor models)".

**PSpice deck** (`pspice::pspice_netlist`): our parts through the exact-class exporter (the cards are PSpice syntax; the built-in VDMOS has no PSpice equivalent and is an error naming the part), each vendor model through `.LIB "<original file>"` (plus the files of dependencies the resolver found) and an instance in the model's pin order (`p.pinmap`, unmapped pins on 1 GΩ, thermal pins at 25 V, as in the ngspice path). Analyses: `.TRAN step stop 0 step [SKIPBP]` (SKIPBP for "start from initial conditions"; the integration method is not passed, with a warning), `.AC DEC`, `.DC LIN`, and the operating point as a one-step `.DC` of a dummy source (PSpice prints `.OP` results with 4 digits; the CSDF file has 8). Output: `.OPTIONS NUMDGT=8 NOBIAS ADVCONV`, `.PROBE/CSDF` of the saved signals, node voltages written `V([node])` (a bare `V(out)` means "the voltage across device out" to PSpice).

**Batch mode** (found by experiment with PSpice 23.1, PSpice for TI; the manual only documents `pspice.exe /r <file.cir>`): `pspice.exe -r file.cir` simulates and writes `file.out` (listing, `ERROR(...)` / `WARNING(...)`) and `file.csd`. It never exits by itself (the GUI stays up), so a run is over when the listing shows "Total job time" of the last circuit; the process is then stopped. A file may hold many circuits, each with its own title line and `.END` (no blank line between: a blank line becomes the next title); PSpice runs them in turn, a netlist error in one does not stop the others, and each gets its own CSDF section (`TITLE=`). An analysis error (`ERROR -- Convergence problem ...`) makes batch PSpice wait for the user in its "PSpice Runtime Settings" dialog (pausing the simulation; there is no option to turn it off, and Cancel there cancels the whole job): BetterSPICE then stops the process and starts the remaining circuits in a new one. PSpice registers every run with its simulation manager (`simmgr`); after a stopped run the manager still lists it, so the helpers are restarted, and in a validation series the manager's "A simulation is currently running" prompt about that series' own run is answered with "Stop the simulation and run the new one" (never "use as default"). Simulate never answers it: when the user's own PSpice simulation runs, Simulate reports "PSpice is busy". Errors and warnings map to Diags naming our parts (`XU1`, `R1`, `XU1.X2...` -> `U1`).

**Invisible, contained processes** (`pspice_proc.rs`): pspice.exe is started on a private desktop (`CreateDesktopW` + `STARTUPINFO.lpDesktop`, `SW_HIDE`, `CREATE_NO_WINDOW`), so its windows and any dialog never appear on the user's screen (test: no visible top-level window of the process, `EnumWindows` + `IsWindowVisible`; its windows exist on the private desktop). It runs in a job object with `KILL_ON_JOB_CLOSE` and below-normal priority. PSpice solves through COM helper servers (`simmgr -Embedding`, `SimSrvr -Embedding`) that Windows' DCOM launcher starts outside the job: they are set to below-normal priority while the run lasts and, once no pspice.exe of that install runs any more, the ones of that install folder started since BetterSPICE's first run are stopped by PID. Nothing is killed by name. Cancel (`simulate_cancel`) kills the process; `simulate_progress` reports `engine: "pspice"` and a percentage from the last time / frequency point in the `.csd` against the analysis end.

**PSpice for TI limits.** With imported (non-PSpice-library) models, PSpice for TI saves at most 4 traces per run (ORPSIM-16583: "a minimum of 1 and a maximum of 4 traces"). BetterSPICE respects that limit and does not work around it: the probed signals are kept first, and a warning (`W_PSPICE_TRACES`) names what was kept; probe the signals you want to see. The full Cadence PSpice has no such limit (`BSPICE_PSPICE`; `BSPICE_PSPICE_TRACES` overrides the detected limit).

**Mixed circuits.** A circuit that needs PSpice (encrypted parts) and also a model only ngspice runs (a plain LTspice-syntax vendor model that the converter rewrites) is an error naming both groups of parts, with the way out: an unencrypted or replacement model for the encrypted part (then ngspice runs everything), or a PSpice model of the other part (PSpice runs PSpice syntax and digital U-devices natively, so raw vendor digital goes to PSpice as it is). Models encrypted for other simulators (LTspice, HSPICE `.protect`) are errors as before.

**Live view.** Neither the live engine nor ngspice can run an encrypted subcircuit. `bspice models validate` characterises each one as a black box in PSpice with the device-class benches above (op-amp swing / Vos / Iq / open loop / GBW / Zout / slew; comparator threshold, levels, delay; regulator Vout, dropout, line, load, Iq; reference Vref; MOSFET / BJT / diode curves; every pin to ground for other subcircuits) and passes the measurements to the same fitter (`ic::fit_*`), so the live view runs the fitted behavioural model, marked approximate. The model-params record has `sim: "pspice"` and the note "Live view: fitted from PSpice ...; Simulate runs the vendor model in PSpice"; the model dialog shows "Live view: fitted from PSpice (approximate); Simulate runs the vendor model in PSpice". This is characterisation from simulated terminal behaviour, not decryption.

**Validation** (`pspice_validate.rs`): entries whose stored status is `encrypted` (`--retry-encrypted`, or `--pspice-only` to skip the ngspice pool), and every entry the ngspice pool reports encrypted, run through PSpice when it is installed: many circuits per PSpice process (the benches of up to `--pspice-chunk` 40 entries in one file), `BSPICE_PSPICE_TIMEOUT` seconds per circuit (default 60; one entry's benches are skipped once one of them times out). PSpice runs **one simulation per Windows session**: a second pspice.exe hands its file to the one already running and exits (BetterSPICE reports "PSpice is busy" instead of an empty result), so `--pspice-jobs` stays at 1 and validation must not run while the user simulates in PSpice. Each circuit costs about 0.05 s; a convergence failure pauses batch PSpice in its Runtime Settings dialog (no option turns that off), which costs a restart of about 10 s for the rest of the batch. `--pspice-quick` runs only the operating-point bench (runs or not, no fit) for a fast first pass; `--pspice-upgrade` later reruns those entries with the class benches and fits. A class bench that fails (too slow, convergence, a topology the model rejects) falls back to the operating-point bench, with the class error kept in the reason. Entries of one file can be tried together in one operating-point circuit with `BSPICE_PSPICE_COMBINE=1` (worth it only when few fail). Results: `s: "works"` with `engine: "pspice"` and `sim: "pspice"` (Simulate runs them in PSpice), `broken` with PSpice's own error, or still `encrypted` with the reason when PSpice is not installed or the encryption is not Cadence's. `bake.py` turns works + `sim: pspice` into `st: "p"`; the library lists such an entry as usable ("Cadence-encrypted, verified in PSpice") instead of encrypted, and no replacement is substituted for it.

```
bspice models validate --kind opamp,regulator --pspice-only --retry-encrypted --pspice-jobs 2
```

**Numbers (2026-10-24, agent PSP, PSpice for TI 23.1, measured on its worktree, `--pspice-quick`).** Of the 44,894 encrypted catalog entries (`library/encrypted/index.csv`), 5,181 went through PSpice in about 2.5 hours of one PSpice process: **4,388 now work** (`s: works`, `engine: "pspice"`), 785 fail in PSpice, 39,713 (almost all `other`) were not reached yet and stay `encrypted`. By kind: regulator 1,710 works / 399 fail of 2,110; comparator 656 / 4 of 660; nmos 352 / 3; pmos 60 / 1; reference 63 / 3; opamp 116 / 100 of 216; logic 4 / 25; zener 8 / 4; timer 8 / 2; other 1,411 / 244 of 41,375. PSpice's own reasons for the failures: circuits that did not finish in 15 s (and the other entries of their file, skipped), convergence stops, "Less than 2 connections" (fixed afterwards by a 1 TΩ second element per bench node; those entries need a rerun), undefined vendor parameters (`STEADY_STATE` of TI WEBENCH models), and 314 runs lost to two harness problems found on the way (parallel PSpice processes hand their files over; a `.csd` lost to a forced stop), which are fixed and rerun with `--retry-encrypted`. The class benches with live-view fits ran on 12 op-amp entries (3 fits); the rest got the operating-point bench only, so `--pspice-upgrade` is the next step for fits. Throughput: 1-12 entries/s depending on how many models of a batch stop PSpice; the rest of `other` needs about 6-8 more hours (`bspice models validate --kind other --pspice-only --retry-encrypted --pspice-quick`, resumable).

**Licence.** PSpice for TI is TI's free distribution of Cadence PSpice, used under the licence the owner accepted when installing it (TI account; terms on ti.com, not shipped in the install folder). This integration is for local use on the owner's computer only: BetterSPICE does not ship, copy or redistribute PSpice, its libraries or any encrypted model, does not decrypt anything and never reads an encrypted block. It starts the owner's installed pspice.exe with a netlist that points at the vendor's original model file and reads back the simulated waveforms (and, for the live view, numbers measured from them). The limits PSpice for TI enforces (the 4-trace limit above) are respected, not worked around. A copy of BetterSPICE without PSpice keeps those entries encrypted, with that reason.

## Catalog sources and coverage

`python -I tools/model-index/index.py` rebuilds `ui/public/catalog/{categories.json, models-<kind>[-n].json}` in about three minutes (scanning uses a process pool, `--jobs N`). Sources: the KiCad-Spice-Library clone, the local LTspice `lib`, and **every folder under `library/raw`** (new folders are picked up automatically; `library/raw` is git-ignored, each folder carries a `SOURCE.md` with URLs and dates). Any file that is not an image, document or archive is read (extension-less and unknown extensions included; UTF-16 with or without BOM, Latin-1, `standard.bjt/.dio/.mos/.jft`, PSpice `.lib`/`.mod`/`.sub`, Micro-Cap `.lib`/`.mdl`).

- **Deduplication.** Definitions with the same name, type and normalised text (comments, blank lines and spacing ignored) are listed once; the best-ranked copy wins: vendor downloads and the LTspice install first, then KiCad and Micro-Cap, then curated community mirrors (`bordodynov`, `kraus-spice-model-cd`, `ltspice-yahoo-group`, ...), then `gh-*` / `gl-*` clones. The kept entry carries `copies` (how many identical definitions exist). Ids (`sha1(source/file#name@line)`) of kept entries do not change, so `model-status` / `model-params` records stay valid.
- **Encrypted models.** `encrypted: true` when the definition itself contains `$CDNENCSTART`, `.protect` (also a top-level `.protect` region around whole definitions) or a hex payload, when it instantiates an encrypted subcircuit of the same file, or when the file is an LTspice "Encrypted File". Plain models that share a file with encrypted ones are not flagged.
- **Fragments.** Building-block subcircuits of a macromodel that only work inside their parent (TI `AOL_1_TMCS1133x4A`, `TPS74701_S1`, `LOGIC_INPUT_HC_1i_NAND_PP_ST_SN74HCS04`, Infineon `S4_34_m_var`, Wolfspeed `CAK_E6D40065G`, Vishay optocoupler `VO2223B_tr`) are not parts a user places. `index.py` (`is_fragment`) leaves them out of the shards and lists them in `fragments.json` (`id, mpn, kind, source, file, line, pins, parents`); the resolver still finds them by name in their files. A subcircuit is a fragment when another subcircuit of the same file instantiates it, unless every such parent is a test bench / demo, or it is a device kind with a plain part number (`OP15B` wrapped by a pin-out variant stays); without a parent, TI shared blocks (`*_BASIC_GEN`) and OrCAD Capture hierarchical blocks of ICs (`<block>_S12`, `_U4_S16`, `_F3`, `_H1`, `_HT1`: one or two digits, so onsemi `FDB9406_F085` stays; in encrypted libraries the parent's `X` cards are hidden, so the name is the only sign) are fragments. An identical copy that stands alone in another file keeps the entry.
- **Replacements.** `tools/model-index/replace.py` maps every broken or encrypted entry (or one with a check issue) to a working entry of the same part, written to `tools/model-index/replacements.json` and baked into the shards as `replacedBy: {id, mpn, kind, origin, reason}`. Same part: the normalised part number (case, spaces, `-_.` ignored; a vendor tag after `/`, the Diodes Inc `DI_` prefix and TI's `_TRANS` dropped), the same device class (diode kinds stand in for each other), compatible pins (a subcircuit for a subcircuit with the same pin count and, when both name them, the same names; a 2-pin diode or 3-pin transistor subcircuit may be replaced by a `.model` card of its class), and only part-number-like names (no macromodel internals such as `OPAMP3A`, `LDCR`, `SCHEMATIC1_S66`). The replacement must validate (works / converted, not encrypted, no issue); works before converted, the same maker, vendor downloads before LTspice / KiCad / Micro-Cap before community mirrors before GitHub copies. The library row shows "replaced by X from <source>", and placing or assigning the entry (`placementTarget` in `ModelDialog.tsx`) uses X, with a toast that says so.
- **Kinds** must fit the pin count (`KIND_PINS` in `index.py`: op-amp 5-12 pins, comparator 4-10, diode 2-4, ...); anything else is `other` and placed with its own pins.
- **Roots** in `categories.json` are portable: `library/raw`, `sources/models/...` (relative to a model base) and `${LOCALAPPDATA}/LTspice/lib`. `catalog::resolve_root` looks under `BSPICE_MODELS` (`;`-separated), the repository, `%APPDATA%BetterSPICEmodels` and the working directory, so an installed copy or another machine finds the files once they are there (absolute roots of older catalogs are retried by their tail).
- **Shards** stay below 7.5 MB (`models-nmos-1/2`, `models-other-1..n`); the UI loads them lazily per kind from the `files` map in `categories.json`.
- **Manufacturer** comes from the `mfg=` parameter, the folder (`PATH_VENDORS` in `index.py`), the path or the file header, normalised by `norm_vendor` (one spelling per maker; the library's TI / ADI chips match these names).

### Jelly-bean coverage

`tools/model-index/jellybeans.json` lists the commonly used parts per category (`core`: iconic parts, the first `headline_n[category]` of each category form the `headline` tier; `extended`: full families and second sources). `python -I tools/model-index/coverage.py` matches them against the catalog by name (exact, package/grade/vendor-prefix variant, or same family) and writes `docs/MODEL_COVERAGE.md` (per-category table, history of runs in `tools/model-index/coverage-history.json`, list of parts with no model anywhere). Names were written from memory: a part without a model that is also not a KiCad symbol name is reported as *unverified* instead of as a gap.

Run it after every catalog rebuild; add folders to `library/raw`, re-index, re-validate (`bspice models validate` is resumable and only runs ids without a stored result).

### Numbers after the digital pass (2026-10-24, agent DIG, measured on its worktree with the old 350 k catalog)

U-devices, LTspice digital A-devices, the LTspice digital-library parameter fixes and the digital benches (`digital.rs`, `dbench.rs`). Logic was re-validated whole (`--force`), timer whole, comparator and the 633 U/A-device entries of `other` as broken-only; the last runs include CAT's resolver after the merge. Before -> after:

| | works | converted | encrypted | broken |
|---|---|---|---|---|
| logic (6,006) | 4,100 -> 4,080 | 199 -> 1,527 | 29 -> 138 | 1,678 -> 261 |
| timer (113) | 66 -> 65 | 5 -> 13 | 10 -> 10 | 32 -> 25 |
| comparator (1,983) | 1,076 -> 1,081 | 26 -> 37 | 660 -> 660 | 221 -> 205 |
| other, U/A-device entries (633) | – | 0 -> 407 | – | 633 -> 226 |

Broken logic by cause, before: 789 PSpice U-devices (ngspice's ps mode finds no timing model outside the subcircuit), 400 undefined parameters (LTspice 74HC_v / CD4000_v symbol parameters), 193 eSim dependencies in other folders, 79 scrambled TI bodies, 65 other missing dependencies, 14 A-devices. After: 115 undefined vendor parameters (TI `maxICC` placeholders, Bordodynov `rgout`/`rsw`..., parameters only a parent defines), 83 other (Würth inductors named 74xxxx, vendor syntax), 17 U-devices (ROM, PLD, ISX), 15 missing dependencies, 8 timeouts, 7 convergence, 7 A-devices (KiCad `ah h high` typo, MODULATOR), 5 ngspice crashes, 3 digital-bench failures. Of the 4,100 logic entries that worked before, 3 fail the new benches (SN74HCS72/74 time out in the probe, SN74AUP2G07 crashes ngspice). In `other`, 138 of the remaining 226 are PLD templates without a JEDEC file and RAM/ROM devices. `docs/replacements/digital.json`: 142 broken logic/timer entries with a working copy (60 same part number, 82 same 74xx/4000/555 function from another library), and the 370 without one, with the reason.

### Numbers after the dependency / fragment / replacement pass (2026-10-24, agent CAT, measured on its worktree)

Fragments: 56,684 building blocks left the shards (350,123 -> 293,439 entries; 48,978 `other`, 2,966 `regulator`, 1,498 `opamp`, 1,109 `comparator`, 1,109 `diode`, ...; 24 k of them were encrypted TI blocks). The 3,669 entries that were broken with an undefined dependency: 903 works, 30 converted, 140 encrypted (scrambled TI HSPICE bodies), 99 fragments, 1,110 replaced by a working copy of the same part (1,034 Diodes Inc zeners whose mirrored files lost every `.MODEL DR` line), 1,387 still broken (651 now reach ngspice and fail there for converter / bench reasons, 736 use a model that exists nowhere: IHP `sg13_lv_*`, NXP package models `pk14`..., KiCad `DUT` test benches). sky130 cells: 375 of 693 run (PDK parameters resolved, and the PDK's own leaf devices pre-scaled for its `.option scale=1.0u`: MOSFET l/w/pd/ps ×1e-6, ad/as ×1e-12, diode area ×1e-12, pj ×1e-6, semiconductor R/C l/w ×1e-6, so a user circuit is never rescaled); the other 278 fail because the bench's default W/L has no model bin. Vendor downloads go to `library/raw-fix/<agent>/<vendor>/` (index source `rawfix`, fetched by `tools/model-index/fetch_vendor.py` from `vendor-fetch.json`, `SOURCES.txt` per vendor). Catalog after re-validating those classes: works 214,227, converted 37,504, encrypted 20,938 (6,211 with `replacedBy`), broken 20,770 (3,528 with `replacedBy`), check issues 1,870 (`closure_incomplete` 3,669 -> 1,843). `bspice models check`: 100 s with 6 threads.

### Numbers after the QA pass (2026-10-23)

350,123 catalog entries (1,592 XSPICE digital models that were listed as diodes are gone, 7,000+ entries moved to the kind their pins allow). `model-status` / `model-params` hold exactly the catalog's ids (`bspice models reshard`: 113,664 stale records dropped, 145 -> 114 MB and 49 -> 39 MB). Converter fixes this round (zero `Rser`/`Rpar`, HSPICE positional resistor TCs, SIMetrix brace instance parameters, `temper`/`pi` in parameter expressions, `arctan`/`atan2`, node-voltage `.param` macros, `x^-c` guards, device/model name clashes, LTspice implicit standard libraries) moved about 1,900 entries from broken to converted (broken 26,416 -> 24,514 on the rebuilt catalog; 28,020 on the old one); the diode map fix (IKF = 0, M > 0.999) made 1,995 cards run in the live engine (exact-class engine fails 2,143 -> 575). Simulate now runs every `converted` model (fallback to the converted text). Fit sanity: 285 op-amp fits capped or demoted, 138 regulator fits that miss Vout by more than 10 % demoted to Simulate-only.

| kind | total | works | converted | encrypted | broken | exact (engine pass / fail) | approx (fitted) | accurate-only |
|---|---|---|---|---|---|---|---|---|
| comparator | 1983 | 1076 | 26 | 660 | 221 | 0 (0 / 0) | 236 (236) | 0 |
| diode | 24713 | 21624 | 1492 | 0 | 1597 | 9606 (9324 / 223) | 8111 (7580) | 192 |
| jfet | 4976 | 4946 | 0 | 0 | 30 | 47 (45 / 0) | 4891 (1295) | 8 |
| led | 1549 | 1544 | 0 | 0 | 5 | 995 (993 / 1) | 401 (380) | 5 |
| logic | 6006 | 4100 | 199 | 29 | 1678 | 0 (0 / 0) | 0 (0) | 0 |
| nmos | 30696 | 26814 | 787 | 355 | 2740 | 8777 (8481 / 179) | 16707 (16706) | 794 |
| npn | 19894 | 19646 | 61 | 0 | 187 | 14161 (14111 / 15) | 3160 (1868) | 87 |
| opamp | 12596 | 10526 | 275 | 216 | 1579 | 0 (0 / 0) | 8097 (8097) | 0 |
| other | 201064 | 110615 | 34869 | 41367 | 14213 | 0 (0 / 0) | 3 (3) | 0 |
| pmos | 6116 | 5680 | 27 | 61 | 348 | 1941 (1898 / 13) | 2237 (2236) | 708 |
| pnp | 11655 | 11583 | 0 | 0 | 72 | 9150 (9134 / 7) | 1835 (922) | 54 |
| reference | 650 | 516 | 10 | 66 | 58 | 0 (0 / 0) | 352 (352) | 0 |
| regulator | 9060 | 5140 | 221 | 2110 | 1589 | 0 (0 / 0) | 466 (466) | 0 |
| schottky | 5127 | 5112 | 9 | 0 | 6 | 4819 (4787 / 30) | 200 (122) | 37 |
| timer | 113 | 66 | 5 | 10 | 32 | 0 (0 / 0) | 0 (0) | 0 |
| zener | 13925 | 13743 | 11 | 12 | 159 | 7931 (7819 / 107) | 3905 (1883) | 129 |
| **all** | 350123 | 242731 | 37992 | 44886 | 24514 | 57427 (56592 / 575) | 50601 (42146) | 2014 |

`bspice models check`: 346,415 of 350,123 entries clean (3,669 undefined dependencies, 36 malformed headers, 3 unparsable cards). `bspice models smoke --n 200`: 3,014 of 3,071 sampled validated models run in their working circuit through Simulate (29 operating points outside the generic window, 26 convergence failures in the generic benches, 1 timeout, 1 ngspice crash); `--n 400`: 5,978 of 6,071.

### Numbers after the source expansion (2026-10-18)

351,718 catalog entries from 104 source folders (about 972 k identical definitions removed by deduplication; 199,768 entries before). Every entry has a validation result (`bspice models validate --kind all`, ngspice 47, 20 workers, a debug build of `bspice`). Counts per catalog entry (the `model-status` shards still hold records for about 112 k ids that are no longer in the catalog, because they were deduplicated or re-ranked, so `bspice models stats` and `model-status/index.json` count more than the table below):

| kind | total | works | converted | encrypted | broken |
|---|---|---|---|---|---|
| other | 194226 | 104898 | 33061 | 40799 | 15468 |
| nmos | 30364 | 26452 | 679 | 357 | 2876 |
| diode | 26363 | 21654 | 1492 | 0 | 3217 |
| npn | 20240 | 19954 | 72 | 0 | 214 |
| opamp | 18208 | 15367 | 292 | 567 | 1982 |
| zener | 14013 | 13831 | 8 | 12 | 162 |
| pnp | 11655 | 11583 | 0 | 0 | 72 |
| regulator | 10027 | 6022 | 226 | 2143 | 1636 |
| logic | 6006 | 4100 | 199 | 29 | 1678 |
| pmos | 5556 | 5142 | 20 | 61 | 333 |
| schottky | 5128 | 5112 | 9 | 0 | 7 |
| jfet | 5089 | 5059 | 0 | 0 | 30 |
| comparator | 2181 | 1227 | 38 | 684 | 232 |
| led | 1565 | 1560 | 0 | 0 | 5 |
| reference | 678 | 544 | 7 | 66 | 61 |
| timer | 419 | 199 | 5 | 168 | 47 |
| **all** | 351718 | 242704 | 36108 | 44886 | 28020 |

npn and nmos were re-validated on 2026-10-19 (`--force`, release build) after a short run had cut their `model-params` to 20 and 1 records (`load_params` read only `<kind>.json` and ignored the shards, so the rewrite dropped them). Live-view records per catalog entry now: npn 17,408 (14,161 exact, 3,160 approx, 87 accurate-only), nmos 25,755 (8,777 exact, 16,184 approx, 794 accurate-only); every entry with a class has its record. The engine's parameter ranges (ff2f970) at first rejected cards that ngspice accepts: MJE/MJC ≥ 1, FC ≥ 1 and VAR = 0 on the BJT; negative RD/RS/RG and KP = 0 on the VDMOS (IRLZ44N has RD = −0.0041); TOX = 0 on MOS levels 1–3. Those cards counted as engine fails. The ranges now follow ngspice's handling of these values (docs/DEVICES.md, "Full SPICE device models"): the VDMOS drops a resistor ≤ 0, TOX = 0 means TOX was not given, VAF/VAR = 0 means no Early effect, and MJE/MJC/FC are clamped to 0.999/0.999/0.9999. The 564 rejected npn/pnp/nmos/pmos catalog entries were re-run (`--force --models-only`, with a `--progress` file that lists every other id), and 559 now pass in the engine. IRLZ44N (797315cc7c05de5e) passes at 0.96 of the exact tolerance. Exact-class engine fails: npn 214 → 19, pnp 57 → 7, nmos 460 → 188, pmos 53 → 13. Five entries are still rejected because of a second parameter: TF < 0 (BFQ149), XCJC > 1 (HFA3134), and KP = 0 on two FDS6930A cards that are not VDMOS.

Largest sources: `ti-pspice` (TI PSpice/TINA zips, about half encrypted), `microcap-12` (Micro-Cap 12 vendor libraries: ti, analog, linear, nation, maxim, On_Semi, irf, vishay, rohm, nxp, ...), `kicad`, `murata-lib`, `murata`, `ltspice-yahoo-group`, `wurth-pspice`, `kraus-spice-model-cd`. Community additions this round: Bordodynov's LTspice collection (`bordodynov`), the LTspice Yahoo group file archive (`ltspice-yahoo-group`, from archive.org), Gunthard Kraus' Spice Model CD (`kraus-spice-model-cd`), Cordell Audio, Micro-Cap 12, and about 100 GitHub / GitLab repositories (`gh-*`, `gl-*`: LTspice libraries, eSim, Qucs-S, tube and guitar-pedal models, KiCad library forks, Sky130 model cards). Each folder has a `SOURCE.md`.

### Not fetched (needs a login, a form, or was unreachable)

- Christophe Basso's PWM-switch and SMPS models: https://pages.perso.orange.fr/cbasso/Spice.htm (host unreachable during the run; `gh-kanedahiroshi-LTspiceControlLibrary` carries the Control library).
- Vendor sites that gate model downloads behind an account, a licence form or an interactive selector (ST ecad models and symbols, onsemi / Fairchild model search, Cadence PSpice model library): files must be saved by hand into `library/raw/<vendor>/` (folder name = vendor, add a `SOURCE.md`), then `python -I tools/model-index/index.py` picks them up. The parts still without any model are listed in `docs/MODEL_COVERAGE.md` (section "Gaps"), the ones with no vendor model at all (AMS1117, HER10x, TDA20xx, ...) are candidates for behavioural `.bspart` models.

## How to run

```
powershell -ExecutionPolicy Bypass -File scripts/fetch-ngspice.ps1
cargo build --release -p bs-cli
target/release/bspice models validate --kind diode,npn,opamp --jobs 4       # resumable (workers below normal priority); --force, --retry-broken, --limit N, --mpn X
target/release/bspice models validate --kind npn,pnp --force --models-only --progress run.txt   # re-map .model cards only; rerun the same line to resume
target/release/bspice models stats
target/release/bspice models show 1N4148
target/release/bspice models parse <file.lib>
target/release/bspice models convert <file.lib> <name>     # ngspice-native deck, rules, diags
target/release/bspice models convstat --ids ids.txt         # convert listed entries (no ngspice): id, kind, rules, first E_MODEL
target/release/bspice models ngrun deck.cir [ltpsa]         # run one deck (e.g. a BSPICE_MODELS_DEBUG dump) to bisect a failure
BSPICE_MODELS_DEBUG=<dir> bspice models validate ...        # keep every failing bench deck with ngspice's message
```

`cargo run --release -p bs-models --example scan` checks parser coverage: every catalog entry must be found at its file:line.

### Rebuilding the catalog (order matters)

One command does all of it: `python -I tools/model-index/rebuild.py --jobs 6` runs restore (retired entries back
into the shards), index, reshard, validate (`--kind all --retry-broken`: new / changed ids and every broken one), rekind (entries that run but show no behaviour of their kind move to `other`, below),
check, global_deps, replace (with `docs/replacements/*.json`), bake and coverage; `--retire` adds the retire step
(`retire.py`, owner's rule "whatever we can't run is removed from the app, encrypted or not": an entry stays only if
it is works / converted in ngspice, passes in PSpice (`engine: "pspice"` in its status, agent PSP) or has a
`replacedBy` that runs; everything else moves to `ui/public/catalog/broken/<kind>.json` with id, part, maker,
file:line, status, reason and what was tried, one row per entry in `library/broken/index.csv`, a summary in
`library/broken/README.md`, and a copy of its model file in `library/broken/files/<source>/<path>` (git-ignored); the
originals stay; `categories.json` counts follow the shards; the next rebuild restores everything first, so a fixed
entry comes back and stale copies are removed). `--skip-index`, `--from STEP`, `--only a,b`, `--bspice PATH`.
`python -I tools/model-index/test_retire.py` tests retire / restore. The steps by hand:

```
python -I tools/model-index/index.py --jobs 12                    # catalog shards (also bakes status + issues)
target/release/bspice models reshard                              # status/params follow each entry's kind, stale ids dropped, fits sanitised
target/release/bspice models validate --kind all --jobs 16        # only ids without a result (new, or kind changed)
target/release/bspice models check --out tools/model-index/check-report.json
python -I tools/model-index/global_deps.py                        # resolver index of generic parts (review the diff), then
                                                                  # rebuild bspice and re-validate --ids of closure_incomplete entries
python -I tools/model-index/replace.py                            # replacements.json (working copy of each broken / encrypted part)
python -I tools/model-index/bake.py                               # st + issue + replacedBy into the shards
python -I tools/model-index/coverage.py                           # docs/MODEL_COVERAGE.md
target/release/bspice models smoke --n 120 --jobs 14              # accurate-path smoke over every kind
```

## Catalog integrity (`bspice models check`)

Scans every catalog entry (350 k entries in 69 k files, 17-40 s on 16 threads, one `Library` per file) and files each entry under its most severe problem:

| class | meaning |
|---|---|
| `file_missing` / `no_source` | file or source root gone |
| `def_missing` | no `.model` / `.subckt` of that name in the file or its includes |
| `type_mismatch` | the file defines a different card (subckt vs model, another model type) |
| `encrypted_unflagged` / `encrypted_false` | the `encrypted` flag disagrees with the definition and everything it instantiates |
| `closure_incomplete` | a model or subcircuit it uses is defined nowhere (vendor file without its include) |
| `pins_mismatch` | the catalog pin list differs from the parsed `.subckt` header |
| `kind_suspect` | the kind does not fit the card (pin count out of `KIND_PINS`, model type) |
| `line_moved` | found, but not at the catalog line |

Output: a table per class with examples, counts per vendor/dialect bucket (TI, ADI, LTspice, PSpice, HSPICE, SPICE generic, KiCad, LTspice install) and per source folder; `--out` writes every finding (JSON). `tools/model-index/check-report.json` is the current report; `bake.py` copies the user-facing classes into the shards as `issue`, and the library shows them (red dot, reason in the row, excluded from "Verified only").

First run (2026-10-23): 339,332 of 351,718 entries clean. Index fixes since: XSPICE digital `.model` types (`d_flop`, `d_and`, ...) were catalogued as 1,592 diodes; spaced `k = v` and SIMetrix `{k=v}` header parameters were listed as pins; the header encryption test flagged plain definitions of TI libraries whose first subcircuit is encrypted, while subcircuits instantiating an encrypted one were not flagged; ICAP `*FAMILY` comment continuations became pins (parser); kinds now respect pin counts (6,685 4-pin "op-amps", 2-pin "NPNs", 3-pin "comparators" are `other`); op-amp pin names beat the LT1xxx regulator pattern (LT1028); MOSFET names beat file-header words; a MOSFET subcircuit takes the channel of its first transistor's model (Vishay macros define both an NMOS and a PMOS model, so P-channel parts were listed as nmos); TI `TVSOP` package models are not TVS diodes; one spelling per manufacturer (`rohm`/`Rohm`, `International_Rectifier`, `NSC`, `DiodesInc`, ...). Now: 346,372 of 350,123 clean; the rest are vendor files with undefined dependencies (3,712, mostly FOSSEE eSim subcircuits that expect models from another folder, tube libraries without their base triode), 36 malformed headers and 3 unparsable cards.

## Status in the catalog (`bake.py`)

`st` (`w` works, `c` converted, `e` encrypted, `b` broken) and `issue` sit on each catalog entry, so the library shows the real validation result without loading the 114 MB of `model-status`. The row dot is green (works), blue (converted), amber (encrypted: PSpice/LTspice only, Simulate refuses it) or red (broken or `issue`); "Verified only" keeps works + converted without an issue.

## Placement from the library

`placementOf` (`ui/src/panels/model/ModelDialog.tsx`): a fitted record gives the device type, variant and pin map. A subcircuit without a fit is mapped onto the device by pin names (`ui/src/panels/library/pinroles.ts`: in+/in−/out/v+/v−, D/G/S, C/B/E, A/K, IN/OUT/GND, the 555 pins) or, when the names do not give a one-to-one match, drawn as an IC box (`subckt`, `p.pinout` from the subcircuit's own pins: supplies on top, grounds at the bottom, outputs right) with identity pin order; a fit that drops a supply / input pin (series references' VIN) also gives the IC box; a 2-pin shunt reference fitted onto the 3-pin TL431 symbol uses the 2-pin symbol. A toast says when a part has no live view (Simulate only), is encrypted, broken or incomplete. `.bspart` values and package pin maps apply to that `.bspart` only, never to a catalog model of the same name. `tools/qa/library-place.mjs` places a seeded sample of every kind plus named parts and checks type, pin count, pin map, model reference and page errors (213 placements, 0 problems).

## Fit sanity

`pool::sanitize_fit` (applied when a fit is written and by `reshard` to stored records) keeps fitted parameters physical: op-amp slew above 1e11 V/s capped (HA5004 measured 3e242 V/s: the macromodel has no slew limit), slew below 100 V/s, GBW outside 10 Hz-100 GHz, |Vos| above 50 mV and Iq outside 0-1 A dropped (engine default), and an "op-amp" with an open-loop gain below 100 (INA122: 5, a fixed-gain amplifier) loses its fit (`accurate-only`, placed with its own pins). `note` lists what was changed.

## Accurate-path smoke (`bspice models smoke`)

Places sampled validated models (works / converted) of every kind the way the library does (fit type + pin map, else IC box) and runs each in a small working circuit through `simulate_accurate` (`.op`, one process per model, 60 s timeout): diode forward bias, BJT / MOSFET / JFET switch, op-amp unity buffer at ±5 V, comparator with pull-up, LDO into 1 kΩ, shunt reference from 2.2 kΩ, IC box with every pin on 1 MΩ. The operating point must be finite and inside a per-kind window.

## Known gaps (measured) and requests

- **Remaining exact-class deviations** (92 of 45,642 exact cards, measured 2026-10-18): engine Newton failures in the diode reverse bench close to BV (RFUH25*, PMBD6050, DI_GBU402), a singular internal anode node with tiny-RS schottkys (PMEG2010EA), 1e-6-class breakdown-knee differences (zener 1N5259B, D23223, SBR1U150SA), BJT KSC2690A (≈3e-4 in Vbe at high Ic), VDMOS BSS129 (ngspice 0 A in the transfer bench, ours 1.15 A) and FDS6930A (KP=0 rejected by the engine; ngspice accepts it). Each one's `engine.at` names the bench point.
- **approx diodes/BJTs/VDMOS** need: PSpice IBVL/NBVL (1,742 zener/LED cards; ngspice ignores them too, so they match ngspice on the benches), BJT PTF (968 cards; the DC benches cannot see it), Kull quasi-saturation (756 cards, these really differ from ngspice in the output bench), diode VP (80), diode LEVEL 3 (3).
- **JFET**: still the level-1 subset (RD/RS, ISR, gate caps missing): ≈ 5.9 k JFET cards stay `approx` until the engine JFET is full ngspice.
- LTspice PHASEDET and PSpice RAM/ROM and PLD (JEDEC fuse file) U-devices are still E_MODEL in the converter; PSpice ADC(n) converts continuously (no CNVRT sampling, STAT low). PSpice OPTIONAL supply pins connected explicitly on an X card are dropped, so a hierarchical CD4000 part runs at the default 5 V supply.
- LTspice's OTA / SCHMITT equations are undocumented; their conversions are approximations and are marked as such in `rules`. The digital A-devices follow the documented pins and parameters (Td, Vhigh, Vlow, Ref, Rout, Trise, Tfall, Tau, Cout).

## Numbers (full catalog run, 2026-10-18, ngspice 47, 24 workers; diode/BJT/MOS kinds re-mapped by AG19 the same day)

Every one of the 199,768 catalog entries was located by the parser at its file:line (`examples/scan.rs`). Validation results:

| kind | total | works | converted | encrypted | broken | exact (engine pass / fail) | approx (fitted) | accurate-only |
|---|---|---|---|---|---|---|---|---|
| comparator | 670 | 486 | 23 | 0 | 161 | 0 (0 / 0) | 230 (230) | 0 |
| diode | 16524 | 14523 | 1222 | 0 | 779 | 6092 (6042 / 40) | 5948 (5904) | 15 |
| jfet | 6119 | 6108 | 0 | 0 | 11 | 2 (2 / 0) | 6007 (1209) | 2 |
| led | 1877 | 1867 | 0 | 0 | 10 | 1174 (1172 / 0) | 530 (474) | 4 |
| logic | 5329 | 3056 | 359 | 27 | 1887 | 0 (0 / 0) | 0 (0) | 0 |
| nmos | 33696 | 31662 | 770 | 0 | 1264 | 12284 (12125 / 11) | 18272 (18272) | 1028 |
| npn | 14348 | 14204 | 89 | 0 | 55 | 7857 (7847 / 9) | 2535 (1543) | 37 |
| opamp | 12977 | 11240 | 319 | 0 | 1418 | 0 (0 / 0) | 9097 (9097) | 0 |
| other | 73505 | 52456 | 6366 | 69 | 14614 | 0 (0 / 0) | 0 (0) | 0 |
| pmos | 5756 | 5562 | 38 | 0 | 156 | 2173 (2133 / 0) | 1921 (1921) | 993 |
| pnp | 7487 | 7478 | 0 | 0 | 9 | 5785 (5785 / 0) | 1313 (607) | 9 |
| reference | 403 | 366 | 10 | 0 | 27 | 0 (0 / 0) | 232 (232) | 0 |
| regulator | 3652 | 2354 | 292 | 0 | 1006 | 0 (0 / 0) | 298 (298) | 0 |
| schottky | 5028 | 5020 | 4 | 0 | 4 | 4910 (4881 / 29) | 53 (53) | 17 |
| timer | 137 | 81 | 5 | 0 | 51 | 0 (0 / 0) | 0 (0) | 0 |
| zener | 12260 | 12196 | 4 | 0 | 60 | 5365 (5361 / 3) | 4078 (2356) | 20 |
| **all** | 199768 | 168659 | 9501 | 96 | 21512 | 45642 (45348 / 92) | 50514 (42196) | 2125 |

Re-map of the discrete `.model` cards onto the full engine models (diode, Gummel-Poon, MOS 1-3, VDMOS), `.model` entries only (subcircuits unchanged):

| kind | .model cards | exact before → after | exact within tolerance before → after | approx before → after |
|---|---|---|---|---|
| diode | 6225 | 4008 → 6092 | 3879 → 6042 | 2128 → 44 |
| zener | 7110 | 3946 → 5365 | 3777 → 5361 | 3141 → 1725 |
| schottky | 4927 | 1084 → 4910 | 932 → 4881 | 3826 → 0 |
| led | 1234 | 1117 → 1174 | 1095 → 1172 | 113 → 56 |
| npn | 8888 | 99 → 7857 | 98 → 7847 | 8753 → 994 |
| pnp | 6500 | 81 → 5785 | 81 → 5785 | 6410 → 706 |
| nmos | 13313 | 52 → 12284 | 51 → 12125 | 11135 → 0 |
| pmos | 3166 | 8 → 2173 | 8 → 2133 | 1747 → 0 |

(Exact cards without an engine result had no ngspice reference: the vendor card is broken in ngspice.) Accurate-only MOS cards are now only LEVEL > 3 (BSIM 49/14/7/8/4...) and expression-valued parameters: 2,021, down from 3,536.

The "exact" column counts `.model` cards that map 1:1 onto engine devices; "engine pass / fail" is the measured deviation of the live engine against ngspice on the same benches, at the verification tolerances. "approx (fitted)" counts approximate live equivalents and, in parentheses, how many come from a behavioural fit to the vendor benches.

Fit error (largest relative measurement error per model, our engine vs ngspice on the same benches), median / 90th percentile, measured before the AG19 re-map (most `.model` fits for diodes, BJTs and MOSFETs are now exact maps; the remaining fits are subcircuits):

| kind | fits | median | p90 |
|---|---|---|---|
| diode / zener / schottky / led | 7803 / 5246 / 3604 / 567 | 0.17 / 0.05 / 0.30 / 0.05 % | 1.0 / 0.2 / 0.5 / 0.0 % |
| npn / pnp | 9726 / 6348 | 13 / 11 % | 51 / 43 % (the live BJT lacks ISE/IKF, so hFE(Ic) is not flat) |
| jfet | 1209 | 10 % | 10 % |
| nmos / pmos | 28990 / 3529 | 0.65 / 0.75 % | 1.2 / 5.2 % |
| opamp | 9097 | 1.9 % | 46 % (mostly slew and swing of multi-stage macromodels) |
| comparator | 230 | 1.4 % | 3.7 % |
| reference | 232 | 0.0 % | 0.0 % |
| regulator | 298 | 40 % | 280 % (switching parts and guessed pin orders; needs per-part bench data) |

Most `broken` entries in `other`/`logic`/`timer` are fragments: building-block subcircuits that need their parent, digital PSpice U-device libraries, and SIMetrix/Micro-Cap syntax. The `reason` of each one gives ngspice's own message, file:line and the construct.
