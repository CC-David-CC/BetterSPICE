# Robustness: BetterSPICE, ngspice and LTspice on the same circuits

Engineers distrust a simulator that disagrees with the others or stops with "time step too small". This page puts numbers on both.
The same netlists went through BetterSPICE, ngspice and LTspice, and every run and every comparison is counted below.
`bspice verify` already shows that BetterSPICE agrees with ngspice (1850 of 1850 signals in 153 circuits, reproduced on this build).
This page adds a second simulator that was built independently, LTspice, and a larger set of circuits that were not written to be verified, the example circuits.

All numbers on this page come from `tools/robustness/results.json`, written by the tool in the same folder. `tools/robustness/gen_doc.py` writes this page from that file.

## Result in one table

Circuits from `verification/circuits` (the verify suite, 153 circuits, 336 analyses) and from `examples` (the exact-class examples, 160 circuits, 386 analyses). Each analysis is one op, tran, ac or dc run.
Numerics as in `bspice verify` (reltol 1e-6, the sidecar options).

| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | LTspice |
|---|---:|---:|---:|---:|
| Verify suite: netlist read | 336 of 336 | 336 of 336 | 336 of 336 | 333 of 336 |
| Verify suite: ran to the end | 336 of 336 | 336 of 336 | 334 of 336 | 333 of 336 |
| Examples: netlist read | 386 of 386 | 386 of 386 | 386 of 386 | 386 of 386 |
| Examples: ran to the end | 386 of 386 | 386 of 386 | 383 of 386 | 386 of 386 |
| Verify suite: within the verify tolerances of ngspice | 316 of 334 | 316 of 334 | the reference | 190 of 331 |
| Examples: within the verify tolerances of ngspice | 322 of 383 | 322 of 383 | the reference | 260 of 383 |

The rescue is BetterSPICE's convergence doctor: when a run stops with a Newton, singular matrix or time step failure, it retries with a fixed ladder of other settings (a patient DC solve, a larger gmin, Gear-2 integration, a smaller maximum step) and keeps the first that works. It only runs after a failure. The two BetterSPICE columns differ only in that switch (`bspice --rescue off`). The rescue-off column is the like-for-like one, because ngspice and LTspice ran without any retry of ours.

Two things are measured separately. "Read" counts the analyses whose netlist the simulator accepted. "Ran to the end" counts the analyses that also reached the end of the requested sweep or stop time.
The agreement rows use the strict point-by-point rule of `bspice verify` without its refinements (the edge-aware, converged-reference, known-difference and periodic passes), so they are stricter than the `bspice verify` score.
Where those refinements matter, the refined reference below shows it.

QSPICE is not installed on this PC and nothing was downloaded, so it is not in the table.

## What the numbers say

Convergence and reading, verify suite at reltol 1e-6:

| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | LTspice |
|---|---:|---:|---:|---:|
| Netlist read without a parse error | 336 of 336 | 336 of 336 | 336 of 336 | 333 of 336 |
| Ran to the end | 336 of 336 | 336 of 336 | 334 of 336 | 333 of 336 |
| Not read (parse error) | 0 | 0 | 0 | 3 |
| Did not converge or stopped early | 0 | 0 | 2 | 0 |
| Timeout or other failure | 0 | 0 | 0 | 0 |
| Circuits with every analysis run | 153 of 153 | 153 of 153 | 151 of 153 | 152 of 153 |
| Median wall time of a run, process start to exit (s) | 0.029 | 0.033 | 0.049 | 0.533 |
| Total wall time of all runs (s) | 11 | 12 | 18 | 180 |

- BetterSPICE with the rescue off ran 336 of 336 analyses (default: 336). ngspice ran 334: cmc_curve_sat (tran), dio_zlls350 (dc). LTspice ran 333: it did not read 3 analyses (bjt_full_card (ac), bjt_full_card (dc), bjt_full_card (op)), because the netlist uses `AREAB` and `AREAC`, instance parameters that exist in ngspice only.
- Of the 336 verify-suite analyses, 160 ran in LTspice with its log reporting "Ignoring unknown model parameter" at least once. The exporter writes every model parameter explicitly, and LTspice does not know several of them (the most frequent are `TM1`, `TM2`, `TTT1`, `TTT2`, `TCV`, `MU`, `SUBSHIFT`, `TLEV`, `BEX`, `EG`). Most are temperature coefficients, so their effect at 27 degrees C was not separated from LTspice's own model differences.
- With every simulator at its default options (reltol 1e-3), BetterSPICE ran 336 of 336 with the rescue off and 336 with it, ngspice 335 and LTspice 333.

Examples (the exact-class example circuits, auto spec of `bspice verify --all`) at reltol 1e-6:

| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | LTspice |
|---|---:|---:|---:|---:|
| Netlist read without a parse error | 386 of 386 | 386 of 386 | 386 of 386 | 386 of 386 |
| Ran to the end | 386 of 386 | 386 of 386 | 383 of 386 | 386 of 386 |
| Not read (parse error) | 0 | 0 | 0 | 0 |
| Did not converge or stopped early | 0 | 0 | 3 | 0 |
| Timeout or other failure | 0 | 0 | 0 | 0 |
| Circuits with every analysis run | 160 of 160 | 160 of 160 | 157 of 160 | 160 of 160 |
| Median wall time of a run, process start to exit (s) | 0.033 | 0.037 | 0.045 | 0.494 |
| Total wall time of all runs (s) | 210 | 196 | 317 | 507 |

- BetterSPICE with the rescue off ran 386 of 386 (default: 386). ngspice stopped with "Timestep too small" in 3 analyses (h-bridge-motor (tran), flyback-rcd-clamp (tran), flyback (tran)). LTspice ran 386 of 386.
- The slowest example is `flyback.bsc` (a 10 ms transient with a 50 ns step): BetterSPICE needed 74 s, LTspice 98 s, and ngspice stopped after 0.2 s.
- At default options, ngspice stopped in 1 of 386 example analyses, BetterSPICE in 0 with the rescue off and 0 with it, and LTspice in 0.

With the rescue off, BetterSPICE is compared with the other two on the same footing. The default column shows what a user gets from the program as shipped. In the verify suite 0 default runs carried the doctor's note, and in the examples 0. Runs that ran with the rescue and failed without it: 0 in the verify suite and 0 in the examples.

### Agreement

Verify suite, reltol 1e-6, by analysis type:

| Analysis | Count | BetterSPICE (rescue off) vs ngspice | BetterSPICE (default) vs ngspice | LTspice vs ngspice | BetterSPICE (rescue off) vs LTspice |
|---|---:|---:|---:|---:|---:|
| op | 141 | 140 of 141 | 140 of 141 | 99 of 140 | 100 of 140 |
| tran | 51 | 45 of 50 | 45 of 50 | 27 of 50 | 28 of 51 |
| ac | 42 | 42 of 42 | 42 of 42 | 34 of 41 | 34 of 41 |
| dc | 102 | 89 of 101 | 89 of 101 | 30 of 100 | 32 of 101 |

| Comparison | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) against ngspice | 334 | 316 | 326 | 1844 | 1812 |
| BetterSPICE (default) against ngspice | 334 | 316 | 326 | 1844 | 1812 |
| LTspice against ngspice | 331 | 190 | 252 | 1810 | 1540 |
| BetterSPICE (rescue off) against LTspice | 333 | 194 | 256 | 1816 | 1554 |
| BetterSPICE (default) against LTspice | 333 | 194 | 256 | 1816 | 1554 |

| Against the refined ngspice reference | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) | 292 | 272 | 283 | 1604 | 1568 |
| BetterSPICE (default) | 292 | 272 | 283 | 1604 | 1568 |
| ngspice | 291 | 265 | 286 | 1601 | 1558 |
| LTspice | 290 | 163 | 216 | 1580 | 1333 |

Examples, reltol 1e-6:

| Analysis | Count | BetterSPICE (rescue off) vs ngspice | BetterSPICE (default) vs ngspice | LTspice vs ngspice | BetterSPICE (rescue off) vs LTspice |
|---|---:|---:|---:|---:|---:|
| op | 159 | 158 of 159 | 158 of 159 | 136 of 159 | 136 of 159 |
| tran | 157 | 94 of 154 | 94 of 154 | 68 of 154 | 71 of 157 |
| ac | 70 | 70 of 70 | 70 of 70 | 56 of 70 | 56 of 70 |

| Comparison | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) against ngspice | 383 | 322 | 353 | 2693 | 2501 |
| BetterSPICE (default) against ngspice | 383 | 322 | 353 | 2693 | 2501 |
| LTspice against ngspice | 383 | 260 | 312 | 2693 | 2176 |
| BetterSPICE (rescue off) against LTspice | 386 | 263 | 317 | 2727 | 2205 |
| BetterSPICE (default) against LTspice | 386 | 263 | 317 | 2727 | 2205 |

| Against the refined ngspice reference | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) | 284 | 228 | 270 | 2188 | 1985 |
| BetterSPICE (default) | 284 | 228 | 270 | 2188 | 1985 |
| ngspice | 284 | 223 | 259 | 2188 | 1947 |
| LTspice | 284 | 201 | 241 | 2188 | 1826 |

How to read this:

- BetterSPICE (rescue off) against ngspice: 316 of 334 verify-suite analyses are within the strict point-by-point tolerances, and 326 within ten times those. `bspice verify` passes all 336 because it also applies the edge-aware, converged-reference and known-difference rules. The strict rule fails where the two engines place time points differently across a fast edge, and where ngspice at reltol 1e-6 has not converged as far as its own tolerance claims.
- The refined reference is ngspice rerun at reltol 1e-10 (op and dc) or at reltol/100 and a 20 times smaller step (transient). Against it, BetterSPICE (rescue off) is within tolerance in 272 of 292 verify-suite analyses, ngspice's own reltol 1e-6 run in 265 of 291, and LTspice in 163 of 290.
- LTspice differs from ngspice by more than the strict tolerances in 141 of 331 verify-suite analyses. The tolerances are tight (1 microvolt, 1 nanoampere, 0.1 percent of the signal range, 0.01 dB), and the two programs implement the device equations independently, so these are model differences more than solver failures. At ten times the tolerances, LTspice agrees with ngspice in 252 of 331 analyses. The cause of each difference was not traced.
- "Signals compared" can be lower for LTspice than for BetterSPICE because an LTspice raw file omits some nodes (merged or renamed nets). Those signals are counted as missing in `results.json` and are not counted as disagreements.

### Settings left at their defaults

The same decks without any options card, so each simulator uses its own defaults (reltol 1e-3 for all three):

Verify suite:

| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | LTspice |
|---|---:|---:|---:|---:|
| Netlist read without a parse error | 336 of 336 | 336 of 336 | 336 of 336 | 333 of 336 |
| Ran to the end | 336 of 336 | 336 of 336 | 335 of 336 | 333 of 336 |
| Not read (parse error) | 0 | 0 | 0 | 3 |
| Did not converge or stopped early | 0 | 0 | 1 | 0 |
| Timeout or other failure | 0 | 0 | 0 | 0 |
| Circuits with every analysis run | 153 of 153 | 153 of 153 | 152 of 153 | 152 of 153 |
| Median wall time of a run, process start to exit (s) | 0.029 | 0.030 | 0.060 | 0.570 |
| Total wall time of all runs (s) | 11 | 11 | 22 | 200 |

| Comparison | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) against ngspice | 335 | 196 | 215 | 1847 | 1505 |
| BetterSPICE (default) against ngspice | 335 | 196 | 215 | 1847 | 1505 |
| LTspice against ngspice | 332 | 152 | 178 | 1813 | 1383 |
| BetterSPICE (rescue off) against LTspice | 333 | 174 | 219 | 1816 | 1474 |
| BetterSPICE (default) against LTspice | 333 | 174 | 219 | 1816 | 1474 |

| Against the refined ngspice reference | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) | 292 | 252 | 266 | 1604 | 1509 |
| BetterSPICE (default) | 292 | 252 | 266 | 1604 | 1509 |
| ngspice | 291 | 152 | 167 | 1601 | 1256 |
| LTspice | 290 | 139 | 182 | 1580 | 1260 |

Examples:

| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | LTspice |
|---|---:|---:|---:|---:|
| Netlist read without a parse error | 386 of 386 | 386 of 386 | 386 of 386 | 386 of 386 |
| Ran to the end | 386 of 386 | 386 of 386 | 385 of 386 | 386 of 386 |
| Not read (parse error) | 0 | 0 | 0 | 0 |
| Did not converge or stopped early | 0 | 0 | 1 | 0 |
| Timeout or other failure | 0 | 0 | 0 | 0 |
| Circuits with every analysis run | 160 of 160 | 160 of 160 | 159 of 160 | 160 of 160 |
| Median wall time of a run, process start to exit (s) | 0.033 | 0.033 | 0.046 | 0.490 |
| Total wall time of all runs (s) | 96 | 92 | 198 | 423 |

| Comparison | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) against ngspice | 385 | 284 | 325 | 2725 | 2342 |
| BetterSPICE (default) against ngspice | 385 | 284 | 325 | 2725 | 2342 |
| LTspice against ngspice | 385 | 228 | 277 | 2725 | 2034 |
| BetterSPICE (rescue off) against LTspice | 386 | 242 | 288 | 2727 | 2090 |
| BetterSPICE (default) against LTspice | 386 | 242 | 288 | 2727 | 2090 |

| Against the refined ngspice reference | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) | 284 | 203 | 246 | 2188 | 1846 |
| BetterSPICE (default) | 284 | 203 | 246 | 2188 | 1846 |
| ngspice | 284 | 178 | 226 | 2188 | 1751 |
| LTspice | 284 | 174 | 216 | 2188 | 1702 |

At default tolerances the point-by-point rule measures integration error, so the numbers are lower for every pair.
The reference rows show the useful comparison: the error of each simulator's default run against the refined ngspice answer.
For the verify suite, BetterSPICE's default run is within tolerance of the refined reference in 252 of 292 analyses, ngspice's default run in 152 and LTspice's in 139.
For the examples the same counts are 203, 178 and 174 of 284.

## Where LTspice is better

- At reltol 1e-6, in the verify suite, no analysis ran in LTspice and failed in BetterSPICE, with the rescue on or off (0). In the examples it happened 0 times with the rescue off.
- BetterSPICE (rescue off) ran 3 verify-suite analyses that LTspice could not read, and 0 example analyses that LTspice did not run.
- Agreement with ngspice: there are analyses where LTspice is within the strict tolerances of ngspice and BetterSPICE is not. Verify suite at reltol 1e-6: 0, at default options 4. Examples at reltol 1e-6: 1, at default options 6. The reverse (BetterSPICE within tolerance and LTspice not) happens in 123, 46, 63 and 62 analyses.
- Against the refined reference, LTspice is within tolerance where BetterSPICE is not in 7 verify-suite and 8 example analyses at reltol 1e-6 (the reverse: 114 and 35). At default options the counts are 4 and 4 (the reverse: 115 and 33).
- Speed: LTspice was faster than BetterSPICE in 0 of 154 example transients, among them none of the long ones. Over all analyses of both sets at reltol 1e-6 that both finished, LTspice had the lower process wall time in 1 of 719 (forward-reset-winding-transformer op).
- LTspice is a complete product with a large, well tested set of device models. This page compares solver behaviour on netlists exported from BetterSPICE. It says nothing about schematic entry, model libraries or the rest of either program.

Analyses where LTspice agrees with ngspice and BetterSPICE does not, at reltol 1e-6 in the verify suite and the examples:

- `wien-network-frequency-response.bsc`, tran


## Failure messages, grouped

Verify suite at reltol 1e-6:

| Simulator | Class | Count | Message (numbers replaced by #) |
|---|---|---:|---|
| ngspice | converge | 1 | ngspice simulation failed: doAnalyses: TRAN: Timestep too small, time = #, timestep = #: trouble with node "x" / run simulation(s) aborted / ngspice log: Doing analysis a |
| ngspice | converge | 1 | stopped early at # |
| LTspice | read | 3 | <deck>: Unknown parameter |

Examples at reltol 1e-6:

| Simulator | Class | Count | Message (numbers replaced by #) |
|---|---|---:|---|
| ngspice | converge | 1 | ngspice simulation failed: doAnalyses: TRAN: Timestep too small, time = #, timestep = #: trouble with node "outb" / run simulation(s) aborted / ngspice log: Doing analysi |
| ngspice | converge | 1 | ngspice simulation failed: doAnalyses: TRAN: Timestep too small, time = #, timestep = #: trouble with node "v1#branch" / run simulation(s) aborted / ngspice log: Doing an |
| ngspice | converge | 1 | ngspice simulation failed: doAnalyses: TRAN: Timestep too small, time = #, timestep = #: trouble with node "drain" / run simulation(s) aborted / ngspice log: Doing analys |

Verify suite at default options:

| Simulator | Class | Count | Message (numbers replaced by #) |
|---|---|---:|---|
| ngspice | converge | 1 | stopped early at # |
| LTspice | read | 3 | <deck>: Unknown parameter |

Examples at default options:

| Simulator | Class | Count | Message (numbers replaced by #) |
|---|---|---:|---|
| ngspice | converge | 1 | ngspice simulation failed: doAnalyses: TRAN: Timestep too small, time = #, timestep = #: trouble with node "n_8_9" / run simulation(s) aborted / ngspice log: Doing analys |

BetterSPICE had 0 failures with the rescue off and 0 with it in the four runs.

## Vendor models

The vendor-model path of BetterSPICE (`bspice verify-vendor`) extracts one model from a vendor library file, converts it and runs it in the bundled ngspice. It passes 12 of 12 fixtures against a direct ngspice run of the untouched vendor file.
The decks of the 12 fixtures (KiCad-Spice-Library: diodes, BJTs, MOSFETs, an LM358 and a TL072) were also given to LTspice, in two forms: the deck BetterSPICE builds (the model text inlined) and the direct deck (`.include` of the whole vendor file).

| Deck | Fixtures | ngspice ran | LTspice ran | Compared with ngspice | LTspice within the verify tolerances | Signals within tolerance |
|---|---:|---:|---:|---:|---:|---:|
| Inlined model (what BetterSPICE builds) | 12 | 12 | 12 | 12 | 0 | 32 of 58 |
| Direct `.include` of the vendor file | 12 | 12 | 7 | 7 | 0 | 20 of 32 |

- Vendor models run inside ngspice in BetterSPICE, so the BetterSPICE column of the earlier tables does not apply here: the BetterSPICE result is the ngspice result of the converted deck.
- LTspice cannot read the whole vendor library files that contain the BJT and MOSFET fixtures (syntax errors at lines of other models in the same file). The extracted single model reads fine. That is an advantage of extracting the model.
- No vendor fixture agrees with ngspice at the verify tolerances. The fixtures use the tolerance of a same-engine comparison (1e-6 relative), which a different simulator's device model does not meet. Only 24 decks were run, so this is a small sample.

## Time

All runs are one process each, started hidden, one at a time per worker (the verify suite with one worker, the examples with two).
The PC was shared with other jobs, so wall times are indicative.

- Process wall time, median per run (verify suite, reltol 1e-6): BetterSPICE 0.033 s, ngspice (through `bspice ngspice`, so it includes the same process start) 0.049 s, LTspice 0.533 s.
- Inside the process, `bspice verify` measures 767 ms for BetterSPICE and 1231 ms for ngspice over all 336 analyses (medians 0.19 ms and 1.02 ms). LTspice's log reports 12.5 s in total (median 32 ms). About half a second of every LTspice run is outside the solver time it logs.
- Examples, reltol 1e-6: total wall time of all runs 196 s for BetterSPICE, 317 s for ngspice and 507 s for LTspice. Over the 154 example transients that all three finished, the wall times add up to 90 s for BetterSPICE, 305 s for ngspice and 284 s for LTspice. LTspice finished faster than BetterSPICE in 0 of them and ngspice in 2. Of the 12 transients where BetterSPICE needed more than 2 s, LTspice was faster in 0 (none) and ngspice in 0 (none).

## Method

1. **Circuits.** The verify suite is every `.bsc` with a `.verify.json` under `verification/circuits` (153 circuits, 336 analyses). The example set is `examples` with the automatic spec of `bspice verify --all` (op, a transient from `sim.simulate` or three periods of the slowest source, and an AC run on the first sine source). 484 of the 644 example circuits have approximate-class parts (opamp macromodels, regulators, timers, behavioural blocks) that `bspice verify` does not compare point by point. They were left out, and 160 circuits remain.
2. **Netlists.** The decks are those `bspice verify` builds, written out by `cargo run --release -p bs-verify --example decks`: `bs_engine::export::to_spice` plus the analysis card, with every model parameter explicit. For AC the source line carries `AC 1`. Two versions of each deck exist: with `.options reltol=1e-6` (and the sidecar's options) and with no options card.
3. **BetterSPICE** runs the `.bsc` itself with `bspice op`, `tran`, `ac` or `dc` (`--reltol 1e-6` in the tight setting, and `--rescue off` for the like-for-like column, both added to the command line by this work), headless, with `BSPICE_PORT=1`. It does not read the SPICE deck.
4. **ngspice** runs the deck through `bspice ngspice` (the bundled `ngspice.dll`, ngspice-47, in the `ngbehavior=ltpsa` compatibility mode that BetterSPICE uses).
5. **LTspice** runs the deck with `LTspice.exe -b deck.cir` (LTspice 26.1.1 for Windows (version line of every .log), batch mode), hidden, with a timeout, killing only the process the tool started. The tool polls for visible windows of that process during every run, and it saw 0 in all of them. At reltol 1e-6 the deck gets `.options numdgt=15` so the raw file holds double precision. The raw files are binary LTspice raw files read by `robust.py` (UTF-16 header, double time, single or double data).
6. **Comparison.** The rules of `crates/bs-verify`, in Python: op within 1 microvolt or 1e-6 relative (currents 1 nanoampere), transient within 0.1 percent of the reference signal range on the union of both time grids with linear interpolation (the sidecar's `tranTol` where set), dc within the op tolerance at every point, ac within 0.01 dB and 0.1 degree wherever the reference is within 160 dB of the signal's maximum and of the largest node. The "10 times" columns multiply every tolerance by 10. Signal names are mapped through the exporter's own net-name mapping (`ng_name` in bs-verify), and the same signals are compared in every pair.
7. **Refined reference.** For op, dc and transient, ngspice is rerun at tighter numerics (op and dc reltol 1e-10, transient reltol/100 and a 20 times smaller max step), and each simulator is compared with that run. Transients whose reltol 1e-6 ngspice run took more than 2 s were not refined (examples only).
8. **Run ends.** A run counts as "ran to the end" when its last time, frequency or sweep value reaches the requested end (a dc sweep may stop one grid step short of a stop value that is not a multiple of the step).
9. **Failure classes.** Parse errors are "read" failures, "time step too small", singular matrix, no convergence or an early stop are "converge" failures. Messages are grouped after replacing numbers.

Versions: ngspice-47, LTspice 26.1.1 for Windows (version line of every .log), BetterSPICE f59e265c0d90fd9d5334d1825092991e0e80df5f (branch overnight/robust2, on top of main cb41d0cd).

## Checks on the tool

- **Spot check.** `tools/robustness/spotcheck.py` rereads the LTspice raw with a second reader, reruns BetterSPICE and ngspice to JSON, prints the same signal at the same x values from all three, and recomputes the worst difference with plain interpolation. It was run on five analyses (the RC step transient, the BJT amplifier AC sweep, the resistor divider dc sweep, the diode rectifier transient and the CMOS inverter dc sweep). The worst differences agreed with the tool's numbers in all five, for all three pairs. The output is stored in `results.json`.
- **Determinism.** 20 circuits (45 analyses), spread evenly over the verify suite, were run twice through all three simulators. Ran to the end, failure class, point count and the pass or fail of every comparison were identical: 0 differences. Wall times differ, as they must.
- **Tool bugs found on the way** (all fixed before the numbers above): LTspice dc sweeps were read with the absolute value of the sweep axis, a dc sweep ending one step before a stop value that is not a multiple of the step was counted as an early stop, and three LTspice runs were recorded as timeouts when the process had finished and only its output pipe was still open. A name mapping bug dropped signals whose BetterSPICE name differs from the deck name when ngspice or LTspice was the simulator under test. All sets were rerun after the fixes. In the second pass (rescue off) a few runs failed for lack of memory on the shared PC (a Python MemoryError, an ngspice crash) and were rerun alone, where they ran.

## Honest limits

- **The netlist is BetterSPICE's export.** It writes every model parameter explicitly in ngspice syntax. LTspice ignores some parameters and rejects others, so a hand-written LTspice deck of the same circuit could behave differently. A table built from LTspice's own libraries would measure something else.
- **ngspice is the reference but not the truth.** The agreement columns say "agrees with ngspice". The refined rows reduce, but do not remove, that dependence.
- **ngspice runs in compatibility mode** `ngbehavior=ltpsa` (LTspice and PSpice syntax), the way BetterSPICE runs it. A plain ngspice command-line run was not tried.
- **The point-by-point agreement rule is stricter than `bspice verify`.** It omits the edge-aware, converged-reference, known-difference and periodic passes.
- **Rescue.** BetterSPICE's convergence doctor retries a run that failed to converge. It is on by default, so the table shows BetterSPICE both ways. No default run of either set carried the doctor's note (0 in four passes), and no analysis ran with the rescue and failed without it, so the two rows have the same counts. ngspice and LTspice apply their own built-in convergence aids, which cannot be switched off from this tool.
- **LTspice outputs fewer signals than ngspice** on some decks (merged and renamed nets), which is why its "signals compared" counts are lower. They are listed as missing, not failed.
- **Timeouts.** The verify suite used a 180 s limit and the examples 90 s. Two exceptions are written in `results.json` under `meta.notes`.
- **Wall times** include process start, JSON writing for BetterSPICE and ngspice, and raw file writing for LTspice. The PC ran other jobs.
- **Sample.** 153 verify-suite circuits are mostly single devices and small test circuits. The 160 example circuits are small to medium (the longest BetterSPICE run took 77 s). Neither set contains a large, stiff, mixed-signal design, which is where convergence differences between simulators usually show.
- **Vendor models:** 12 fixtures only.
- **QSPICE** was not available.

## Reproduce

```
cargo build --release -p bs-cli
cargo build --release -p bs-verify --example decks
python tools/robustness/robust.py decks verification/circuits
python tools/robustness/robust.py decks --all examples --out decks_examples.json
python tools/robustness/robust.py run --mode tight
python tools/robustness/robust.py run --mode default
python tools/robustness/robust.py refine --mode tight
python tools/robustness/robust.py report --mode tight --out results_tight.json
python tools/robustness/summarize.py --set verify:tight=results_tight.json ... --out tools/robustness/results.json
python tools/robustness/gen_doc.py
```

Environment variables: `CARGO_TARGET_DIR` (where `bspice.exe` is), `ROBUST_WORK` (outputs, large: the examples take 20 GB or more of raw and cached waveforms), `ROBUST_TIMEOUT` (seconds per run), `LTSPICE` (path of `LTspice.exe`).
