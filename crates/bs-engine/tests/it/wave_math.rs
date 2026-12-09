//! Waveform math (tracker item P1, BRIEF-P1 step 2): `ddt`, `integ`, `avg`, `rms`, `db` and `xy` as signal
//! functions, on closed-form signals whose values are known exactly.
//!
//! This file is the build contract for `crates/bs-engine/src/wavemath.rs` (registered by `pub mod wavemath;` in
//! `src/lib.rs`, after `types` in that alphabetical list). The module is one file, pure Rust, no new dependency, no
//! clock, no filesystem: it builds for wasm32-unknown-unknown. The signatures, the grammar, the formulas, the units,
//! the errors and the edge cases below are what the tests compile and check against; `notes/baseline-P1/survey.md`
//! is the design behind them (its API, with two corrections noted in its section numbers: `parse` returns
//! `Vec<Diag>` like every analysis here, and `Wave::Xy` also carries `y_name`, which the survey's section 4.4 JSON
//! needs).
//!
//! ## Public API
//!
//! ```ignore
//! /// Parse one expression. No run needed: an unknown function, an unbalanced or missing parenthesis, an empty
//! /// expression or a missing argument is a parse error.
//! pub fn parse(src: &str) -> Result<Expr, Vec<Diag>>;
//!
//! /// One user-supplied name against one finished run: a plain signal name (as today), or an expression.
//! /// This is the call the wiring makes: it parses the name and evaluates it.
//! pub fn eval<'a>(run: &'a Waves, name: &str) -> Result<Wave<'a>, Vec<Diag>>;
//!
//! pub struct Expr { /* private: the parsed call tree */ }
//! impl Expr {
//!     /// The signal names the expression reads, as written and in the order they appear (for `--probes`: the
//!     /// columns the run must keep before the expression is evaluated).
//!     pub fn refs(&self) -> Vec<String>;
//! }
//!
//! pub enum Wave<'a> {
//!     /// One value per x sample of the run: y.len() == run.t.len(), over the run's own x axis.
//!     Series { name: String, unit: String, y: Cow<'a, [f64]> },
//!     /// xy(a,b): a curve of pairs, not a function of the x axis.
//!     Xy { name: String, x_name: String, y_name: String, x_unit: String, y_unit: String, x: Vec<f64>, y: Vec<f64> },
//! }
//! ```
//!
//! A plain signal name borrows the run's column (`Cow::Borrowed`); an expression allocates one value per sample
//! (`Cow::Owned`). `Series`, `Waves` and `Diag` are the existing engine types.
//!
//! ## Grammar
//!
//! ```text
//! expr    := call | operand
//! call    := ("ddt" | "integ" | "avg" | "rms" | "db") "(" expr ")"
//!          | "xy" "(" expr "," expr ")"                         (only as the whole expression)
//! operand := a signal name (see below)
//! ```
//!
//! Function names are case-insensitive (`ddt`, `DDT`); whitespace around tokens is ignored. `xy` is allowed only at
//! the top of the expression: `ddt(xy(V(A),V(B)))`, `db(xy(...))` and `xy(...) + 1` are refused by `parse` with
//! `E_PARAM`. The other five nest freely to 32 levels; deeper is `E_PARAM`, so an agent-typed string cannot overflow
//! the stack. `+ - * /`, unary minus, brackets, decimal numbers and quoted series names are the survey's optional
//! arithmetic layer (survey section 4, item 6): a builder may add them and keep these cases unchanged, but THIS
//! contract does not require them and the tests below do not pin them (BRIEF-P1 step 2 calls them optional).
//!
//! ## Signal names
//!
//! A name is resolved exactly as `four::signal_values` resolves one today (survey section 1.4): an exact series name
//! (`V(OUT)`, `I(R1)`, `@M1[rpm]`), the difference `V(a,b)` of two nets, or a bare net name (`OUT` -> `V(OUT)`);
//! matching is case-insensitive. The resolved series supplies the values and the unit.
//!
//! ## Domain: transient waveform math
//!
//! `ddt`, `integ`, `avg` and `rms` need a time axis: `run.x_name` empty or `"time"` (the existing
//! `measure::is_time_axis` rule). On a DC sweep (`x_name` = the swept source id) they are `E_PARAM` whose message
//! says the operator needs a transient (survey sections 3.4.1 and 4.9). `db` needs no time axis: it is sample-wise,
//! so it works on a DC sweep and on a single sample (an AC series is already in dB, so `db(V(OUT))` on an AC result
//! is the identity on `mag_db`, done by the wiring, not here).
//!
//! ## Discretisation on the run's own x axis
//!
//! `run.t` must be strictly increasing and every series must have exactly one value per sample; the steps
//! `h_k = t_k - t_{k-1}` are the real ones (a transient's grid is not uniform: breakpoints, adaptive steps).
//!
//! * `ddt(x)` - derivative w.r.t. the x axis, second order and exact for a quadratic. n >= 3:
//!   interior k, with `h0 = t[k]-t[k-1]` and `h1 = t[k+1]-t[k]`,
//!   `-h1/(h0(h0+h1)) y[k-1] + (h1-h0)/(h0 h1) y[k] + h0/(h1(h0+h1)) y[k+1]`;
//!   first sample, with `h0 = t1-t0`, `h1 = t2-t1`,
//!   `-(2h0+h1)/(h0(h0+h1)) y0 + (h0+h1)/(h0 h1) y1 - h0/(h1(h0+h1)) y2`;
//!   last sample mirrored, with `h0 = t[n-2]-t[n-3]`, `h1 = t[n-1]-t[n-2]`,
//!   `h1/(h0(h0+h1)) y[n-3] - (h0+h1)/(h0 h1) y[n-2] + (h0+2h1)/(h1(h0+h1)) y[n-1]`.
//!   n == 2: the secant `(y1-y0)/(t1-t0)` at both samples (first order, documented). n < 2: `E_PARAM`.
//! * `integ(x)` - cumulative trapezoid from t0: `I[0] = 0`, `I[k] = I[k-1] + (y[k-1]+y[k])/2 * h_k`. Exact for a
//!   constant and for data linear between samples; otherwise second order.
//! * `avg(x)` - running time-weighted mean from t0: `A[0] = y[0]`, `A[k] = I[k]/(t[k]-t[0])` with the integral
//!   above. Not a window and not a period average: the divisor is the x elapsed since the first sample.
//! * `rms(x)` - running RMS from t0: `R[0] = |y[0]|`, `R[k] = sqrt(I2[k]/(t[k]-t[0]))`, `I2` the trapezoid
//!   integral of y^2. A sine of amplitude A over whole periods gives A/sqrt(2). At the last sample the running
//!   `avg`/`rms` must equal the `mean`/`rms` measurement over the whole run (`measure::mean_rms`).
//! * `db(x)` - `20*log10|x|`, clamped from below at -400 dB: x = 0 and |x| < 1e-20 give exactly -400.0, the sign is
//!   dropped, NaN in gives NaN out. The floor keeps a zero crossing finite in JSON (a `-inf` cannot be written) and
//!   on a plot axis.
//! * `xy(a,b)` - a curve of pairs on the same sample grid: x from `a`, y from `b`, one value per sample each. No x
//!   axis is attached; the wiring returns the two arrays.
//!
//! ## Names and units of the result
//!
//! `Wave::Series.name` is the resolved series name for a plain operand (`V(OUT)` for `V(OUT)`, `OUT` or `v(out)`,
//! `V(A,B)` for a difference, `@M1[rpm]`) and the trimmed source text for a function call (`ddt(V(OUT))`,
//! `db(ddt(V(OUT)))`). `Wave::Xy` carries the trimmed expression text in `name` and the operand names in `x_name` /
//! `y_name`. Units compose:
//!
//! | expression | unit |
//! |---|---|
//! | `ddt(x)` | `x.unit + "/s"` (`V/s`, `A/s`) |
//! | `integ(x)` | `"C"` when `x.unit` is `"A"`, else `x.unit + "*s"` (`V*s`) |
//! | `avg(x)`, `rms(x)` | `x.unit` unchanged |
//! | `db(x)` | `"dB"` |
//! | `xy(a,b)` | x: `a.unit`, y: `b.unit` |
//!
//! ## Errors
//!
//! Every failure is `Err(Vec<Diag>)` with one `E_PARAM` `Error` (the style of `four.rs` and `measure.rs`): `message`
//! names the bad function, name or axis; `fix` is one action. Cases: an unknown function (the message names it and
//! the fix lists the six), unbalanced or missing parentheses, an empty expression or argument, `xy` not at the top,
//! more than 32 nested calls (parse); a signal the run does not have (the fix lists the run's signals), a series
//! whose length differs from `run.t`, an x axis that does not strictly increase, a non-time axis for
//! ddt/integ/avg/rms, and fewer than 2 samples for ddt/integ/avg/rms (eval). Never a panic: a one-sample run, an
//! empty run or a NaN column is a Diag or a NaN value, as documented.
//!
//! ## Where it must be wired (the builder's other files; not this test)
//!
//! * `measure` signal: `measure::eval_with_diags` (`Data::Waves`) - a signal that is no series of the run is
//!   evaluated with `wavemath::eval` and the resulting series goes through the same kind code. `avg`/`rms` stay
//!   running-from-t0: the measurement's `from`/`to` windows the computed waveform, not the operator.
//! * `get_waveform` (`bs-cli/src/mcp.rs` `waveform()`, `app_cmd`, probe names): a name that is no series is
//!   evaluated; `Wave::Series` -> `{name, unit, x, y, xName}`; `Wave::Xy` -> `{name, unit:"", xName, yName, x, y}`
//!   (the two arrays a plot needs, no time axis). `bs-cli` can deserialize the stored result into `Waves` and call
//!   `eval`; no JSON entry point is required in the engine.
//! * `bspice tran --out`: expression names in `--out` / probes become extra columns of the CSV/JSON after the run;
//!   `parse(..).refs()` names the series the pre-run `--probes` mask must keep; an `xy` name is a curve, so `--out
//!   csv` refuses it with `E_FORMAT` pointing at `--out json` (the `sens`/`four` precedent), and the JSON carries it
//!   under a `curves` array next to `series`.
//! * `crates/bs-verify/src/report.rs` `probe_values`: a probe name that is no series resolves through `eval`; a bad
//!   name stays `None` and the existing "no waveform" row.
//! * WASM: the export below.
//!
//! ## The WASM export (documented plan; the native tests are the contract)
//!
//! The WASM test needs the built package, `ui/src/engine/wasm/pkg` (built by `scripts/build-wasm.ps1`), and lives in
//! `ui/tests/*.test.mjs`; no UI work is in this worker's slice and the package is absent from this worktree. So the
//! wasm32 half is proven by the package build plus a Node run recorded in `REPORT-P1` (the survey's section 5.3
//! pattern), and the native tests below are the contract the export wraps. The export the builder adds to
//! `crates/bs-wasm/src/lib.rs`, in the style of `fourier` / `tranArrays`:
//!
//! ```ignore
//! #[wasm_bindgen]
//! pub fn wavemath(t: &[f64], series: &Array, name: &str) -> Result<String, JsValue>
//! // t: the run's x axis (Float64Array); series: JS array of {name, unit, values: Float64Array}
//! // returns the JSON text of the evaluated Wave:
//! //   {"kind":"series","name":"ddt(V(OUT))","unit":"V/s","x":[...],"y":[...]}
//! //   {"kind":"xy","name":"xy(V(A),V(B))","xName":"V(A)","yName":"V(B)","xUnit":"V","yUnit":"V","x":[...],"y":[...]}
//! // errors: the existing EngineError with the Diags (`throw`)
//! ```
//!
//! The Node test to add with it (`ui/tests/wave-math.test.mjs`, the pattern of `tran-all-big.test.mjs`: skip when the
//! package is absent, else `import` it and check): build a 1 kHz sine and its cosine as typed arrays, call
//! `wavemath` for `ddt(V(S))`, `integ(V(S))`, `avg(V(S))`, `rms(V(S))` and `xy(V(S),V(C))`, parse the JSON and check
//! the same closed forms and tolerances as T1, T3, T4, T5 and T9 below. Build: `cargo build -p bs-wasm --target
//! wasm32-unknown-unknown --features engine`, then `wasm-bindgen <target>/wasm32-unknown-unknown/debug/bs_wasm.wasm
//! --out-dir <pkg> --target web`, then `node --test <the node test>` with the package path in the environment.
//!
//! ## The cases
//!
//! | # | test | closed form | tolerance |
//! |---|---|---|---|
//! | T1 | `ddt` of a sine | `A w cos(wt)` at every sample | `A w^3 h^2/2` (second order) |
//! | T2 | `integ` of a constant | `c (t-t0)`, unit C / V*s | 1e-12 relative (exact for a constant) |
//! | T3 | `integ` of a sine | `A (1-cos(wt))/w` | `A w h^2/4` (trapezoid) |
//! | T4 | `avg` of a sine / constant | 0 over whole periods / c | 1e-9 V / 1e-12 (periodic cancellation) |
//! | T5 | `rms` of a sine / constant | `A/sqrt(2)` / `|c|` | 1e-9 V / 1e-12 |
//! | T6 | running from t0 | `(1-cos wt)/(wt)`, `sqrt(1/2 - sin 2wt/(4wt))` | 1e-5 (trapezoid, h = 1 us) |
//! | T7 | `db` of an RC low-pass at fc | `20 log10(1/sqrt 2)` = -3.0103 dB | 1e-6 dB (AC solve, f64) |
//! | T8 | `db` of a transient, the floor | 20 dB at 10 V, -6.0206 dB at -0.5 V, -400 dB at 0 | 1e-6 dB / exact |
//! | T9 | `xy(sin, cos)` | points on the unit circle | 1e-12 (trig identity, f64) |
//! | T10 | non-uniform grid with breakpoints | the sine's closed forms plus quadratic/linear exactness | bounds computed from the grid |
//! | T11 | bad expressions | one E_PARAM Diag naming the bad thing, with a fix | - |
//! | T12 | nested `db(ddt(x))` | `20 log10|A w cos(wt)|` | 0.01 dB (inner O(h^2) through the log) |
//! | T13 | a signal name alone | the series itself, borrowed (Cow::Borrowed), bare/lower-case too | exact |
//! | T14 | short runs | n = 2 secant/trapezoid; n = 1 is E_PARAM | 1e-15 |
//! | T15 | a real engine transient (vpwl divider) | piecewise-linear closed forms on the engine's grid | 1e-6 / 1e-3 |
//! | T16 | `parse(...).refs()` | the signal names in order | exact |
//! | T17 | avg/rms equal the measure kinds | the running series at its last sample | 1e-12 (same trapezoid) |

use crate::common;
use bs_engine::analysis;
use bs_engine::diag::{codes, Severity};
use bs_engine::measure;
use bs_engine::wavemath::{self, Wave};
use bs_engine::{Diag, Series, Waves};
use common::*;
use std::borrow::Cow;

/// The sine the discretisation tests use: 2 V amplitude at 1 kHz.
const A: f64 = 2.0;
const F: f64 = 1.0e3;

fn omega() -> f64 {
    2.0 * std::f64::consts::PI * F
}

/// One run with one series over an explicit x axis (a transient: x_name "time").
fn wave_run(t: Vec<f64>, name: &str, unit: &str, values: Vec<f64>) -> Waves {
    wave_run_many(t, vec![series(name, unit, values)])
}

/// One run with several series, all on the same x axis ("time").
fn wave_run_many(t: Vec<f64>, series: Vec<Series>) -> Waves {
    wave_run_axis("time", t, series)
}

/// One run with an explicit x axis name (`"time"`, `"f"`, or a swept source id).
fn wave_run_axis(x_name: &str, t: Vec<f64>, series: Vec<Series>) -> Waves {
    Waves { t, series, x_name: x_name.into(), diags: Vec::new() }
}

fn series(name: &str, unit: &str, values: Vec<f64>) -> Series {
    Series { name: name.into(), unit: unit.into(), values }
}

/// The pieces of a one-waveform result; panics on a curve.
#[track_caller]
fn one<'a>(w: Wave<'a>) -> (String, String, Cow<'a, [f64]>) {
    match w {
        Wave::Series { name, unit, y } => (name, unit, y),
        Wave::Xy { .. } => panic!("expected one waveform, got a curve of x/y pairs"),
    }
}

/// The pieces of a curve result; panics on a waveform.
struct Curve {
    name: String,
    x_name: String,
    y_name: String,
    x_unit: String,
    y_unit: String,
    x: Vec<f64>,
    y: Vec<f64>,
}

#[track_caller]
fn curve(w: Wave<'_>) -> Curve {
    match w {
        Wave::Xy { name, x_name, y_name, x_unit, y_unit, x, y } => Curve { name, x_name, y_name, x_unit, y_unit, x, y },
        Wave::Series { .. } => panic!("expected a curve of x/y pairs, got one waveform"),
    }
}

/// A uniform grid of `periods` periods of the 1 kHz sine, `h` seconds a step.
fn uniform_grid(h: f64, periods: f64) -> Vec<f64> {
    let n = (periods / (h * F)).round() as usize + 1;
    (0..n).map(|k| k as f64 * h).collect()
}

/// A non-uniform grid: steps cycle 1, 8, 3, 6, 2 us (a stand-in for a transient's adaptive grid, breakpoints
/// included). Not a whole number of periods, so the period tests stay on the uniform grid.
fn breakpoint_grid(max_t: f64) -> Vec<f64> {
    const STEPS: [f64; 5] = [1e-6, 8e-6, 3e-6, 6e-6, 2e-6];
    let mut t = vec![0.0];
    let mut x = 0.0;
    let mut k = 0usize;
    loop {
        let next = x + STEPS[k % STEPS.len()];
        if next > max_t {
            break;
        }
        x = next;
        t.push(x);
        k += 1;
    }
    t
}

/// One `E_PARAM` error Diag, with a non-empty message and fix.
#[track_caller]
fn one_error(d: Vec<Diag>) -> Diag {
    assert_eq!(d.len(), 1, "one diagnostic, got {d:?}");
    let d = d.into_iter().next().expect("one diag");
    assert_eq!(d.severity, Severity::Error, "severity of {d:?}");
    assert_eq!(d.code, codes::E_PARAM, "code of {d:?}");
    assert!(!d.message.trim().is_empty(), "the message says what is wrong: {d:?}");
    assert!(!d.fix.trim().is_empty(), "the fix says what to do: {d:?}");
    d
}

#[track_caller]
fn parse_err(src: &str) -> Diag {
    match wavemath::parse(src) {
        Ok(_) => panic!("{src} should not parse"),
        Err(d) => one_error(d),
    }
}

#[track_caller]
fn eval_err(run: &Waves, src: &str) -> Diag {
    match wavemath::eval(run, src) {
        Ok(_) => panic!("{src} should not evaluate"),
        Err(d) => one_error(d),
    }
}

// --------------------------------------------------------------------------------------------------- T1: ddt(sin)

/// T1. `ddt(A sin(wt)) = A w cos(wt)` at the sample points, the first and last included.
///
/// Tolerance `A w^3 h^2 / 2`: the three-point formulas are exact for a quadratic and their leading error is
/// `h^2/6 |f'''|` (central) and `h^2/3 |f'''|` (the second-order one-sided ends), with `|f'''| = A w^3`; `h^2 / 2`
/// gives half again of the worst one-sided constant (the measured worst error at h = 5 us is 4.13 V/s of 12566 V/s).
/// 5 periods of a 1 kHz, 2 V sine at 5 us steps: 1001 samples.
#[test]
fn ddt_of_a_sine_is_w_cos_at_every_sample() {
    let h = 5e-6;
    let t = uniform_grid(h, 5.0);
    let values: Vec<f64> = t.iter().map(|&x| A * (omega() * x).sin()).collect();
    let w = wave_run(t, "V(OUT)", "V", values);
    let (name, unit, y) = one(wavemath::eval(&w, "ddt(V(OUT))").expect("ddt(V(OUT)) evaluates"));
    assert_eq!(name, "ddt(V(OUT))");
    assert_eq!(unit, "V/s");
    assert_eq!(y.len(), w.t.len(), "one derivative per sample");
    let tol = A * omega().powi(3) * h * h / 2.0;
    for k in 0..y.len() {
        let want = A * omega() * (omega() * w.t[k]).cos();
        assert!(
            (y[k] - want).abs() <= tol,
            "ddt at t = {:e} s: {} for {} V/s (tolerance {tol:e} V/s, second order in h = {h:e} s)",
            w.t[k],
            y[k],
            want
        );
    }
    // The function names are case-insensitive.
    let (_, _, again) = one(wavemath::eval(&w, "DDT(V(OUT))").expect("DDT is ddt"));
    assert_eq!(&again[..], &y[..], "DDT gives the numbers of ddt");
}

// -------------------------------------------------------------------------------------------- T2: integ(const)

/// T2. `integ(c) = c (t - t0)`: exact, because the trapezoid rule integrates a constant exactly; only f64 rounding
/// is left (allowed 1e-12 relative). The unit says what the integral is: a current integrates to charge ("C"), a
/// voltage to "V*s". Non-uniform grid with breakpoints (steps 1..8 us): the real steps must be used, and an integral
/// that assumed the first step would be wrong here by up to 8x.
#[test]
fn integ_of_a_constant_is_c_times_t() {
    let t = breakpoint_grid(5.0e-3);
    assert!(t.len() > 100, "a real grid has many samples: {}", t.len());
    let i_ma = 1.0e-3;
    let w = wave_run(t.clone(), "I(R1)", "A", vec![i_ma; t.len()]);
    let (name, unit, q) = one(wavemath::eval(&w, "integ(I(R1))").expect("integ(I(R1)) evaluates"));
    assert_eq!(name, "integ(I(R1))");
    assert_eq!(unit, "C");
    assert_eq!(q[0], 0.0, "the integral starts at zero");
    for k in 1..t.len() {
        let want = i_ma * (t[k] - t[0]);
        assert!((q[k] - want).abs() <= 1e-12 * want.abs(), "charge at t = {:e} s: {} for {want} C", t[k], q[k]);
    }
    // A voltage integrates to V*s.
    let v = wave_run(t.clone(), "V(OUT)", "V", vec![3.5; t.len()]);
    let (_, vunit, vi) = one(wavemath::eval(&v, "integ(V(OUT))").expect("integ(V(OUT)) evaluates"));
    assert_eq!(vunit, "V*s");
    let last = *t.last().expect("samples");
    assert!((vi[vi.len() - 1] - 3.5 * last).abs() <= 1e-12 * 3.5 * last, "3.5 V * {:e} s: {}", last, vi[vi.len() - 1]);
}

// ---------------------------------------------------------------------------------------------- T3: integ(sin)

/// T3. `integ(A sin(wt)) = A (1 - cos(wt)) / w` from t0 = 0 (sin starts at 0).
///
/// Tolerance `A w h^2 / 4`: the trapezoid's leading error is `(h^2/12)(f'(t) - f'(0))`, at most `A w h^2 / 6`; the
/// quarter gives half again of that (the measured worst error at h = 5 us is 5.24e-8 V*s of 6.37e-4 V*s).
#[test]
fn integ_of_a_sine_is_one_minus_cos_over_w() {
    let h = 5e-6;
    let t = uniform_grid(h, 5.0);
    let values: Vec<f64> = t.iter().map(|&x| A * (omega() * x).sin()).collect();
    let w = wave_run(t, "V(OUT)", "V", values);
    let (_, unit, i) = one(wavemath::eval(&w, "integ(V(OUT))").expect("integ(V(OUT)) evaluates"));
    assert_eq!(unit, "V*s");
    assert_eq!(i[0], 0.0);
    let tol = A * omega() * h * h / 4.0;
    for k in 1..i.len() {
        let want = A * (1.0 - (omega() * w.t[k]).cos()) / omega();
        assert!((i[k] - want).abs() <= tol, "integ at t = {:e} s: {} for {want} V*s (tolerance {tol:e}, trapezoid h^2)", w.t[k], i[k]);
    }
    // Over whole periods the integral of a sine is 0 again: the h^2 term cancels by periodicity.
    for m in 1..=5 {
        let k = (m as f64 * 1.0e-3 / h).round() as usize;
        assert!((w.t[k] - m as f64 * 1.0e-3).abs() < 1e-15, "sample {k} is a whole period");
        assert!(i[k].abs() <= 1e-9, "integral over {m} period(s): {} V*s", i[k]);
    }
}

// ------------------------------------------------------------------------------------------------- T4: avg

/// T4. `avg` of a sine over whole periods -> 0, of a constant -> the constant, and `avg` is running from t0 (its
/// first sample is the sample itself).
///
/// Tolerance 1e-9 V over whole periods: the trapezoid's `h^2` term is `(h^2/12)(f'(T) - f'(0))` and `f' = A w cos`
/// is equal at both ends of every whole period, so it cancels and only O(h^4) and f64 rounding remain (the measured
/// error is below 1e-15 V of a 2 V sine). A constant is exact for the trapezoid (allowed 1e-12 relative).
#[test]
fn avg_of_a_sine_over_whole_periods_is_zero() {
    let h = 5e-6;
    let t = uniform_grid(h, 5.0);
    let values: Vec<f64> = t.iter().map(|&x| A * (omega() * x).sin()).collect();
    let w = wave_run(t, "V(OUT)", "V", values);
    let (name, unit, a) = one(wavemath::eval(&w, "avg(V(OUT))").expect("avg(V(OUT)) evaluates"));
    assert_eq!(name, "avg(V(OUT))");
    assert_eq!(unit, "V", "an average keeps the unit of its signal");
    assert_eq!(a[0], 0.0, "avg at t0 is the first sample (sin 0 = 0), not a 0/0 division");
    for m in 1..=5 {
        let k = (m as f64 * 1.0e-3 / h).round() as usize;
        assert!((w.t[k] - m as f64 * 1.0e-3).abs() < 1e-15, "sample {k} is a whole period");
        assert!(a[k].abs() <= 1e-9, "average over {m} whole period(s): {} V", a[k]);
    }
    // A constant averages to itself on the non-uniform grid as well.
    let tc = breakpoint_grid(5.0e-3);
    let v = wave_run(tc.clone(), "V(OUT)", "V", vec![3.5; tc.len()]);
    let (_, _, va) = one(wavemath::eval(&v, "avg(V(OUT))").expect("avg of a constant"));
    assert_eq!(va[0], 3.5, "avg at t0 of a constant is the constant");
    for k in 1..tc.len() {
        assert!((va[k] - 3.5).abs() <= 1e-12 * 3.5, "avg of 3.5 V at t = {:e} s: {}", tc[k], va[k]);
    }
}

// ------------------------------------------------------------------------------------------------- T5: rms

/// T5. `rms(A sin(wt))` over whole periods -> `A/sqrt(2)`; `rms(c) = |c|`; the first sample is `|y0|`.
///
/// Tolerance 1e-9 V over whole periods: `rms = sqrt(avg of sin^2)`, sin^2 has whole periods as well, so the same
/// periodicity cancels the trapezoid's h^2 term (the measured error is below 1e-15 V). A constant is exact.
#[test]
fn rms_of_a_sine_over_whole_periods_is_a_over_sqrt_2() {
    let h = 5e-6;
    let t = uniform_grid(h, 5.0);
    let values: Vec<f64> = t.iter().map(|&x| A * (omega() * x).sin()).collect();
    let w = wave_run(t, "V(OUT)", "V", values);
    let (name, unit, r) = one(wavemath::eval(&w, "rms(V(OUT))").expect("rms(V(OUT)) evaluates"));
    assert_eq!(name, "rms(V(OUT))");
    assert_eq!(unit, "V");
    assert_eq!(r[0], 0.0, "rms at t0 is |y0|");
    let want = A / 2.0f64.sqrt(); // 1.4142135623730951 V
    for m in 1..=5 {
        let k = (m as f64 * 1.0e-3 / h).round() as usize;
        assert!((w.t[k] - m as f64 * 1.0e-3).abs() < 1e-15, "sample {k} is a whole period");
        assert!((r[k] - want).abs() <= 1e-9, "rms over {m} whole period(s): {} for {want} V", r[k]);
    }
    // A constant: the trapezoid of c^2 is exact, so rms = |c|, sign dropped.
    let tc = breakpoint_grid(5.0e-3);
    let v = wave_run(tc.clone(), "V(OUT)", "V", vec![-2.5; tc.len()]);
    let (_, _, vr) = one(wavemath::eval(&v, "rms(V(OUT))").expect("rms of a constant"));
    assert!((vr[0] - 2.5).abs() <= 1e-15, "rms at t0 of -2.5 V: {}", vr[0]);
    for k in 1..tc.len() {
        assert!((vr[k] - 2.5).abs() <= 1e-12 * 2.5, "rms of -2.5 V at t = {:e} s: {}", tc[k], vr[k]);
    }
}

// -------------------------------------------------------------------------------------- T6: running from t0

/// T6. `avg` and `rms` are running from t0, not over a period or a sliding window: at any t a unit sine has
/// `avg = (1 - cos(wt)) / (wt)` and `rms = sqrt(1/2 - sin(2wt)/(4wt))`.
///
/// Tolerance 1e-5 V: the trapezoid's leading error `(h^2/12)(f'(t) - f'(0))/t` with h = 1 us and t >= 0.3 ms is at
/// most 2.3e-6 V (measured), and rms inherits half the relative error of the mean square (measured worst 6.8e-7 V).
#[test]
fn avg_and_rms_run_from_t0() {
    let h = 1e-6;
    let t = uniform_grid(h, 5.0);
    let values: Vec<f64> = t.iter().map(|&x| (omega() * x).sin()).collect(); // 1 V
    let w = wave_run(t, "V(OUT)", "V", values);
    let (_, _, a) = one(wavemath::eval(&w, "avg(V(OUT))").expect("avg(V(OUT)) evaluates"));
    let (_, _, r) = one(wavemath::eval(&w, "rms(V(OUT))").expect("rms(V(OUT)) evaluates"));
    // t = 0.3, 0.7, 1.3 ms: none of them a whole period, so a period average would not fit these numbers.
    for &k in &[300usize, 700, 1300] {
        let tk = w.t[k];
        let want_avg = (1.0 - (omega() * tk).cos()) / (omega() * tk);
        let want_rms = (0.5 - (2.0 * omega() * tk).sin() / (4.0 * omega() * tk)).sqrt();
        assert!((a[k] - want_avg).abs() <= 1e-5, "running avg at t = {tk:e} s: {} for {want_avg} V", a[k]);
        assert!((r[k] - want_rms).abs() <= 1e-5, "running rms at t = {tk:e} s: {} for {want_rms} V", r[k]);
    }
}

// ------------------------------------------------------------------------------------------------ T7: db of an RC

/// T7. `db` of an RC low-pass at its corner is -3.0103 dB (and `db` needs no time axis and no second sample).
///
/// The engine's own AC sweep on R = 1 k, C = 1/(2 pi fc R), fStart = fc: the first grid point is exactly fc and
/// |H(fc)| = 1/sqrt(2); `db` of that linear magnitude is `20 log10(1/sqrt 2) = -3.010299956639812 dB`. The run is
/// one sample on a frequency axis (x_name "f"), which db accepts. Tolerance 1e-6 dB: the AC solve and C are f64
/// (error ~1e-14 dB); a 10 log10 or a |H|^2 wiring is off by 1.5 dB.
#[test]
fn db_of_an_rc_lowpass_at_fc_is_minus_3_0103() {
    let r = 1000.0;
    let fc = 1000.0;
    let c = 1.0 / (2.0 * std::f64::consts::PI * fc * r);
    let cp = format!(r#"{{"c":{c:e}}}"#);
    let circuit = common::net(&[
        ("V1", "vsin", &["IN", "0"], r#"{"amp":1,"freq":1000}"#),
        ("R1", "res", &["IN", "OUT"], r#"{"r":1000}"#),
        ("C1", "cap", &["OUT", "0"], &cp),
    ]);
    let ac = analysis::ac(&circuit, "V1", fc, fc * 10.0, 1).expect("the RC low-pass sweeps");
    assert_eq!(ac.f[0], fc, "the first sweep point is the corner");
    let mag_db = ac.get("V(OUT)").expect("V(OUT) is in the AC result").mag_db[0];
    let linear = 10f64.powf(mag_db / 20.0);
    let w = wave_run_axis("f", vec![fc], vec![series("V(OUT)", "V", vec![linear])]);
    let (name, unit, d) = one(wavemath::eval(&w, "db(V(OUT))").expect("db(V(OUT)) evaluates"));
    assert_eq!(name, "db(V(OUT))");
    assert_eq!(unit, "dB");
    let want = -3.010299956639812; // 20 log10(1/sqrt 2)
    assert!((d[0] - want).abs() <= 1e-6, "db at fc = {fc} Hz: {} for {want} dB (AC magnitude {mag_db} dB)", d[0]);
}

// ------------------------------------------------------------------------------------ T8: db of a transient

/// T8. `db` on a transient signal is `20 log10|x|` sample by sample, with the -400 dB floor at zero (and below
/// 1e-20), the sign dropped; a 10 V sine reads 20.000 dB at its peak, a -0.5 V sample reads -6.0206 dB.
///
/// Tolerance 1e-6 dB: the sine's peak sample is 1.0 to f64 rounding (a 1e-16 error is 1e-15 dB); the exact values
/// are 20 log10(10), 20 log10(0.5) and 20 log10(1e-3) = -60.
#[test]
fn db_of_a_transient_amplitude_and_the_400_db_floor() {
    let h = 5e-6;
    let t = uniform_grid(h, 2.0); // 2 periods, 401 samples
    let values: Vec<f64> = t.iter().map(|&x| 10.0 * (omega() * x).sin()).collect();
    let w = wave_run(t, "V(OUT)", "V", values);
    let (_, _, d) = one(wavemath::eval(&w, "db(V(OUT))").expect("db(V(OUT)) evaluates"));
    // The peak of the sine is at t = 0.25 ms (sample 50): 10 V -> 20 dB.
    let k = (2.5e-4 / h).round() as usize;
    assert!((d[k] - 20.0).abs() <= 1e-6, "db of the 10 V peak: {} dB", d[k]);
    // A constant run covers the sign, the floor and NaN.
    let flat = wave_run(vec![0.0, 1.0, 2.0, 3.0, 4.0], "V(OUT)", "V", vec![0.5, -0.5, 1e-3, 0.0, 1e-30]);
    let (_, _, fd) = one(wavemath::eval(&flat, "db(V(OUT))").expect("db of a flat run"));
    assert!((fd[0] + 6.020599913279624).abs() <= 1e-12, "db of 0.5 V: {}", fd[0]);
    assert!((fd[1] + 6.020599913279624).abs() <= 1e-12, "db drops the sign (-0.5 V): {}", fd[1]);
    assert!((fd[2] + 60.0).abs() <= 1e-12, "db of 1 mV: {}", fd[2]);
    assert_eq!(fd[3], -400.0, "db of 0 is the -400 dB floor, not -inf and not an error");
    assert_eq!(fd[4], -400.0, "db of 1e-30 is clamped to the -400 dB floor");
    // NaN in, NaN out: a bad sample stays visible instead of becoming a plausible-looking number.
    let nan = wave_run(vec![0.0, 1.0], "V(OUT)", "V", vec![f64::NAN, 1.0]);
    let (_, _, nd) = one(wavemath::eval(&nan, "db(V(OUT))").expect("db of a run with a NaN sample"));
    assert!(nd[0].is_nan(), "db of NaN is NaN: {}", nd[0]);
}

// ------------------------------------------------------------------------------------------------ T9: xy(sin, cos)

/// T9. `xy(V(S), V(C))` of a sine and its cosine is the unit circle: every pair satisfies `x^2 + y^2 = 1` to f64
/// rounding (allowed 1e-12), both arrays have one value per sample, and each axis carries its operand's name and
/// unit; the curve is not a waveform with a time axis.
#[test]
fn xy_of_sine_and_cosine_is_the_unit_circle() {
    let h = 5e-6;
    let t = uniform_grid(h, 1.0); // one period, 201 samples
    let s: Vec<f64> = t.iter().map(|&x| (omega() * x).sin()).collect();
    let c: Vec<f64> = t.iter().map(|&x| (omega() * x).cos()).collect();
    let w = wave_run_many(t.clone(), vec![series("V(S)", "V", s), series("V(C)", "V", c)]);
    let crv = curve(wavemath::eval(&w, "xy(V(S), V(C))").expect("xy(V(S), V(C)) evaluates"));
    assert_eq!(crv.name, "xy(V(S), V(C))");
    assert_eq!(crv.x_name, "V(S)");
    assert_eq!(crv.y_name, "V(C)");
    assert_eq!(crv.x_unit, "V");
    assert_eq!(crv.y_unit, "V");
    assert_eq!(crv.x.len(), t.len(), "one x value per sample");
    assert_eq!(crv.y.len(), t.len(), "one y value per sample");
    // The curve is not a function of time: x is the sine's value, not t.
    assert!((crv.x[0] - 0.0).abs() <= 1e-15, "x at t0 (sin 0): {}", crv.x[0]);
    assert!((crv.y[0] - 1.0).abs() <= 1e-15, "y at t0 (cos 0): {}", crv.y[0]);
    for k in 0..t.len() {
        let r2 = crv.x[k] * crv.x[k] + crv.y[k] * crv.y[k];
        assert!((r2 - 1.0).abs() <= 1e-12, "pair {k} at t = {:e} s: x^2 + y^2 = {r2}", t[k]);
    }
}

// ------------------------------------------------------------------- T10: a non-uniform grid with breakpoints

/// T10. A transient's grid is not uniform (breakpoints, adaptive steps). With steps cycling 1, 8, 3, 6, 2 us,
/// `ddt` and `integ` follow their closed forms on the real steps with `h_max = 8 us`; a quadratic is differentiated
/// exactly and a linear function is integrated exactly, so a stencil or trapezoid that assumed one step is caught.
///
/// * sine: ddt within `A w^3 h_max^2 / 2`, integ within `A w h_max^2 / 4` (measured worst: 4.46 V/s and 8.0e-8 V*s).
/// * `t^2` (scaled 1e6): ddt = `2e6 t`, exact for the three-point formulas on any grid; tolerance
///   `1e-9 (1 + |2e6 t|)` for the `eps*|f|/h` cancellation.
/// * `t` (scaled 1e6): integ = `5e5 t^2`, exact for the trapezoid on any grid; 1e-12 relative.
/// * `1e6 t^2`: integ = `1e6 t^3/3`, with the trapezoid's own error `(1e6/6) sum h_k^3` computed from the grid (the
///   bound is the exact leading term for a quadratic; a rule with a wrong step is off by a factor, not by 1 %).
#[test]
fn a_non_uniform_grid_with_breakpoints_uses_the_real_steps() {
    let t = breakpoint_grid(5.0e-3);
    let mut h_max: f64 = 0.0;
    for w2 in t.windows(2) {
        h_max = h_max.max(w2[1] - w2[0]);
    }
    assert!((h_max - 8e-6).abs() < 1e-18, "the grid's largest step: {h_max:e}");
    let mut steps: Vec<i64> = t.windows(2).map(|w2| ((w2[1] - w2[0]) * 1e9).round() as i64).collect();
    steps.sort_unstable();
    steps.dedup();
    assert!(steps.len() >= 4, "the grid is genuinely non-uniform, steps in ns: {steps:?}");
    let sine: Vec<f64> = t.iter().map(|&x| A * (omega() * x).sin()).collect();
    let lin: Vec<f64> = t.iter().map(|&x| 1e6 * x).collect();
    let quad: Vec<f64> = t.iter().map(|&x| 1e6 * x * x).collect();
    let w = wave_run_many(t.clone(), vec![series("V(SIN)", "V", sine), series("V(T)", "V", lin), series("V(T2)", "V", quad)]);
    let (_, _, d) = one(wavemath::eval(&w, "ddt(V(SIN))").expect("ddt on the non-uniform grid"));
    let (_, _, i) = one(wavemath::eval(&w, "integ(V(SIN))").expect("integ on the non-uniform grid"));
    let dtol = A * omega().powi(3) * h_max * h_max / 2.0;
    let itol = A * omega() * h_max * h_max / 4.0;
    for k in 0..w.t.len() {
        let tk = w.t[k];
        let want_d = A * omega() * (omega() * tk).cos();
        assert!((d[k] - want_d).abs() <= dtol, "ddt at t = {tk:e} s (non-uniform): {} for {want_d} V/s (tolerance {dtol:e})", d[k]);
        let want_i = A * (1.0 - (omega() * tk).cos()) / omega();
        assert!((i[k] - want_i).abs() <= itol, "integ at t = {tk:e} s (non-uniform): {} for {want_i} V*s (tolerance {itol:e})", i[k]);
    }
    // A quadratic is exact for the three-point derivative, one-sided ends included.
    let (_, _, dq) = one(wavemath::eval(&w, "ddt(V(T2))").expect("ddt of t^2"));
    for k in 0..w.t.len() {
        let want = 2e6 * w.t[k];
        assert!((dq[k] - want).abs() <= 1e-9 * (1.0 + want.abs()), "ddt(t^2) at t = {:e} s: {} for {want} V/s", w.t[k], dq[k]);
    }
    // A linear function is exact for the trapezoid on any grid.
    let (_, _, il) = one(wavemath::eval(&w, "integ(V(T))").expect("integ of t"));
    for k in 0..w.t.len() {
        let want = 5e5 * w.t[k] * w.t[k];
        assert!((il[k] - want).abs() <= 1e-12 * (1.0 + want.abs()), "integ(t) at t = {:e} s: {} for {want} V*s", w.t[k], il[k]);
    }
    // A quadratic shows the trapezoid's h^2 error, with its own magnitude computed from the grid.
    let (_, _, iq) = one(wavemath::eval(&w, "integ(V(T2))").expect("integ of t^2"));
    let mut sum_h3 = 0.0;
    for k in 1..w.t.len() {
        let h = w.t[k] - w.t[k - 1];
        sum_h3 += h * h * h;
        let want = 1e6 * w.t[k].powi(3) / 3.0;
        let bound = 1e6 * sum_h3 / 6.0;
        assert!((iq[k] - want).abs() <= bound * 1.01 + 1e-12, "integ(t^2) at t = {:e} s: {} for {want} V*s (trapezoid bound {bound:e})", w.t[k], iq[k]);
    }
}

// ----------------------------------------------------------------------------------------------- T11: the errors

/// T11. Every failure is one `E_PARAM` error Diag with a message that names the bad thing and a one-action fix.
///
/// `parse` needs no run and reports the syntax cases; `eval` reports the run cases. The unknown function names
/// itself and the fix lists the six; the unknown signal names itself and the fix names a signal the run has; a
/// non-increasing x axis says the axis must increase; an operator off a time axis says it needs a transient.
#[test]
fn bad_expressions_come_back_as_one_diag_with_a_fix() {
    // Parse-level: unknown function.
    let d = parse_err("foo(V(OUT))");
    assert!(d.message.contains("foo"), "the message names the function: {}", d.message);
    for f in ["ddt", "integ", "avg", "rms", "db", "xy"] {
        assert!(d.fix.contains(f), "the fix lists {f}: {}", d.fix);
    }
    // Missing and empty parts.
    parse_err("ddt(V(OUT)");
    parse_err("");
    parse_err("   ");
    parse_err("ddt()");
    parse_err("xy(V(OUT))");
    parse_err("xy(V(OUT),)");
    // xy is a curve, so it cannot be an operand of anything.
    let d = parse_err("db(xy(V(OUT), V(OUT)))");
    assert!(d.message.contains("xy"), "the message names xy: {}", d.message);
    parse_err("xy(V(OUT), V(OUT)) + 1");
    // Nesting deeper than 32 is refused before it can overflow the stack.
    let mut deep = String::new();
    for _ in 0..40 {
        deep.push_str("ddt(");
    }
    deep.push_str("V(OUT)");
    for _ in 0..40 {
        deep.push(')');
    }
    parse_err(&deep);

    // Run-level: a signal the analysis does not have. The fix names the signals it has.
    let t = uniform_grid(1e-6, 1.0);
    let w = wave_run_many(t.clone(), vec![series("V(OUT)", "V", vec![1.0; t.len()]), series("I(V1)", "A", vec![0.0; t.len()])]);
    let d = eval_err(&w, "ddt(V(NOPE))");
    assert!(d.message.contains("V(NOPE)"), "the message names the signal: {}", d.message);
    assert!(d.fix.contains("V(OUT)"), "the fix names a signal of the run: {}", d.fix);
    // A series whose length differs from the x axis cannot be differentiated or integrated.
    let short = wave_run(breakpoint_grid(1e-5), "V(OUT)", "V", vec![0.0, 1.0]);
    let d = eval_err(&short, "ddt(V(OUT))");
    assert!(d.message.contains("V(OUT)"), "the message names the series: {}", d.message);
    // An x axis that does not strictly increase.
    let bad = wave_run(vec![0.0, 1e-3, 5e-4], "V(OUT)", "V", vec![0.0, 1.0, 2.0]);
    let d = eval_err(&bad, "ddt(V(OUT))");
    assert!(d.message.to_ascii_lowercase().contains("increas"), "the message says the axis must increase: {}", d.message);
    // ddt/integ/avg/rms need time; a DC sweep (x_name = the swept source) is refused, db is not.
    let sweep = wave_run_axis("V1", vec![0.0, 1.0, 2.0], vec![series("V(OUT)", "V", vec![0.0, 1.0, 2.0])]);
    for expr in ["ddt(V(OUT))", "integ(V(OUT))", "avg(V(OUT))", "rms(V(OUT))"] {
        let d = eval_err(&sweep, expr);
        assert!(d.message.to_ascii_lowercase().contains("transient"), "{expr} off a time axis says it needs a transient: {}", d.message);
    }
    let (_, _, sdb) = one(wavemath::eval(&sweep, "db(V(OUT))").expect("db works on a DC sweep"));
    assert!((sdb[2] - 6.020599913279624).abs() <= 1e-12, "db of 2 on a DC sweep: {}", sdb[2]);
    // Fewer than two samples is a Diag for the four time operators, not a 0/0 panic; db is sample-wise.
    let one_point = wave_run(vec![0.0], "V(OUT)", "V", vec![-3.0]);
    for expr in ["ddt(V(OUT))", "integ(V(OUT))", "avg(V(OUT))", "rms(V(OUT))"] {
        eval_err(&one_point, expr);
    }
    let (_, _, d) = one(wavemath::eval(&one_point, "db(V(OUT))").expect("db of one sample"));
    assert!((d[0] - 9.542425094393248).abs() <= 1e-12, "db of -3 V: {}", d[0]);
}

// ------------------------------------------------------------------------------------------------- T12: nesting

/// T12. `db(ddt(V(OUT)))`: the operators nest, the final unit is dB, and the value is `20 log10|A w cos(wt)|`.
///
/// Tolerance 0.01 dB: the inner ddt's second-order error (at most `A w^3 h^2/2 = 4.13 V/s` of 12566 V/s) becomes
/// `20/ln 10 * 3.3e-4 = 0.0029 dB` once inside the logarithm; a swapped operand or a missing abs would be far off.
#[test]
fn db_of_ddt_nests_and_composes_units() {
    let h = 5e-6;
    let t = uniform_grid(h, 5.0);
    let values: Vec<f64> = t.iter().map(|&x| A * (omega() * x).sin()).collect();
    let w = wave_run(t, "V(OUT)", "V", values);
    let (name, unit, d) = one(wavemath::eval(&w, "db(ddt(V(OUT)))").expect("db(ddt(V(OUT))) evaluates"));
    assert_eq!(name, "db(ddt(V(OUT)))");
    assert_eq!(unit, "dB");
    // Samples at 0, 0.1, ..., 0.5 ms: the cosine is 1, 0.809, 0.309, -0.309, -0.809, -1, never zero (db of a zero
    // crossing is the -400 dB floor and has no closed form).
    for &k in &[0usize, 20, 40, 60, 80, 100] {
        let cos = (omega() * w.t[k]).cos();
        let want = 20.0 * (A * omega() * cos).abs().log10();
        assert!((d[k] - want).abs() <= 0.01, "db(ddt) at t = {:e} s: {} for {want} dB", w.t[k], d[k]);
    }
}

// --------------------------------------------------------------------------------------- T13: plain signals

/// T13. A signal name alone is its own waveform, exact: `V(OUT)`, a bare net name `OUT` and a lower-case `v(out)`
/// all find the run's V(OUT), report its resolved name and unit, and borrow its column (`Cow::Borrowed`, no copy of
/// a long run); whitespace around an expression is ignored. This is the fallback the wiring uses once the plain
/// series lookup has failed.
#[test]
fn a_signal_name_alone_is_its_own_waveform() {
    let t = uniform_grid(1e-6, 1.0);
    let values: Vec<f64> = t.iter().map(|&x| (omega() * x).sin()).collect();
    let w = wave_run(t, "V(OUT)", "V", values.clone());
    for src in ["V(OUT)", "OUT", "v(out)"] {
        let (name, unit, y) = one(wavemath::eval(&w, src).expect(src));
        assert_eq!(&y[..], &values[..], "{src} reads V(OUT)");
        assert_eq!(name, "V(OUT)", "{src} reports the series it resolved to");
        assert_eq!(unit, "V", "{src} keeps the unit");
        assert!(matches!(y, Cow::Borrowed(_)), "{src} borrows the run's column");
    }
    // Whitespace is ignored around the tokens; the name of a call is the trimmed source text.
    let (name, _, spaced) = one(wavemath::eval(&w, "  ddt( V(OUT) )  ").expect("spaces are ignored"));
    let (_, _, plain) = one(wavemath::eval(&w, "ddt(V(OUT))").expect("ddt(V(OUT))"));
    assert_eq!(&spaced[..], &plain[..]);
    assert_eq!(name, "ddt( V(OUT) )");
}

// ----------------------------------------------------------------------------------------- T14: short runs

/// T14. A two-sample run uses the secant for `ddt` and the trapezoid for the rest (the documented first-order
/// fallback, allowed 1e-15); a one-sample run is `E_PARAM` for the four time operators (see T11) but still works for
/// `db`, which is sample-wise.
#[test]
fn short_runs_fall_back_to_the_documented_values() {
    // n = 2: t = [0, 1] s, y = [1, 3] V.
    let w2 = wave_run(vec![0.0, 1.0], "V(OUT)", "V", vec![1.0, 3.0]);
    let (_, _, d) = one(wavemath::eval(&w2, "ddt(V(OUT))").expect("ddt of two samples"));
    assert_eq!(&d[..], &[2.0, 2.0][..]);
    let (_, _, i) = one(wavemath::eval(&w2, "integ(V(OUT))").expect("integ of two samples"));
    assert_eq!(&i[..], &[0.0, 2.0][..]);
    let (_, _, a) = one(wavemath::eval(&w2, "avg(V(OUT))").expect("avg of two samples"));
    assert_eq!(&a[..], &[1.0, 2.0][..]);
    let (_, _, r) = one(wavemath::eval(&w2, "rms(V(OUT))").expect("rms of two samples"));
    assert!((r[0] - 1.0).abs() <= 1e-15, "rms at t0: {}", r[0]);
    assert!((r[1] - 5.0f64.sqrt()).abs() <= 1e-15, "rms of [1, 3] over one interval: {}", r[1]);
}

// ------------------------------------------------------------------------- T15: a real engine transient

/// T15. The engine's own transient, on its own non-uniform grid: a 1 k / 1 k divider on a vpwl source that ramps
/// 0 -> 10 V in 0.93 ms (not a multiple of the 20 us maximum step, so the engine cuts a step there) and holds. The
/// recorded V(OUT) is exactly piecewise linear, so the trapezoid integral is exact and ddt is exact inside a segment:
///
/// * ramp: `ddt = 5 V / 0.93 ms = 5376.344086... V/s`; after the corner: 0.
/// * `integ(2 ms) = 2.325e-3 + 5.35e-3 = 7.675e-3 V*s`; `avg(2 ms) = 3.8375 V`.
/// * `rms(2 ms) = sqrt(17.25) = 4.153311931459037 V`.
///
/// Tolerances: 1e-6 relative on ddt (Newton and f64 rounding only), 1e-9 relative on integ and avg (both exact for
/// piecewise-linear data), 1e-3 relative on rms: y^2 is quadratic on the ramp, where the trapezoid's `h^2` error is
/// at most `(slope^2/6) sum h^3 / T / ms ~ 5e-5` relative on the mean square, so 1e-4 on the RMS.
#[test]
fn the_engine_transient_is_measured_on_its_own_non_uniform_grid() {
    let tc = 0.93e-3;
    let circuit = common::net(&[
        ("V1", "vpwl", &["IN", "0"], r#"{"points":[[0,0],[0.93e-3,10],[2e-3,10]],"r":0}"#),
        ("R1", "res", &["IN", "OUT"], r#"{"r":1000}"#),
        ("R2", "res", &["OUT", "0"], r#"{"r":1000}"#),
    ]);
    let w = analysis::tran(&circuit, 2e-3, 2e-5).expect("the divider transient runs");
    // The grid is the engine's: strictly increasing, non-uniform (the corner cuts a step), breakpoints included.
    for pair in w.t.windows(2) {
        assert!(pair[1] > pair[0], "the time axis increases: {pair:?}");
    }
    let mut steps: Vec<f64> = w.t.windows(2).map(|p| p[1] - p[0]).collect();
    steps.sort_by(|a, b| a.partial_cmp(b).expect("finite steps"));
    assert!(steps[steps.len() - 1] - steps[0] > 1e-6, "a real transient grid is not uniform: smallest {:e}, largest {:e}", steps[0], steps[steps.len() - 1]);
    let t_last = *w.t.last().expect("the run has samples");
    assert!((t_last - 2e-3).abs() < 1e-9, "the run reaches its stop: {t_last:e} s");
    // ddt: the slope of the ramp on the ramp, zero after the corner; the stencil must lie on one segment.
    let ramp = 5.0 / tc;
    let dtol = 1e-6 * ramp;
    let (_, _, d) = one(wavemath::eval(&w, "ddt(V(OUT))").expect("ddt of the engine run"));
    let (mut on_ramp, mut flat) = (0usize, 0usize);
    for k in 1..w.t.len() - 1 {
        let (a, b, c) = (w.t[k - 1], w.t[k], w.t[k + 1]);
        if c < tc - 1e-4 {
            assert!((d[k] - ramp).abs() <= dtol, "ramp ddt at t = {b:e} s: {} for {ramp} V/s", d[k]);
            on_ramp += 1;
        } else if a > tc + 1e-4 {
            assert!(d[k].abs() <= dtol, "flat ddt at t = {b:e} s: {} V/s", d[k]);
            flat += 1;
        }
    }
    assert!(on_ramp > 10 && flat > 10, "the grid covers both segments: {on_ramp} ramp, {flat} flat samples");
    // integ, avg and rms at the last sample, computed with the run's own last time.
    let (_, _, i) = one(wavemath::eval(&w, "integ(V(OUT))").expect("integ of the engine run"));
    let want_i = 0.5 * 5.0 * tc + 5.0 * (t_last - tc);
    let got_i = i[i.len() - 1];
    assert!((got_i - want_i).abs() <= 1e-9 * want_i, "integ at {t_last:e} s: {got_i} for {want_i} V*s");
    let (_, _, a) = one(wavemath::eval(&w, "avg(V(OUT))").expect("avg of the engine run"));
    let got_a = a[a.len() - 1];
    assert!((got_a - want_i / t_last).abs() <= 1e-9 * (want_i / t_last), "avg at {t_last:e} s: {got_a} for {} V", want_i / t_last);
    let (_, _, r) = one(wavemath::eval(&w, "rms(V(OUT))").expect("rms of the engine run"));
    let want_ms = (25.0 * tc / 3.0 + 25.0 * (t_last - tc)) / t_last;
    let got_r = r[r.len() - 1];
    assert!((got_r - want_ms.sqrt()).abs() <= 1e-3 * want_ms.sqrt(), "rms at {t_last:e} s: {got_r} for {} V", want_ms.sqrt());
}

// ------------------------------------------------------------------------------------------ T16: parse / refs

/// T16. `parse` gives back the signal names an expression reads, as written and in order, which is what `--probes`
/// needs to keep the referenced series before the expression is evaluated. A plain name is one reference; a nested
/// call keeps only its innermost signals.
#[test]
fn parse_lists_the_signals_an_expression_reads() {
    let refs = |src: &str| wavemath::parse(src).expect(src).refs().join(",");
    assert_eq!(refs("V(OUT)"), "V(OUT)");
    assert_eq!(refs("OUT"), "OUT");
    assert_eq!(refs("integ(I(R1))"), "I(R1)");
    assert_eq!(refs("db(ddt(V(OUT)))"), "V(OUT)");
    assert_eq!(refs("xy(V(A), V(B))"), "V(A),V(B)");
    assert_eq!(refs("avg(V(OUT))"), "V(OUT)");
}

// ------------------------------------------------------------------------------- T17: the measure parity

/// T17. The wiring promise: the running `avg`/`rms` at the last sample equal the engine's `mean`/`rms`
/// measurement over the whole run (both are the same time-weighted trapezoid, `measure::mean_rms`), so a
/// measurement on `avg(V(OUT))` reads what the operator promises. The run is 2.5 periods, where the mean is not 0
/// (0.254648 V) and the tolerance is not a 0-vs-0 comparison. Allowed 1e-12 relative (the same terms in the same
/// order; only the divisor is summed in one and subtracted in the other).
#[test]
fn running_avg_and_rms_equal_the_measure_kinds() {
    let h = 5e-6;
    let t = uniform_grid(h, 2.5);
    let values: Vec<f64> = t.iter().map(|&x| A * (omega() * x).sin()).collect();
    let w = wave_run(t, "V(OUT)", "V", values);
    let (_, _, a) = one(wavemath::eval(&w, "avg(V(OUT))").expect("avg(V(OUT)) evaluates"));
    let (_, _, r) = one(wavemath::eval(&w, "rms(V(OUT))").expect("rms(V(OUT)) evaluates"));
    let def = |kind: &str| measure::MeasureDef { name: kind.to_string(), kind: kind.to_string(), signal: "V(OUT)".into(), ..measure::MeasureDef::default() };
    let mean = measure::eval(&def("mean"), &measure::Data::Waves(&w)).value.expect("the mean of a sine is a number");
    let rms = measure::eval(&def("rms"), &measure::Data::Waves(&w)).value.expect("the rms of a sine is a number");
    let (got_avg, got_rms) = (a[a.len() - 1], r[r.len() - 1]);
    assert!((got_avg - mean).abs() <= 1e-12 * mean.abs(), "running avg at the last sample: {got_avg} for the measure's {mean} V");
    assert!((got_rms - rms).abs() <= 1e-12 * rms.abs(), "running rms at the last sample: {got_rms} for the measure's {rms} V");
    // The closed form at 2.5 periods, for the record: the integral of A sin is A(1-cos)/w, cos(5 pi) = -1, so
    // avg = 2A/(w T) = 0.254648... V. Allowed 1e-4 V: the trapezoid's h^2 term here is
    // (h^2/12)(f'(t)-f'(0))/t = 2.1e-5 V (f' swings from +2w to -2w over the window), well inside 1e-4.
    let want_avg = 2.0 * A / (omega() * 2.5e-3);
    assert!((got_avg - want_avg).abs() <= 1e-4, "avg at 2.5 periods: {got_avg} for {want_avg} V");
}

// ------------------------------------------------------------------ T18: the measure `signal` hook

/// T18 (W139 F3a). A measurement's `signal` that is no series of the run is waveform math: `measure::eval_with_diags`
/// evaluates it on the run and puts the resulting series in the list every kind code reads, so `max` on
/// `ddt(V(OUT))` is the closed-form value, not "There is no signal".
///
/// The run is `V(OUT) = 1e6 t^2` on the non-uniform breakpoint grid: the three-point stencils are exact for a
/// quadratic on any grid, so `ddt(V(OUT)) = 2e6 t V/s` exactly (the interpolation at `at` is then exact too).
/// Without the hook, `find` sees no `ddt(V(OUT))` series and the value is `None`.
#[test]
fn a_measurement_on_an_expression_reads_the_closed_form() {
    let t = breakpoint_grid(2.6e-5);
    assert!(t.len() > 5, "the run has samples: {}", t.len());
    let values: Vec<f64> = t.iter().map(|&x| 1e6 * x * x).collect();
    let w = wave_run(t.clone(), "V(OUT)", "V", values);
    let def = |kind: &str, signal: &str| measure::MeasureDef {
        name: kind.to_string(),
        kind: kind.to_string(),
        signal: signal.into(),
        ..measure::MeasureDef::default()
    };
    let r = measure::eval(&def("max", "ddt(V(OUT))"), &measure::Data::Waves(&w));
    let t_last = *t.last().expect("the run has samples");
    let want = 2e6 * t_last;
    let got = r.value.unwrap_or_else(|| panic!("max of ddt(V(OUT)) is a number, note: {:?}", r.note));
    assert_eq!(r.unit, "V/s", "the unit comes from the evaluated series");
    assert!(r.pass.is_none(), "no limits, no verdict");
    assert!((got - want).abs() <= 1e-9 * (1.0 + want.abs()), "max ddt at the last sample: {got} for {want} V/s");
    // `at` interpolates the (straight) derivative: exact at a sample and at a point between two samples.
    let mut at = def("at", "ddt(V(OUT))");
    at.at = Some(t[t.len() / 2]);
    let want_at = 2e6 * t[t.len() / 2];
    let got_at = measure::eval(&at, &measure::Data::Waves(&w)).value.expect("at a sample");
    assert!((got_at - want_at).abs() <= 1e-9 * (1.0 + want_at.abs()), "at {} s: {got_at} for {want_at} V/s", t[t.len() / 2]);
    // `db` is the hook too (no time axis needed): db(10 V) = 20 dB at the last sample of a constant run.
    let flat = wave_run(vec![0.0, 1.0], "V(OUT)", "V", vec![10.0, 10.0]);
    let d = measure::eval(&def("final", "db(V(OUT))"), &measure::Data::Waves(&flat));
    assert_eq!(d.unit, "dB");
    assert!((d.value.expect("db of 10 V") - 20.0).abs() <= 1e-12, "db of 10 V: {:?}", d.value);
}
