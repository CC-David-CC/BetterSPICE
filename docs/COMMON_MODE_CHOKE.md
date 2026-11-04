# Common-mode choke characterised from its curves (`cmc`)

The `cmc` part (pins a1 b1 a2 b2, dots at a) stays the simple model by default: two coupled inductors, `l` (1 mH), `k` (0.995), `dcr`. With no curve entered nothing changes. New: an optional table of the datasheet curves, stored on the part, that the engine fits to a passive RLC network and runs in the live view and in Simulate.

Code: `crates/bs-engine/src/devices/ext/cmc_curve.rs` (fit, device, ngspice export), `ui/src/editor/cmc.ts` (table reading), `ui/src/panels/inspector/CmcCurves.tsx` (inspector box and plot). Tests: `crates/bs-engine/tests/cmc_curve.rs`, `ui/tests/cmc-curve.test.mjs`, `verification/circuits/cmc_curve_*.bsc`.

## Input

| key | rows | meaning |
|---|---|---|
| `zcm` | `[f, \|Z\|]` or `[f, \|Z\|, R, X]` | impedance of one winding with both windings driven alike (common mode), Hz and ohm |
| `zdm` | same | impedance of the two windings in series, opposed (differential mode); optional |
| `lidc` | `[I, L]` | inductance against DC current per winding, A and H; optional |

The inspector reads a pasted table or a CSV file: tab, comma, semicolon or space separated, a header line is skipped, cells may carry units (`100kHz`, `2.2kΩ`, `47µH`) and the column units are chosen beside the box (Hz to GHz, mΩ to MΩ, mA, A, nH to H). Columns: `f |Z|`, `f R X` (|Z| computed) or `f |Z| R X`. Any number of points on any (log-spaced or not) grid. Refused with a message that names the row: fewer than 5 points, frequency not rising or not above 0, |Z| zero or negative, R negative, R and X that do not match |Z|, less than one decade.

## The network

Per winding: `Rdc`, then the differential-mode network `Zo`, then an ideal 1:1 onto a common node M where the common-mode network `Zm` hangs to ground. Differential current leaves M alone, so each winding sees `Rdc + Zo` (the pair `2 (Rdc + Zo)` = `zdm`). Common-mode current puts `2 i` through `Zm`, so each winding sees `Rdc + Zo + 2 Zm` (= `zcm`). Without `zdm`, `Zo` is the leakage `(1 − k)/(1 + k)` of the low-frequency common-mode inductance. `Zo` and `Zm` are Foster networks: a series of cells, each a resistor, an inductor and a capacitor in parallel, so every element is positive: the network is passive and its poles are in the left half plane for any data. Up to 4 cells (common mode) and 3 (differential mode).

## The fit

The cells are fitted by Levenberg-Marquardt on `ln |Z|` and the phase, with the logarithm of each element as the unknown, one cell at a time (several starting places for each, best kept, then all polished) until the magnitude error is below 0.6 dB rms. The target is the table on a denser log grid (8 per decade, interpolated in log-log). The error reported (rms and worst, dB) is measured at your own points.

**Phase from a magnitude.** A plot gives |Z| only. The phase is rebuilt as the minimum-phase one by Bode's gain-phase relation, `φ(ω0) = (1/π) ∫ (d ln|Z| / d ln ω) ln coth(|ln ω − ln ω0| / 2) d ln ω`, with |Z| piecewise linear in log-log and the end slopes continued; a passive impedance without delay is minimum phase. On a synthetic impedance of two resonances the rebuilt phase is within 2.3° over 10 kHz to 300 MHz (test `the_phase_of_a_minimum_phase_impedance...`). The inspector says so when it was used. Rows with R and X give the phase directly.

**Between the points.** A fit that is good at the points can still swing between them: the report gives the largest distance of the fitted curve from the straight line joining neighbouring points and where; the inspector warns above 6 dB. With a table of 8 to 12 points over 5 decades this is real (the test table gives 17 dB near 270 MHz); add points near the resonances.

## Inductance against DC current

`L(i) = Ls + (L0 − Ls)(1 + (i/I0)^n)^(−(n+1)/n)` (the knee law of the transformer core, `docs/TRANSFORMER.md`), fitted to the table by a grid and then coordinate refinement. It replaces the inductor of the first common-mode cell with a flux function `λ(i)` of its own current, so the choke saturates when common-mode DC flows (the table's current is per winding, the branch carries both). A synthetic curve is recovered to 0.00 % rms; the AC impedance at 100 kHz follows `L(I)/L0` within 0.9 % at 1 A, 1.7 % at 2 A and 2.7 % of the ratio at 4 A per winding.

## Both engines

`export.rs` writes the same network (resistor, capacitor and inductor per cell, 1 µΩ in series with each inductor as the engine has, a VCVS and a CCCS for the 1:1; a gyrator with a `q = λ(v)` capacitor for the saturating inductor), and, with no table, the plain coupled inductors (`cmc` was not exported before). `bspice verify`: `cmc_curve_100k`, `_1m`, `_10m` (a sine through the choke in time at 100 kHz, 1 MHz and 10 MHz, the 1 MHz one also AC) and `_sat` (6 A of common-mode DC with a ripple) all pass, see the report for the numbers.

## Limits

Magnitude-only tables: phase is an assumption (minimum phase). The fit can swing between points of a sparse table (reported). No hysteresis, no frequency dependence of the saturation, `L(I)` acts at all frequencies. `lidc` is per-winding common-mode current: a choke saturating from unbalanced differential current is not modelled. Datasheets were not downloaded for this work (a download needs the owner's own go-ahead in the chat); the reference tables in the tests are synthetic, generated from a known network and labelled so.
