# Robustness: BetterSPICE, ngspice and LTspice on the same circuits

Engineers distrust a simulator that disagrees with the others or stops with "time step too small". This page puts numbers on both.
The same netlists went through BetterSPICE, ngspice and LTspice, and every run and every comparison is counted below. BetterSPICE and ngspice ran on 16 November 2026 (the 0.8.0 test build).
`bspice verify` already shows that BetterSPICE passes its own suite (4892 of 4892 signals in 438 circuits on this build: against ngspice where ngspice has an element for every part, else against a closed form or a datasheet window).
This page adds a second simulator that was built independently, LTspice, and a larger set of circuits that were not written to be verified, the example circuits.

All numbers on this page come from `tools/robustness/results.json`, written by the tool in the same folder. `tools/robustness/gen_doc.py` writes this page from that file.

## Result in one table

Circuits from `verification/circuits` (the verify suite, 271 circuits, 604 analyses) and from `examples` (the exact-class examples, 193 circuits, 457 analyses). Each analysis is one op, tran, ac or dc run.
Numerics as in `bspice verify` (reltol 1e-6, the sidecar options).

| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | LTspice |
|---|---:|---:|---:|---:|
| Verify suite: netlist read | 604 of 604 | 604 of 604 | 604 of 604 | 316 of 319 |
| Verify suite: ran to the end | 603 of 604 | 604 of 604 | 600 of 604 | 316 of 319 |
| Examples: netlist read | 457 of 457 | 457 of 457 | 457 of 457 | 359 of 359 |
| Examples: ran to the end | 457 of 457 | 457 of 457 | 453 of 457 | 359 of 359 |
| Verify suite: within the verify tolerances of ngspice | 547 of 599 | 548 of 600 | the reference | 178 of 315 |
| Examples: within the verify tolerances of ngspice | 382 of 453 | 382 of 453 | the reference | 242 of 357 |

The rescue is BetterSPICE's convergence doctor: when a run stops with a Newton, singular matrix or time step failure, it retries with a fixed ladder of other settings (a patient DC solve, a larger gmin, Gear-2 integration, a smaller maximum step) and keeps the first that works. It only runs after a failure. The two BetterSPICE columns differ only in that switch (`bspice --rescue off`). The rescue-off column is the like-for-like one, because ngspice and LTspice ran without any retry of ours.

Two things are measured separately. "Read" counts the analyses whose netlist the simulator accepted. "Ran to the end" counts the analyses that also reached the end of the requested sweep or stop time.
The agreement rows use the strict point-by-point rule of `bspice verify` without its refinements (the edge-aware, converged-reference, known-difference and periodic passes), so they are stricter than the `bspice verify` score.
Where those refinements matter, the refined reference below shows it.

LTspice was not run again for this page, because LTspice.exe is no longer run on this PC. Its column holds the runs of 8 November 2026 for the analyses whose netlist is byte for byte the same as then: 319 of 604 in the verify suite and 359 of 457 in the examples at reltol 1e-6, 319 of 604 and 359 of 457 at default options. The other analyses are new since then, or their netlist changed with the exporter, and they are marked not rerun: they are left out of every LTspice count, so the LTspice column is a subset and its counts say of how many. Where the waveforms of 8 November 2026 were kept (the verify suite), LTspice is compared with this run's ngspice and BetterSPICE results. Where only the comparison was kept (the examples), LTspice against ngspice is the comparison of 8 November 2026 on the same netlist, and BetterSPICE against LTspice is not counted.

QSPICE is not installed on this PC and nothing was downloaded, so it is not in the table.

## What the numbers say

Convergence and reading, verify suite at reltol 1e-6:

| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | LTspice |
|---|---:|---:|---:|---:|
| Netlist read without a parse error | 604 of 604 | 604 of 604 | 604 of 604 | 316 of 319 |
| Ran to the end | 603 of 604 | 604 of 604 | 600 of 604 | 316 of 319 |
| Not read (parse error) | 0 | 0 | 0 | 3 |
| Did not converge or stopped early | 1 | 0 | 3 | 0 |
| Timeout or other failure | 0 | 0 | 1 | 0 |
| Circuits with every analysis run | 270 of 271 | 271 of 271 | 267 of 271 | 145 of 146 |
| Median wall time of a run, process start to exit (s) | 0.056 | 0.057 | 0.079 | 0.533 |
| Total wall time of all runs (s) | 48 | 52 | 78 | 170 |

- BetterSPICE with the rescue off ran 603 of 604 analyses (default: 604). ngspice ran 600: cmc_curve_sat (tran), gen_resonator_2pin (ac), dio_zlls350 (dc), xfmr_wdg_flyback (tran). LTspice ran 316 of the 319 it has a run for: it did not read 3 analyses (bjt_full_card), because the netlist uses `AREAB` and `AREAC`, instance parameters that exist in ngspice only.
- Of the 319 verify-suite analyses with an LTspice run, 155 ran in LTspice with its log reporting "Ignoring unknown model parameter" at least once. The exporter writes every model parameter explicitly, and LTspice does not know several of them (the most frequent are `TM1`, `TM2`, `TTT1`, `TTT2`, `TCV`, `MU`, `SUBSHIFT`, `TLEV`, `BEX`, `EG`). Most are temperature coefficients, so their effect at 27 degrees C was not separated from LTspice's own model differences.
- With every simulator at its default options (reltol 1e-3), BetterSPICE ran 603 of 604 with the rescue off and 604 with it, ngspice 602 and LTspice 316 of 319.

Examples (the exact-class example circuits, auto spec of `bspice verify --all`) at reltol 1e-6:

| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | LTspice |
|---|---:|---:|---:|---:|
| Netlist read without a parse error | 457 of 457 | 457 of 457 | 457 of 457 | 359 of 359 |
| Ran to the end | 457 of 457 | 457 of 457 | 453 of 457 | 359 of 359 |
| Not read (parse error) | 0 | 0 | 0 | 0 |
| Did not converge or stopped early | 0 | 0 | 4 | 0 |
| Timeout or other failure | 0 | 0 | 0 | 0 |
| Circuits with every analysis run | 193 of 193 | 193 of 193 | 189 of 193 | 148 of 148 |
| Median wall time of a run, process start to exit (s) | 0.067 | 0.066 | 0.090 | 0.493 |
| Total wall time of all runs (s) | 404 | 326 | 382 | 420 |

- BetterSPICE with the rescue off ran 457 of 457 (default: 457). ngspice did not finish 4 analyses (h-bridge-motor (tran), solenoid-pwm-hold (tran), flyback-rcd-clamp (tran), flyback (tran)). LTspice ran 359 of the 359 it has a run for.
- The slowest example is `flyback.bsc` (tran 10 ms / max step 50 ns): BetterSPICE needed 107 s, ngspice stopped (converge) after 0.2 s, and LTspice needed 91 s on 8 November 2026.
- At default options, ngspice stopped in 1 of 457 example analyses, BetterSPICE in 0 with the rescue off and 0 with it, and LTspice in 0 of 359.

With the rescue off, BetterSPICE is compared with the other two on the same footing. The default column shows what a user gets from the program as shipped. Default runs that carried the doctor's note: 1 in the verify suite and 0 in the examples. Runs that ran with the rescue and failed without it: 1 in the verify suite and 0 in the examples.

### Agreement

Verify suite, reltol 1e-6, by analysis type:

| Analysis | Count | BetterSPICE (rescue off) vs ngspice | BetterSPICE (default) vs ngspice | LTspice vs ngspice | BetterSPICE (rescue off) vs LTspice |
|---|---:|---:|---:|---:|---:|
| op | 256 | 255 of 256 | 255 of 256 | 93 of 133 | 94 of 133 |
| tran | 133 | 97 of 131 | 97 of 131 | 24 of 45 | 25 of 45 |
| ac | 84 | 83 of 83 | 83 of 83 | 31 of 38 | 31 of 38 |
| dc | 131 | 112 of 129 | 113 of 130 | 30 of 99 | 32 of 100 |

| Comparison | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) against ngspice | 599 | 547 | 567 | 3732 | 3623 |
| BetterSPICE (default) against ngspice | 600 | 548 | 568 | 3735 | 3626 |
| LTspice against ngspice | 315 | 178 | 237 | 1751 | 1488 |
| BetterSPICE (rescue off) against LTspice | 316 | 182 | 241 | 1754 | 1500 |
| BetterSPICE (default) against LTspice | 316 | 182 | 241 | 1754 | 1500 |

| Against the refined ngspice reference | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) | 513 | 459 | 497 | 3238 | 3135 |
| BetterSPICE (default) | 514 | 460 | 498 | 3241 | 3138 |
| ngspice | 513 | 445 | 479 | 3238 | 3099 |
| LTspice | 277 | 153 | 204 | 1529 | 1287 |

Examples, reltol 1e-6:

| Analysis | Count | BetterSPICE (rescue off) vs ngspice | BetterSPICE (default) vs ngspice | LTspice vs ngspice | BetterSPICE (rescue off) vs LTspice |
|---|---:|---:|---:|---:|---:|
| op | 191 | 189 of 191 | 189 of 191 | 125 of 147 | not counted |
| tran | 190 | 117 of 186 | 117 of 186 | 64 of 143 | not counted |
| ac | 76 | 76 of 76 | 76 of 76 | 53 of 67 | not counted |

| Comparison | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) against ngspice | 453 | 382 | 416 | 3350 | 3114 |
| BetterSPICE (default) against ngspice | 453 | 382 | 416 | 3350 | 3114 |
| LTspice against ngspice | 357 | 242 | 291 | 2442 | 1968 |
| BetterSPICE (rescue off) against LTspice | not counted: the LTspice waveforms of this set were not kept | | | | |
| BetterSPICE (default) against LTspice | not counted: the LTspice waveforms of this set were not kept | | | | |

| Against the refined ngspice reference | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) | 343 | 272 | 320 | 2744 | 2494 |
| BetterSPICE (default) | 343 | 272 | 320 | 2744 | 2494 |
| ngspice | 343 | 268 | 309 | 2744 | 2456 |
| LTspice | 269 | 187 | 227 | 2017 | 1662 |

How to read this:

- BetterSPICE (rescue off) against ngspice: 547 of 599 verify-suite analyses are within the strict point-by-point tolerances, and 567 within ten times those. `bspice verify` passes all 791 because it also applies the edge-aware, converged-reference and known-difference rules. The strict rule fails where the two engines place time points differently across a fast edge, and where ngspice at reltol 1e-6 has not converged as far as its own tolerance claims.
- The refined reference is ngspice rerun at reltol 1e-10 (op and dc) or at reltol/100 and a 20 times smaller step (transient). Against it, BetterSPICE (rescue off) is within tolerance in 459 of 513 verify-suite analyses, ngspice's own reltol 1e-6 run in 445 of 513, and LTspice in 153 of 277.
- LTspice differs from ngspice by more than the strict tolerances in 137 of 315 verify-suite analyses. The tolerances are tight (1 microvolt, 1 nanoampere, 0.1 percent of the signal range, 0.01 dB), and the two programs implement the device equations independently, so these are model differences more than solver failures. At ten times the tolerances, LTspice agrees with ngspice in 237 of 315 analyses. The cause of each difference was not traced.
- "Signals compared" can be lower for LTspice than for BetterSPICE because an LTspice raw file omits some nodes (merged or renamed nets). Those signals are counted as missing in `results.json` and are not counted as disagreements.

### Settings left at their defaults

The same decks without any options card, so each simulator uses its own defaults (reltol 1e-3 for all three):

Verify suite:

| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | LTspice |
|---|---:|---:|---:|---:|
| Netlist read without a parse error | 604 of 604 | 604 of 604 | 604 of 604 | 316 of 319 |
| Ran to the end | 603 of 604 | 604 of 604 | 602 of 604 | 316 of 319 |
| Not read (parse error) | 0 | 0 | 0 | 3 |
| Did not converge or stopped early | 1 | 0 | 1 | 0 |
| Timeout or other failure | 0 | 0 | 1 | 0 |
| Circuits with every analysis run | 270 of 271 | 271 of 271 | 269 of 271 | 145 of 146 |
| Median wall time of a run, process start to exit (s) | 0.047 | 0.047 | 0.065 | 0.579 |
| Total wall time of all runs (s) | 39 | 36 | 61 | 191 |

| Comparison | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) against ngspice | 601 | 401 | 431 | 3745 | 3195 |
| BetterSPICE (default) against ngspice | 602 | 401 | 431 | 3748 | 3196 |
| LTspice against ngspice | 315 | 140 | 165 | 1751 | 1332 |
| BetterSPICE (rescue off) against LTspice | 316 | 165 | 209 | 1754 | 1438 |
| BetterSPICE (default) against LTspice | 316 | 165 | 209 | 1754 | 1438 |

| Against the refined ngspice reference | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) | 513 | 436 | 478 | 3238 | 3062 |
| BetterSPICE (default) | 514 | 436 | 478 | 3241 | 3064 |
| ngspice | 513 | 310 | 333 | 3238 | 2681 |
| LTspice | 277 | 130 | 172 | 1529 | 1218 |

Examples:

| | BetterSPICE (rescue off, like ngspice and LTspice) | BetterSPICE (default, with rescue) | ngspice | LTspice |
|---|---:|---:|---:|---:|
| Netlist read without a parse error | 457 of 457 | 457 of 457 | 457 of 457 | 359 of 359 |
| Ran to the end | 457 of 457 | 457 of 457 | 456 of 457 | 359 of 359 |
| Not read (parse error) | 0 | 0 | 0 | 0 |
| Did not converge or stopped early | 0 | 0 | 1 | 0 |
| Timeout or other failure | 0 | 0 | 0 | 0 |
| Circuits with every analysis run | 193 of 193 | 193 of 193 | 192 of 193 | 148 of 148 |
| Median wall time of a run, process start to exit (s) | 0.038 | 0.038 | 0.052 | 0.490 |
| Total wall time of all runs (s) | 111 | 114 | 234 | 355 |

| Comparison | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) against ngspice | 456 | 331 | 380 | 3392 | 2874 |
| BetterSPICE (default) against ngspice | 456 | 331 | 380 | 3392 | 2874 |
| LTspice against ngspice | 358 | 212 | 256 | 2464 | 1843 |
| BetterSPICE (rescue off) against LTspice | not counted: the LTspice waveforms of this set were not kept | | | | |
| BetterSPICE (default) against LTspice | not counted: the LTspice waveforms of this set were not kept | | | | |

| Against the refined ngspice reference | Analyses compared | Within the verify tolerances | Within 10 times the tolerances | Signals compared | Signals within the verify tolerances |
|---|---:|---:|---:|---:|---:|
| BetterSPICE (rescue off) | 343 | 244 | 291 | 2744 | 2285 |
| BetterSPICE (default) | 343 | 244 | 291 | 2744 | 2285 |
| ngspice | 343 | 210 | 267 | 2744 | 2166 |
| LTspice | 269 | 162 | 202 | 2017 | 1546 |

At default tolerances the point-by-point rule measures integration error, so the numbers are lower for every pair.
The reference rows show the useful comparison: the error of each simulator's default run against the refined ngspice answer.
For the verify suite, BetterSPICE's default run is within tolerance of the refined reference in 436 of 514 analyses, ngspice's default run in 310 and LTspice's in 130.
For the examples the same counts are 244, 210 and 162 of 343.

## Where LTspice is better

- At reltol 1e-6, in the verify suite, no analysis ran in LTspice and failed in BetterSPICE, with the rescue on or off (0). In the examples it happened 0 times with the rescue off.
- BetterSPICE (rescue off) ran 3 verify-suite analyses that LTspice could not read, and 0 example analyses that LTspice did not run.
- Agreement with ngspice: there are analyses where LTspice is within the strict tolerances of ngspice and BetterSPICE is not. Verify suite at reltol 1e-6: 0, at default options 2. Examples at reltol 1e-6: 1, at default options 5. The reverse (BetterSPICE within tolerance and LTspice not) happens in 119, 42, 61 and 56 analyses.
- Against the refined reference, LTspice is within tolerance where BetterSPICE is not in 6 verify-suite and 8 example analyses at reltol 1e-6 (the reverse: 111 and 34). At default options the counts are 1 and 2 (the reverse: 113 and 32).
- Speed (LTspice times from 8 November 2026): LTspice was faster than BetterSPICE in 6 of 143 example transients, among them inductive-load-flyback, mosfet-soft-start-inrush-limiter, boost-5v-to-12v, sync-buck, transistor-switch-led. Over all analyses of both sets at reltol 1e-6 that both finished, LTspice had the lower process wall time in 7 of 675 (inductive-load-flyback tran, mosfet-soft-start-inrush-limiter tran, boost-5v-to-12v tran, flyback tran, sync-buck tran, transistor-switch-led tran, tline-open-end tran).
- LTspice is a complete product with a large, well tested set of device models. This page compares solver behaviour on netlists exported from BetterSPICE. It says nothing about schematic entry, model libraries or the rest of either program.

Analyses where LTspice agrees with ngspice and BetterSPICE does not, at reltol 1e-6 in the verify suite and the examples:

- `wien-network-frequency-response.bsc`, tran


## Failure messages, grouped

Verify suite at reltol 1e-6:

| Simulator | Class | Count | Message (numbers replaced by #) |
|---|---|---:|---|
| BetterSPICE (rescue off, like ngspice and LTspice) | converge | 1 | Newton iteration did not converge for the DC operating point. Largest update in U1 (in # mV on IN, out # µV on OUT, gnd # V on #) (sweep VIN = #) |
| ngspice | converge | 1 | ngspice simulation failed: doAnalyses: TRAN: Timestep too small, time = #, timestep = #: trouble with node "x" / run simulation(s) aborted / ngspice log: Doing analysis a |
| ngspice | other | 1 | stopped early at # |
| ngspice | converge | 1 | stopped early at # |
| ngspice | converge | 1 | ngspice simulation failed: doAnalyses: TRAN: Timestep too small, time = #, timestep = #: trouble with node "t1_s0c" / run simulation(s) aborted / ngspice log: Doing analy |
| LTspice | read | 3 | <deck>: Unknown parameter |

Examples at reltol 1e-6:

| Simulator | Class | Count | Message (numbers replaced by #) |
|---|---|---:|---|
| ngspice | converge | 1 | ngspice simulation failed: doAnalyses: TRAN: Timestep too small, time = #, timestep = #: trouble with node "outb" / run simulation(s) aborted / ngspice log: Doing analysi |
| ngspice | converge | 1 | ngspice simulation failed: doAnalyses: TRAN: Timestep too small, time = #, timestep = #: trouble with node "vcc#branch" / run simulation(s) aborted / ngspice log: Reducin |
| ngspice | converge | 1 | ngspice simulation failed: doAnalyses: TRAN: Timestep too small, time = #, timestep = #: trouble with node "v1#branch" / run simulation(s) aborted / ngspice log: Doing an |
| ngspice | converge | 1 | ngspice simulation failed: doAnalyses: TRAN: Timestep too small, time = #, timestep = #: trouble with node "drain" / run simulation(s) aborted / ngspice log: Doing analys |

Verify suite at default options:

| Simulator | Class | Count | Message (numbers replaced by #) |
|---|---|---:|---|
| BetterSPICE (rescue off, like ngspice and LTspice) | converge | 1 | Newton iteration did not converge for the DC operating point. Largest update in U1 (in # mV on IN, out # µV on OUT, gnd # V on #) (sweep VIN = #) |
| ngspice | other | 1 | stopped early at # |
| ngspice | converge | 1 | stopped early at # |
| LTspice | read | 3 | <deck>: Unknown parameter |

Examples at default options:

| Simulator | Class | Count | Message (numbers replaced by #) |
|---|---|---:|---|
| ngspice | converge | 1 | ngspice simulation failed: doAnalyses: TRAN: Timestep too small, time = #, timestep = #: trouble with node "n_8_9" / run simulation(s) aborted / ngspice log: Doing analys |

BetterSPICE had 2 failures with the rescue off and 0 with it in the four runs.

## Vendor models

This section is the run of 8 November 2026, not repeated for this page, because it needs LTspice.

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

All runs are one process each, started hidden, one at a time per worker (the verify suite with six workers at reltol 1e-6 and four at default options, the examples with three and one).
The PC was shared with other jobs, so wall times are indicative.

- Process wall time, median per run (verify suite, reltol 1e-6): BetterSPICE 0.057 s, ngspice (through `bspice ngspice`, so it includes the same process start) 0.079 s, LTspice 0.533 s (its runs of 8 November 2026).
- Inside the process, `bspice verify` measures 29625 ms for BetterSPICE and 44758 ms for ngspice over all 791 analyses (medians 0.36 ms and 5.75 ms). LTspice's logs of 8 November 2026 report 11.7 s in total over its 316 runs (median 32 ms). About half a second of every LTspice run is outside the solver time it logs.
- Examples, reltol 1e-6: total wall time of all runs 326 s for BetterSPICE and 382 s for ngspice (420 s for the 359 LTspice runs of 8 November 2026). Over the 143 example transients that all three finished, the wall times add up to 129 s for BetterSPICE, 212 s for ngspice and 221 s for LTspice. LTspice finished faster than BetterSPICE in 6 of them and ngspice in 24. Of the 13 transients where BetterSPICE needed more than 2 s, LTspice was faster in 5 (inductive-load-flyback, mosfet-soft-start-inrush-limiter, boost-5v-to-12v, sync-buck, transistor-switch-led) and ngspice in 4 (inductive-load-flyback, mosfet-soft-start-inrush-limiter, boost-5v-to-12v, sync-buck).

## Method

1. **Circuits.** The verify suite is every `.bsc` with a `.verify.json` under `verification/circuits` whose reference is ngspice (271 circuits, 604 op, tran, ac and dc analyses). The circuits checked against a closed form, a datasheet window or a hand-written netlist, because ngspice has no element for one of their parts, are left out, and so are the noise analyses. The example set is `examples` with the automatic spec of `bspice verify --all` (op, a transient from `sim.simulate` or three periods of the slowest source, and an AC run on the first sine source). Of the 715 example circuits, those with approximate-class parts (opamp macromodels, regulators, timers, behavioural blocks), which `bspice verify` does not compare point by point, were left out, and 193 circuits remain.
2. **Netlists.** The decks are those `bspice verify` builds, written out by `cargo run --release -p bs-verify --example decks`: `bs_engine::export::to_spice` plus the analysis card, with every model parameter explicit. For AC the source line carries `AC 1`. Two versions of each deck exist: with `.options reltol=1e-6` (and the sidecar's options) and with no options card.
3. **BetterSPICE** runs the `.bsc` itself with `bspice op`, `tran`, `ac` or `dc` (`--reltol 1e-6` in the tight setting, and `--rescue off` for the like-for-like column, both added to the command line by this work), headless, with `BSPICE_PORT=1`. It does not read the SPICE deck.
4. **ngspice** runs the deck through `bspice ngspice` (the bundled `ngspice.dll`, ngspice-47, in the `ngbehavior=ltpsa` compatibility mode that BetterSPICE uses).
5. **LTspice** ran the deck with `LTspice.exe -b deck.cir` (LTspice 26.1.1 for Windows (version line of every .log), batch mode) on 8 November 2026, hidden, with a timeout, killing only the process the tool started. For this page it was not run again: `robust.py ltreuse` takes the record of 8 November 2026 for every analysis whose netlist is byte for byte the same, and `robust.py` starts LTspice only when `ROBUST_RUN_LTSPICE=1` is set. The tool polls for visible windows of that process during every run, and it saw 0 in all of them. At reltol 1e-6 the deck gets `.options numdgt=15` so the raw file holds double precision. The raw files are binary LTspice raw files read by `robust.py` (UTF-16 header, double time, single or double data).
6. **Comparison.** The rules of `crates/bs-verify`, in Python: op within 1 microvolt or 1e-6 relative (currents 1 nanoampere), transient within 0.1 percent of the reference signal range on the union of both time grids with linear interpolation (the sidecar's `tranTol` where set), dc within the op tolerance at every point, ac within 0.01 dB and 0.1 degree wherever the reference is within 160 dB of the signal's maximum and of the largest node. The "10 times" columns multiply every tolerance by 10. Signal names are mapped through the exporter's own net-name mapping (`ng_name` in bs-verify), and the same signals are compared in every pair.
7. **Refined reference.** For op, dc and transient, ngspice is rerun at tighter numerics (op and dc reltol 1e-10, transient reltol/100 and a 20 times smaller max step), and each simulator is compared with that run. Transients whose reltol 1e-6 ngspice run took more than 2 s were not refined (examples only).
8. **Run ends.** A run counts as "ran to the end" when its last time, frequency or sweep value reaches the requested end (a dc sweep may stop one grid step short of a stop value that is not a multiple of the step).
9. **Failure classes.** Parse errors are "read" failures, "time step too small", singular matrix, no convergence or an early stop are "converge" failures. Messages are grouped after replacing numbers.

Versions: ngspice-47, LTspice 26.1.1 for Windows (version line of every .log) (runs of 8 November 2026), BetterSPICE 0.8.0 test build of main (bs-engine, bs-verify and bs-cli as at 1694af13b, quick profile: the release profile without link-time optimisation).

## Checks on the tool

- **Spot check** (8 November 2026). `tools/robustness/spotcheck.py` rereads the LTspice raw with a second reader, reruns BetterSPICE and ngspice to JSON, prints the same signal at the same x values from all three, and recomputes the worst difference with plain interpolation. It was run on five analyses (the RC step transient, the BJT amplifier AC sweep, the resistor divider dc sweep, the diode rectifier transient and the CMOS inverter dc sweep). The worst differences agreed with the tool's numbers in all five, for all three pairs. The output is stored in `results.json`.
- **Determinism.** 20 circuits (46 analyses), spread evenly over the verify suite, were run twice through BetterSPICE (rescue on and off) and ngspice, LTspice not run. Ran to the end, failure class, point count and the pass or fail of every comparison were identical: 0 differences. Wall times differ, as they must.
- **Tool bugs found on the way** (8 November 2026, all fixed before the numbers above): LTspice dc sweeps were read with the absolute value of the sweep axis, a dc sweep ending one step before a stop value that is not a multiple of the step was counted as an early stop, and three LTspice runs were recorded as timeouts when the process had finished and only its output pipe was still open. A name mapping bug dropped signals whose BetterSPICE name differs from the deck name when ngspice or LTspice was the simulator under test. All sets were rerun after the fixes. In the second pass (rescue off) a few runs failed for lack of memory on the shared PC (a Python MemoryError, an ngspice crash) and were rerun alone, where they ran.

## Honest limits

- **The netlist is BetterSPICE's export.** It writes every model parameter explicitly in ngspice syntax. LTspice ignores some parameters and rejects others, so a hand-written LTspice deck of the same circuit could behave differently. A table built from LTspice's own libraries would measure something else.
- **ngspice is the reference but not the truth.** The agreement columns say "agrees with ngspice". The refined rows reduce, but do not remove, that dependence.
- **ngspice runs in compatibility mode** `ngbehavior=ltpsa` (LTspice and PSpice syntax), the way BetterSPICE runs it. A plain ngspice command-line run was not tried.
- **The point-by-point agreement rule is stricter than `bspice verify`.** It omits the edge-aware, converged-reference, known-difference and periodic passes.
- **Rescue.** BetterSPICE's convergence doctor retries a run that failed to converge. It is on by default, so the table shows BetterSPICE both ways. Default runs that carried the doctor's note: 2 in four passes. Analyses that ran with the rescue and failed without it: 2, so the two columns differ only there. ngspice and LTspice apply their own built-in convergence aids, which cannot be switched off from this tool.
- **LTspice outputs fewer signals than ngspice** on some decks (merged and renamed nets), which is why its "signals compared" counts are lower. They are listed as missing, not failed.
- **Timeouts.** Every run had a 180 s limit. The notes of each run are in `results.json` under `meta.notes`.
- **LTspice was not rerun.** LTspice was not run again for this page, because LTspice.exe is no longer run on this PC. Its column holds the runs of 8 November 2026 for the analyses whose netlist is byte for byte the same as then: 319 of 604 in the verify suite and 359 of 457 in the examples at reltol 1e-6, 319 of 604 and 359 of 457 at default options. The other analyses are new since then, or their netlist changed with the exporter, and they are marked not rerun: they are left out of every LTspice count, so the LTspice column is a subset and its counts say of how many. Where the waveforms of 8 November 2026 were kept (the verify suite), LTspice is compared with this run's ngspice and BetterSPICE results. Where only the comparison was kept (the examples), LTspice against ngspice is the comparison of 8 November 2026 on the same netlist, and BetterSPICE against LTspice is not counted.
- **Wall times** include process start, JSON writing for BetterSPICE and ngspice, and raw file writing for LTspice. The PC ran other jobs.
- **Sample.** 271 verify-suite circuits are mostly single devices and small test circuits. The 193 example circuits are small to medium (the longest BetterSPICE run took 107 s). Neither set contains a large, stiff, mixed-signal design, which is where convergence differences between simulators usually show.
- **Vendor models:** 12 fixtures only, run on 8 November 2026.
- **QSPICE** was not available.

## Reproduce

```
cargo build --release -p bs-cli
cargo build --release -p bs-verify --example decks
python tools/robustness/robust.py decks verification/circuits
python tools/robustness/robust.py decks --all examples --out decks_examples.json
python tools/robustness/robust.py run --mode tight --sims bs,bn,ng
python tools/robustness/robust.py run --mode default --sims bs,bn,ng
python tools/robustness/robust.py ltreuse --mode tight --old-work <earlier work> --old-dir tight --old-decks decks_verify.json --old-results <earlier results.json> --old-set verify:tight
python tools/robustness/robust.py refine --mode tight
python tools/robustness/robust.py report --mode tight --out results_tight.json
python tools/robustness/summarize.py --set verify:tight=results_tight.json ... --out tools/robustness/results.json
python tools/robustness/gen_doc.py --readme readme-table.md
```

The examples take `--tag examples --decks decks_examples.json` on every step. Environment variables: `CARGO_TARGET_DIR` and `ROBUST_PROFILE` (`bspice.exe` is in `<dir>/<profile>/`, default `release`), `ROBUST_RUN_LTSPICE=1` (lets the tool start LTspice, off by default), `ROBUST_WORK` (outputs, large: the examples take 20 GB or more of raw and cached waveforms), `ROBUST_TIMEOUT` (seconds per run), `LTSPICE` (path of `LTspice.exe`).
