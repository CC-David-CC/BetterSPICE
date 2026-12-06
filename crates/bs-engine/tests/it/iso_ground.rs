//! Isolated grounds (SYMBOLS.md rule 3a): a `gnd` part with a `net` name is its own ground domain, tied to the
//! main ground only through its isolation barrier (`r_iso` || `c_iso`); transformers and optos couple domains.
use crate::common;
use bs_engine::analysis;
use bs_engine::*;
use common::*;

/// Parts on named nets (one labelled grid point per pin, label "0" = main ground) plus extra unlabelled
/// ground symbols `(id, domain, net)`: the symbol sits on its own point, wired to the first point of `net`.
fn iso(parts: &[(&str, &str, &[&str], &str)], grounds: &[(&str, &str, &str)]) -> Result<Circuit, Vec<Diag>> {
    let mut labels = Vec::new();
    let mut ps = Vec::new();
    let mut wires = Vec::new();
    let mut first: Vec<(String, [i32; 2])> = Vec::new();
    let mut x = 0;
    for (id, ty, pins, p) in parts {
        let mut pp = Vec::new();
        for pn in pins.iter() {
            x += 1;
            let pt = [x * 2, 0];
            pp.push(format!("[{},{}]", pt[0], pt[1]));
            labels.push(format!(r#"{{"name":"{pn}","at":[{},{}]}}"#, pt[0], pt[1]));
            if !first.iter().any(|(n, _)| n == pn) {
                first.push((pn.to_string(), pt));
            }
        }
        ps.push(format!(r#"{{"id":"{id}","type":"{ty}","pins":[{}],"p":{}}}"#, pp.join(","), if p.is_empty() { "{}" } else { p }));
    }
    for (k, (id, dom, net)) in grounds.iter().enumerate() {
        let at = first.iter().find(|(n, _)| n == net).map(|(_, a)| *a).unwrap_or_else(|| panic!("no net {net}"));
        let g = [at[0], 10 + 2 * k as i32];
        wires.push(format!("[{},{},{},{}]", at[0], at[1], g[0], g[1]));
        ps.push(format!(r#"{{"id":"{id}","type":"gnd","pins":[[{},{}]],"p":{{"net":"{dom}"}}}}"#, g[0], g[1]));
    }
    load(&format!(r#"{{"bsc":1,"name":"t","parts":[{}],"wires":[{}],"labels":[{}]}}"#, ps.join(","), wires.join(","), labels.join(",")))
}

fn diags(r: &Result<Circuit, Vec<Diag>>) -> Vec<Diag> {
    match r {
        Ok(c) => c.diags.clone(),
        Err(d) => d.clone(),
    }
}

/// Mains-style transformer into a load referenced to its own ground ISO1.
fn xfmr_circuit() -> Result<Circuit, Vec<Diag>> {
    iso(
        &[
            ("V1", "vsin", &["vp", "0"], r#"{"amp":10,"freq":1000}"#),
            ("T1", "xfmr", &["vp", "0", "vs", "sec"], r#"{"lp":0.1,"ratio":0.5,"k":0.9999}"#),
            ("RL", "res", &["vs", "sec"], r#"{"r":1000}"#),
        ],
        &[("G2", "ISO1", "sec")],
    )
}

#[test]
fn ground_symbol_with_a_name_is_its_own_net() {
    let c = xfmr_circuit().unwrap();
    let d = &c.diags;
    assert!(!d.iter().any(|x| x.code.contains("FLOATING") || x.code == codes::W_ISO_TIED), "{d:#?}");
    let g2 = c.parts.iter().find(|p| p.id == "G2").unwrap();
    assert_ne!(g2.nets[0], 0, "ISO1 must not be the main ground");
    assert_eq!(c.nets[g2.nets[0]].name, "ISO1", "the domain names its net");
    assert!(g2.p.contains_key("_iso"), "the only ISO1 symbol carries the barrier");
    // the secondary swings 5 V peak against ISO1 and sits near 0 V against the main ground
    let w = analysis::tran(&c, 3e-3, 1e-6).unwrap();
    let (vs, sec) = (wave(&w, "V(vs)"), wave(&w, "V(ISO1)"));
    let n = vs.len();
    let pk = (n / 2..n).map(|i| (vs[i] - sec[i]).abs()).fold(0.0, f64::max);
    assert!(close(pk, 5.0, 0.03), "secondary peak {pk}");
    let drift = (0..n).map(|i| sec[i].abs()).fold(0.0, f64::max);
    assert!(drift < 0.5, "ISO1 against GND {drift}");
}

#[test]
fn symbols_and_labels_of_one_domain_join() {
    // two ISO1 symbols on two nets plus a third domain symbol: the ISO1 points are one net, one barrier
    let c = iso(
        &[
            ("V1", "vdc", &["a", "0"], r#"{"v":5}"#),
            ("V2", "vdc", &["b", "x"], r#"{"v":3}"#),
            ("R1", "res", &["b", "y"], r#"{"r":1000}"#),
        ],
        &[("G2", "ISO1", "x"), ("G3", "ISO1", "y")],
    )
    .unwrap();
    let net = |id: &str| c.parts.iter().find(|p| p.id == id).unwrap().nets[0];
    assert_eq!(net("G2"), net("G3"));
    let anchors = c.parts.iter().filter(|p| p.p.contains_key("_iso")).count();
    assert_eq!(anchors, 1);
    let op = analysis::op(&c).unwrap();
    assert!(close(v(&op, "b") - v(&op, "ISO1"), 3.0, 1e-6));
}

#[test]
fn opto_couples_two_domains() {
    // LED side on the main ground, transistor side on ISO2 with its own 5 V supply
    let c = iso(
        &[
            ("V1", "vdc", &["vin", "0"], r#"{"v":5}"#),
            ("R1", "res", &["vin", "a"], r#"{"r":380}"#),
            ("U1", "opto", &["a", "0", "c", "e"], "{}"),
            ("V2", "vdc", &["v2", "e"], r#"{"v":5}"#),
            ("RC", "res", &["v2", "c"], r#"{"r":4700}"#),
        ],
        &[("G2", "ISO2", "e")],
    )
    .unwrap();
    assert!(!c.diags.iter().any(|x| x.code.contains("FLOATING")), "{:#?}", c.diags);
    let op = analysis::op(&c).unwrap();
    let vce = v(&op, "c") - v(&op, "ISO2");
    assert!(vce < 0.3, "opto on: Vce {vce}");
    assert!(v(&op, "ISO2").abs() < 1e-3, "ISO2 against GND {}", v(&op, "ISO2"));
}

#[test]
fn barrier_capacitance_couples_fast_edges() {
    // a 10 V step on ISO1 against GND through c_iso = 100 pF into r_iso = 1 GΩ: ISO1 follows the coupling
    let c = iso(
        &[("V1", "vpulse", &["p", "0"], r#"{"v1":0,"v2":10,"delay":1e-6,"rise":1e-9,"width":1,"period":2}"#), ("C1", "cap", &["p", "q"], r#"{"c":1e-9}"#)],
        &[("G2", "ISO1", "q")],
    );
    let c = c.unwrap();
    let mut c2 = c.file.clone();
    for p in c2.parts.iter_mut().filter(|p| p.id == "G2") {
        p.p.insert("c_iso".into(), serde_json::json!(1e-10));
    }
    let c2 = from_file(c2).unwrap();
    let w = analysis::tran(&c2, 3e-6, 1e-8).unwrap();
    let q = wave(&w, "V(ISO1)");
    // capacitive divider 1 nF : 100 pF -> 10 V * 1/1.1
    let last = q[q.len() - 1];
    assert!(close(last, 10.0 / 1.1, 0.02), "ISO1 after the step {last}");
}

#[test]
fn export_writes_the_barrier() {
    let c = xfmr_circuit().unwrap();
    let s = export::to_spice(&c);
    assert!(s.lines().any(|l| l.starts_with("RG2_ISO ISO1 0 ")), "{s}");
}

#[test]
fn domain_wired_to_main_ground_warns() {
    let r = iso(&[("V1", "vdc", &["a", "0"], r#"{"v":5}"#), ("R1", "res", &["a", "0"], "{}")], &[("G2", "ISO1", "0")]);
    let d = diags(&r);
    let w = d.iter().find(|x| x.code == codes::W_ISO_TIED).unwrap_or_else(|| panic!("{d:#?}"));
    assert!(w.message.contains("ISO1") && w.message.contains("main ground"), "{}", w.message);
    assert_eq!(w.parts, vec!["G2"]);
}

#[test]
fn two_domains_on_one_net_warn() {
    let r = iso(
        &[("V1", "vdc", &["a", "0"], r#"{"v":5}"#), ("V2", "vdc", &["b", "x"], r#"{"v":5}"#), ("R1", "res", &["b", "x"], "{}")],
        &[("G2", "ISO1", "x"), ("G3", "ISO2", "x")],
    );
    let d = diags(&r);
    let w = d.iter().find(|x| x.code == codes::W_ISO_TIED).unwrap_or_else(|| panic!("{d:#?}"));
    assert!(w.message.contains("ISO1 and ISO2"), "{}", w.message);
}

#[test]
fn only_isolated_grounds_is_no_ground() {
    let r = iso(&[("V1", "vdc", &["a", "x"], r#"{"v":5}"#), ("R1", "res", &["a", "x"], "{}")], &[("G2", "ISO1", "x")]);
    let d = diags(&r);
    let e = d.iter().find(|x| x.code == codes::E_NO_GROUND).unwrap_or_else(|| panic!("{d:#?}"));
    assert!(e.message.contains("only isolated grounds (ISO1)"), "{}", e.message);
}

#[test]
fn main_ground_names_stay_main() {
    for n in ["", "GND", "gnd", "0", "  "] {
        let r = iso(&[("V1", "vdc", &["a", "x"], r#"{"v":5}"#), ("R1", "res", &["a", "x"], "{}")], &[("G2", n, "x")]);
        let c = r.unwrap_or_else(|d| panic!("{n:?}: {d:#?}"));
        assert_eq!(c.parts.iter().find(|p| p.id == "G2").unwrap().nets[0], 0, "{n:?}");
    }
}

#[test]
fn domains_are_global_across_sheets() {
    // ISO1 in the root and ISO1 inside sheet S1 are one net; a power flag ISO1 joins it too; ISO2 stays apart
    let json = r#"{"bsc":1,"parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},{"id":"G","type":"gnd","pins":[[0,4]]},
        {"id":"V2","type":"vdc","pins":[[6,0],[6,4]],"p":{"v":3}},{"id":"GI","type":"gnd","pins":[[6,4]],"p":{"net":"ISO1"}}],
      "power":[{"net":"ISO1","at":[30,30]}],
      "sheets":[{"id":"S1","name":"x","at":[10,0],"size":[4,4],"pins":[],
        "doc":{"bsc":1,"parts":[{"id":"R1","type":"res","pins":[[0,0],[0,4]]},{"id":"GI","type":"gnd","pins":[[0,4]],"p":{"net":"ISO1"}},
          {"id":"R2","type":"res","pins":[[4,0],[4,4]]},{"id":"GJ","type":"gnd","pins":[[4,4]],"p":{"net":"ISO2"}}],
          "globals":[{"name":"TOP","at":[0,0]}]}}],
      "globals":[{"name":"TOP","at":[6,0]}]}"#;
    let c = load(json).unwrap_or_else(|d| panic!("{d:#?}"));
    let net = |id: &str| c.part(id).unwrap().nets[0];
    assert_eq!(net("GI"), net("S1/GI"));
    assert_ne!(net("GI"), 0);
    assert_ne!(net("S1/GJ"), net("GI"));
    assert_eq!(c.parts.iter().filter(|p| p.p.contains_key("_iso")).count(), 2, "one barrier per domain");
    let op = analysis::op(&c).unwrap();
    assert!(close(v(&op, "TOP") - v(&op, "ISO1"), 3.0, 1e-6));
}

#[test]
fn root_label_of_a_domain_joins_it_in_a_file_with_sheets() {
    // SIM-03: a root-sheet local label ISO1 is a point of domain ISO1, also when the file has sheets. Two shapes: the
    // file as saved (bs-engine flattens it) and the UI's flat copy, where root local labels are "/ISO1" and the UI
    // writes the same "/ISO1" at each isolated ground's pin
    let sheet = r#""sheets":[{"id":"S1","name":"x","at":[30,0],"size":[4,4],"pins":[],
        "doc":{"bsc":1,"parts":[{"id":"R9","type":"res","pins":[[0,0],[0,4]]},{"id":"G9","type":"gnd","pins":[[0,4]]}]}}]"#;
    let parts = r#""parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":10}},{"id":"G","type":"gnd","pins":[[0,4]]},
        {"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{"r":1e6}},{"id":"GI","type":"gnd","pins":[[4,0]],"p":{"net":"ISO1"}},
        {"id":"R2","type":"res","pins":[[10,0],[10,4]],"p":{"r":1e6}},{"id":"G2","type":"gnd","pins":[[10,4]]}]"#;
    let saved = format!(r#"{{"bsc":1,{parts},"labels":[{{"name":"ISO1","at":[10,0]}}],{sheet}}}"#);
    let ui_flat = format!(r#"{{"bsc":1,{parts},"labels":[{{"name":"/ISO1","at":[10,0]}},{{"name":"/ISO1","at":[4,0]}}]}}"#);
    for (what, json) in [("saved", saved), ("ui flat", ui_flat)] {
        let c = load(&json).unwrap_or_else(|d| panic!("{what}: {d:#?}"));
        let (gi, y) = (c.net_at([4, 0]).unwrap(), c.net_at([10, 0]).unwrap());
        assert_eq!(gi, y, "{what}: the label must join the domain");
        assert_eq!(c.nets[gi].name, "ISO1", "{what}: the domain names its net");
        let op = analysis::op(&c).unwrap();
        assert!(close(v(&op, "ISO1"), 5.0, 0.01), "{what}: V(ISO1) = {}", v(&op, "ISO1"));
    }
}

/// 10 V - 1 MΩ - ISO1, with two ISO1 symbols (G1 carries the barrier); `g2` = G2's own params.
fn two_symbol_domain(g2: &str) -> String {
    format!(
        r#"{{"bsc":1,"parts":[{{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{{"v":10}}}},{{"id":"GND1","type":"gnd","pins":[[0,4]]}},
        {{"id":"R1","type":"res","pins":[[0,0],[4,0]],"p":{{"r":1e6}}}},{{"id":"G1","type":"gnd","pins":[[4,0]],"p":{{"net":"ISO1"}}}},
        {{"id":"G2","type":"gnd","pins":[[8,0]],"p":{{"net":"ISO1"{g2}}}}}],"wires":[[4,0,8,0]]}}"#
    )
}

#[test]
fn live_edit_of_the_isolation_on_any_symbol_of_a_domain_takes_effect() {
    // SIM-04: r_iso set live on the domain's second symbol (not the one with the barrier) used to change nothing
    // until Restart, while Simulate used it
    let c = load(&two_symbol_domain("")).unwrap();
    let x = c.net_at([4, 0]).unwrap();
    let mut l = Live::new(&c).unwrap();
    assert!(close(l.frame().node_v[x], 10.0 * 1e9 / (1e9 + 1e6), 1e-6), "{}", l.frame().node_v[x]);
    l.set_param("G2", "r_iso", 1e6).unwrap();
    l.advance(1e-3, 1e9);
    assert!(close(l.frame().node_v[x], 5.0, 1e-3), "live after the edit: {}", l.frame().node_v[x]);
    // the same value in the file: the operating point and the SPICE export use it too
    let c2 = load(&two_symbol_domain(r#","r_iso":1e6"#)).unwrap();
    assert!(close(v(&analysis::op(&c2).unwrap(), "ISO1"), 5.0, 1e-6));
    let s = export::to_spice(&c2);
    assert!(s.lines().any(|l| l == "RG1_ISO ISO1 0 1e6"), "{s}");
    // c_iso to 0 and back (the barrier device changes shape): still live
    l.set_param("G2", "c_iso", 0.0).unwrap();
    l.set_param("G2", "r_iso", 3e6).unwrap();
    l.advance(1e-3, 1e9);
    assert!(close(l.frame().node_v[x], 7.5, 1e-3), "{}", l.frame().node_v[x]);
}
