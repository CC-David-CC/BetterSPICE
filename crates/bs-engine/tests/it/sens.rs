//! P2 part 2: `.sens` (DC sensitivity of one output to every part parameter), tests written first against the
//! API the build worker is to provide.
//!
//! API under contract (the survey's shape, `notes/baseline-P2/sens-survey.md` §3.1; `bs-engine` has no `sens`
//! module at the HEAD this file was written on, so this file is red until the build worker lands `src/sens.rs`):
//!
//! ```text
//! pub struct SensRow {
//!     pub name: String,              // "R1.r"
//!     pub part: String,              // "R1"
//!     pub kind: String,              // "res"
//!     pub param: String,             // "r"
//!     pub value: f64,                // the nominal value in SI units
//!     pub unit: String,              // "ohm", "V", "A", "S", "F", "1"
//!     pub sensitivity: f64,          // d(output)/d(param)
//!     pub normalized_relative: f64,  // d(output)/d(ln param) = sensitivity * value (0 when value == 0)
//! }
//! pub struct SensResult {
//!     pub output: String,        // "V(OUT)", "V(OUT,REF)" or "I(V1)"
//!     pub output_unit: String,   // "V" or "A"
//!     pub output_value: f64,     // the DC value at the output
//!     pub rows: Vec<SensRow>,
//!     pub diags: Vec<Diag>,
//! }
//! pub fn sens(c: &Circuit, output: &str, params: &[String], o: &SimOptions) -> Result<SensResult, Vec<Diag>>;
//! ```
//!
//! `params` is the row filter: empty is every part's numeric keys; `"R1"`, `"R1.r"` and `"r"` are matched
//! case-insensitively; a filter entry that matches no DC row (an AC-only key such as `V1.ac_mag` on a plain
//! source, or an unknown part) is an `E_PARAM`, not an empty table.
//!
//! The CLI/MCP shape the build worker is to produce (snake_case with the outer `analysis` key, like `tf`/`pz`):
//!
//! ```text
//! {"analysis":"sens","output":"V(OUT)","output_unit":"V","output_value":6.666666666666667,
//!  "rows":[{"name":"R1.r","part":"R1","kind":"res","param":"r","value":1000.0,"unit":"ohm",
//!           "sensitivity":-0.0022222222222222222,"normalized_relative":-2.222222222222222},
//!          {"name":"R2.r","part":"R2","kind":"res","param":"r","value":2000.0,"unit":"ohm",
//!           "sensitivity":0.0011111111111111111,"normalized_relative":2.222222222222222},
//!          {"name":"V1.v","part":"V1","kind":"vdc","param":"v","value":10.0,"unit":"V",
//!           "sensitivity":0.6666666666666666,"normalized_relative":6.666666666666667}],
//!  "diags":[]}
//! ```
//!
//! References: `notes/baseline-P2/ngspice/sens-divider.json` (W43, ngspice-47 through the vendored DLL) and
//! `notes/baseline-P2/w89-sens-probes/out/` (W89's probes). Fixtures are the W43/W89 decks translated to `.bsc`
//! under `tests/circuits/p2/`. Tolerances are the survey's §3.6 and their reason:
//!  * engine vs closed form, 1e-12 relative: linear stamps and one LU solve, so round-off only. This bound is
//!    only reachable with an exact/algebraic `dF/dp` for a linear parameter (a resistor's `dG/dr = -1/r^2`, a
//!    source's `db/dv`, a gain's matrix entry): a finite difference of the load cannot reach 1e-12 here - for
//!    `G = 1/r` the relative error of `(load(r+d)-load(r-d))/(2d)` is about eps/d, i.e. 2e-10 at d/r = 1e-6
//!    and 1e-8 at its optimum d/r ~ sqrt(eps), and a one-sided difference is worse (O(d) = 1e-6).
//!  * engine vs ngspice, resistor rows 1e-5: ngspice's own resistor sensitivities are exactly 1.000e-6 low on
//!    three dividers and on the VCCS/op-amp decks (measured), so the reference itself is 1 ppm from the closed
//!    form and 1e-6 would fail against it; source and gain rows 1e-9 (measured difference 4e-11..9e-11);
//!  * engine vs a whole-operating-point central difference, 1e-6 relative with delta = 1e-4 |p|: O(delta^2)
//!    truncation, no ngspice involved - this is the check that validates nonlinear rows and the rows ngspice gets
//!    wrong (its resistor 1 ppm, its zero `d1:rs`).
//!
//! One reference value is deliberately looser than W89's plan proposed: ngspice-47's `d1:n` row is 0.5877553758,
//! while the closed-form derivative of its own operating point (V(OUT) = 0.6297868309 V from its `.op`) is
//! 0.58776470 - 1.58e-5 apart. The engine's whole-op central difference at that deck lands on 0.58776465 and is
//! stable for delta 1e-3..1e-5, so the engine value is the right one; 1e-5 against ngspice would fail on the
//! reference itself, as its resistor rows do (the measured 1.000e-6 bias). The engine's exact value is checked
//! against the whole-op difference at 1e-6 in `every_row_matches_a_whole_operating_point_difference` and against
//! ngspice at 5e-5 here.
use crate::common;
use bs_engine::analysis::{self, SimOptions};
use bs_engine::codes;
use bs_engine::sens::{self, SensResult, SensRow};
use bs_engine::{Circuit, Diag, Severity};
use common::*;

fn opts() -> SimOptions {
    SimOptions::default()
}

fn run(c: &Circuit, out: &str) -> SensResult {
    sens::sens(c, out, &[], &opts()).unwrap_or_else(|d| panic!("{out}: {d:#?}"))
}

fn run_filtered(c: &Circuit, out: &str, params: &[&str]) -> Result<SensResult, Vec<Diag>> {
    let p: Vec<String> = params.iter().map(|s| s.to_string()).collect();
    sens::sens(c, out, &p, &opts())
}

fn row<'a>(r: &'a SensResult, name: &str) -> &'a SensRow {
    r.rows.iter().find(|x| x.name.eq_ignore_ascii_case(name)).unwrap_or_else(|| {
        panic!("no row {name}; rows: {:?}", r.rows.iter().map(|x| x.name.as_str()).collect::<Vec<_>>())
    })
}

fn names(r: &SensResult) -> Vec<&str> {
    r.rows.iter().map(|x| x.name.as_str()).collect()
}

fn message(d: &[Diag]) -> String {
    d.iter().map(|x| format!("{} {}", x.message, x.fix)).collect::<Vec<_>>().join(" | ")
}

/// The analysis must refuse this input with one error `E_PARAM` with a fix, and return the diagnostics.
fn expect_param(r: Result<SensResult, Vec<Diag>>) -> Vec<Diag> {
    match r {
        Ok(_) => panic!("expected E_PARAM, the analysis succeeded"),
        Err(d) => {
            assert!(d.iter().any(|x| x.code == codes::E_PARAM && x.severity == Severity::Error), "no E_PARAM in {d:#?}");
            for x in &d {
                assert!(!x.fix.trim().is_empty(), "diagnostic without a fix: {x:#?}");
            }
            d
        }
    }
}

fn node_v(c: &Circuit, net: &str) -> f64 {
    let op = analysis::op(c).unwrap_or_else(|d| panic!("operating point of the perturbed circuit: {d:#?}"));
    common::v(&op, net)
}

/// A copy of `c` with `part.param` set to `value` (the same in-place value change the analysis makes).
fn perturbed(c: &Circuit, part: &str, param: &str, value: f64) -> Circuit {
    let mut c = c.clone();
    let p = c.parts.iter_mut().find(|p| p.id == part).unwrap_or_else(|| panic!("no part {part}"));
    p.p.insert(param.to_string(), value.into());
    c
}

/// Vin 10 V, R1 1 k IN->OUT, R2 2 k OUT->0 (W43 `sens-divider.cir`).
///   V(OUT) = 10 R2/(R1+R2) = 20/3 V
///   dV/dR1 = -Vin R2/(R1+R2)^2 = -2/900 V/ohm,  dV/dR2 = +Vin R1/(R1+R2)^2 = +1/900
///   dV/dVin = R2/(R1+R2) = 2/3, and normalized_relative = sensitivity * value:
///   -2.2222222222222222, +2.2222222222222222, +6.666666666666667.
/// ngspice-47 (W43 `ngspice/sens-divider.json`): r1 -2.222220000124626e-3, r2 +1.1111100000623128e-3,
/// vin +6.666666666414282e-1, r1_scale -2.2222199996427583, r2_scale +2.222219999642758.
#[test]
fn a_resistive_divider_matches_the_hand_values_and_ngspice() {
    let c = load_file("p2/sens-divider.bsc");
    let r = run(&c, "V(OUT)");
    assert!(r.output.eq_ignore_ascii_case("V(OUT)"), "output {:?}", r.output);
    assert_eq!(r.output_unit, "V");
    assert!(close_rel(r.output_value, 10.0 * 2000.0 / 3000.0, 1e-12), "output_value {}", r.output_value);
    assert!(!r.diags.iter().any(|d| d.severity == Severity::Error), "{:#?}", r.diags);

    // rows in part order, one per numeric key the part sets (`tol` is analysis-only, not a row)
    assert_eq!(names(&r), ["V1.v", "R1.r", "R2.r"]);
    let v1 = row(&r, "V1.v");
    let r1 = row(&r, "R1.r");
    let r2 = row(&r, "R2.r");
    assert_eq!((v1.part.as_str(), v1.kind.as_str(), v1.param.as_str()), ("V1", "vdc", "v"));
    assert_eq!((r1.part.as_str(), r1.kind.as_str(), r1.param.as_str()), ("R1", "res", "r"));
    assert_eq!((r2.part.as_str(), r2.kind.as_str(), r2.param.as_str()), ("R2", "res", "r"));
    assert_eq!((v1.value, r1.value, r2.value), (10.0, 1000.0, 2000.0));
    assert_eq!((v1.unit.as_str(), r1.unit.as_str(), r2.unit.as_str()), ("V", "ohm", "ohm"));

    // closed form (linear circuit: exact stamps and one LU solve, so 1e-12 is round-off)
    let d_r1 = -10.0 * 2000.0 / (3000.0 * 3000.0);
    let d_r2 = 10.0 * 1000.0 / (3000.0 * 3000.0);
    assert!(close_rel(r1.sensitivity, d_r1, 1e-12), "dV/dR1 {} want {d_r1}", r1.sensitivity);
    assert!(close_rel(r2.sensitivity, d_r2, 1e-12), "dV/dR2 {} want {d_r2}", r2.sensitivity);
    assert!(close_rel(v1.sensitivity, 2.0 / 3.0, 1e-12), "dV/dVin {}", v1.sensitivity);
    assert!(close_rel(r1.normalized_relative, d_r1 * 1000.0, 1e-12), "R1 relative {}", r1.normalized_relative);
    assert!(close_rel(r2.normalized_relative, d_r2 * 2000.0, 1e-12), "R2 relative {}", r2.normalized_relative);
    assert!(close_rel(v1.normalized_relative, 10.0 * 2.0 / 3.0, 1e-12), "V1 relative {}", v1.normalized_relative);

    // ngspice-47: resistor rows at 1e-5 (its own 1 ppm bias), the source row at 1e-9
    assert!(close_rel(r1.sensitivity, -2.222220000124626e-3, 1e-5), "R1 vs ngspice {}", r1.sensitivity);
    assert!(close_rel(r2.sensitivity, 1.1111100000623128e-3, 1e-5), "R2 vs ngspice {}", r2.sensitivity);
    assert!(close_rel(v1.sensitivity, 6.666666666414282e-1, 1e-9), "V1 vs ngspice {}", v1.sensitivity);
    // `_scale` in ngspice is dV/d(ln p), our normalized_relative; it carries the same 1e-6 resistor bias
    assert!(close_rel(r1.normalized_relative, -2.2222199996427583, 1e-5), "R1 _scale {}", r1.normalized_relative);
    assert!(close_rel(r2.normalized_relative, 2.222219999642758, 1e-5), "R2 _scale {}", r2.normalized_relative);

    // the filter: one row, all rows of a part, or every row with a key, matched case-insensitively
    let one = run_filtered(&c, "V(OUT)", &["R1.r"]).unwrap_or_else(|d| panic!("{d:#?}"));
    assert_eq!(names(&one), ["R1.r"]);
    let all_r = run_filtered(&c, "V(OUT)", &["r"]).unwrap_or_else(|d| panic!("{d:#?}"));
    assert_eq!(names(&all_r), ["R1.r", "R2.r"]);
    let part = run_filtered(&c, "V(OUT)", &["v1"]).unwrap_or_else(|d| panic!("{d:#?}"));
    assert_eq!(names(&part), ["V1.v"]);
}

/// The 500/1500 divider (W89 `sens-r500.cir`): dV/dR1 = -3.75e-3, dV/dR2 = +1.25e-3, dV/dVin = 0.75,
/// V(OUT) = 7.5 V; ngspice -3.7499962502103058e-3, +1.2499987499345769e-3, 0.74999999997160682,
/// scales -1.8749981246985772 / +1.874998124901865. The differential output `V(OUT,REF)` of the 1k/2k/3k
/// network (W89 `sens-diff.cir`): V(OUT) = 25/3 V, V(REF) = 5 V, so V(OUT,REF) = 10/3 V;
///   dV/dR1 = dV/dR3 = -1/1800, dV/dR2 = +1/900, dV/dVin = 1/3;
/// ngspice -5.5555500003115661e-4, +1.1111100000623126e-3, -5.55554999970923e-4, +3.3333333332071402e-1.
#[test]
fn a_second_divider_ratio_and_a_difference_output_match_the_reference() {
    let c = load_file("p2/sens-divider-r500.bsc");
    let r = run(&c, "V(OUT)");
    assert!(close_rel(r.output_value, 7.5, 1e-12), "output_value {}", r.output_value);
    let r1 = row(&r, "R1.r");
    let r2 = row(&r, "R2.r");
    let v1 = row(&r, "V1.v");
    assert!(close_rel(r1.sensitivity, -3.75e-3, 1e-12), "dV/dR1 {}", r1.sensitivity);
    assert!(close_rel(r2.sensitivity, 1.25e-3, 1e-12), "dV/dR2 {}", r2.sensitivity);
    assert!(close_rel(v1.sensitivity, 0.75, 1e-12), "dV/dVin {}", v1.sensitivity);
    assert!(close_rel(r1.normalized_relative, -1.875, 1e-12), "R1 relative {}", r1.normalized_relative);
    assert!(close_rel(r2.normalized_relative, 1.875, 1e-12), "R2 relative {}", r2.normalized_relative);
    assert!(close_rel(v1.normalized_relative, 7.5, 1e-12), "V1 relative {}", v1.normalized_relative);
    assert!(close_rel(r1.sensitivity, -3.7499962502103058e-3, 1e-5), "R1 vs ngspice {}", r1.sensitivity);
    assert!(close_rel(r2.sensitivity, 1.2499987499345769e-3, 1e-5), "R2 vs ngspice {}", r2.sensitivity);
    assert!(close_rel(v1.sensitivity, 0.74999999997160682, 1e-9), "V1 vs ngspice {}", v1.sensitivity);
    assert!(close_rel(r1.normalized_relative, -1.8749981246985772, 1e-5), "R1 scale {}", r1.normalized_relative);
    assert!(close_rel(r2.normalized_relative, 1.874998124901865, 1e-5), "R2 scale {}", r2.normalized_relative);

    let d = load_file("p2/sens-diff.bsc");
    let q = run(&d, "V(OUT,REF)");
    assert!(q.output.eq_ignore_ascii_case("V(OUT,REF)"), "output {:?}", q.output);
    assert_eq!(q.output_unit, "V");
    assert!(close_rel(q.output_value, 10.0 / 3.0, 1e-12), "V(OUT,REF) {}", q.output_value);
    assert_eq!(names(&q), ["V1.v", "R1.r", "R2.r", "R3.r"]);
    let q1 = row(&q, "R1.r");
    let q2 = row(&q, "R2.r");
    let q3 = row(&q, "R3.r");
    let qv = row(&q, "V1.v");
    assert!(close_rel(q1.sensitivity, -1.0 / 1800.0, 1e-12), "diff dV/dR1 {}", q1.sensitivity);
    assert!(close_rel(q2.sensitivity, 1.0 / 900.0, 1e-12), "diff dV/dR2 {}", q2.sensitivity);
    assert!(close_rel(q3.sensitivity, -1.0 / 1800.0, 1e-12), "diff dV/dR3 {}", q3.sensitivity);
    assert!(close_rel(qv.sensitivity, 1.0 / 3.0, 1e-12), "diff dV/dVin {}", qv.sensitivity);
    assert!(close_rel(q1.normalized_relative, -1000.0 / 1800.0, 1e-12), "diff R1 relative {}", q1.normalized_relative);
    assert!(close_rel(q2.normalized_relative, 2000.0 / 900.0, 1e-12), "diff R2 relative {}", q2.normalized_relative);
    assert!(close_rel(q3.normalized_relative, -3000.0 / 1800.0, 1e-12), "diff R3 relative {}", q3.normalized_relative);
    assert!(close_rel(qv.normalized_relative, 10.0 / 3.0, 1e-12), "diff V1 relative {}", qv.normalized_relative);
    assert!(close_rel(q1.sensitivity, -5.5555500003115661e-4, 1e-5), "diff R1 vs ngspice {}", q1.sensitivity);
    assert!(close_rel(q2.sensitivity, 1.1111100000623126e-3, 1e-5), "diff R2 vs ngspice {}", q2.sensitivity);
    assert!(close_rel(q3.sensitivity, -5.55554999970923e-4, 1e-5), "diff R3 vs ngspice {}", q3.sensitivity);
    assert!(close_rel(qv.sensitivity, 3.3333333332071402e-1, 1e-9), "diff V1 vs ngspice {}", qv.sensitivity);
    assert!(close_rel(q1.normalized_relative, -0.5555549999106898, 1e-5), "diff R1 scale {}", q1.normalized_relative);
    assert!(close_rel(q2.normalized_relative, 2.2222199996427574, 1e-5), "diff R2 scale {}", q2.normalized_relative);
    assert!(close_rel(q3.normalized_relative, -1.666664999912769, 1e-5), "diff R3 scale {}", q3.normalized_relative);
}

/// `I(V1)` is the current into the source's + pin through the source (the engine's branch convention), so the
/// delivering supply is negative: I(V1) = -10/3000 A. Then dI/dR1 = dI/dR2 = +Vin/(R1+R2)^2 = +1/900000 A/ohm,
/// dI/dVin = -1/(R1+R2) = -1/3000 A/V. ngspice `.sens I(Vin)` (W89 `sens-i.cir`): +1.1111100000623131e-6 (R1),
/// +1.1111100000623127e-6 (R2), -3.33333333321321e-4 (V1); relative forms +1.1111099998213794e-3,
/// +2.222219999642758e-3.
#[test]
fn a_current_output_uses_the_same_sign_as_the_source_current() {
    let c = load_file("p2/sens-divider.bsc");
    let r = run(&c, "I(V1)");
    assert!(r.output.eq_ignore_ascii_case("I(V1)"), "output {:?}", r.output);
    assert_eq!(r.output_unit, "A");
    assert!(close_rel(r.output_value, -10.0 / 3000.0, 1e-12), "I(V1) {}", r.output_value);
    assert_eq!(names(&r), ["V1.v", "R1.r", "R2.r"]);
    let v1 = row(&r, "V1.v");
    let r1 = row(&r, "R1.r");
    let r2 = row(&r, "R2.r");
    let d_r = 10.0 / (3000.0 * 3000.0);
    assert!(close_rel(r1.sensitivity, d_r, 1e-12), "dI/dR1 {}", r1.sensitivity);
    assert!(close_rel(r2.sensitivity, d_r, 1e-12), "dI/dR2 {}", r2.sensitivity);
    assert!(close_rel(v1.sensitivity, -1.0 / 3000.0, 1e-12), "dI/dVin {}", v1.sensitivity);
    // the sign is explicit: more resistance means less current, more drive means more current delivered
    assert!(r1.sensitivity > 0.0 && r2.sensitivity > 0.0, "R rows {} {}", r1.sensitivity, r2.sensitivity);
    assert!(v1.sensitivity < 0.0, "V1 row {}", v1.sensitivity);
    assert!(r1.normalized_relative > 0.0 && r2.normalized_relative > 0.0);
    assert!(v1.normalized_relative < 0.0);
    assert!(close_rel(r1.normalized_relative, 1000.0 / 900000.0, 1e-12), "R1 relative {}", r1.normalized_relative);
    assert!(close_rel(r2.normalized_relative, 2000.0 / 900000.0, 1e-12), "R2 relative {}", r2.normalized_relative);
    assert!(close_rel(v1.normalized_relative, -10.0 / 3000.0, 1e-12), "V1 relative {}", v1.normalized_relative);

    // ngspice-47 `.sens I(Vin)`: resistor rows at 1e-5 (its 1 ppm path), the source row at 1e-9
    assert!(close_rel(r1.sensitivity, 1.1111100000623131e-6, 1e-5), "R1 vs ngspice {}", r1.sensitivity);
    assert!(close_rel(r2.sensitivity, 1.1111100000623127e-6, 1e-5), "R2 vs ngspice {}", r2.sensitivity);
    assert!(close_rel(v1.sensitivity, -3.33333333321321e-4, 1e-9), "V1 vs ngspice {}", v1.sensitivity);
    assert!(close_rel(r1.normalized_relative, 1.1111099998213794e-3, 1e-5), "R1 scale {}", r1.normalized_relative);
    assert!(close_rel(r2.normalized_relative, 2.222219999642758e-3, 1e-5), "R2 scale {}", r2.normalized_relative);
}

/// The VCCS deck (W89 `sens-vccs.cir`): V1 1 V, R1 1 k in parallel with the drive, G1 0 GOUT IN 0 1 mS,
/// R3 1 k from GOUT to ground. V(GOUT) = gm Vin R3 = 1 V, so dV/dgm = Vin R3 = 1000 V/A,
/// dV/dVin = gm R3 = 1 V/V, dV/dR3 = gm Vin = 1e-3 A, and dV/dR1 = 0 exactly (R1 is across the ideal drive).
/// ngspice-47: g1_gain 999.99999990732499 (1e-9), v1 0.99999999991773336 (1e-9), r3 9.99999000056e-4 (1e-5).
///
/// The diode deck (W89 `sens-diode.cir`): V1 1 V, R1 1 k, D1 Is 1e-14, N 1, Rs 1. ngspice-47 d1:is
/// -2.4153236173354653e12 (1e-5), d1:n 0.5877553757789831 (5e-5, see the module comment: ngspice's own one-sided
/// model-parameter difference is 1.58e-5 from the closed form), and **d1:rs = 0** because ngspice's `.sens` does
/// not compute the series-resistance sensitivity - the engine must report the real, nonzero row; the whole-op
/// central-difference test below validates it.
#[test]
fn a_controlled_source_gain_and_a_diode_parameter_are_differentiated() {
    let c = load_file("p2/sens-vccs.bsc");
    let r = run(&c, "V(GOUT)");
    assert!(close_rel(r.output_value, 1.0, 1e-12), "V(GOUT) {}", r.output_value);
    assert_eq!(names(&r), ["V1.v", "R1.r", "G1.gm", "R3.r"]);
    let g = row(&r, "G1.gm");
    assert_eq!((g.value, g.unit.as_str()), (0.001, "S"));
    assert!(close_rel(g.sensitivity, 1000.0, 1e-12), "dV/dgm {}", g.sensitivity);
    assert!(close_rel(g.normalized_relative, 1.0, 1e-12), "gm relative {}", g.normalized_relative);
    assert!(close_rel(g.sensitivity, 999.99999990732499, 1e-9), "gm vs ngspice {}", g.sensitivity);
    let v1 = row(&r, "V1.v");
    assert!(close_rel(v1.sensitivity, 1.0, 1e-12), "dV/dVin {}", v1.sensitivity);
    assert!(close_rel(v1.sensitivity, 0.99999999991773336, 1e-9), "V1 vs ngspice {}", v1.sensitivity);
    let r3 = row(&r, "R3.r");
    assert!(close_rel(r3.sensitivity, 1e-3, 1e-12), "dV/dR3 {}", r3.sensitivity);
    assert!(close_rel(r3.sensitivity, 0.00099999900005608156, 1e-5), "R3 vs ngspice {}", r3.sensitivity);
    let r1 = row(&r, "R1.r");
    assert!(r1.sensitivity.abs() < 1e-12, "R1 does not move the output, row {}", r1.sensitivity);
    assert!(r1.normalized_relative.abs() < 1e-12, "R1 relative {}", r1.normalized_relative);

    let d = load_file("p2/sens-diode.bsc");
    let q = run(&d, "V(OUT)");
    let op = analysis::op(&d).unwrap_or_else(|e| panic!("{e:#?}"));
    assert!(close_rel(q.output_value, common::v(&op, "OUT"), 1e-12), "V(OUT) {} vs op {}", q.output_value, common::v(&op, "OUT"));
    assert_eq!(names(&q), ["V1.v", "R1.r", "D1.is", "D1.n", "D1.rs"]);
    let is = row(&q, "D1.is");
    let n = row(&q, "D1.n");
    let rs = row(&q, "D1.rs");
    assert_eq!((is.value, n.value, rs.value), (1e-14, 1.0, 1.0));
    assert_eq!((is.unit.as_str(), rs.unit.as_str()), ("A", "ohm"));
    // N is dimensionless: the survey says "1"; an empty unit for a pure number is accepted too
    assert!(n.unit == "1" || n.unit.is_empty(), "diode n unit {:?}", n.unit);
    assert!(close_rel(is.sensitivity, -2.4153236173354653e12, 1e-5), "D1.is vs ngspice {}", is.sensitivity);
    assert!(is.sensitivity < 0.0, "D1.is sign {}", is.sensitivity);
    assert!(close_rel(n.sensitivity, 0.5877553757789831, 5e-5), "D1.n vs ngspice {}", n.sensitivity);
    assert!(n.sensitivity > 0.0, "D1.n sign {}", n.sensitivity);
    assert!(rs.sensitivity.is_finite() && rs.sensitivity > 1e-6, "D1.rs must not copy ngspice's 0, got {}", rs.sensitivity);
}

/// The self-check, no ngspice: for every reported row of the diode and the op-amp stage, change the parameter
/// by delta = 1e-4 |p| each way, solve the operating point again and compare the central difference with the
/// sens row at 1e-6 relative. For a linear network the difference is exact; for the diode the truncation is
/// O(delta^2) ~1e-8 (verified on this deck at delta 1e-3..1e-5). This is the check that would catch a wrong
/// sign, a missing term, or a row ngspice reports as 0 (d1:rs).
#[test]
fn every_row_matches_a_whole_operating_point_difference() {
    for fixture in ["p2/sens-diode.bsc", "p2/sens-opamp.bsc"] {
        let c = load_file(fixture);
        let r = run(&c, "V(OUT)");
        assert!(!r.rows.is_empty(), "{fixture}: no rows");
        for row in &r.rows {
            assert!(row.value != 0.0 && row.value.is_finite(), "{}: value {}", row.name, row.value);
            let d = 1e-4 * row.value.abs();
            let up = perturbed(&c, &row.part, &row.param, row.value + d);
            let down = perturbed(&c, &row.part, &row.param, row.value - d);
            let fd = (node_v(&up, "OUT") - node_v(&down, "OUT")) / (2.0 * d);
            assert!(
                close_rel(row.sensitivity, fd, 1e-6),
                "{fixture} {}: sens {:e} vs whole-op central difference {:e} (delta {:e})",
                row.name,
                row.sensitivity,
                fd,
                d
            );
        }
    }
    // the op-amp stage's V(OUT) at the point is the W43/W89 number (a linear solve, so 1e-12)
    let c = load_file("p2/sens-opamp.bsc");
    let r = run(&c, "V(OUT)");
    assert!(close_rel(r.output_value, -0.9998894622144253, 1e-12), "V(OUT) {}", r.output_value);
}

/// Every bad output or filter is one clear `E_PARAM` naming the thing, while the edge rows that do exist are
/// still reported: a 0 V source keeps its full dV/dVin (only the relative form is 0), a capacitor's row is 0 at
/// DC, and `tol` never becomes a row.
#[test]
fn bad_outputs_and_rows_are_named() {
    let c = load_file("p2/sens-divider.bsc");
    let o = opts();

    // unknown net
    let e = message(&expect_param(sens::sens(&c, "V(NOPE)", &[], &o)));
    assert!(e.contains("NOPE"), "{e}");
    // missing output
    let e = message(&expect_param(sens::sens(&c, "", &[], &o)));
    assert!(e.to_ascii_lowercase().contains("output"), "{e}");
    // unknown part after I(
    let e = message(&expect_param(sens::sens(&c, "I(NOPE)", &[], &o)));
    assert!(e.contains("NOPE"), "{e}");
    // an unknown reference net
    let e = message(&expect_param(sens::sens(&c, "V(OUT,NOPE)", &[], &o)));
    assert!(e.contains("NOPE"), "{e}");
    // the output is its own reference
    expect_param(sens::sens(&c, "V(OUT,OUT)", &[], &o));
    // the reference node itself
    expect_param(sens::sens(&c, "V(0)", &[], &o));
    // a multi-pin part has no single two-terminal current row
    let vccs = load_file("p2/sens-vccs.bsc");
    let e = message(&expect_param(sens::sens(&vccs, "I(G1)", &[], &o)));
    assert!(e.contains("G1"), "{e}");
    // an AC-only parameter (a source's AC magnitude) has no DC row: a filter that matches no row is refused
    let ac = run_filtered(&c, "V(OUT)", &["V1.ac_mag"]);
    let e = message(&expect_param(ac));
    assert!(e.to_ascii_lowercase().contains("ac_mag"), "{e}");
    // a typo'd part in the filter is named too
    let e = message(&expect_param(run_filtered(&c, "V(OUT)", &["NOPE.r"])));
    assert!(e.contains("NOPE"), "{e}");

    // a 0 V source keeps its full derivative; only the relative form (dV/dln p) is 0 because ln(0) does not exist
    let z = net(&[
        ("V1", "vdc", &["IN", "0"], r#"{"v":0,"tol":0}"#),
        ("R1", "res", &["IN", "OUT"], r#"{"r":1000,"tol":0}"#),
        ("R2", "res", &["OUT", "0"], r#"{"r":2000,"tol":0}"#),
    ]);
    let zr = run(&z, "V(OUT)");
    assert!(close_rel(zr.output_value, 0.0, 1e-12), "V(OUT) {}", zr.output_value);
    let zv = row(&zr, "V1.v");
    assert_eq!(zv.value, 0.0);
    assert!(close_rel(zv.sensitivity, 2.0 / 3.0, 1e-12), "dV/dVin at 0 V {}", zv.sensitivity);
    assert_eq!(zv.normalized_relative, 0.0);
    assert!(row(&zr, "R1.r").sensitivity.abs() < 1e-15);
    assert!(row(&zr, "R2.r").sensitivity.abs() < 1e-15);

    // a capacitor is open at DC: its row is reported with a 0 sensitivity, not left out
    let cc = load_file("p2/sens-cap.bsc");
    let cr = run(&cc, "V(OUT)");
    assert_eq!(names(&cr), ["V1.v", "R1.r", "R2.r", "C1.c"]);
    let c1 = row(&cr, "C1.c");
    assert_eq!((c1.value, c1.unit.as_str()), (1e-6, "F"));
    assert!(c1.sensitivity.abs() < 1e-15, "C1.c moves the DC point by {}", c1.sensitivity);
    assert!(c1.normalized_relative.abs() < 1e-15, "C1 relative {}", c1.normalized_relative);
}
