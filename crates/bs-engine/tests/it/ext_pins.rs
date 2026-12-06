//! Engine pin tables of every ext type / variant against the editor's pin tables
//! (crates/bs-import/data/symbols.json, generated from ui/src/editor/symbols/ext-pins.ts).
use bs_engine::params::pin_names;

const EXT_TYPES: &[&str] = &[
    "relay", "relay_latch", "ssr", "sw", "encoder", "amux", "opto", "fuse", "pptc", "ntc", "ptc", "rtd", "tcouple", "xtal", "resonator", "xo", "dcmotor", "stepper",
    "servo", "bldc", "solenoid", "buzzer", "speaker", "photodiode", "phototr", "ldr", "solar", "hall", "gate", "logic", "lvlshift", "rs485", "can", "rs232",
    "isolator", "conn", "tp", "mhole", "fiducial", "net_tie", "jumper", "rnet", "strain", "ferrite", "cap3", "cmc", "ldo", "buckic", "loadsw", "ws2812", "bridge",
    "diode2", "esd", "crd", "scr", "triac", "diac", "mov", "gdt", "chip", "csa", "led_rgb", "led_bar", "seg7", "seg7x4", "ledmatrix", "lamp", "mcu", "display", "darr", "boostic", "charger", "batprot", "timer556",
    "digipot", "asensor", "bridge_sensor", "mic", "touch", "pir", "ultrasonic", "irrx", "inamp", "mult", "ota", "audioamp", "isense_hall", "hbridge2", "stepdrv",
    "psu_module", "offline", "antenna", "saw", "balun", "rfamp", "attenuator", "pot_dual", "xfmr_multi", "peltier", "gas", "gatedrv", "hbridge", "supervisor",
    "pwmctl", "ledctl", "chgctl", "tline", "tline_diff",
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
            if *t == "mcu" && matches!(v.as_deref(), None | Some("generic")) {
                // pins come from the part's `pinout`
                continue;
            }
            let got: Vec<String> = got.iter().map(|s| s.to_string()).collect();
            // variable-length types (conn 1xN, dip, rotary...) only need the editor's names as a prefix
            let ok = got.len() >= want.len() && got[..want.len()] == want[..] && (got.len() == want.len() || matches!(*t, "conn" | "sw" | "logic" | "gate" | "chip" | "mcu" | "pwmctl"));
            if !ok {
                bad.push(format!("{t} {v:?}: engine {got:?} editor {want:?}"));
            }
        }
    }
    assert!(checked > 50, "only {checked} tables checked");
    assert!(bad.is_empty(), "{} mismatches:\n{}", bad.len(), bad.join("\n"));
}

/// Every ext type and variant the editor knows loads and solves a DC operating point
/// with each pin on its own net (1 M to ground, pin 1 at 3.3 V).
#[test]
fn every_editor_variant_simulates() {
    let path = format!("{}/../bs-import/data/symbols.json", env!("CARGO_MANIFEST_DIR"));
    let Ok(text) = std::fs::read_to_string(&path) else { return };
    let j: serde_json::Value = serde_json::from_str(&text).unwrap();
    let mut bad = Vec::new();
    for t in EXT_TYPES {
        let Some(d) = j["types"].get(*t) else { continue };
        let mut cases: Vec<(Option<String>, Vec<String>)> = Vec::new();
        let names = |a: &serde_json::Value| a.as_array().unwrap().iter().map(|x| norm(x.as_str().unwrap())).collect::<Vec<_>>();
        if let Some(n) = d.get("names") {
            cases.push((None, names(n)));
        }
        if let Some(vs) = d.get("variants").and_then(|v| v.as_object()) {
            for (v, spec) in vs {
                cases.push(((v != "*").then(|| v.clone()), names(&spec["names"])));
            }
        }
        for (v, nm) in cases {
            // ground pins on ground, supply pins at 3.3 V, every other pin 1 M to ground
            let gnd = |s: &str| {
                let u = s.to_ascii_uppercase();
                u.starts_with("GND") || u.starts_with("VSS") || u == "V-" || u == "VEE" || u == "COM" && *t == "ssr"
            };
            let sup = |s: &str| {
                let u = s.to_ascii_uppercase();
                u.starts_with("VCC") || u.starts_with("VDD") || matches!(u.as_str(), "VS" | "VM" | "VMOT" | "V+" | "VIN" | "AVCC" | "VBAT")
            };
            let mut parts = vec![r#"{"id":"G","type":"gnd","pins":[[0,0]]}"#.to_string(), r#"{"id":"VS","type":"vdc","pins":[[0,-10],[0,0]],"p":{"v":3.3}}"#.to_string()];
            let mut pins = Vec::new();
            let mut wires = Vec::new();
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
            let var = v.as_ref().map_or(String::new(), |v| format!(r#","variant":"{v}""#));
            parts.push(format!(r#"{{"id":"U1","type":"{t}"{var},"pins":[{}],"p":{{}}}}"#, pins.join(",")));
            let json = format!(r#"{{"bsc":1,"name":"t","parts":[{}],"wires":[{}],"labels":[]}}"#, parts.join(","), wires.join(","));
            let r = bs_engine::load(&json).map_err(|d| d.iter().map(|x| x.to_string()).collect::<Vec<_>>().join("; ")).and_then(|c| {
                bs_engine::analysis::op(&c).map(|_| ()).map_err(|d| d.iter().map(|x| x.to_string()).collect::<Vec<_>>().join("; "))
            });
            if let Err(e) = r {
                bad.push(format!("{t} {v:?}: {e}"));
            }
        }
    }
    assert!(bad.is_empty(), "{} failures:
{}", bad.len(), bad.join("
"));
}

#[test]
fn capabilities_cover_buildable_types() {
    let caps = bs_engine::devices::ext::capabilities();
    assert!(caps.iter().any(|(k, v)| *k == "ldo" && v.contains(&"en5")));
    // chip: every variant simulates (memories, RTC, USB-UART, the I2C / SPI register devices, the generic IC box)
    let chip = caps.iter().find(|(k, _)| *k == "chip").unwrap();
    for v in ["usb_uart", "eeprom", "i2c_dev", "spi_dev", "generic"] {
        assert!(chip.1.contains(&v), "{v}");
    }
    // the displays have controller models (models_b_display.rs): every variant simulates
    let disp = caps.iter().find(|(k, _)| *k == "display").unwrap();
    assert!(disp.1.contains(&"hd44780") && disp.1.contains(&"epaper"));
    let mic = caps.iter().find(|(k, _)| *k == "mic").unwrap();
    assert!(mic.1.contains(&"mems_pdm"));
    // no duplicates
    let mut ks: Vec<_> = caps.iter().map(|c| c.0).collect();
    ks.sort();
    let n = ks.len();
    ks.dedup();
    assert_eq!(n, ks.len());
}
