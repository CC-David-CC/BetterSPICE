//! The crystal Pierce oscillator's frequency against the analytic loaded resonance and ngspice.
//!
//! Circuit: `tests/circuits/crystals/pierce16.bsc`, the timing Pierce example with Y1 at 16 MHz. The
//! crystal is specified at `cl` = 16 pF; the drawn C1 = C2 = 33 pF present CL = 16.5 pF, so
//!
//!     fs = freq / (1 + Cm / (2 (C0 + cl)))                       = 15 997 053.17 Hz
//!     fL = fs (1 + Cm / (2 (C0 + CL))), CL = C1 C2 / (C1 + C2)   = 15 999 924.44 Hz
//!
//! (`C0` 3 pF, `Cm` 7 fF; 60 ppm at 16 MHz is 960 Hz). The exact one-port |Z| peak of the BVD model
//! is 2.43 ppm above that first-order fL, so the formula's own floor is a few ppm.
//!
//! Reference: ngspice-47 on the exported flat deck of the same circuit, with the engine's start-up
//! kick re-created as a PWL EMF in series with Lm (the export carries no kick), 40 us, 62.5 ps
//! maximum step: 16 000 001.15 Hz over the same 20..30 us window, +4.8 ppm from fL.
//!
//! Before the fix this test is red at 500 ps: the crystal's internal step cap 1/(40 fs) = 1.56 ns
//! lets a 500 ps maximum step through, and the trapezoidal phase error puts the oscillation at
//! 15 996 654.2 Hz, -204.4 ppm from fL and -209.2 ppm from ngspice. At 200 ps the same run reads
//! -37.5 ppm: the error does shrink with the step, but the part never asks for a step small enough
//! to keep its frequency inside 60 ppm. The trapezoidal rule turns an LC by 2 atan(w h / 2) per step
//! instead of w h, (w h)^2 / 12 slow. The fix integrates the crystal's Lm and Cm with the rule tuned to
//! fs (2/h becomes w / tan(w h / 2), osc.rs tuned_ag0) and keeps the step cap at 1/(40 fs): 500 ps reads
//! 15 999 885.9 Hz (-2.4 ppm from fL, -7.2 ppm from ngspice), 200 ps 15 999 854.9 Hz (-4.3 ppm, -9.1 ppm),
//! and a 5 ns request, stepped at the 1.56 ns cap, 16 000 150.8 Hz (+14.2 ppm, +9.4 ppm). (A first fix,
//! a 1/(300 fs) cap, read -40.0 ppm at 500 ps and made every crystal run 7.5 times longer.)
use crate::common;
use bs_engine::measure::freq_duty;
use bs_engine::*;
use common::*;

/// Nominal period of the 16 MHz crystal.
const T_CYCLE: f64 = 62.5e-9;
const STOP: f64 = 30e-6;
/// 160 cycles = 10 us, the measurement window 20..30 us after start-up.
const WINDOW_CYCLES: u32 = 160;
/// Analytic first-order loaded resonance of the part with the drawn load capacitance.
const F_LOADED: f64 = 15_999_924.44;
/// ngspice-47, 62.5 ps, over the same window (the converged reference).
const F_NGSPICE: f64 = 16_000_001.15;
/// Allowed error, in ppm, against either reference; 960 Hz at 16 MHz.
const PPM: f64 = 60.0;

fn frequency(w: &Waves) -> f64 {
    let t0 = STOP - WINDOW_CYCLES as f64 * T_CYCLE;
    let y = wave(w, "V(XOUT)");
    let i = w.t.iter().position(|&t| t >= t0).expect("the window starts before the last sample");
    let (f, _) = freq_duty(&w.t[i..], &y[i..]);
    assert!(f.is_finite(), "no repeating crossings of V(XOUT) in {t0:e}..{STOP:e}");
    f
}

#[test]
fn pierce_16m_frequency_is_within_60ppm_of_the_loaded_resonance_and_ngspice() {
    let c = common::load_file("crystals/pierce16.bsc");
    let mut seen = Vec::new();
    for step in [500e-12, 200e-12] {
        let t = std::time::Instant::now();
        let w = analysis::tran(&c, STOP, step)
            .unwrap_or_else(|d| panic!("tran at {step:e}: {}", d[0].message));
        let f = frequency(&w);
        let d_l = (f / F_LOADED - 1.0) * 1e6;
        let d_n = (f / F_NGSPICE - 1.0) * 1e6;
        println!(
            "crystal: max step {step:e}, stop {STOP:e}, window {:e}..{STOP:e}: {f:.2} Hz, {d_l:+.2} ppm \
             from the analytic loaded resonance {F_LOADED:.2} Hz, {d_n:+.2} ppm from ngspice-47 \
             {F_NGSPICE:.2} Hz, {} points in {:.1} s",
            STOP - WINDOW_CYCLES as f64 * T_CYCLE,
            w.t.len(),
            t.elapsed().as_secs_f64()
        );
        assert!(
            d_l.abs() <= PPM,
            "at a {step:e} maximum step the Pierce oscillation is {f:.2} Hz, {d_l:+.2} ppm from the \
             analytic loaded resonance {F_LOADED:.2} Hz, outside {PPM} ppm: the crystal is integrated \
             too coarsely for its own frequency (the step is not bounded by the period tightly enough)"
        );
        assert!(
            d_n.abs() <= PPM,
            "at a {step:e} maximum step the Pierce oscillation is {f:.2} Hz, {d_n:+.2} ppm from \
             ngspice-47 {F_NGSPICE:.2} Hz on the same deck and window, outside {PPM} ppm"
        );
        seen.push(f);
    }
    let d = (seen[1] / seen[0] - 1.0).abs() * 1e6;
    assert!(
        d <= PPM,
        "the oscillation frequency still moves with the requested maximum step: {:.2} Hz at 500 ps \
         and {:.2} Hz at 200 ps, {d:.2} ppm apart",
        seen[0],
        seen[1]
    );
}
