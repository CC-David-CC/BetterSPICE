//! A probe added headless (bspice app / MCP `apply` op "probe", and the .bsc probe op) stores its colour once, the way the
//! app does (ui/src/engine/probeName.ts withColours / nextProbeColour / keepColours): the first trace colour that no other
//! probe shows, the colour of its place at the end of the list first. Removing a probe never recolours the others.
use bs_cli::doc::{apply_ops, empty_doc};
use serde_json::{json, Value};

fn colours(d: &Value) -> Vec<String> {
    d["probes"].as_array().unwrap().iter().map(|p| p["color"].as_str().unwrap_or("").to_string()).collect()
}

fn circuit() -> Value {
    let mut d = empty_doc("t");
    apply_ops(&mut d, &[json!({"op": "add", "part": {"type": "res", "at": [0, 0]}})]).unwrap();
    d
}

#[test]
fn a_new_probe_stores_the_next_free_trace_colour() {
    let mut d = circuit();
    let pin = d["parts"][0]["pins"][0].clone();
    for l in ["A", "B", "C"] {
        apply_ops(&mut d, &[json!({"op": "probe", "probe": {"label": l, "kind": "v", "at": pin}})]).unwrap();
    }
    assert_eq!(colours(&d), ["var(--tr1)", "var(--tr2)", "var(--tr3)"]);
}

#[test]
fn a_voltage_and_current_pair_each_get_a_colour_and_a_given_colour_stays() {
    let mut d = circuit();
    let pin = d["parts"][0]["pins"][0].clone();
    apply_ops(&mut d, &[json!({"op": "probe", "probe": {"label": "OUT", "at": pin, "quantity": "vi"}})]).unwrap();
    assert_eq!(colours(&d), ["var(--tr1)", "var(--tr2)"]);
    apply_ops(&mut d, &[json!({"op": "probe", "probe": {"label": "X", "kind": "v", "at": pin, "color": "#ff0000"}})]).unwrap();
    assert_eq!(colours(&d)[2], "#ff0000");
    // the next one takes the colour of its place at the end of the list (index 3) when nobody shows it
    apply_ops(&mut d, &[json!({"op": "probe", "probe": {"label": "Y", "kind": "v", "at": pin}})]).unwrap();
    assert_eq!(colours(&d)[3], "var(--tr4)");
}

#[test]
fn removing_a_probe_does_not_recolour_the_others() {
    let mut d = circuit();
    let pin = d["parts"][0]["pins"][0].clone();
    for l in ["A", "B", "C"] {
        apply_ops(&mut d, &[json!({"op": "probe", "probe": {"label": l, "kind": "v", "at": pin}})]).unwrap();
    }
    apply_ops(&mut d, &[json!({"op": "del", "ids": ["p:A"]})]).unwrap();
    assert_eq!(colours(&d), ["var(--tr2)", "var(--tr3)"]);
    // an old file's probes carry no colour: they keep the colour of their place until a probe before them goes
    let mut old = circuit();
    old["probes"] = json!([{"label": "A", "kind": "v", "at": pin}, {"label": "B", "kind": "v", "at": pin}, {"label": "C", "kind": "v", "at": pin}]);
    apply_ops(&mut old, &[json!({"op": "del", "ids": ["p:A"]})]).unwrap();
    assert_eq!(colours(&old), ["var(--tr2)", "var(--tr3)"]);
    // and a new probe after the removal takes the colour nobody shows (tr1), not the place colour tr3
    apply_ops(&mut old, &[json!({"op": "probe", "probe": {"label": "D", "kind": "v", "at": pin}})]).unwrap();
    assert_eq!(colours(&old)[2], "var(--tr1)");
}
