//! Item 3.6, no silent parameter defaults: a user parameter that cannot be read must come back as an `E_PARAM`
//! diagnostic naming the part id and the parameter, not be replaced by a default (`notes/baseline-3.6/sites-defaults.md`,
//! the class-(b) sites).
//!
//! Every case is a small `.bsc` circuit with one malformed parameter. The public path that parses the part, found by
//! reading the caller chains:
//!
//! - `xfmr_wdg` `windings[].par` / `windings[].cw`: `bs_engine::load` -> `checks::check` -> `params::check_part` ->
//!   `xfmr_wdg::check_part` -> `Model::from_part` -> `parse_windings` (`XfmrWdg::new` runs the same parse at `op`).
//! - `logic` / `gate` `tt`: the device build at `analysis::op` -> `ext::build` -> `digital::Chip::build` ->
//!   `Chip::finish`. `load` cannot see it: `tt` is not in `specs()`.
//! - `subckt` `equiv.p`: `analysis::op` -> `devices::build` -> `subckt::equiv_units` -> `unit_part`. `load` reaches
//!   `equiv_units` through `checks` but drops the `Err` in its open-pins arm, so `op` is the path that reports it.
//! - `fsm` `states`: `analysis::op` -> `devices::build` -> `fsm::Fsm::new`.
//!
//! On the code before the fix each case loads and runs with the default (the red evidence); after the fix each must be
//! an `Err` with an `E_PARAM` message naming the part and the parameter. The keep test is a well-formed transformer
//! (`par: 2`, `rev: [true]`) that must keep loading and running.
use bs_engine::{analysis, codes, load, Diag, Severity};

/// Smallest `.bsc` for a circuit: every pin gets its own grid point and a net label, and the first pin on "0" adds a
/// ground part. Pins that share a label are one net, as in the editor.
fn bsc(parts: &[(&str, &str, Option<&str>, &[&str], &str)]) -> String {
    let (mut x, mut ps, mut ls, mut gnd) = (0i32, Vec::new(), Vec::new(), false);
    for (id, kind, variant, pins, p) in parts {
        let mut at = Vec::new();
        for net in pins.iter() {
            x += 2;
            at.push(format!("[{x},0]"));
            ls.push(format!(r#"{{"name":"{net}","at":[{x},0]}}"#));
            if *net == "0" && !gnd {
                gnd = true;
                ps.push(format!(r#"{{"id":"GND","type":"gnd","pins":[[{x},0]]}}"#));
            }
        }
        let variant = variant.map(|v| format!(r#","variant":"{v}""#)).unwrap_or_default();
        ps.push(format!(r#"{{"id":"{id}","type":"{kind}"{variant},"pins":[{}],"p":{p}}}"#, at.join(",")));
    }
    format!(r#"{{"bsc":1,"name":"param_diags","parts":[{}],"wires":[],"labels":[{}]}}"#, ps.join(","), ls.join(","))
}

/// Two-winding transformer driven by a sine source and loaded on the secondary, so the only thing wrong is the
/// winding parameter the caller pastes into `pri` / `sec` (for example `","par":"two"`). The malformed-parameter
/// cases only load the circuit; `v` is `{"amp":10,"freq":10000}` for the run case.
fn transformer(v: &str, pri: &str, sec: &str) -> String {
    let p = format!(
        r#"{{"windings":[{{"name":"Pri","pins":["P1","P2"],"turns":[100]{pri}}},{{"name":"Sec","pins":["S1","S2"],"turns":[20]{sec}}}],"lp":1e-3,"k":0.999}}"#
    );
    bsc(&[
        ("V1", "vsin", None, &["p", "0"], v),
        ("RL", "res", None, &["s", "0"], r#"{"r":5}"#),
        ("T1", "xfmr_wdg", None, &["p", "0", "s", "0"], &p),
    ])
}

type Outcome = Result<(), Vec<Diag>>;

/// The public path: `load` parses and validates the circuit, then `op` builds every device and solves the operating
/// point. `Ok(())` means the bad parameter was quietly replaced by a default: the bug this file is for.
fn load_and_run(json: &str) -> Outcome {
    let c = load(json)?;
    analysis::op(&c)?;
    Ok(())
}

/// `load` alone: enough for `xfmr_wdg`, whose windings are parsed by `params::check_part` during validation.
fn load_only(json: &str) -> Outcome {
    load(json).map(|_| ())
}

fn dump(ds: &[Diag]) -> String {
    ds.iter().map(|d| format!("  {:?} {}: {} (parts {:?})", d.severity, d.code, d.message, d.parts)).collect::<Vec<_>>().join("\n")
}

/// The fix must return `Err` with an `E_PARAM` diag whose message names the part and the parameter. Anything else is
/// reported with the diagnostics actually found, so a red test says which path silently used a default.
fn assert_param_diag(case: &str, r: Outcome, part: &str, param: &[&str]) {
    match r {
        Ok(()) => panic!(
            "{case}: the circuit loaded and ran with no error, so {part} silently used a default instead of a \
             diagnostic (expected Err with E_PARAM naming {part} and {})",
            param.join(" + ")
        ),
        Err(ds) => {
            let hit = ds.iter().find(|d| {
                d.severity == Severity::Error && d.code == codes::E_PARAM && d.message.contains(part) && param.iter().all(|k| d.message.contains(k))
            });
            if hit.is_none() {
                panic!("{case}: expected an E_PARAM whose message names {part} and {}, got {} diagnostic(s):\n{}", param.join(" + "), ds.len(), dump(&ds));
            }
        }
    }
}

#[test]
fn xfmr_par_unreadable_is_named() {
    // `parse_windings` line 164: f("par").filter(>= 1).unwrap_or(1.0) turns "two" into one strand.
    assert_param_diag("xfmr_wdg windings[].par", load_only(&transformer(r#"{"amp":0,"freq":10000}"#, r#","par":"two""#, "")), "T1", &["par"]);
}

#[test]
fn xfmr_cw_unreadable_is_named() {
    // `parse_windings` line 166: f("cw").unwrap_or(0.0).max(0.0) turns "lots" into no winding capacitance.
    assert_param_diag("xfmr_wdg windings[].cw", load_only(&transformer(r#"{"amp":0,"freq":10000}"#, "", r#","cw":"lots""#)), "T1", &["cw"]);
}

#[test]
fn xfmr_rev_wrong_length_is_named() {
    // `parse_windings` line 143: a rev list of the wrong length silently leaves the rest of the sections not
    // reversed (the winding's polarity is then wrong).
    assert_param_diag("xfmr_wdg windings[].rev", load_only(&transformer(r#"{"amp":0,"freq":10000}"#, "", r#","rev":[false,true]"#)), "T1", &["rev"]);
}

#[test]
fn logic_tt_bad_hex_is_named() {
    // digital.rs 1150: p.str("tt").map(hex_words).unwrap_or_default(); hex_words maps a non-hex digit to 0, so "zz"
    // silently becomes an all-zero truth table (Chip::finish returns Result<_, Diag>).
    let json = bsc(&[
        ("V1", "vdc", None, &["a", "0"], r#"{"v":0}"#),
        ("R1", "res", None, &["b", "0"], r#"{"r":1e3}"#),
        ("U1", "gate", Some("lut2x2"), &["a", "b", "c", "d"], r#"{"tt":"zz"}"#),
    ]);
    assert_param_diag("logic/gate tt", load_and_run(&json), "U1", &["tt"]);
}

#[test]
fn subckt_equiv_p_not_an_object_is_named() {
    // subckt.rs 272: a `p` that is not an object is dropped, so the inner part runs on all of its own defaults
    // (unit_part -> Result<_, Diag>); the check path swallows the Err, the device build returns it.
    let json = bsc(&[
        ("V1", "vdc", None, &["a", "0"], r#"{"v":1}"#),
        ("X1", "subckt", None, &["a", "0"], r#"{"model":"TEST","equiv":{"type":"res","p":"not an object"}}"#),
    ]);
    assert_param_diag("subckt equiv.p", load_and_run(&json), "X1", &["equiv", "p"]);
}

#[test]
fn fsm_states_not_json_is_named() {
    // fsm.rs 221: states text that is not JSON parses to nothing and becomes an empty machine (one idle state)
    // instead of an error (Fsm::new returns Result<Fsm, Diag>).
    let json = bsc(&[
        ("V1", "vdc", None, &["in", "0"], r#"{"v":0}"#),
        ("U1", "fsm", None, &["in", "out", "0"], r#"{"inputs":1,"outputs":1,"states":"this is not JSON"}"#),
    ]);
    assert_param_diag("fsm states", load_and_run(&json), "U1", &["states"]);
}

#[test]
fn valid_transformer_with_par_and_rev_loads_and_runs() {
    // The keep case: a well-formed transformer with two strands per winding (par 2) and the secondary reversed must
    // still load and simulate, so the diagnostic cannot over-refuse a valid part. 100:20 turns from 10 V is 2 V
    // peak on the secondary whichever way its dot points.
    let json = transformer(r#"{"amp":10,"freq":10000}"#, r#","par":2"#, r#","rev":[true]"#);
    let c = load(&json).expect("a transformer with par 2 and rev [true] must load");
    let w = analysis::tran(&c, 5e-4, 1e-6).expect("a transformer with par 2 and rev [true] must run");
    let v = &w.get("V(s)").expect("V(s) series").values;
    let peak = v.iter().fold(0.0f64, |a, x| a.max(x.abs()));
    assert!((peak - 2.0).abs() < 0.05, "secondary peak {peak} V, hand 10 V * 20/100 = 2 V");
}
