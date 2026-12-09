//! The worked example of the failure estimate,
//! `examples/power-management/high-side-shunt-failure-estimate.bsc`, and its ngspice check.
//!
//! The example is a 12 V high-side shunt monitor: a 2 A fuse (F1), two 10 mohm shunts in parallel (RS1, RS2, 5 mohm
//! together), one contact of a mated single-pole connector (J1 into J2), a 12 ohm load (RL) and a bidirectional
//! current-sense amplifier (U1, gain 50, 1 mV offset, 75 uA input bias) that reads the shunt pair. Its `sim.failure`
//! block declares the property and the mission: 87 600 h (10 years) at 55 C, the two shunts as one parallel group,
//! a factor-of-two input bracket, judged on the operating point with a cascade of up to 3 steps. The measurements are
//! the load current (`I(RL)`, 0.9..1.1 A: "the load gets no power" is its leaving that window) and each leg's own
//! current (`I(RS1)`, `I(RS2)`, 0.35..0.65 A, the evidence that lets the parallel group count a single leg's failure).
//!
//! # The hand calculation (pinned by `the_worked_example_matches_the_hand_calculation`)
//!
//! `AF = exp((Ea / k) (1/T_ref - 1/T))` with Ea = 0.3 eV (the table's passives), k = 8.617333262e-5 eV/K, T_ref = 40 C:
//!
//! ```text
//! AF  = exp((0.3 / 8.617333262e-5) (1/313.15 - 1/328.15)) = 1.6622577361115798
//! ```
//!
//! A row counts when a run finds a failure (severity 2, or 3 for the cascade); severity 0, 1, 4 and an unsupported mode
//! do not. The counted shares of each part come from the example's own FMEA rows (the test reads them back):
//!
//! | part | rate (FIT) | counted rows (share) | counted share | lambda_ref (FIT) | lambda (FIT) |
//! |---|---|---|---|---|---|
//! | F1 fuse | 1 | open 0.5 (short 0.5 is severity 0) | 0.50 | 0.5 | 0.8311288680557899 |
//! | RS1 res | 2 | open 0.59 + short 0.05 (drift 0.36 is severity 1) | 0.64 | 1.28 | 2.127689902222822 |
//! | RS2 res | 2 | the same | 0.64 | 1.28 | 2.127689902222822 |
//! | J1 conn | 5 | open 0.5 (drift and pin_short do not apply to a one-pin connector) | 0.50 | 2.5 | 4.15564434027895 |
//! | J2 conn | 5 | the same | 0.50 | 2.5 | 4.15564434027895 |
//! | RL res | 2 | short 1.0 (severity 3: the cascade opens both shunts) | 1.00 | 2.0 | 3.3245154722231596 |
//! | U1 csa | 10 | none (its rows do not move the load current) | 0.00 | 0 | 0 |
//!
//! `p_i = 1 - exp(-lambda_i * 87600 * 1e-9)`:
//!
//! ```text
//! p_F1  = 7.280423848443629e-05     p_RS1 = p_RS2 = 1.863682667112565e-04
//! p_J1  = p_J2 = 3.63968191709807e-04   p_RL = 2.9118515273862666e-04   p_U1 = 0
//! pair  = p_RS1 * p_RS2 = 3.4733130836958039e-08
//! system = 1 - (1 - pair)(1 - p_F1)(1 - p_J1)(1 - p_J2)(1 - p_RL)
//!        = 0.0010915419000308013   (0.1091541900 %)
//! series = 1 - (1 - p_F1)(1 - p_RS1)(1 - p_RS2)(1 - p_J1)(1 - p_J2)(1 - p_RL)
//!        = 0.0014638021984030303   (0.1463802198 %)
//! lambda = 16.722312825282494 FIT
//! bracket: every rate / 2 -> 0.0005459112865855431, every rate x 2 -> 0.0021819616252071183
//! Birnbaum: J1 = J2 = 0.9992721613815732, RL = 0.9991994101328251, F1 = 0.9989811881646337,
//!           U1 = 0.9989084580999692, RS1 = RS2 = 0.0001861648444053929
//! ```
//!
//! The nominal operating point (the measurements' reference):
//!
//! ```text
//! I(RL)  = (12 - 0.04 * 2 * 75e-6 - 0.005 * 75e-6) / (12 + 0.04 + 0.005) = 0.9962634806973841 A
//! I(RS1) = I(RS2) = (I(RL) + 75e-6) / 2 = 0.4981692403488225 A
//! V(A)   = 11.960143460772098 V, V(B) = 11.95516176836861 V (the pair drops 4.981692403488074e-3 V)
//! V(OUT) = 1.65 + 50 * (4.981692403488074e-3 - 0.001) = 1.8490759548793225 V
//! ```
//!
//! The engine's figures match these to the last-bit differences of its correctly rounded `exp`; the checks compare at
//! 1e-12 relative, and the 60-digit recomputation of the same chain (`agents`-side evidence, not in this file) agrees
//! with the engine to 1.2e-16 absolute.
//!
//! # The ngspice check (`the_fault_transforms_match_ngspice`: it needs ngspice, and without the library it prints a
//! SKIPPED line - a failure under `BS_REQUIRE_ALL=1`)
//!
//! Every fault row the exporter can write is applied to the example, the deck is exported (`export::to_spice`, the
//! `bspice export-spice` text) and ngspice runs its `.op`; the node voltages, the shunt-pair voltage and I(V12) are
//! compared with the engine's operating point of the same faulted circuit. The current-sense amplifier is an
//! approximate-class part the exporter writes as a comment card, so its rows (stuck output, sense input open, supply
//! short, offset drift) are not in this check: they cannot move the load current anyway. Because the deck has no IC,
//! its two 75 uA input bias currents are missing there: the node voltages differ by about 6 uV (5e-7 relative) and
//! I(V12) by the 150 uA they draw, which the tolerances below allow (documented, not fudged: `1e-5` V absolute or `1e-6`
//! relative on a node voltage, `2e-6` V absolute on the pair voltage and `3e-4` A absolute on I(V12) plus `1e-6`
//! relative for the large currents of the load short).
use std::path::PathBuf;

use bs_engine::analysis;
use bs_engine::circuit::Circuit;
use bs_engine::failure_modes::{self, Fault};
use bs_engine::fmea::{self, FmeaOptions};
use bs_engine::measure::MeasureDef;
use bs_engine::probability::Structure;

/// The example, relative to the crate's `CARGO_MANIFEST_DIR`.
fn example_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../examples/power-management/high-side-shunt-failure-estimate.bsc")
}

fn load_example() -> Circuit {
    let path = example_path();
    let c = bs_engine::load_path(&path).unwrap_or_else(|d| panic!("{} does not load: {d:#?}", path.display()));
    let diags = bs_engine::validate(&c);
    assert!(!bs_engine::diag::has_errors(&diags), "the example has check errors: {diags:#?}");
    assert!(diags.is_empty(), "the example has validate warnings: {diags:#?}");
    c
}

/// The example's own `sim.failure` block, so the test and the file cannot drift apart.
fn failure_block(c: &Circuit) -> &serde_json::Value {
    c.file.sim.extra.get("failure").unwrap_or_else(|| panic!("the example has no sim.failure block"))
}

/// The example's saved measurements, as the CLI builds them for the tool.
fn measurement_defs(c: &Circuit) -> Vec<MeasureDef> {
    let v = c.file.extra.get("measurements").expect("the example has saved measurements");
    serde_json::from_value(v.clone()).unwrap_or_else(|e| panic!("the example's measurements are not usable: {e}"))
}

fn options_from_block(block: &serde_json::Value) -> FmeaOptions {
    assert_eq!(block["analysis"].as_str(), Some("op"), "the example is judged on the operating point");
    FmeaOptions {
        base: bs_engine::tolerance::Base::Op,
        max_depth: block["maxDepth"].as_u64().expect("maxDepth") as usize,
        mission_hours: block["missionHours"].as_f64().expect("missionHours"),
        temperature: Some(block["temperature"].as_f64().expect("temperature")),
        rate_spread: block["rateSpread"].as_f64().expect("rateSpread"),
        structure: Some(Structure::from_json(&block["structure"]).expect("the structure block")),
        ..FmeaOptions::default()
    }
}

fn row<'a>(report: &'a fmea::FmeaReport, part: &str, mode: &str) -> &'a fmea::FmeaRow {
    report
        .rows
        .iter()
        .find(|r| r.part == part && r.mode == mode && r.pins.is_empty())
        .unwrap_or_else(|| panic!("no {part} {mode} row"))
}

fn close_rel(got: f64, want: f64, what: &str) {
    let err = (got - want).abs();
    let scale = want.abs().max(f64::MIN_POSITIVE);
    assert!(err <= 1e-12 * scale, "{what}: {got:.17e} vs {want:.17e} (|diff| {err:.3e}, rel {:.3e})", err / scale);
}

#[test]
fn the_worked_example_matches_the_hand_calculation() {
    let c = load_example();
    let block = failure_block(&c);
    let opts = options_from_block(block);
    assert_eq!(opts.mission_hours, 87_600.0);
    assert_eq!(opts.temperature, Some(55.0));
    assert_eq!(opts.rate_spread, 2.0);
    assert_eq!(opts.max_depth, 3);
    let structure = opts.structure.as_ref().expect("the block declares a structure");
    assert_eq!(structure.groups.len(), 1, "one declared group");
    assert_eq!(structure.groups[0].parts, ["RS1", "RS2"]);
    assert_eq!(structure.groups[0].k, 2, "k omitted is parallel: both legs must fail");

    let report = fmea::run(&c, &opts, &measurement_defs(&c)).unwrap_or_else(|d| panic!("the worked example's FMEA fails: {d:#?}"));
    // 21 rows: 7 severity 0, 2 severity 1, 7 severity 2, 1 severity 3, 4 unsupported, no failed run.
    assert_eq!(report.faults_run, 21);
    assert_eq!((report.failed_runs, report.unsupported), (0, 4));
    let s = &report.summary;
    assert_eq!((s.level_0, s.level_1, s.level_2, s.level_3, s.level_4), (7, 2, 7, 1, 0));
    assert_eq!(report.parts_total, 11);
    assert_eq!(report.parts_with_data, 7);
    assert_eq!(report.no_failure_data, ["V12", "V33", "VR", "TP1"]);

    // The rows whose severity decides the counted shares: open takes the load down, the legs are watched, the IC is not.
    assert_eq!(row(&report, "F1", "open").severity, Some(2));
    assert_eq!(row(&report, "F1", "short").severity, Some(0), "a shorted fuse is still a 40 mohm wire");
    assert_eq!(row(&report, "RS1", "open").severity, Some(2));
    assert_eq!(row(&report, "RS1", "short").severity, Some(2));
    assert_eq!(row(&report, "RS1", "drift").severity, Some(1), "a 1.5x leg is degraded, not failed: the load current does not move");
    assert_eq!(row(&report, "J1", "open").severity, Some(2));
    assert_eq!(row(&report, "J2", "open").severity, Some(2));
    for mode in ["stuck_hi", "stuck_lo", "pin_open", "pin_short", "drift"] {
        let r = report.rows.iter().find(|r| r.part == "U1" && r.mode == mode).unwrap_or_else(|| panic!("no U1 {mode} row"));
        assert_eq!(r.severity, Some(0), "U1 {mode} must not move the load current");
    }
    // The load short: severity 3, the cascade destroyed both shunts at prated.
    let rl = row(&report, "RL", "short");
    assert_eq!(rl.severity, Some(3));
    let cascade: Vec<(&str, &str, f64)> = rl.cascade.iter().map(|s| (s.part.as_str(), s.rating.as_str(), s.pct)).collect();
    assert_eq!(cascade.len(), 2, "{cascade:?}");
    assert_eq!((cascade[0].0, cascade[0].1), ("RS1", "prated"));
    assert_eq!((cascade[1].0, cascade[1].1), ("RS2", "prated"));
    assert!(cascade.iter().all(|(_, _, pct)| *pct > 100.0), "{cascade:?}");

    // The probability block: the counts and every closed form of the module comment.
    let p = report.probability.as_ref().expect("the mission time gives a probability block");
    assert_eq!(p.counted.rows, 8);
    assert_eq!((p.counted.level_2, p.counted.level_3), (7, 1));
    assert_eq!(p.no_rate, Vec::<String>::new());
    close_rel(p.lambda_fit, 16.722312825282494, "the rate sum");
    close_rel(p.p_fail, 0.0010915419000308013, "the system figure");
    close_rel(p.p_fail_series.expect("a structure gives the series comparison"), 0.0014638021984030303, "every part in series");
    close_rel(p.p_fail_low.expect("the bracket low"), 0.0005459112865855431, "the bracket low figure");
    close_rel(p.p_fail_high.expect("the bracket high"), 0.0021819616252071183, "the bracket high figure");
    close_rel(p.lambda_fit_low.expect("the bracket low rate"), 16.722312825282494 / 2.0, "the bracket low rate");
    close_rel(p.lambda_fit_high.expect("the bracket high rate"), 16.722312825282494 * 2.0, "the bracket high rate");

    let want = [
        ("F1", 0.5, 0.8311288680557899, 7.280423848443629e-05),
        ("RS1", 1.28, 2.127689902222822, 1.863682667112565e-04),
        ("RS2", 1.28, 2.127689902222822, 1.863682667112565e-04),
        ("J1", 2.5, 4.15564434027895, 3.63968191709807e-04),
        ("J2", 2.5, 4.15564434027895, 3.63968191709807e-04),
        ("RL", 2.0, 3.3245154722231596, 2.9118515273862666e-04),
        ("U1", 0.0, 0.0, 0.0),
    ];
    assert_eq!(p.parts.len(), want.len());
    for (part, lambda_ref, lambda, pfail) in want {
        let q = p.parts.iter().find(|q| q.part == part).unwrap_or_else(|| panic!("{part} is not in the probability"));
        close_rel(q.lambda_fit_ref, lambda_ref, &format!("{part} lambda_ref"));
        close_rel(q.lambda_fit, lambda, &format!("{part} lambda"));
        close_rel(q.p_fail, pfail, &format!("{part} p"));
        close_rel(q.acceleration_factor, if part == "U1" { 1.0 } else { 1.6622577361115798 }, &format!("{part} AF"));
    }
    let group = &p.structure.as_ref().expect("the structure in the block").groups[0];
    assert_eq!(group.parts, ["RS1", "RS2"]);
    close_rel(group.p_fail, 3.4733130836958039e-08, "the parallel pair");
    assert_eq!(p.structure.as_ref().unwrap().series, ["F1", "J1", "J2", "RL", "U1"]);

    // Birnbaum importance: the sensitivity dP/dp at this operating point.
    let want_importance = [
        ("J1", 0.9992721613815732),
        ("J2", 0.9992721613815732),
        ("RL", 0.9991994101328251),
        ("F1", 0.9989811881646337),
        ("U1", 0.9989084580999692),
        ("RS1", 0.0001861648444053929),
        ("RS2", 0.0001861648444053929),
    ];
    assert_eq!(p.importance.len(), want_importance.len());
    for (part, birnbaum) in want_importance {
        let i = p.importance.iter().find(|i| i.part == part).unwrap_or_else(|| panic!("{part} has no importance"));
        close_rel(i.birnbaum, birnbaum, &format!("{part} Birnbaum"));
    }
    close_rel(p.importance[0].rate_share, 4.15564434027895 / 16.722312825282494, "J1's rate share");

    // The nominal measurements the rows were judged against, from the closed form in the module comment.
    let nominal: Vec<Option<f64>> = report.nominal.measures.iter().map(|m| m.value).collect();
    close_rel(nominal[0].expect("I(RL)"), 0.9962634806973841, "the nominal load current");
    close_rel(nominal[1].expect("I(RS1)"), 0.4981692403488225, "the nominal leg 1 current");
    close_rel(nominal[2].expect("I(RS2)"), 0.4981692403488225, "the nominal leg 2 current");
    // ... and the operating point behind them (the pair voltage and the IC's output are in the module comment).
    let op = analysis::op(&c).expect("the example's operating point");
    close_rel(op.node_v[c.nets.iter().position(|n| n.name == "N@10,8").expect("node A")], 11.960143460772098, "V(A)");
    close_rel(op.node_v[c.nets.iter().position(|n| n.name == "N@19,4").expect("node B")], 11.95516176836861, "V(B)");
    close_rel(op.node_v[c.nets.iter().position(|n| n.name == "N@18,22").expect("the IC output")], 1.8490759548793225, "V(OUT)");
}

/// The faults the exported deck can carry: every single fault of the power path, plus the cascade the load short starts.
fn ngspice_faults() -> Vec<(&'static str, Fault)> {
    vec![
        ("F1 open", Fault::open("F1")),
        ("F1 short", Fault::short("F1")),
        ("RS1 open", Fault::open("RS1")),
        ("RS1 short", Fault::short("RS1")),
        ("RS1 drift x1.5", Fault::drift("RS1", "r", 1.5)),
        ("RS2 open", Fault::open("RS2")),
        ("RS2 short", Fault::short("RS2")),
        ("RS2 drift x1.5", Fault::drift("RS2", "r", 1.5)),
        ("J1 open", Fault::open("J1")),
        ("J2 open", Fault::open("J2")),
        ("RL short", Fault::short("RL")),
    ]
}

/// The ngspice value of an engine net: ground is the constant 0, which has no plot vector.
fn ng_node(ng: &bs_ngspice::NgWaves, c: &Circuit, net: usize) -> Option<f64> {
    if net == 0 {
        return Some(0.0);
    }
    let name = bs_engine::export::spice_net_name(c, net);
    ng.get(&format!("V({name})")).and_then(|s| s.values.first().copied())
}

/// One faulted circuit through bs-engine's op and through ngspice's `.op` on its exported deck; returns the engine's
/// node voltages, the deck run and the number of compared nets.
fn compare_faulted(c: &Circuit, fault: &Fault, what: &str) -> (bs_engine::OpResult, bs_ngspice::NgWaves) {
    let fc = failure_modes::apply(c, fault).unwrap_or_else(|d| panic!("{what}: the transform refuses: {d:#?}"));
    assert!(!bs_engine::diag::has_errors(&fc.diags), "{what}: the faulted circuit has check errors: {:#?}", fc.diags);
    let out = analysis::op(&fc).unwrap_or_else(|d| panic!("{what}: the engine op failed: {d:#?}"));
    let deck = bs_engine::export::to_spice(&fc);
    let ng = match bs_ngspice::run_ngspice(&deck, Some(".op")) {
        Ok(w) => w,
        Err(e) => panic!("{what}: ngspice failed: {} {}", e.message, e.log.join(" | ")),
    };
    let u1 = fc.part("U1").expect("the sense IC is never faulted in this check");
    let ic_out_net = u1.nets[2];
    let mut compared = 0usize;
    for n in 1..fc.nets.len() {
        let name = bs_engine::export::spice_net_name(&fc, n);
        let v = out.node_v[n];
        let Some(s) = ng.get(&format!("V({name})")) else {
            assert_eq!(n, ic_out_net, "{what}: the deck has no vector for net {name} (engine net {n}), and it is not the IC's output net");
            continue;
        };
        let r = s.values.first().copied().unwrap_or(f64::NAN);
        let err = (v - r).abs();
        assert!(err <= 1e-5 || err <= 1e-6 * r.abs(), "{what}: V({name}) = {v:.17e} (engine) vs {r:.17e} (ngspice), |diff| {err:.3e}");
        compared += 1;
    }
    assert!(compared >= 4, "{what}: only {compared} nets were compared");
    // The source current: the deck has no IC, so its 150 uA of input bias current is missing there.
    let v12 = fc.parts.iter().position(|p| p.id == "V12").expect("V12");
    let ours = -out.pin_i[v12][0];
    let theirs = -ng.get("I(V12)").and_then(|s| s.values.first().copied()).unwrap_or_else(|| panic!("{what}: ngspice has no I(V12)"));
    let err = (ours - theirs).abs();
    assert!(err <= 3e-4 + 1e-6 * theirs.abs(), "{what}: I(V12) = {ours:.17e} (engine) vs {theirs:.17e} (ngspice), |diff| {err:.3e}");
    (out, ng)
}

/// The shunt-pair voltage in both simulators: the IC's IN+ pin net (node A) against its IN- pin net (node B).
fn pair_voltage(c: &Circuit, fault: &Fault, what: &str) -> (f64, f64) {
    let fc = failure_modes::apply(c, fault).unwrap_or_else(|d| panic!("{what}: the transform refuses: {d:#?}"));
    let out = analysis::op(&fc).unwrap_or_else(|d| panic!("{what}: the engine op failed: {d:#?}"));
    let deck = bs_engine::export::to_spice(&fc);
    let ng = bs_ngspice::run_ngspice(&deck, Some(".op")).unwrap_or_else(|e| panic!("{what}: ngspice failed: {}", e.message));
    let u1 = fc.part("U1").expect("U1");
    let (a, b) = (u1.nets[0], u1.nets[1]);
    let ours = out.node_v[a] - out.node_v[b];
    let va = ng_node(&ng, &fc, a);
    let vb = ng_node(&ng, &fc, b);
    let theirs = match (va, vb) {
        (Some(x), Some(y)) => x - y,
        other => panic!("{what}: ngspice has no pair vectors ({other:?})"),
    };
    (ours, theirs)
}

#[test]
fn the_fault_transforms_match_ngspice() {
    bs_ngspice::require_ngspice!();
    let c = load_example();
    // Every single fault of the power path: each is exported, run in ngspice and agrees with the engine's op on the
    // same circuit; the IC's output net is the only one the deck cannot carry.
    for (what, fault) in ngspice_faults() {
        compare_faulted(&c, &fault, what);
    }
    // The shunt pair is the redundant block: one leg open doubles its voltage drop while the load stays powered; one
    // leg shorted takes the pair to 0 V; a 1.5x drift raises it to 6 mohm of the pair. ngspice agrees in every case.
    for (what, fault, want_pair) in [
        ("RS1 open", Fault::open("RS1"), 9.9585e-3),
        ("RS2 open", Fault::open("RS2"), 9.9585e-3),
        ("RS1 short", Fault::short("RS1"), 0.0),
        ("RS2 short", Fault::short("RS2"), 0.0),
        ("RS1 drift x1.5", Fault::drift("RS1", "r", 1.5), 5.9748e-3),
        ("RS2 drift x1.5", Fault::drift("RS2", "r", 1.5), 5.9748e-3),
    ] {
        let (ours, theirs) = pair_voltage(&c, &fault, what);
        assert!((ours - theirs).abs() <= 2e-6, "{what}: the pair voltage is {ours:.17e} (engine) vs {theirs:.17e} (ngspice)");
        assert!((ours - want_pair).abs() <= 2e-4, "{what}: the pair voltage is {ours:.17e}, expected about {want_pair:.6e}");
    }
    // The load short cuts the load: the first-fault circuit carries 12 V / (40 mohm + 5 mohm) in both simulators, and
    // the cascade's last circuit (both shunts open) has no supply current and the load node at ground in both.
    let short = Fault::short("RL");
    let (out, ng) = compare_faulted(&c, &short, "RL short");
    let fc = failure_modes::apply(&c, &short).expect("the load short");
    let u1 = fc.part("U1").expect("U1");
    let load = out.node_v[u1.nets[1]];
    let load_ng = ng_node(&ng, &fc, u1.nets[1]).unwrap_or(f64::NAN);
    assert!(load.abs() < 1e-6 && load_ng.abs() < 1e-6, "a shorted load sits at ground: engine {load:.3e} V, ngspice {load_ng:.3e} V");
    let v12 = fc.parts.iter().position(|p| p.id == "V12").expect("V12");
    assert!((-out.pin_i[v12][0] - 12.0 / 0.045).abs() < 0.5, "the load short draws about 266.7 A: {}", -out.pin_i[v12][0]);
    let mut final_circuit = fc.clone();
    for part in ["RS1", "RS2"] {
        final_circuit = failure_modes::apply(&final_circuit, &Fault::open(part)).expect("the cascade's open");
    }
    let out = analysis::op(&final_circuit).expect("the cascade's last operating point");
    let deck = bs_engine::export::to_spice(&final_circuit);
    let ng = bs_ngspice::run_ngspice(&deck, Some(".op")).unwrap_or_else(|e| panic!("the cascade deck: ngspice failed: {}", e.message));
    let v12 = final_circuit.parts.iter().position(|p| p.id == "V12").expect("V12");
    let ours = -out.pin_i[v12][0];
    let theirs = -ng.get("I(V12)").and_then(|s| s.values.first().copied()).unwrap_or(f64::NAN);
    assert!(ours.abs() <= 3e-4 && theirs.abs() <= 1e-9, "with both shunts open nothing feeds the load: engine {ours:.3e} A (the IC bias), ngspice {theirs:.3e} A");
    let u1 = final_circuit.part("U1").expect("U1");
    let load_ng = ng_node(&ng, &final_circuit, u1.nets[1]).unwrap_or(f64::NAN);
    assert!(load_ng.abs() < 1e-9, "the load node is at ground after the cascade in ngspice: {load_ng:.3e} V");
    assert!(out.node_v[u1.nets[1]].abs() < 1e-6, "the load node is at ground after the cascade in the engine: {:.3e} V", out.node_v[u1.nets[1]]);
}
