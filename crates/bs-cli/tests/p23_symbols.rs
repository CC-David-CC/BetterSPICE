//! P23: `bspice mcp` add_part (here through `bspice app --file`, headless) gives a library part its LTspice symbol, as placing
//! it from the library in the app does, and a passive network its resistors. A scratch catalog with LT5400-2 (its .asy in a symbol
//! folder; the hand-written fixture of crates/bs-import/tests/fixtures/ltspice-sym) and RNET8 (no symbol); no installed LTspice is read.
use serde_json::Value;
use std::path::PathBuf;
use std::process::{Command, Stdio};

fn bin() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

fn scratch(tag: &str) -> PathBuf {
    let root = std::env::temp_dir().join(format!("bs-p23-app-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    for d in ["lib", "catalog", "symdir", "home"] {
        std::fs::create_dir_all(root.join(d)).unwrap();
    }
    std::fs::write(root.join("lib/LT5400.lib"), "* test\n*\n.subckt LT5400-2 1 2 3 4 5 6 7 8 9\nC1 1 9 2.75p\nC9 1 2 .7p\nR1 8 1 100K\nR2 7 2 100K\nR3 6 3 100K\nR4 5 4 100K\n.ends LT5400-2\n").unwrap();
    std::fs::write(root.join("lib/RNET.lib"), ".subckt RNET8 A B C D E F G H\nR1 A E 10k\nR2 B F 10k\nR3 C G 10k\nR4 D H 10k\n.ends\n").unwrap();
    std::fs::write(root.join("symdir/LT5400.asy"), include_str!("../../bs-import/tests/fixtures/ltspice-sym/LT5400.asy")).unwrap();
    let nine: Vec<String> = (1..=9).map(|k| k.to_string()).collect();
    let eight: Vec<String> = "ABCDEFGH".chars().map(|c| c.to_string()).collect();
    let row = |id: &str, mpn: &str, pins: &[String], file: &str, line: usize| serde_json::json!({"id": id, "mpn": mpn, "kind": "other", "dialect": "ltspice", "encrypted": false, "pins": pins, "file": file, "line": line, "source": "t", "type": "subckt"});
    std::fs::write(root.join("catalog/models-other.json"), serde_json::json!([row("t1", "LT5400-2", &nine, "LT5400.lib", 4), row("t2", "RNET8", &eight, "RNET.lib", 1)]).to_string()).unwrap();
    let cats = serde_json::json!({"sources": {"t": {"count": 2, "root": root.join("lib").to_string_lossy().replace('\\', "/")}}, "files": {"other": ["models-other.json"]}});
    std::fs::write(root.join("catalog/categories.json"), cats.to_string()).unwrap();
    root
}

/// `bspice app --file <f> add-part subckt --at 10,10 --p modelId=<id>` on an empty circuit; the circuit file afterwards.
fn add(root: &std::path::Path, name: &str, model_id: &str) -> Value {
    let f = root.join(name);
    std::fs::write(&f, r#"{"bsc":1,"name":"p23","parts":[],"wires":[],"labels":[],"probes":[]}"#).unwrap();
    let home = root.join("home");
    let o = Command::new(bin())
        .args(["app", "--file", &f.to_string_lossy(), "add-part", "subckt", "--at", "10,10", "--p", &format!("modelId={model_id}")])
        .env("BSPICE_PORT", "1")
        .env("BETTERSPICE_CATALOG", root.join("catalog"))
        .env("BSPICE_LTSPICE_LIB", root.join("symdir"))
        .env("LOCALAPPDATA", &home)
        .env("APPDATA", &home)
        .env("USERPROFILE", &home)
        .env("HOME", &home)
        .env("XDG_CONFIG_HOME", &home)
        .env("BSPICE_AGENT_TOKEN", home.join("no-token"))
        .env("BSPICE_PSPICE", "off")
        .stdin(Stdio::null())
        .output()
        .unwrap();
    assert!(o.status.success(), "{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    serde_json::from_str(&std::fs::read_to_string(&f).unwrap()).unwrap()
}

#[test]
fn add_part_of_a_library_model_with_an_asy_writes_the_symbol_into_the_circuit() {
    let root = scratch("sym");
    let d = add(&root, "sym.bsc", "t1");
    let p = &d["parts"][0];
    assert_eq!(p["symbol"], "ltspice-lt5400", "{p}");
    assert_eq!(p["symPins"].as_array().unwrap().len(), 9);
    // pin 1 upper left, pin 5 lower right, the pad below the body, around (10, 10)
    assert_eq!(p["pins"][0], serde_json::json!([7, 7]));
    assert_eq!(p["pins"][4], serde_json::json!([13, 13]));
    assert_eq!(p["pins"][8], serde_json::json!([10, 15]));
    assert_eq!(d["symbols"]["ltspice-lt5400"]["pins"].as_array().unwrap().len(), 9, "the file carries the symbol");
}

#[test]
fn add_part_of_a_passive_network_without_a_symbol_gets_its_resistors_drawn() {
    let root = scratch("net");
    let d = add(&root, "net.bsc", "t2");
    let p = &d["parts"][0];
    assert!(p.get("symbol").is_none(), "{p}");
    assert_eq!(p["p"]["res"], "1-5 2-6 3-7 4-8");
    // the partners share a row: pins 1 and 5 at one y
    assert_eq!(p["pins"][0][1], p["pins"][4][1]);
    assert_eq!(p["pins"][3][1], p["pins"][7][1]);
}
