//! B7: the Pierce oscillator keeps its amplitude at a coarse maximum step, as ngspice does, and at a fine one.
//!
//! The circuit is a copy of `examples/timing/crystal-oscillator-pierce.bsc` (`tests/circuits/b7/pierce.bsc`, byte for
//! byte: 4 MHz Y1 with its start-up kick, C1 = C2 = 33 pF, the Q1 stage with RB/RC, the 74HC04 gate as the digital
//! buffer), run through `analysis::tran` with an explicit stop time and maximum step. The measured signal is V(XOUT),
//! the collector, as in the reference runs.
//!
//! Reference numbers, `notes/baseline-B7/ngspice.md` (ngspice-47 on the deck `bspice export-spice` makes of the same
//! example) and `notes/baseline-B7/measurements.md` (the engine at 6986b9900), Vpp of V(XOUT) over the last 200
//! cycles after start-up:
//!
//! | max step | engine | ngspice |
//! |---|---|---|
//! | 1.25 ns | 0.34 Vpp, oscillation dies | 5.16 Vpp sustained |
//! | 62.5 ps | 5.01 Vpp, sustains | 5.16 Vpp sustained |
//!
//! Three tests:
//!
//! - `short_coarse_100us_1_25ns_keeps_oscillating`, the default-run test: 100 us at 1.25 ns, Vpp over the last 40
//!   nominal cycles (90..100 us). On the unfixed engine (6986b9900) it is 3.033 Vpp, below the 4.128 V floor - the
//!   same 3.033 Vpp W39 measured for the 90-100 us block of this circuit at this step. The fix has to make it
//!   4.9-5.1 Vpp (W39: 5.13 Vpp at 1.25 ns without the gate; the fine control below: 4.928 Vpp with it). A 60 us run
//!   does not discriminate: its last-200-cycle window reads 4.646 Vpp on the unfixed engine, above the floor.
//! - `coarse_step_1_25ns_keeps_oscillating`, the full W33 window: 300 us at 1.25 ns, Vpp over the last 200 cycles
//!   (250..300 us) >= 4.128 V. It is 0.339 Vpp on the unfixed engine (the red test B7 was reopened for).
//! - `fine_step_62_5ps_keeps_oscillating`, the control: 62.5 ps over 60 us, the same last-200-cycle window and floor;
//!   it passes before and after the fix, so a fix cannot be "make every amplitude bigger".
//!
//! The two long tests cost about 14 s and 68 s in a debug `cargo test -p bs-engine` run (measured under load on
//! 2026-12-08; 8 s and 33 s on a quieter machine), so they carry `#[ignore]` and the project's weekly tier runs them
//! through `tools/test/tiers.d/ib3.json` (entries `ignored-b7-sustain-coarse` and `ignored-b7-sustain-fine`, lane
//! `cargo-ignored`, `cargo test --profile quick -p bs-engine --test it -- --ignored --nocapture b7_sustain::<test>`),
//! so the full proof still runs and its assertions are unchanged. The default run keeps the short coarse test.
use crate::common;
use bs_engine::*;
use common::*;

/// Nominal period of the 4 MHz crystal; the measurement window is counted in these cycles.
const T_CYCLE: f64 = 250e-9;

/// Vpp ngspice-47 sustains on the exported Pierce deck at every maximal step tried (`notes/baseline-B7/ngspice.md`
/// section 4: 5.16 Vpp at 1.25 ns, 0.3125 ns and 62.5 ps, constant from 20 us on). The engine has to reach 80 % of it,
/// 4.128 V: enough room for the clipped waveform and the run length, far above a dying wave (0.34 V).
const NGSPICE_VPP: f64 = 5.16;
const MIN_VPP: f64 = 0.8 * NGSPICE_VPP;

/// Peak-to-peak of `name` over the last `cycles` nominal cycles of a run that stopped at `stop`.
fn vpp_last_cycles(w: &Waves, name: &str, stop: f64, cycles: u32) -> f64 {
    let t0 = stop - cycles as f64 * T_CYCLE;
    let s = wave(w, name);
    let (mut lo, mut hi, mut n) = (f64::MAX, f64::MIN, 0u32);
    for (t, x) in w.t.iter().zip(s) {
        if *t >= t0 {
            lo = lo.min(*x);
            hi = hi.max(*x);
            n += 1;
        }
    }
    assert!(n > 100, "only {n} points in the window {t0:e}..{stop:e}");
    hi - lo
}

/// The default-run coarse test: 100 us at 1.25 ns, Vpp over the last 40 nominal cycles (90..100 us). On the unfixed
/// engine (6986b9900) this is 3.033 Vpp, below the floor; after the fix it has to be 4.9-5.1 Vpp (W39: 5.13 Vpp at
/// 1.25 ns without the gate; W33: 4.92-5.01 Vpp at 62.5 ps with it). The run is about 84k accepted steps, 2-3 s in a
/// debug build. 60 us would not tell the dying wave from a sustained one: its last-200-cycle window reads 4.646 Vpp on
/// the unfixed engine, above the 4.128 V floor, and its last-40-cycle window only 3.786 Vpp.
#[test]
fn short_coarse_100us_1_25ns_keeps_oscillating() {
    let c = common::load_file("b7/pierce.bsc");
    let (stop, max_step, cycles) = (100e-6, 1.25e-9, 40);
    let (u0, u1) = ((stop - cycles as f64 * T_CYCLE) * 1e6, stop * 1e6);
    let t = std::time::Instant::now();
    let w = analysis::tran(&c, stop, max_step)
        .unwrap_or_else(|d| panic!("tran at {max_step:e}: {}", d[0].message));
    let vpp = vpp_last_cycles(&w, "V(XOUT)", stop, cycles);
    println!(
        "b7_sustain short coarse: max step {max_step:e}, stop {stop:e}: Vpp {vpp:.3} V over the last {cycles} cycles \
         ({u0:.0}..{u1:.0} us), {} points in {:.1} s",
        w.t.len(),
        t.elapsed().as_secs_f64()
    );
    assert!(
        vpp >= MIN_VPP,
        "the Pierce oscillation is decaying at max step {max_step:e}: Vpp of V(XOUT) over the last {cycles} cycles \
         ({u0:.0}..{u1:.0} us) is {vpp:.3} V, below {MIN_VPP:.3} V, which is 80 % of the {NGSPICE_VPP} Vpp \
         ngspice-47 sustains on the same deck at the same step (notes/BRIEF-B7.md, notes/baseline-B7/ngspice.md); \
         the engine's decay with the step is in notes/baseline-B7/measurements.md"
    );
}

/// The full coarse-step proof (W33's window): 1.25 ns = period/200 at 4 MHz (period/50 of the 16 MHz part the step
/// sizes were derived from), 300 us, the last 200 cycles (250..300 us). ngspice sustains 5.16 Vpp there; the engine's
/// oscillation decays and is a 0.339 Vpp residual ring in this window. It is ignored for its run time (about 14 s of a
/// debug run): the weekly tier runs it with the same assertion (`tools/test/tiers.d/ib3.json`,
/// `ignored-b7-sustain-coarse`), and the default run measures the same step over a shorter window in
/// `short_coarse_100us_1_25ns_keeps_oscillating`.
#[test]
#[ignore = "the full 300 us window at 1.25 ns costs about 14 s of a debug test run; the weekly tier runs it (tools/test/tiers.d/ib3.json, ignored-b7-sustain-coarse): cargo test --profile quick -p bs-engine --test it -- --ignored --nocapture b7_sustain::coarse_step_1_25ns_keeps_oscillating"]
fn coarse_step_1_25ns_keeps_oscillating() {
    let c = common::load_file("b7/pierce.bsc");
    let (stop, max_step, cycles) = (300e-6, 1.25e-9, 200);
    let (u0, u1) = ((stop - cycles as f64 * T_CYCLE) * 1e6, stop * 1e6);
    let t = std::time::Instant::now();
    let w = analysis::tran(&c, stop, max_step)
        .unwrap_or_else(|d| panic!("tran at {max_step:e}: {}", d[0].message));
    let vpp = vpp_last_cycles(&w, "V(XOUT)", stop, cycles);
    println!(
        "b7_sustain coarse: max step {max_step:e}, stop {stop:e}: Vpp {vpp:.3} V over the last {cycles} cycles \
         ({u0:.0}..{u1:.0} us), {} points in {:.1} s",
        w.t.len(),
        t.elapsed().as_secs_f64()
    );
    assert!(
        vpp >= MIN_VPP,
        "the Pierce oscillation died at max step {max_step:e}: Vpp of V(XOUT) over the last {cycles} cycles \
         ({u0:.0}..{u1:.0} us) is {vpp:.3} V, below {MIN_VPP:.3} V, which is 80 % of the {NGSPICE_VPP} Vpp \
         ngspice-47 sustains on the same deck at the same step (notes/BRIEF-B7.md, notes/baseline-B7/ngspice.md); \
         the engine's decay with the step is in notes/baseline-B7/measurements.md"
    );
}

/// The control: at 62.5 ps the engine sustains (W33: 5.01 Vpp at 300 us) and converges on the crystal's loaded
/// resonance, so this test passes on the current code and has to keep passing. Ignored for its run time (about 1 M
/// steps, about 68 s of a debug run under load): the weekly tier runs it with the same assertion
/// (`tools/test/tiers.d/ib3.json`, `ignored-b7-sustain-fine`).
#[test]
#[ignore = "the 60 us control at 62.5 ps is about 1 M steps and 30-70 s of a debug test run; the weekly tier runs it (tools/test/tiers.d/ib3.json, ignored-b7-sustain-fine): cargo test --profile quick -p bs-engine --test it -- --ignored --nocapture b7_sustain::fine_step_62_5ps_keeps_oscillating"]
fn fine_step_62_5ps_keeps_oscillating() {
    let c = common::load_file("b7/pierce.bsc");
    // W33 ran 300 us for this step (141 s in a release build, which is several times the budget here). The amplitude is
    // flat from the start at 62.5 ps (measurements.md: 4.92 Vpp in 0-25 us, 4.94 in 50-100 us, 5.01 at 300 us), so the
    // same 200-cycle window is measured on a 60 us run instead of a 300 us one.
    let (stop, max_step, cycles) = (60e-6, 62.5e-12, 200);
    let (u0, u1) = ((stop - cycles as f64 * T_CYCLE) * 1e6, stop * 1e6);
    let t = std::time::Instant::now();
    let w = analysis::tran(&c, stop, max_step)
        .unwrap_or_else(|d| panic!("tran at {max_step:e}: {}", d[0].message));
    let vpp = vpp_last_cycles(&w, "V(XOUT)", stop, cycles);
    println!(
        "b7_sustain fine: max step {max_step:e}, stop {stop:e}: Vpp {vpp:.3} V over the last {cycles} cycles \
         ({u0:.0}..{u1:.0} us), {} points in {:.1} s",
        w.t.len(),
        t.elapsed().as_secs_f64()
    );
    assert!(
        vpp >= MIN_VPP,
        "the Pierce oscillation is too small at max step {max_step:e}: Vpp of V(XOUT) over the last {cycles} cycles \
         ({u0:.0}..{u1:.0} us) is {vpp:.3} V, below {MIN_VPP:.3} V, which is 80 % of the {NGSPICE_VPP} Vpp \
         ngspice-47 sustains on the same deck at the same step (notes/baseline-B7/ngspice.md, measurements.md)"
    );
}
