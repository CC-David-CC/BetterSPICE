//! Engine pin tables of every ext type / variant against the editor's pin tables
//! (crates/bs-import/data/symbols.json, generated from ui/src/editor/symbols/ext-pins.ts).
use bs_engine::params::pin_names;

const EXT_TYPES: &[&str] = &[
    "relay", "relay_latch", "ssr", "sw", "encoder", "amux", "opto", "fuse", "pptc", "ntc", "ptc", "rtd", "tcouple", "xtal", "resonator", "xo", "dcmotor", "stepper",
    "servo", "bldc", "solenoid", "buzzer", "speaker", "photodiode", "phototr", "ldr", "solar", "hall", "gate", "logic", "lvlshift", "rs485", "can", "rs232",
    "isolator", "conn", "tp", "mhole", "fiducial", "net_tie", "jumper", "rnet", "strain", "ferrite", "cap3", "cmc", "ldo", "buckic", "loadsw", "ws2812", "bridge",
    "diode2", "esd", "crd", "scr", "triac", "diac", "mov", "gdt", "chip", "csa", "led_rgb", "led_bar", "seg7", "seg7x4", "ledmatrix", "lamp",
];

fn norm(s: &str) -> String {
    s.replace('−', "-").replace('’', "'")
}

#[test]
fn pin_tables_match_the_editor() {
    let path = format!("{}/../bs-import/data/symbols.json", env!("CARGO_MANIFEST_DIR"));
    let Ok(text) = std::fs::read_to_string(&path) else {
        eprintln!("no {path}; skipped");
        return;
    };
    let j: serde_json::Value = serde_json::from_str(&text).unwrap();
    let types = &j["types"];
    let mut bad = Vec::new();
    let mut checked = 0;
    for t in EXT_TYPES {
        let Some(d) = types.get(*t) else { continue };
        let mut cases: Vec<(Option<String>, Vec<String>)> = Vec::new();
        if let Some(names) = d.get("names").and_then(|n| n.as_array()) {
            cases.push((None, names.iter().map(|x| norm(x.as_str().unwrap())).collect()));
        }
        if let Some(vs) = d.get("variants").and_then(|v| v.as_object()) {
            for (v, spec) in vs {
                let names: Vec<String> = spec["names"].as_array().unwrap().iter().map(|x| norm(x.as_str().unwrap())).collect();
                cases.push(((v != "*").then(|| v.clone()), names));
            }
        }
        for (v, want) in cases {
            let Some(got) = pin_names(t, v.as_deref()) else {
                bad.push(format!("{t} {v:?}: engine has no pin table"));
                continue;
            };
            checked += 1;
            let got: Vec<String> = got.iter().map(|s| s.to_string()).collect();
            // variable-length types (conn 1xN, dip, rotary...) only need the editor's names as a prefix
            let ok = got.len() >= want.len() && got[..want.len()] == want[..] && (got.len() == want.len() || matches!(*t, "conn" | "sw" | "logic" | "gate" | "chip"));
            if !ok {
                bad.push(format!("{t} {v:?}: engine {got:?} editor {want:?}"));
            }
        }
    }
    assert!(checked > 50, "only {checked} tables checked");
    assert!(bad.is_empty(), "{} mismatches:\n{}", bad.len(), bad.join("\n"));
}
