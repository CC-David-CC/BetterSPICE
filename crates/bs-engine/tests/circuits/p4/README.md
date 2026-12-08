# P4 derating test fixtures (`crates/bs-engine/tests/circuits/p4/`)

Tiny circuits with a closed-form stress, used by `crates/bs-engine/tests/it/derate.rs` (P4 derating and smoke report).
A rating is a part-level note (`prated`, `vwork`, `vrmax`, `ifmax`, `imax`), outside `p`, as `stress::rating` reads it.
Every figure below is closed form, or exact by KCL where noted.

| file | circuit | rating note | expected figure | expected percent | expected state (limit 80) |
|---|---|---|---|---|---|
| `r_pass.bsc` | V1 10 V across R1 1 kOhm | R1 `prated` 0.2 W | P = V^2/R = 0.1 W | 50.000 % | PASS |
| `r_derate.bsc` | V1 8.5 V across R1 1 kOhm | R1 `prated` 0.085 W | P = 8.5^2/1000 = 0.07225 W | 85.000 % | DERATE (PASS at limit 90) |
| `r_smoke.bsc` | V1 10 V across R1 1 kOhm | R1 `prated` 0.05 W | 0.1 W | 200.000 % | SMOKE |
| `r_edge.bsc` | V1 10 V across R1 1 kOhm | R1 `prated` 0.1 W | 0.1 W | 100.000 % | DERATE (not SMOKE: the over test is `>`) |
| `c_over.bsc` | V1 12 V across C1 1 uF | C1 `vwork` 6.3 V | 12 V | 190.476190 % | SMOKE |
| `d_forward.bsc` | I1 0.5 A through D1 (KCL) | D1 `ifmax` 0.2 A | 0.5 A | 250.000 % | SMOKE |
| `led_over.bsc` | I1 0.05 A through D1 LED (KCL) | D1 `ifmax` 0.025 A | 0.05 A | 200.000 % | SMOKE |
| `d_reverse.bsc` | V1 5 V with D1 backwards | D1 `vrmax` 3 V | 5 V reverse | 166.666667 % | SMOKE |
| `q_imax.bsc` | I1 forces 0.25 A into Q1's drain (KCL) | Q1 `imax` 0.2 A | 0.25 A (solver 0.2499999906 A) | 125.000 % | SMOKE |
| `unrated.bsc` | V1 5 V, R1 1 kOhm, C1 1 uF in parallel | none | - | - | C1, R1, V1 each a "no rating" row; no rated row |
| `rc_step.bsc` | V1 10 V, R1 1 kOhm, C1 1 uF `ic` 0, series; tran 10 ms / 1e-5 | R1 `prated` 0.2 W, C1 `vwork` 6.3 V | tau = 1 ms; R peak at the first sample t0 = 1e-7 s: 0.1 e^(-2 t0/tau) = 0.099980 W; C peak at the last sample t = 10 ms: 10(1-e^-10) = 9.999546 V | R 49.990 %, C 158.723 % | R PASS at t0, C SMOKE at 10 ms |

The op of `rc_step.bsc` is the DC steady state (C1 at 10 V), not the run's first instant; the derating test reports the
transient alone for the time-of-peak case and separately checks that the op wins when both results are passed.

All eleven `.bsc` files pass `bspice validate` and `bspice op` with the engine's own code (probe with the shared CLI; see
`agents\W75-p4-tests\REPORT.md`).
