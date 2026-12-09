//! Fourier analysis (`.four`) of a transient, on the one period-locked core ([`crate::fourier::four`]).
//!
//! ngspice's `.four f0 V(out)` runs after a transient, takes the last whole period of the run (or the last `periods`),
//! interpolates it onto a uniform grid and lists harmonics 1..N with magnitude, phase, the normalised values and the
//! THD. This module is that analysis: [`four`] runs the transient ([`analysis::tran_with`]) and [`four_of`] takes one
//! that is already there, so the CLI, the MCP server and a vendor-model circuit's ngspice transient all share the same
//! core (H2: one Fourier implementation, no second FFT).
//!
//! [`FourResult`] is shaped like ngspice's table: `signal`, `f0`, `grid`, `periods`, the window `from`..`to`,
//! `harmonics` (n, freq, mag, phase_deg, norm_mag, norm_phase_deg), `thd` (a fraction: 0.01 = 1 %, which ngspice prints
//! as 1 %), `dc` and `rms` of the window samples (ngspice prints the DC value; the RMS gives a `thdn` measurement its
//! non-fundamental AC content on the same grid), and the transient's warnings in `diags`. Harmonic `n` reads
//! `mag · sin(2π·n·f0·(t - from) + phase_deg)`; the phase reference is the window start, as in ngspice. There is no
//! harmonic 0: the core sums 1..N (ngspice also prints the DC value, which is not part of the THD).
//!
//! The transient: [`four`] takes its stop time and maximum step like [`analysis::tran_with`], with `0.0` meaning "size
//! it from the options". [`four_plan`] is that sizing: three whole periods of run-up after the settling time, and four
//! transient points per grid interval, so the linear interpolation onto the grid is finer than the grid it feeds. A
//! caller that already has a transient (the CLI's run with its memory budget, a vendor-model circuit's one from
//! ngspice) passes its own `stop` and `max_step`. Absent options are the ngspice-47 defaults of [`FourOptions`]; an
//! option that is present but bad is one `E_PARAM` diagnostic (the 3.6 rule).
use crate::analysis::{self, SimOptions};
use crate::circuit::Circuit;
use crate::diag::{codes, Diag};
use crate::fourier::{self, FourHarmonic, FourOptions};
use crate::types::{Series, Waves};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;

/// ngspice's "Interpolation Degree" of the `.four` grid: the core interpolates linearly (degree 1) from the transient's
/// uneven steps, as ngspice-47 does.
pub const INTERP_DEGREE: usize = 1;
/// Whole periods of run-up [`four_plan`] adds after the settling time before the window opens.
pub const RUN_UP_PERIODS: f64 = 3.0;
/// Transient points per grid interval [`four_plan`] asks for: `max_step = 1 / (4·f0·grid)`.
pub const POINTS_PER_GRID_INTERVAL: f64 = 4.0;
/// Most transient points one Fourier analysis may allocate: a run over it is refused with the step that fits, never
/// silently made coarser. The default sizing is far below it for ordinary audio (about 3,200 points); the cap exists
/// for a long settle time or a very fine maximum step a caller passed.
pub const MAX_POINTS: usize = 5_000_000;

/// Result of a `.four` analysis, shaped like ngspice's Fourier table.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct FourResult {
    /// The signal name of the run, for example `V(OUT)` (or `V(OUT,REF)` for a difference).
    pub signal: String,
    /// The net(s) of the signal: `OUT`, `OUT,REF`; a current or readout keeps its own name.
    pub output: String,
    /// The fundamental frequency, Hz.
    pub f0: f64,
    /// Grid points per period (ngspice's "Gridsize").
    pub grid: usize,
    /// Whole periods in the window (ngspice's "No. Periods").
    pub periods: usize,
    /// ngspice's "Interpolation Degree": [`INTERP_DEGREE`] (linear).
    pub interp_degree: usize,
    /// Start of the window in the transient's time, s: the phase reference.
    pub from: f64,
    /// End of the window (the run's last sample), s.
    pub to: f64,
    /// Harmonics 1..=N, in order.
    pub harmonics: Vec<FourHarmonic>,
    /// `sqrt(Σ_{n≥2} mag(n)²) / mag(1)`, a fraction (0.01 = 1 %), as ngspice's THD printed in percent.
    pub thd: f64,
    /// DC value of the window samples: ngspice's harmonic 0 (`Σ u_k / M`), which is not part of the THD.
    pub dc: f64,
    /// Total RMS of the window samples, DC included (`sqrt(Σ u_k² / M)`): with [`FourResult::dc`] and `mag(1)² / 2`
    /// it gives the window's non-fundamental AC content, the consistent THD+N of a `thdn` measurement.
    pub rms: f64,
    /// The transient's warnings (and none of its own: a bad option is an `Err`).
    #[serde(default)]
    pub diags: Vec<Diag>,
}

/// The transient [`four`] runs when the caller gives no stop time or step: `stop` (s) and `max_step` (s).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FourPlan {
    /// Stop time of the transient, s.
    pub stop: f64,
    /// Maximum time step of the transient, s.
    pub max_step: f64,
}

impl FourPlan {
    /// The transient `o` needs: the settling time and the window plus [`RUN_UP_PERIODS`] periods, at
    /// [`POINTS_PER_GRID_INTERVAL`] points per grid interval.
    ///
    /// `Err` is one `E_PARAM` for an option the plan cannot be sized from: an `f0` that is not positive, a harmonic
    /// count or grid outside the core's range, a grid that cannot resolve the highest harmonic, zero periods, a
    /// negative or non-finite settling time, or a `grid × periods` beyond the core's cap. The core checks the same set
    /// again when it sums; doing it here means a run is never spent on options the core will refuse.
    pub fn of(o: &FourOptions) -> Result<FourPlan, Vec<Diag>> {
        check_options(o)?;
        let period = 1.0 / o.f0;
        let stop = o.settle.unwrap_or(0.0) + (o.periods as f64 + RUN_UP_PERIODS) * period;
        let max_step = 1.0 / (POINTS_PER_GRID_INTERVAL * o.f0 * o.grid as f64);
        if !(stop.is_finite() && stop > 0.0) || !(max_step.is_finite() && max_step > 0.0) {
            return Err(vec![Diag::error(
                codes::E_PARAM,
                format!("The Fourier window of {} period(s) at {} Hz needs a transient of {stop} s, which is not a finite time.", o.periods, o.f0),
                "Use a lower frequency, fewer periods, or pass the stop time and maximum step of the transient yourself.",
            )]);
        }
        Ok(FourPlan { stop, max_step })
    }
}

/// The transient [`four`] needs when the caller does not give one; see [`FourPlan::of`].
pub fn four_plan(o: &FourOptions) -> Result<FourPlan, Vec<Diag>> {
    FourPlan::of(o)
}

/// The checks [`FourPlan::of`] and [`four`] need before a transient runs, so a run is never spent on options the core
/// will refuse. The messages are the core's: it checks them again when it sums the harmonics.
fn check_options(o: &FourOptions) -> Result<(), Vec<Diag>> {
    let bad = |m: String, fix: &str| vec![Diag::error(codes::E_PARAM, m, fix.to_string())];
    if !(o.f0.is_finite() && o.f0 > 0.0) {
        return Err(bad(format!("The Fourier frequency f0 = {} Hz is not a positive number.", o.f0), "Give the fundamental frequency in hertz, for example --freq 1k."));
    }
    if o.harmonics == 0 || o.harmonics > fourier::MAX_HARMONICS {
        return Err(bad(
            format!("The Fourier analysis computes 1 to {} harmonics; {} were asked for.", fourier::MAX_HARMONICS, o.harmonics),
            "Ask for up to 50 harmonics; the default is 9.",
        ));
    }
    if o.grid < fourier::MIN_GRID {
        return Err(bad(
            format!("The Fourier grid has {} points per period; at least {} are needed.", o.grid, fourier::MIN_GRID),
            "Use the default of 200 points per period, or a larger number.",
        ));
    }
    if o.grid > fourier::MAX_GRID_POINTS {
        return Err(bad(
            format!("The Fourier grid has {} points per period; at most {} are taken.", o.grid, fourier::MAX_GRID_POINTS),
            "Use the default of 200 points per period, or a smaller number.",
        ));
    }
    if 2 * o.harmonics >= o.grid {
        return Err(bad(
            format!("Harmonic {} is the highest asked for, and it needs more than {} grid points per period; the grid has {}.", o.harmonics, 2 * o.harmonics, o.grid),
            &format!("Raise the grid to at least {} points per period, or ask for fewer harmonics.", 2 * o.harmonics + 1),
        ));
    }
    if o.periods == 0 {
        return Err(bad("The Fourier window needs at least one whole period.".to_string(), "Ask for one period or more."));
    }
    if let Some(s) = o.settle {
        if !(s.is_finite() && s >= 0.0) {
            return Err(bad(format!("The settling time before the Fourier window must be zero or more seconds, not {s}."), "Leave the settling time out, or give the time after which the signal is steady."));
        }
    }
    if o.grid.checked_mul(o.periods).is_none_or(|n| n > fourier::MAX_GRID_POINTS) {
        return Err(bad(
            format!(
                "A Fourier window of {} period(s) on {} grid points per period needs {} points; at most {} are taken.",
                o.periods,
                o.grid,
                o.grid.saturating_mul(o.periods),
                fourier::MAX_GRID_POINTS
            ),
            "Use fewer grid points per period or fewer periods.",
        ));
    }
    Ok(())
}

/// The net(s) of a signal name: `V(OUT)` -> `OUT` and `V(OUT,REF)` -> `OUT,REF`; any other series (`I(R1)`, a readout)
/// keeps its own name.
fn output_of(name: &str) -> String {
    let t = name.trim();
    if t.len() > 2 && t[..2].eq_ignore_ascii_case("v(") && t.ends_with(')') {
        t[2..t.len() - 1].to_string()
    } else {
        t.to_string()
    }
}

/// The inside of `V(...)` (`v(...)` in any case), or the name itself when it has no wrapper.
fn voltage_inner(s: &str) -> &str {
    let t = s.trim();
    if t.len() > 2 && t[..2].eq_ignore_ascii_case("v(") && t.ends_with(')') {
        &t[2..t.len() - 1]
    } else {
        t
    }
}

fn series_named<'a>(w: &'a Waves, name: &str) -> Option<&'a Series> {
    w.series.iter().find(|s| s.name.eq_ignore_ascii_case(name))
}

/// What a signal name resolved to: its [`FourResult`] name, its net(s), and the values (borrowed from the run, or a
/// difference built from two nets).
type SignalValues<'a> = (String, String, Cow<'a, [f64]>);

/// The values the signal names out of the run: the series itself, `V(a)` (a net's voltage), `V(a,b)` (the difference of
/// two nets) or a bare net name. Returns the signal and output names as [`FourResult`] reports them.
fn signal_values<'a>(w: &'a Waves, signal: &str) -> Result<SignalValues<'a>, Vec<Diag>> {
    let asked = signal.trim();
    if asked.is_empty() {
        return Err(vec![Diag::error(
            codes::E_PARAM,
            "No Fourier signal is chosen.",
            "Name the signal to analyse, for example --output OUT, V(OUT) or V(OUT,REF) for a difference.",
        )]);
    }
    // an exact series name of the run (V(OUT), I(R1), @M1[rpm]), in any case
    if let Some(s) = series_named(w, asked) {
        return Ok((s.name.clone(), output_of(&s.name), Cow::Borrowed(&s.values)));
    }
    // the voltage between two nets: V(a,b), where both a and b are series of the run (a net name may hold a comma, so
    // every split is tried and the one whose halves are both there wins)
    let inner = voltage_inner(asked);
    for (i, _) in inner.match_indices(',') {
        let (a, b) = (inner[..i].trim(), inner[i + 1..].trim());
        if a.is_empty() || b.is_empty() {
            continue;
        }
        if let (Some(sa), Some(sb)) = (series_named(w, &format!("V({a})")), series_named(w, &format!("V({b})"))) {
            if sa.values.len() != sb.values.len() {
                return Err(vec![Diag::error(
                    codes::E_PARAM,
                    format!("The two nets of the Fourier signal V({a},{b}) have {} and {} samples.", sa.values.len(), sb.values.len()),
                    "Analyse one transient's signals: they must have one value per time point.",
                )]);
            }
            let y: Vec<f64> = sa.values.iter().zip(sb.values.iter()).map(|(x, r)| x - r).collect();
            return Ok((format!("V({a},{b})"), format!("{a},{b}"), Cow::Owned(y)));
        }
    }
    // a bare net name means its voltage
    if !asked.contains('(') && !asked.starts_with('@') {
        if let Some(s) = series_named(w, &format!("V({asked})")) {
            return Ok((s.name.clone(), asked.to_string(), Cow::Borrowed(&s.values)));
        }
    }
    let have: Vec<&str> = w.series.iter().take(8).map(|s| s.name.as_str()).collect();
    let hint = if have.is_empty() {
        "The run has no signals.".to_string()
    } else {
        format!("The run has {}.", have.join(", "))
    };
    Err(vec![Diag::error(
        codes::E_PARAM,
        format!("There is no signal {asked} in the analysis' transient."),
        format!("Name one of the transient's signals (V(OUT)), a net (OUT), or a difference (V(OUT,REF)) for two nets. {hint}"),
    )])
}

/// A stop time or maximum step of the transient behind the window: `0.0` means the plan's value; a negative or
/// non-finite one is an `E_PARAM` diagnostic instead of a silent default.
fn run_value(given: f64, planned: f64, what: &str, fix: &str) -> Result<f64, Vec<Diag>> {
    if given == 0.0 {
        return Ok(planned);
    }
    if given.is_finite() && given > 0.0 {
        return Ok(given);
    }
    Err(vec![Diag::error(
        codes::E_PARAM,
        format!("The Fourier analysis' transient {what} is {given} s; it must be a positive number of seconds."),
        format!("{fix} The default is {} s.", crate::diag::eng(planned, "s")),
    )])
}

/// The `.four` analysis of `y(t)` already in a transient: the signal `signal` (a series name, `V(a)`, `V(a,b)`, or a
/// bare net name) is taken from `w`, and the last `o.periods` whole periods of the run go to [`fourier::four`].
///
/// `Err` is one or two [`Diag`]s: a signal the run does not have or an empty one (`E_PARAM`), and the core's
/// diagnostics (bad options, a run shorter than the window after the settling time, no component at `f0`).
pub fn four_of(w: &Waves, signal: &str, o: &FourOptions) -> Result<FourResult, Vec<Diag>> {
    let (signal, output, y) = signal_values(w, signal)?;
    let f = fourier::four(&w.t, y.as_ref(), o)?;
    Ok(FourResult {
        signal,
        output,
        f0: f.f0,
        grid: f.grid,
        periods: f.periods,
        interp_degree: INTERP_DEGREE,
        from: f.from,
        to: f.to,
        harmonics: f.harmonics,
        thd: f.thd,
        dc: f.dc,
        rms: f.rms,
        diags: w.diags.clone(),
    })
}

/// The transient's point estimate `stop / max_step` against [`MAX_POINTS`]: a run over the cap is one `E_PARAM` naming
/// the point count and the step that would fit (the cap is told plainly, the analysis is never silently loosened).
fn check_points(stop: f64, max_step: f64) -> Result<(), Vec<Diag>> {
    let points = stop / max_step;
    if points.is_finite() && points <= MAX_POINTS as f64 {
        return Ok(());
    }
    let fits = stop / MAX_POINTS as f64;
    Err(vec![Diag::error(
        codes::E_PARAM,
        format!("The Fourier analysis needs a stop of {stop} s at a maximum step of {max_step} s: more transient points than the 5,000,000 a run allows."),
        format!("Raise the maximum step to {fits} s or more, or shorten the stop time."),
    )])
}

/// The `.four` analysis of `c`: runs the transient to `stop` with at most `max_step` ([`analysis::tran_with`] with
/// `sim`'s solver options) and analyses `signal` with [`four_of`]. `stop` / `max_step` of `0.0` take [`four_plan`]'s
/// values; a negative or non-finite one is an `E_PARAM`; a run over [`MAX_POINTS`] points is refused before it starts.
///
/// This is the run half of the analysis (the CLI, MCP and tests call it; the CLI wraps it in its memory budget); a caller
/// that already has a transient (a vendor-model circuit's from ngspice) calls [`four_of`].
pub fn four(c: &Circuit, signal: &str, o: &FourOptions, stop: f64, max_step: f64, sim: &SimOptions) -> Result<FourResult, Vec<Diag>> {
    let plan = four_plan(o)?;
    let stop = run_value(stop, plan.stop, "stop time", "Pass a positive stop time (for example --stop 4m).")?;
    let max_step = run_value(max_step, plan.max_step, "maximum step", "Pass a positive maximum step (for example --max-step 1.25u).")?;
    check_points(stop, max_step)?;
    let w = analysis::tran_with(c, stop, max_step, sim)?;
    four_of(&w, signal, o)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The plan sizes a transient the core then reaches: four periods for the default window, and no run-up when the
    /// settling time is the whole run-up.
    #[test]
    fn the_plan_sizes_the_transient_and_checks_its_options() {
        let p = FourPlan::of(&FourOptions::at(1e3)).expect("the defaults are valid");
        assert!((p.stop - 4e-3).abs() < 1e-15, "stop {}", p.stop);
        assert!((p.max_step - 1.0 / (4.0 * 1e3 * 200.0)).abs() < 1e-18, "step {}", p.max_step);
        let p = FourPlan::of(&FourOptions { periods: 2, settle: Some(5e-3), ..FourOptions::at(1e3) }).expect("valid");
        assert!((p.stop - (5e-3 + 5e-3)).abs() < 1e-15, "stop {}", p.stop);
        for (o, needle) in [
            (FourOptions::at(0.0), "not a positive number"),
            (FourOptions { harmonics: 0, ..FourOptions::at(1e3) }, "1 to 50"),
            (FourOptions { grid: 4, ..FourOptions::at(1e3) }, "at least 8"),
            (FourOptions { grid: 20, harmonics: 10, ..FourOptions::at(1e3) }, "grid points per period"),
            (FourOptions { periods: 0, ..FourOptions::at(1e3) }, "one whole period"),
            (FourOptions { settle: Some(-1.0), ..FourOptions::at(1e3) }, "settling time"),
        ] {
            let e = FourPlan::of(&o).expect_err("refused");
            assert_eq!(e.len(), 1);
            assert_eq!(e[0].code, codes::E_PARAM);
            assert!(e[0].message.contains(needle), "{needle}: {}", e[0].message);
            assert!(!e[0].fix.is_empty(), "{needle}: no fix");
        }
    }

    /// The grid's range and the `grid × periods` cap are the core's (`fourier.rs`: 8 ..= 1048576 points per period,
    /// at most 2^20 points in the window); checked here they refuse before a transient is run on them (W65's MAJOR:
    /// a 1 kHz sine with `--grid 1048577` used to run the 21.7 s transient and only then refuse).
    #[test]
    fn the_grid_range_and_the_grid_times_periods_cap_are_checked() {
        // the largest grid, and the product exactly at the cap, are valid
        let p = FourPlan::of(&FourOptions { grid: fourier::MAX_GRID_POINTS, ..FourOptions::at(1e3) }).expect("the largest grid is valid");
        assert!(p.stop > 0.0 && p.max_step > 0.0, "{p:?}");
        FourPlan::of(&FourOptions { grid: fourier::MAX_GRID_POINTS / 2, periods: 2, ..FourOptions::at(1e3) }).expect("a product at the cap is valid");
        for (o, needle) in [
            (FourOptions { grid: fourier::MAX_GRID_POINTS + 1, ..FourOptions::at(1e3) }, "at most 1048576 are taken"),
            (FourOptions { grid: 524_288, periods: 3, ..FourOptions::at(1e3) }, "needs 1572864 points; at most 1048576 are taken"),
            (FourOptions { grid: 1048576, periods: 2, ..FourOptions::at(1e3) }, "needs 2097152 points"),
            // the core's resolving rule: the grid must be more than 2 × the highest harmonic
            (FourOptions { grid: 18, harmonics: 9, ..FourOptions::at(1e3) }, "grid points per period"),
        ] {
            let e = FourPlan::of(&o).expect_err("refused");
            assert_eq!(e.len(), 1);
            assert_eq!(e[0].code, codes::E_PARAM);
            assert!(e[0].message.contains(needle), "{needle}: {}", e[0].message);
            assert!(!e[0].fix.is_empty(), "{needle}: no fix");
        }
    }

    /// A run over [`MAX_POINTS`] points is refused before it starts, with the step that fits; the default sizing is far
    /// below the cap (about 3,200 points at the defaults), so ordinary audio never meets it.
    #[test]
    fn a_run_over_the_point_cap_is_refused_with_the_step_that_fits() {
        let e = check_points(1.0, 1e-8).expect_err("over the cap");
        assert_eq!(e.len(), 1);
        assert_eq!(e[0].code, codes::E_PARAM);
        assert!(e[0].message.contains("more transient points than the 5,000,000"), "{}", e[0].message);
        assert!(e[0].fix.contains("0.0000002"), "the step that fits: {}", e[0].fix);
        // at the cap is fine, one point over it is not
        check_points(5.0, 1e-6).expect("exactly the cap");
        check_points(5.000001, 1e-6).expect_err("over the cap");
        // the defaults are far below it
        let p = FourPlan::of(&FourOptions::at(1e3)).expect("valid");
        assert!((p.stop / p.max_step - 3200.0).abs() < 1e-9, "{}", p.stop / p.max_step);
        check_points(p.stop, p.max_step).expect("3,200 points");
        // through the analysis: the transient is never run (a 1 s stop at a 10 ns step would take far too long)
        let c = crate::parse(r#"{"bsc":1,"name":"t","parts":[{"id":"V1","type":"vsin","pins":[[0,0],[0,4]],"p":{"amp":1,"freq":1000}},{"id":"G","type":"gnd","pins":[[0,4]]},{"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{"r":1000}}],"wires":[],"labels":[]}"#).unwrap();
        let e = four(&c, "V(OUT)", &FourOptions::at(1e3), 1.0, 1e-8, &SimOptions::for_circuit(&c)).expect_err("refused");
        assert!(e[0].message.contains("more transient points than the 5,000,000"), "{}", e[0].message);
        assert_eq!(MAX_POINTS, 5_000_000, "the message states the cap as a literal");
        assert!(e[0].fix.contains("0.0000002"), "{}", e[0].fix);
    }

    /// The signal names: an exact series, a wrapped one, a bare net, a difference, and a name the run does not have.
    #[test]
    fn signals_are_found_by_name_net_or_difference() {
        let w = Waves {
            t: vec![0.0, 1.0],
            x_name: "time".into(),
            series: vec![
                Series { name: "V(OUT)".into(), unit: "V".into(), values: vec![2.0, 3.0] },
                Series { name: "V(REF)".into(), unit: "V".into(), values: vec![1.0, 1.0] },
                Series { name: "I(R1)".into(), unit: "A".into(), values: vec![0.5, 0.5] },
            ],
            diags: vec![],
        };
        let got = |s: &str| signal_values(&w, s).expect(s);
        let (sig, out, y) = got("V(OUT)");
        assert_eq!((sig.as_str(), out.as_str(), y.as_ref()), ("V(OUT)", "OUT", &[2.0, 3.0][..]));
        assert_eq!(got("v(out)").0, "V(OUT)", "names are case-insensitive");
        let (sig, out, y) = got("OUT");
        assert_eq!((sig.as_str(), out.as_str(), y.as_ref()), ("V(OUT)", "OUT", &[2.0, 3.0][..]));
        let (sig, out, y) = got("I(R1)");
        assert_eq!((sig.as_str(), out.as_str(), y.as_ref()), ("I(R1)", "I(R1)", &[0.5, 0.5][..]));
        let (sig, out, y) = got("V(OUT,REF)");
        assert_eq!((sig.as_str(), out.as_str(), y.as_ref()), ("V(OUT,REF)", "OUT,REF", &[1.0, 2.0][..]));
        // an auto-named net holds a comma: V(N@8,0) is one net, not a difference
        let mut w2 = w.clone();
        w2.series.push(Series { name: "V(N@8,0)".into(), unit: "V".into(), values: vec![4.0, 4.0] });
        assert_eq!(signal_values(&w2, "V(N@8,0)").expect("one net with a comma").0, "V(N@8,0)");
        for (bad, needle) in [("", "No Fourier signal"), ("V(NOPE)", "no signal V(NOPE)"), ("NOPE", "no signal NOPE")] {
            let e = signal_values(&w, bad).expect_err(bad);
            assert_eq!(e[0].code, codes::E_PARAM);
            assert!(e[0].message.contains(needle), "{bad}: {}", e[0].message);
        }
    }
}
