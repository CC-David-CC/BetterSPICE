//! End to end on committed fixtures: KiCad hierarchical divider (tests/fixtures/divider.kicad_sch + load.kicad_sch)
//! and a synthetic EasyEDA Pro project built in memory as V2 (.epro) and V3 (.epro2): import, check the report,
//! load the .bsc in the engine and solve the operating point.

mod loud_skip;
use std::path::PathBuf;

use bs_import::*;

fn fixture(n: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests").join("fixtures").join(n)
}

fn op_net(doc: &serde_json::Value, net: &str) -> f64 {
    let c = bs_engine::load(&doc.to_string()).unwrap_or_else(|d| panic!("engine load failed: {:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    let r = bs_engine::analysis::op(&c).unwrap_or_else(|d| panic!("op failed: {:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    let i = r.net_names.iter().position(|n| n == net || n.ends_with(&format!("/{net}")) || n.ends_with(&format!(":{net}")) || *n == format!("~{net}")).unwrap_or_else(|| panic!("net {net} not in {:?}", r.net_names));
    r.node_v[i]
}

#[test]
fn kicad_hierarchical_divider_imports_and_solves() {
    let p = fixture("divider.kicad_sch");
    let bytes = std::fs::read(&p).unwrap();
    let files = DirFiles { root: p.parent().unwrap().to_path_buf() };
    for flat in [false, true] {
        let r = import("divider.kicad_sch", &bytes, &files, &Options { add_supplies: true, flat, schematic: None }).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
        assert!(r.diags.iter().all(|d| !d.is_error()), "{:?}", r.diags);
        assert_eq!(r.report["matchedCount"], 4, "{}", r.report["summary"]);
        assert_eq!(r.report["unmatchedCount"], 0);
        assert_eq!(r.report["nets"]["merged"], 0);
        // V1 from Sim.* fields
        let v1 = r.report["matched"].as_array().unwrap().iter().find(|m| m["ref"] == "V1").unwrap();
        assert_eq!(v1["type"], "vdc");
        // .tran directive becomes simulate settings
        assert_eq!(r.doc["sim"]["simulate"]["stop"], 1e-3);
        if !flat {
            assert_eq!(r.doc["sheets"][0]["name"], "Load");
            assert!(r.doc["sheets"][0]["doc"]["ports"].as_array().unwrap().iter().any(|p| p["name"] == "OUT"));
        }
        // 10 V into 10k over (10k || 10k)
        let v = op_net(&r.doc, "OUT");
        assert!((v - 10.0 / 3.0).abs() < 1e-3, "OUT = {v} (flat {flat})");
    }
}

#[test]
fn kicad_fixture_netlist_matches_kicad_cli_when_available() {
    let cli = PathBuf::from(r"C:\Program Files\KiCad\10.0\bin\kicad-cli.exe");
    if !cli.exists() {
        loud_skip::skip("kicad-cli not installed (KiCad 10 under Program Files)");
        return;
    }
    let dir = std::env::temp_dir().join(format!("bs_import_fixture_{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    for f in ["divider.kicad_sch", "load.kicad_sch", "divider.kicad_pro"] {
        std::fs::copy(fixture(f), dir.join(f)).unwrap();
    }
    let xml = dir.join("net.xml");
    let st = std::process::Command::new(&cli).args(["sch", "export", "netlist", "--format", "kicadxml", "-o"]).arg(&xml).arg(dir.join("divider.kicad_sch")).status().unwrap();
    assert!(st.success());
    let (theirs, _) = oracle::parse_kicad_xml(&std::fs::read_to_string(&xml).unwrap());
    let text = std::fs::read_to_string(fixture("divider.kicad_sch")).unwrap();
    let ir = kicad::read("divider.kicad_sch", &text, &DirFiles { root: fixture("") }).unwrap();
    let nl = netlist::build(&ir);
    let c = oracle::compare(&theirs, &oracle::ours(&ir, &nl));
    assert_eq!(c.mismatched, 0, "{:?}", c.examples);
    assert_eq!(c.pins, 8);
}

// ------------------------------------------------------------------------------------------- EasyEDA synthetic

const RES_SYM: &str = r#"["DOCTYPE","SYMBOL","1.1"]
["HEAD",{"symbolType":2,"originX":0,"originY":0,"version":"0.13.0"}]
["PART","RES.1",{"BBOX":[-10,-5,10,5]}]
["PIN","e4",1,1,-20,0,10,0,null,0,0,1]
["ATTR","e5","e4","NAME","1",false,false,-6,-1.9,0,"st4",0]
["ATTR","e6","e4","NUMBER","1",false,false,-14,2.1,0,"st5",0]
["PIN","e10",1,1,20,0,10,180,null,0,0,1]
["ATTR","e11","e10","NAME","2",false,false,6,-1.9,0,"st5",0]
["ATTR","e12","e10","NUMBER","2",false,false,14,2.1,0,"st4",0]
"#;
const GND_SYM: &str = r#"["DOCTYPE","SYMBOL","1.0"]
["HEAD",{"originX":0,"originY":0,"version":"1.5.21","symbolType":18}]
["PART","",{"BBOX":[-10,-10,10,-19]}]
["ATTR","e46","","Global Net Name","GND",0,1,0,-25,0,"st2",0]
["PIN","e15",1,1,0,0,10,270,null,0,0]
["ATTR","e16","e15","NAME","Pin1",0,0,0,-10,90,"st3",0]
["ATTR","e17","e15","NUMBER","1",0,0,-1,-10,90,"st4",0]
"#;
const VCC_SYM: &str = r#"["DOCTYPE","SYMBOL","1.0"]
["HEAD",{"originX":0,"originY":0,"version":"1.5.21","symbolType":18}]
["PART","",{"BBOX":[-10,10,10,19]}]
["ATTR","e46","","Global Net Name","+12V",0,1,0,25,0,"st2",0]
["PIN","e15",1,1,0,0,10,90,null,0,0]
["ATTR","e16","e15","NAME","Pin1",0,0,0,10,90,"st3",0]
["ATTR","e17","e15","NUMBER","1",0,0,-1,10,90,"st4",0]
"#;

/// Two resistors in series from +12V to GND on page 1; a third from the middle (net label MID on page 2) to GND.
fn v2_entries() -> Vec<(String, Vec<u8>)> {
    let project = serde_json::json!({
        "schematics": { "s1": { "name": "Divider", "sheets": [ {"name": "P1", "id": 1, "uuid": "u1"}, {"name": "P2", "id": 2, "uuid": "u2"} ] } },
        "symbols": { "symR": {"title": "RES", "type": 2}, "symG": {"title": "GND", "type": 18}, "symV": {"title": "+12V", "type": 18} },
        "devices": {
            "devR": {"title": "0603WAF1002T5E", "attributes": {"Symbol": "symR", "Value": "10k", "Supplier Part": "C25804", "Designator": "R?"}},
            "devG": {"title": "GND", "attributes": {"Symbol": "symG", "Global Net Name": "GND"}},
            "devV": {"title": "+12V", "attributes": {"Symbol": "symV", "Global Net Name": "+12V"}}
        },
        "footprints": {}
    });
    // page 1: R1 vertical (rotation 90) from y=100 (top, +12V) to y=60; R2 below to GND. Y is up in V2.
    // R1 at (100, 80) rotated 90: pin 1 (-20,0) -> (0,-20) -> (100,60); pin 2 (20,0) -> (0,20) -> (100,100)
    let p1 = r#"["DOCTYPE","SCH","1.1"]
["HEAD",{"originX":0,"originY":0,"version":"2.1"}]
["COMPONENT","c1","RES.1",100,80,90,0,{},0]
["ATTR","a1","c1","Device","devR",0,0,null,null,0,"st1",0]
["ATTR","a2","c1","Designator","R1",0,1,90,80,0,"st1",0]
["COMPONENT","c2","RES.1",100,40,90,0,{},0]
["ATTR","a3","c2","Device","devR",0,0,null,null,0,"st1",0]
["ATTR","a4","c2","Designator","R2",0,1,90,40,0,"st1",0]
["COMPONENT","c3","",100,110,0,0,{},0]
["ATTR","a5","c3","Device","devV",0,0,null,null,0,"st1",0]
["COMPONENT","c4","",100,10,0,0,{},0]
["ATTR","a6","c4","Device","devG",0,0,null,null,0,"st1",0]
["WIRE","w1",[[100,110,100,100]],"st9",0]
["ATTR","n1","w1","NET","+12V",0,0,100,105,0,"st2",0]
["WIRE","w2",[[100,60,100,50,120,50]],"st9",0]
["ATTR","n2","w2","NET","MID",0,1,110,50,0,"st2",0]
["WIRE","w3",[[100,20,100,10]],"st9",0]
["ATTR","n3","w3","NET","GND",0,0,100,15,0,"st2",0]
"#;
    let p2 = r#"["DOCTYPE","SCH","1.1"]
["HEAD",{"originX":0,"originY":0,"version":"2.1"}]
["COMPONENT","c5","RES.1",300,80,90,0,{},0]
["ATTR","a7","c5","Device","devR",0,0,null,null,0,"st1",0]
["ATTR","a8","c5","Designator","R3",0,1,290,80,0,"st1",0]
["COMPONENT","c6","",300,50,0,0,{},0]
["ATTR","a9","c6","Device","devG",0,0,null,null,0,"st1",0]
["WIRE","w4",[[300,100,300,120]],"st9",0]
["ATTR","n4","w4","NET","mid",0,1,300,120,0,"st2",0]
["WIRE","w5",[[300,60,300,50]],"st9",0]
["ATTR","n5","w5","NET","GND",0,0,300,55,0,"st2",0]
"#;
    vec![
        ("project.json".into(), project.to_string().into_bytes()),
        ("SHEET/s1/1.esch".into(), p1.as_bytes().to_vec()),
        ("SHEET/s1/2.esch".into(), p2.as_bytes().to_vec()),
        ("SYMBOL/symR.esym".into(), RES_SYM.as_bytes().to_vec()),
        ("SYMBOL/symG.esym".into(), GND_SYM.as_bytes().to_vec()),
        ("SYMBOL/symV.esym".into(), VCC_SYM.as_bytes().to_vec()),
    ]
}

/// Minimal stored (no compression) zip writer for tests.
fn zip(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    fn crc32(b: &[u8]) -> u32 {
        let mut c: u32 = 0xffff_ffff;
        for &x in b {
            c ^= x as u32;
            for _ in 0..8 {
                c = if c & 1 != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
            }
        }
        !c
    }
    let mut out = Vec::new();
    let mut cd = Vec::new();
    for (n, d) in entries {
        let off = out.len() as u32;
        let crc = crc32(d);
        let mut h = vec![0x50, 0x4b, 0x03, 0x04, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        h.extend(crc.to_le_bytes());
        h.extend((d.len() as u32).to_le_bytes());
        h.extend((d.len() as u32).to_le_bytes());
        h.extend((n.len() as u16).to_le_bytes());
        h.extend(0u16.to_le_bytes());
        out.extend(&h);
        out.extend(n.as_bytes());
        out.extend(d);
        let mut c = vec![0x50, 0x4b, 0x01, 0x02, 20, 0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        c.extend(crc.to_le_bytes());
        c.extend((d.len() as u32).to_le_bytes());
        c.extend((d.len() as u32).to_le_bytes());
        c.extend((n.len() as u16).to_le_bytes());
        c.extend([0u8; 12]);
        c.extend(off.to_le_bytes());
        c.extend(n.as_bytes());
        cd.extend(c);
    }
    let cd_off = out.len() as u32;
    out.extend(&cd);
    let mut e = vec![0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0];
    e.extend((entries.len() as u16).to_le_bytes());
    e.extend((entries.len() as u16).to_le_bytes());
    e.extend((cd.len() as u32).to_le_bytes());
    e.extend(cd_off.to_le_bytes());
    e.extend(0u16.to_le_bytes());
    out.extend(e);
    out
}

/// The same project as a V3 log (y down, wires as LINE rows grouped by lineGroup).
fn v3_entries() -> Vec<(String, Vec<u8>)> {
    let mut log = String::new();
    let rec = |log: &mut String, ty: &str, id: &str, ticket: i64, inner: serde_json::Value| {
        log.push_str(&format!("{}||{}|\n", serde_json::json!({"type": ty, "id": id, "ticket": ticket}), inner));
    };
    // symbols
    for (uuid, title, stype, text) in [("symR", "RES", 2, RES_SYM), ("symG", "GND", 18, GND_SYM), ("symV", "+12V", 18, VCC_SYM)] {
        log.push_str(&format!("{}||{}|\n", serde_json::json!({"type": "DOCHEAD"}), serde_json::json!({"docType": "SYMBOL", "uuid": uuid})));
        rec(&mut log, "META", "m", 1, serde_json::json!({"title": title, "docType": stype}));
        let mut part = String::new();
        for l in easyeda::lines(text) {
            let a = l.as_array().unwrap().clone();
            match a[0].as_str().unwrap() {
                "PART" => {
                    part = a[1].as_str().unwrap().to_string();
                    rec(&mut log, "PART", if part.is_empty() { "p0" } else { &part }, 1, serde_json::json!({"title": part}));
                }
                "PIN" => rec(&mut log, "PIN", a[1].as_str().unwrap(), 1, serde_json::json!({"x": a[4], "y": -a[5].as_f64().unwrap(), "length": a[6], "rotation": a[7], "partId": part})),
                "ATTR" => rec(&mut log, "ATTR", a[1].as_str().unwrap(), 1, serde_json::json!({"parentId": a[2], "key": a[3], "value": a[4]})),
                _ => {}
            }
        }
    }
    for (uuid, title, attrs) in [("devR", "0603WAF1002T5E", serde_json::json!({"Symbol": "symR", "Value": "10k", "Supplier Part": "C25804"})), ("devG", "GND", serde_json::json!({"Symbol": "symG", "Global Net Name": "GND"})), ("devV", "+12V", serde_json::json!({"Symbol": "symV", "Global Net Name": "+12V"}))] {
        log.push_str(&format!("{}||{}|\n", serde_json::json!({"type": "DOCHEAD"}), serde_json::json!({"docType": "DEVICE", "uuid": uuid})));
        rec(&mut log, "META", "m", 1, serde_json::json!({"title": title, "attributes": attrs}));
    }
    log.push_str(&format!("{}||{}|\n", serde_json::json!({"type": "DOCHEAD"}), serde_json::json!({"docType": "SCH", "uuid": "s1"})));
    rec(&mut log, "META", "m", 1, serde_json::json!({"title": "Divider"}));
    // pages: convert the V2 pages (negate y)
    for (k, (name, text)) in [("P1", v2_entries()[1].1.clone()), ("P2", v2_entries()[2].1.clone())].iter().enumerate() {
        log.push_str(&format!("{}||{}|\n", serde_json::json!({"type": "DOCHEAD"}), serde_json::json!({"docType": "SCH_PAGE", "uuid": format!("u{}", k + 1)})));
        rec(&mut log, "META", "m", 1, serde_json::json!({"title": name, "schematic": "s1", "zIndex": k}));
        let mut seg = 0;
        for l in easyeda::lines(&String::from_utf8_lossy(text)) {
            let a = l.as_array().unwrap().clone();
            match a[0].as_str().unwrap() {
                "COMPONENT" => rec(&mut log, "COMPONENT", a[1].as_str().unwrap(), 1, serde_json::json!({"partId": a[2], "x": a[3], "y": -a[4].as_f64().unwrap(), "rotation": a[5], "isMirror": false})),
                "ATTR" => rec(&mut log, "ATTR", a[1].as_str().unwrap(), 1, serde_json::json!({"parentId": a[2], "key": a[3], "value": a[4]})),
                "WIRE" => {
                    let id = a[1].as_str().unwrap();
                    rec(&mut log, "WIRE", id, 1, serde_json::json!({}));
                    for poly in a[2].as_array().unwrap() {
                        let v: Vec<f64> = poly.as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
                        for w in v.chunks(2).collect::<Vec<_>>().windows(2) {
                            seg += 1;
                            rec(&mut log, "LINE", &format!("l{seg}"), 1, serde_json::json!({"lineGroup": id, "startX": w[0][0], "startY": -w[0][1], "endX": w[1][0], "endY": -w[1][1]}));
                        }
                    }
                }
                _ => {}
            }
        }
        // a moved-then-deleted component exercises the replay
        rec(&mut log, "COMPONENT", "ghost", 1, serde_json::json!({"partId": "RES.1", "x": 999, "y": 999, "rotation": 0}));
        log.push_str(&format!("{}||\n", serde_json::json!({"type": "COMPONENT", "id": "ghost", "ticket": 2})));
    }
    vec![("project2.json".into(), b"{}".to_vec()), ("doc/all.epru".into(), log.into_bytes())]
}

fn check_easyeda(name: &str, bytes: &[u8]) {
    let r = import(name, bytes, &MemFiles::default(), &Options::default()).unwrap_or_else(|d| panic!("{name}: {:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    assert!(r.diags.iter().all(|d| !d.is_error()), "{name}: {:?}", r.diags);
    assert_eq!(r.report["matchedCount"], 3, "{name}: {}", r.report["summary"]);
    for m in r.report["matched"].as_array().unwrap() {
        assert_eq!(m["type"], "res", "{name}");
        assert_eq!(m["pinmap"]["a"], "1");
    }
    // 12 V over R1 into R2 || R3 (MID joins pages, case-insensitive): 12 * 5k / 15k = 4 V
    let v = op_net(&r.doc, "MID");
    assert!((v - 4.0).abs() < 1e-3, "{name}: MID = {v}");
    // supply was added for +12V (nothing drives it in the schematic)
    assert!(r.report["addedSupplies"].as_array().unwrap().iter().any(|s| s.as_str().unwrap().contains("+12V")));
}

#[test]
fn easyeda_v2_and_v3_give_the_same_circuit() {
    check_easyeda("divider.epro", &zip(&v2_entries()));
    check_easyeda("divider.epro2", &zip(&v3_entries()));
}

#[test]
fn report_without_modelled_components_has_no_share() {
    // one resistor whose library symbol has no pins: skipped, nothing needs a model ("0 matched (100%)" read wrong)
    let sch = r#"(kicad_sch (version 20231120) (generator "eeschema") (uuid "u1") (paper "A4") (lib_symbols (symbol "Device:R")) (symbol (lib_id "Device:R") (at 100 50 0) (unit 1) (uuid "a1") (property "Reference" "R1" (at 100 40 0)) (property "Value" "10k" (at 100 60 0))))"#;
    let r = import("only-skipped.kicad_sch", sch.as_bytes(), &MemFiles::default(), &Options { add_supplies: false, flat: true, schematic: None }).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    let s = r.report["summary"].as_str().unwrap();
    assert!(s.contains("0 matched (none needs a model)"), "{s}");
    assert!(r.report["matchedPercent"].is_null(), "{}", r.report["matchedPercent"]);
}

#[test]
#[ignore]
fn dump_synthetic_easyeda() {
    std::fs::write(std::env::temp_dir().join("bs_div.epro"), zip(&v2_entries())).unwrap();
    std::fs::write(std::env::temp_dir().join("bs_div.epro2"), zip(&v3_entries())).unwrap();
}

// ------------------------------------------------------------ malformed input (no panics)

struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        self.0 >> 33
    }
    fn below(&mut self, n: usize) -> usize {
        if n == 0 {
            0
        } else {
            (self.next() as usize) % n
        }
    }
}

/// Truncate, delete a range, flip a byte, splice junk, replace a number, duplicate a chunk.
fn mutate(src: &[u8], r: &mut Lcg) -> Vec<u8> {
    let mut v = src.to_vec();
    if v.is_empty() {
        return v;
    }
    match r.below(6) {
        0 => v.truncate(r.below(v.len() + 1)),
        1 => {
            let a = r.below(v.len());
            let b = (a + 1 + r.below(40)).min(v.len());
            v.drain(a..b);
        }
        2 => {
            let a = r.below(v.len());
            v[a] = r.next() as u8;
        }
        3 => {
            let a = r.below(v.len());
            let junk: &[&[u8]] = &[b"(", b")", b"\"", b"[", b"]", b"null", b"-1e999", b"99999999999999999999", b"NaN", b"\\", b"\0", b",,"];
            let j = junk[r.below(junk.len())];
            for (k, c) in j.iter().enumerate() {
                v.insert(a + k, *c);
            }
        }
        4 => {
            let mut starts = Vec::new();
            for (i, c) in v.iter().enumerate() {
                if c.is_ascii_digit() && (i == 0 || !v[i - 1].is_ascii_digit()) {
                    starts.push(i);
                }
            }
            if !starts.is_empty() {
                let s = starts[r.below(starts.len())];
                let mut e = s;
                while e < v.len() && v[e].is_ascii_digit() {
                    e += 1;
                }
                let rep: &[&[u8]] = &[b"-1", b"0", b"4294967296", b"-2147483649", b"1e308", b"9223372036854775807"];
                let rp = rep[r.below(rep.len())];
                v.splice(s..e, rp.iter().copied());
            }
        }
        _ => {
            let a = r.below(v.len());
            let b = (a + 1 + r.below(200)).min(v.len());
            let chunk: Vec<u8> = v[a..b].to_vec();
            let at = r.below(v.len());
            for (k, c) in chunk.into_iter().enumerate() {
                v.insert(at + k, c);
            }
        }
    }
    v
}

fn try_import(name: &str, bytes: &[u8], files: &MemFiles) -> Option<String> {
    if std::env::var("BS_FUZZ_KEEP").is_ok() {
        // keep the input in flight: an out-of-memory abort cannot be caught
        std::fs::write(std::env::temp_dir().join(format!("bs_fuzz_last_{name}")), bytes).ok();
    }
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = import(name, bytes, files, &Options::default());
    }));
    r.err().map(|e| e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default())
}

#[test]
fn malformed_inputs_do_not_panic() {
    let hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(|_| {}));
    let mut bad: Vec<String> = Vec::new();
    let mut r = Lcg(12345);
    let n: usize = std::env::var("BS_FUZZ_N").ok().and_then(|s| s.parse().ok()).unwrap_or(150);
    for f in ["divider.kicad_sch", "load.kicad_sch"] {
        let src = std::fs::read(fixture(f)).unwrap();
        let mut mem = MemFiles::default();
        mem.insert("load.kicad_sch", std::fs::read(fixture("load.kicad_sch")).unwrap());
        for k in 0..n {
            let m = mutate(&src, &mut r);
            if let Some(e) = try_import(f, &m, &mem) {
                std::fs::write(std::env::temp_dir().join(format!("bs_fuzz_{f}_{k}")), &m).ok();
                bad.push(format!("{f} #{k}: {e}"));
            }
        }
    }
    for (label, entries) in [("v2", v2_entries()), ("v3", v3_entries())] {
        for k in 0..n {
            let mut e = entries.clone();
            let i = r.below(e.len());
            e[i].1 = mutate(&e[i].1, &mut r);
            let z = zip(&e);
            let name = if label == "v2" { "x.epro" } else { "x.epro2" };
            if let Some(msg) = try_import(name, &z, &MemFiles::default()) {
                bad.push(format!("{label} #{k} (entry {}): {msg}", e[i].0));
            }
        }
    }
    let z = zip(&v2_entries());
    for k in 0..n {
        let m = mutate(&z, &mut r);
        if let Some(e) = try_import("x.epro", &m, &MemFiles::default()) {
            bad.push(format!("zip #{k}: {e}"));
        }
    }
    std::panic::set_hook(hook);
    assert!(bad.is_empty(), "{} panics:\n{}", bad.len(), bad.join("\n"));
}

/// A KiCad label with no text names nothing: kept, it gave a label the editor refuses, and the circuit did not open.
#[test]
fn kicad_empty_label_is_dropped() {
    let p = fixture("divider.kicad_sch");
    let text = std::fs::read_to_string(&p).unwrap();
    let cut = text.rfind(')').unwrap();
    let src = format!("{}  (label \"\" (at 10 10 0) (effects (font (size 1.27 1.27))))\n  (label \"~{{}}\" (at 12 10 0) (effects (font (size 1.27 1.27))))\n)\n", &text[..cut]);
    let files = DirFiles { root: p.parent().unwrap().to_path_buf() };
    let r = import("divider.kicad_sch", src.as_bytes(), &files, &Options { add_supplies: true, flat: false, schematic: None }).unwrap();
    for l in r.doc["labels"].as_array().unwrap() {
        assert!(!l["name"].as_str().unwrap().trim().is_empty(), "{l}");
    }
}

/// A zip of stored (uncompressed) entries.
fn stored_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut cd = Vec::new();
    for (name, data) in entries {
        let off = out.len() as u32;
        out.extend([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        out.extend((data.len() as u32).to_le_bytes());
        out.extend((data.len() as u32).to_le_bytes());
        out.extend((name.len() as u16).to_le_bytes());
        out.extend(0u16.to_le_bytes());
        out.extend(name.as_bytes());
        out.extend(*data);
        cd.extend([0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        cd.extend((data.len() as u32).to_le_bytes());
        cd.extend((data.len() as u32).to_le_bytes());
        cd.extend((name.len() as u16).to_le_bytes());
        cd.extend([0u8; 12]);
        cd.extend(off.to_le_bytes());
        cd.extend(name.as_bytes());
    }
    let cd_off = out.len() as u32;
    let n = entries.len() as u16;
    out.extend(&cd);
    out.extend([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0]);
    out.extend(n.to_le_bytes());
    out.extend(n.to_le_bytes());
    out.extend((cd.len() as u32).to_le_bytes());
    out.extend(cd_off.to_le_bytes());
    out.extend(0u16.to_le_bytes());
    out
}

#[test]
fn a_zip_with_two_kicad_projects_says_which_it_took_and_can_pick() {
    let sch = std::fs::read(fixture("divider.kicad_sch")).unwrap();
    let load = std::fs::read(fixture("load.kicad_sch")).unwrap();
    let pro = std::fs::read(fixture("divider.kicad_pro")).unwrap();
    let zip = stored_zip(&[
        ("alpha/alpha.kicad_pro", &pro),
        ("alpha/alpha.kicad_sch", &sch),
        ("alpha/load.kicad_sch", &load),
        ("beta/beta.kicad_pro", &pro),
        ("beta/beta.kicad_sch", &sch),
        ("beta/load.kicad_sch", &load),
    ]);
    let files = DirFiles { root: fixture("divider.kicad_sch").parent().unwrap().to_path_buf() };
    let o = |s: Option<&str>| Options { add_supplies: true, flat: false, schematic: s.map(String::from) };
    let r = import("two.zip", &zip, &files, &o(None)).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    let w = r.diags.iter().find(|d| d.message.contains("holds 2 projects")).unwrap_or_else(|| panic!("no note: {:?}", r.diags));
    assert!(w.message.contains("Imported 'alpha'") && w.message.contains("Others: beta"), "{}", w.message);
    let r = import("two.zip", &zip, &files, &o(Some("beta"))).unwrap_or_else(|d| panic!("{:?}", d.iter().map(|x| x.message.clone()).collect::<Vec<_>>()));
    assert!(r.diags.iter().any(|d| d.message.contains("Imported 'beta'")), "{:?}", r.diags);
    let e = import("two.zip", &zip, &files, &o(Some("nope"))).err().expect("an unknown project is refused");
    assert!(e[0].message.contains("alpha, beta"), "{}", e[0].message);
    // one project: no note
    let one = stored_zip(&[("p.kicad_pro", &pro), ("p.kicad_sch", &sch), ("load.kicad_sch", &load)]);
    let r = import("one.zip", &one, &files, &o(None)).unwrap();
    assert!(!r.diags.iter().any(|d| d.message.contains("projects")), "{:?}", r.diags);
}
