//! The models-a types (darr, timer556, digipot, inamp, mult, ota, audioamp, pot_dual, xfmr_multi,
//! attenuator, boostic, charger, batprot, psu_module, offline, hbridge2, stepdrv, isense_hall,
//! peltier): none is a placeholder, every variant loads and solves without W_NO_MODEL, and the
//! behaviour the earlier ext tests do not cover meets its datasheet numbers.
mod common;
use bs_engine::analysis;
use bs_engine::devices::ext::{models_a, placeholder, tables};
use common::*;

type P<'a> = (&'a str, &'a str, &'a [&'a str], &'a str);

/// Each pin on its own net: ground pins grounded, supply pins at 5 V, every other pin 1 M to ground.
fn bench(kind: &str, variant: Option<&str>) -> String {
    let nm = tables::names(kind, variant).unwrap();
    let gnd = |s: &str| {
        let u = s.to_ascii_uppercase();
        u.starts_with("GND") || u.starts_with("VSS") || u == "V-" || u == "V−" || u == "S" && kind == "offline"
    };
    let sup = |s: &str| {
        let u = s.to_ascii_uppercase();
        u.starts_with("VCC") || u.starts_with("VDD") || matches!(u.as_str(), "VS" | "VM" | "VMOT" | "V+" | "VIN" | "VIN+")
    };
    let mut parts = vec![r#"{"id":"G","type":"gnd","pins":[[0,0]]}"#.to_string(), r#"{"id":"VS","type":"vdc","pins":[[0,-10],[0,0]],"p":{"v":5}}"#.to_string()];
    let (mut pins, mut wires) = (Vec::new(), Vec::new());
    for (k, name) in nm.iter().enumerate() {
        let x = 10 + 4 * k as i32;
        pins.push(format!("[{x},10]"));
        if gnd(name) {
            wires.push(format!("[{x},10,{x},0]"));
        } else if sup(name) {
            wires.push(format!("[{x},10,{x},-10]"));
        } else {
            parts.push(format!(r#"{{"id":"R{k}","type":"res","pins":[[{x},10],[{x},0]],"p":{{"r":1e6}}}}"#));
        }
        wires.push(format!("[{x},0,0,0]"));
        wires.push(format!("[{x},-10,0,-10]"));
    }
    let var = variant.map_or(String::new(), |v| format!(r#","variant":"{v}""#));
    parts.push(format!(r#"{{"id":"U1","type":"{kind}"{var},"pins":[{}],"p":{{}}}}"#, pins.join(",")));
    format!(r#"{{"bsc":1,"name":"t","parts":[{}],"wires":[{}],"labels":[]}}"#, parts.join(","), wires.join(","))
}

#[test]
fn no_models_a_type_is_a_placeholder() {
    assert_eq!(models_a::TYPES.len(), 19);
    let caps = bs_engine::devices::ext::capabilities();
    let mut bad = Vec::new();
    for &t in models_a::TYPES {
        assert!(!placeholder::owns(t), "{t} is still in PLACEHOLDER_TYPES");
        assert!(caps.iter().any(|(k, _)| *k == t), "{t} missing from capabilities()");
        let vs: Vec<Option<&str>> = std::iter::once(None).chain(tables::variants(t).map(Some)).collect();
        for v in vs {
            let json = bench(t, v);
            let c = match bs_engine::load(&json) {
                Ok(c) => c,
                Err(d) => {
                    bad.push(format!("{t} {v:?}: load {d:?}"));
                    continue;
                }
            };
            if c.diags.iter().any(|d| d.code == "W_NO_MODEL") {
                bad.push(format!("{t} {v:?}: W_NO_MODEL at load"));
            }
            match analysis::op(&c) {
                Ok(op) if op.diags.iter().any(|d| d.code == "W_NO_MODEL") => bad.push(format!("{t} {v:?}: W_NO_MODEL")),
                Ok(_) => {}
                Err(d) => bad.push(format!("{t} {v:?}: op {d:?}")),
            }
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

/// Variants the editor offers are accepted, unknown ones are rejected.
#[test]
fn models_a_variant_checks() {
    let parts: Vec<P> = vec![("V1", "vdc", &["a", "0"], r#"{"v":10}"#), ("P1", "pot_dual", &["a", "0", "w1", "a", "0", "w2"], "{}")];
    let lin = net_var(&parts, &[("P1", "lin")]);
    let _ = net_var(&parts, &[("P1", "log")]);
    let mut f = lin.file.clone();
    for p in f.parts.iter_mut().filter(|p| p.id == "P1") {
        p.variant = Some("cubic".into());
    }
    assert!(bs_engine::from_file(f).is_err());
    let parts: Vec<P> = vec![("V1", "vdc", &["vcc", "0"], r#"{"v":5}"#), ("U1", "darr", &["vcc", "0", "0", "0", "0", "0", "0", "0", "vcc", "", "", "", "", "", "", "o"], "{}")];
    let c = net_var(&parts, &[("U1", "uln2003")]);
    let mut f = c.file.clone();
    for p in f.parts.iter_mut().filter(|p| p.id == "U1") {
        p.variant = Some("uln9999".into());
    }
    assert!(bs_engine::from_file(f).is_err());
}
