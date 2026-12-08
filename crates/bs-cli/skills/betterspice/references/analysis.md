# Analyses, measurements and checks

## simulate (and run_analysis, which also shows the result in the app's Analysis view)

| analysis | arguments | result |
|---|---|---|
| `op` | none | DC operating point: every net voltage and part current |
| `tran` | `stop` (s), `maxStep` (s), `start` | waveforms over time |
| `ac` | `source` (the source part id), `fStart`, `fStop`, `ptsPerDec` | magnitude (dB) and phase per signal |
| `dc` | `source`, `start`, `stop`, `step` | a sweep of that source's value |
| `noise` | `out` (net), `source`, `fStart`, `fStop`, `ptsPerDec` | output and input-referred noise density, each part's share, rms totals |
| `pz` | `out`, `source` | poles and zeros of V(out) / source, in rad/s with Hz and Q |
| `loopgain` | `at` (the break point), `fStart`, `fStop`, `ptsPerDec` | loop gain, crossover, phase and gain margin |
| `tf` | `source`, `out` | DC transfer function: gain V(out)/V(source), input resistance at the source, output resistance at out, V(out) at the operating point |
| `four` | `freq` (Hz), `out`, `harmonics`, `grid`, `periods`, `settle` | Fourier table of the last whole `periods` periods: harmonics 1..N with magnitude and phase, normalised values and THD |

Times and frequencies are plain numbers in seconds and hertz (`0.005`, `1e6`). The result is a summary per signal
(final, min, max, mean, rms, pp, points); `get_waveform` gives samples, `get_measurements` the table.
`tf` and `four` return their numbers in the answer itself (there is no waveform to fetch), and `--out csv` is refused
for them: use the JSON output.
A circuit that needed convergence help says which setting worked (`get_diags`, W_CONVERGENCE_AIDS).

## measure

`measurements`: a list of `{name, kind, signal, ...}` evaluated on the last result. Optional `min` / `max` give PASS or
FAIL. `save: true` stores them in the circuit (then `measure` with no arguments re-evaluates them).

- Transient: `rise`, `fall` (`low`, `high` levels as fractions), `overshoot`, `settling` (`band`), `ripple`, `delay`
  (`signal2`), `freq`, `duty`, `min`, `max`, `mean`, `rms`, `pp`, `final`, `at` (`at` = time), `efficiency`
  (`signal2`); `from` / `to` limit the window.
- AC: `gain` and `phase` (`at` = frequency), `bw3db`, `ugf`, `phase_margin`, `gain_margin`.

Example on an AC result: `{"measurements": [{"name": "fc", "kind": "bw3db", "signal": "V(OUT)"},
{"name": "g1k", "kind": "gain", "signal": "V(OUT)", "at": 1000}]}`.

## Checks

- `tolerance`: repeat an analysis with part values varied inside their tolerances, `mode: "mc"` (Monte Carlo, `runs`,
  `seed`) or `"worst"`. Parts take `p.tol` in percent (resistors default 1 %, capacitors 10 %, inductors 20 %). Returns
  per measurement the nominal, mean, sigma, min, max, yield and each part's share.
- `verify_circuit`: the same circuit in BetterSPICE and in ngspice, compared per analysis and signal. Parts ngspice
  cannot simulate (microcontrollers and other behavioural blocks) are reported as not comparable, not as failures.
- `get_report`: one HTML file (prints to PDF) with the schematic, part list, analyses, measurements and diagnostics.
- `temp_sweep`: an analysis repeated over temperature.
