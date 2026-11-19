//! The live view at Simulate's step gives Simulate's numbers to the last bit (the live accuracy figure, section 3.1).
//! The live engine runs with the document's `sim.dt` and `set_dt` both at Simulate's max step, a scope row on every
//! step; every Simulate time point the live run also has is compared bit for bit, every node voltage and every pin
//! current of a two-pin part. Simulate ends on its stop breakpoint (the last two points: the gap before it split in
//! two, then the stop itself) and the live run has no stop, so points within 3 max steps of the stop are not compared,
//! as in the figure.
//! The diode and LED examples differed (V(RECTIFIER) 6.6e-8 of its range): their max step is 1 / 25 of the stop time,
//! Simulate's first step min(stop / 100, max step) / 100 = 0.5 us and the live view's max step / 100 = 2 us; Newton then
//! ended at other last digits at the first shared point (2 us) and every point after it differed.
use bs_engine::*;

struct Run {
    t: Vec<f64>,
    s: Vec<(String, Vec<f64>)>,
}

fn doc(path: &str, dt: Option<f64>) -> Circuit {
    let p = format!("{}/../../examples/{}", env!("CARGO_MANIFEST_DIR"), path);
    let txt = std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("{p}: {e}"));
    let mut v: serde_json::Value = serde_json::from_str(&txt).unwrap();
    if let Some(dt) = dt {
        v["sim"]["dt"] = serde_json::json!(dt);
    }
    load(&v.to_string()).unwrap_or_else(|d| panic!("{path}: {d:#?}"))
}

fn times(c: &Circuit) -> (f64, f64) {
    let s = c.file.sim.simulate.as_ref();
    let stop = s.and_then(|s| s.stop).unwrap_or(5e-3);
    let ms = s.and_then(|s| s.max_step).unwrap_or(stop / 1000.0);
    (stop, ms)
}

fn live(c: &Circuit, dt: f64, stop: f64, names: &[String]) -> Run {
    let nets: Vec<i32> = names.iter().filter_map(|n| n.strip_prefix("V(").and_then(|n| n.strip_suffix(')'))).map(|n| c.nets.iter().position(|x| x.name == n).unwrap() as i32).collect();
    let parts: Vec<u32> = names.iter().filter_map(|n| n.strip_prefix("I(").and_then(|n| n.strip_suffix(')'))).map(|n| c.parts.iter().position(|p| p.id == n).unwrap() as u32).collect();
    let mut l = Live::new(c).unwrap_or_else(|d| panic!("{d:#?}"));
    l.set_dt(dt);
    l.set_steps_per_ms(1.0);
    l.set_sampler(&nets, &parts, 1e-300);
    let w = 1 + nets.len() + parts.len();
    let f = l.frame();
    let mut rows = vec![f.t];
    rows.extend(nets.iter().map(|&k| f.node_v[k as usize]));
    rows.extend(parts.iter().map(|&k| f.pin_i[k as usize][0]));
    let mut t = 0.0;
    while t < stop {
        let r = l.advance(stop / 200.0, 1e9);
        assert!(!r.stopped, "{:#?}", r.diags);
        t = r.t;
        let mut b = vec![0.0; l.sampled_len()];
        l.take_samples(&mut b);
        rows.extend(b);
    }
    let n = rows.len() / w;
    let col = |j: usize| (0..n).map(|k| rows[k * w + j]).collect::<Vec<f64>>();
    Run { t: col(0), s: names.iter().enumerate().map(|(j, nm)| (nm.clone(), col(1 + j))).collect() }
}

struct Cmp {
    signals: usize,
    differ: usize,
    matched: usize,
    unmatched: usize,
}

/// Live at Simulate's max step against Simulate on Simulate's points up to 3 max steps before the stop; prints each
/// difference and each Simulate point the live run does not have.
fn compare(path: &str) -> Cmp {
    let c0 = doc(path, None);
    let (stop, ms) = times(&c0);
    let c = doc(path, Some(ms));
    let sim = analysis::tran(&c0, stop, ms).unwrap_or_else(|d| panic!("{path}: {d:#?}"));
    let two: Vec<String> = c0.parts.iter().filter(|p| p.pins.len() == 2 && p.kind != "gnd").map(|p| format!("I({})", p.id)).collect();
    let names: Vec<String> = sim.series.iter().map(|s| s.name.clone()).filter(|n| (n.starts_with("V(") && !n.starts_with("V(N@")) || two.contains(n)).collect();
    let lv = live(&c, ms, stop, &names);
    let (mut bad, mut matched, mut unmatched) = (0, 0, 0);
    let mut first = true;
    for (nm, lvv) in &lv.s {
        let sv = &sim.series.iter().find(|s| &s.name == nm).unwrap().values;
        let mut j = 0;
        let mut worst: Option<(f64, f64, f64)> = None;
        for (k, &t) in sim.t.iter().enumerate() {
            if t > stop - 3.0 * ms {
                break;
            }
            while j + 1 < lv.t.len() && lv.t[j] < t {
                j += 1;
            }
            if lv.t[j] != t {
                if first {
                    unmatched += 1;
                    eprintln!("{path}: Simulate point {k} t = {t:e} has no live point (live {:e})", lv.t[j]);
                }
                continue;
            }
            if first {
                matched += 1;
            }
            if lvv[j].to_bits() != sv[k].to_bits() && worst.is_none() {
                worst = Some((t, sv[k], lvv[j]));
            }
        }
        first = false;
        if let Some((t, a, b)) = worst {
            bad += 1;
            eprintln!("{path}: {nm} first differs at t = {t:e}: Simulate {a:e}, live {b:e}");
        }
    }
    Cmp { signals: lv.s.len(), differ: bad, matched, unmatched }
}

#[test]
fn diode_and_led_examples_live_equals_simulate() {
    for path in ["diode-circuits/schottky-vs-silicon-drop.bsc", "diode-circuits/led-colors-forward-voltage.bsc"] {
        let r = compare(path);
        assert!(r.signals >= 7 && r.matched >= 29, "{path}: {} signals on {} points", r.signals, r.matched);
        assert_eq!(r.unmatched, 0, "{path}: {} of Simulate's points have no live point at the same time", r.unmatched);
        assert_eq!(r.differ, 0, "{path}: {} of {} signals differ between live and Simulate", r.differ, r.signals);
    }
}

/// The other examples whose max step is above a hundredth of their Setup's stop time: they started with a different
/// first step too (their values matched only because they settle in one Newton iteration, or did not share points).
#[test]
fn coarse_step_examples_live_equals_simulate() {
    for path in [
        "basics/wheatstone-bridge-null-detector.bsc",
        "led-drivers/led-current-shared-resistor-versus-one-per-led.bsc",
        "led-drivers/led-strip-series-parallel-12v.bsc",
        "led-drivers/lm317-constant-current-led-source.bsc",
        "sensors/lm35-temperature-gain-stage.bsc",
        "sensors/load-cell-instrumentation-amplifier.bsc",
        "sensors/ntc-bridge-amplifier.bsc",
        "sensors/quarter-bridge-nonlinearity-half-bridge.bsc",
        "sensors/thermistor-divider-linearising-parallel-resistor.bsc",
        "sensors/thermistor-linearisation-lut.bsc",
        "transistor-amplifiers/bjt-bias-fixed-vs-divider.bsc",
        "transistor-amplifiers/bjt-switch-base-resistor-forced-beta-saturation.bsc",
    ] {
        let r = compare(path);
        assert!(r.signals > 0 && r.matched >= 10, "{path}: {} signals on {} points", r.signals, r.matched);
        assert_eq!(r.unmatched, 0, "{path}: {} of Simulate's points have no live point at the same time", r.unmatched);
        assert_eq!(r.differ, 0, "{path}: {} of {} signals differ between live and Simulate", r.differ, r.signals);
    }
}
