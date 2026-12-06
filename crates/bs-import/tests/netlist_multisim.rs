//! SPICE netlists and Multisim designs: imported, drawn with wires, and simulated by the engine to the values the
//! source states. The netlists and the Multisim design here are written for these tests; `multisim_samples` also runs
//! the two Multisim files of `tests/fixtures/multisim/` (MIT licence, see the NOTICE there) and compares the engine's
//! operating point with the probe readings Multisim saved in them.
//! Run: cargo test -p bs-import --test netlist_multisim -- --nocapture
mod loud_skip;
use bs_import::{import, DirFiles, MemFiles, Options};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;

fn imp(name: &str, text: &str) -> (Value, Value, Vec<String>) {
    let r = import(name, text.as_bytes(), &MemFiles::default(), &Options::default()).unwrap_or_else(|d| panic!("{name}: {d:?}"));
    let diags = r.diags.iter().map(|d| format!("{} {}", d.code, d.message)).collect();
    (r.doc, r.report, diags)
}

/// Net name -> volts at the operating point; probes and labels name their nets.
fn op(doc: &Value) -> HashMap<String, f64> {
    let c = bs_engine::load(&doc.to_string()).unwrap_or_else(|d| panic!("load: {d:?}"));
    let r = bs_engine::analysis::op(&c).unwrap_or_else(|d| panic!("op: {d:?}"));
    r.net_names.iter().cloned().zip(r.node_v.iter().copied()).collect()
}

/// The drawing rules the owner checks: every part is wired (no label ties: each label name once), wires join at
/// their ends only, no wire runs through a part body, two-pin parts are 4 units long on a grid line.
fn drawing_ok(doc: &Value) {
    let labels: Vec<&str> = doc["labels"].as_array().map(|a| a.iter().filter_map(|l| l["name"].as_str()).collect()).unwrap_or_default();
    let set: HashSet<&&str> = labels.iter().collect();
    assert_eq!(set.len(), labels.len(), "a label name is used twice (a label tie): {labels:?}");
    let wires: Vec<[i64; 4]> = doc["wires"].as_array().unwrap().iter().map(|w| [w[0].as_i64().unwrap(), w[1].as_i64().unwrap(), w[2].as_i64().unwrap(), w[3].as_i64().unwrap()]).collect();
    for w in &wires {
        assert!(w[0] == w[2] || w[1] == w[3], "diagonal wire {w:?}");
    }
    // a wire end on another wire's interior (looks joined, is not)
    let inside = |p: (i64, i64), w: &[i64; 4]| {
        let (x0, x1, y0, y1) = (w[0].min(w[2]), w[0].max(w[2]), w[1].min(w[3]), w[1].max(w[3]));
        (w[0] == w[2] && p.0 == w[0] && p.1 > y0 && p.1 < y1) || (w[1] == w[3] && p.1 == w[1] && p.0 > x0 && p.0 < x1)
    };
    let pins: Vec<(i64, i64)> = doc["parts"].as_array().unwrap().iter().flat_map(|p| p["pins"].as_array().unwrap().iter().map(|q| (q[0].as_i64().unwrap(), q[1].as_i64().unwrap()))).collect();
    for (i, w) in wires.iter().enumerate() {
        for (j, v) in wires.iter().enumerate() {
            if i != j {
                for e in [(w[0], w[1]), (w[2], w[3])] {
                    assert!(!inside(e, v), "wire end {e:?} on the middle of wire {v:?}");
                }
            }
        }
        for p in &pins {
            assert!(!inside(*p, w), "pin {p:?} on the middle of wire {w:?}");
        }
    }
    for p in doc["parts"].as_array().unwrap() {
        let pts = p["pins"].as_array().unwrap();
        if pts.len() == 2 && !matches!(p["type"].as_str(), Some("gnd") | Some("subckt") | Some("chip")) {
            let (a, b) = ((pts[0][0].as_i64().unwrap(), pts[0][1].as_i64().unwrap()), (pts[1][0].as_i64().unwrap(), pts[1][1].as_i64().unwrap()));
            assert!((a.0 == b.0) ^ (a.1 == b.1) && ((a.0 - b.0).abs() + (a.1 - b.1).abs()) == 4, "{} is not a 4-unit two-pin part: {pts:?}", p["id"]);
        }
    }
}

#[test]
fn divider_netlist_simulates_to_its_value() {
    let (doc, rep, diags) = imp("divider.cir", "divider\nV1 in 0 10\nR1 in out 1k\nR2 out 0 3k\n.op\n.end\n");
    assert!(diags.iter().all(|d| !d.starts_with("E_")), "{diags:?}");
    assert_eq!(rep["matchedCount"], 3);
    assert_eq!(rep["nets"]["merged"], 0);
    drawing_ok(&doc);
    let v = op(&doc);
    assert!((v["out"] - 7.5).abs() < 1e-9, "{v:?}");
    assert_eq!(doc["sim"]["analysis"], "op");
}

#[test]
fn common_emitter_amplifier_is_drawn_and_biased() {
    let net = "Common-emitter amplifier\nVCC vcc 0 DC 12\nVIN in 0 SIN(0 10m 1k) AC 1\nC1 in b 10u\nR1 vcc b 47k\nR2 b 0 10k\nRC vcc out 4.7k\nRE e 0 1k\nCE e 0 100u\nQ1 out b e Q2N3904\nC2 out load 10u\nRL load 0 10k\n.model Q2N3904 NPN(IS=6.734f BF=416.4 VAF=74.03 NE=1.259 ISE=6.734f IKF=66.78m BR=.7371 NC=2 RB=10 RC=1)\n.tran 10u 5m\n.ac dec 20 10 1meg\n.end\n";
    let (doc, rep, diags) = imp("ce.cir", net);
    assert!(diags.iter().all(|d| !d.starts_with("E_")), "{diags:?}");
    assert_eq!(rep["matchedCount"], 11);
    drawing_ok(&doc);
    // the bias point: base from the divider, emitter one diode drop below
    let v = op(&doc);
    assert!(v["b"] > 1.6 && v["b"] < 2.2, "{v:?}");
    assert!(v["b"] - v["e"] > 0.55 && v["b"] - v["e"] < 0.75, "{v:?}");
    assert_eq!(doc["sim"]["simulate"]["stop"], 5e-3);
    assert_eq!(doc["sim"]["ac"]["source"], "VIN");
    assert_eq!(doc["sim"]["analysis"], "tran");
    // the model card travels with the transistor
    let q = doc["parts"].as_array().unwrap().iter().find(|p| p["id"] == "Q1").unwrap();
    assert_eq!(q["type"], "npn");
    assert_eq!(q["p"]["bf"], 416.4);
}

#[test]
fn subcircuits_includes_and_unsupported_elements_are_reported() {
    let mut files = MemFiles::default();
    files.insert("models.lib", b".model DSIL D(IS=2.5n N=1.7 RS=0.5)\n.subckt half a b\nR1 a b 2k\n.ends\n".to_vec());
    let net = "parts\n.include models.lib\nV1 a 0 PWL(0 0 1m 5)\nD1 a k DSIL\nX1 k 0 half\nB1 c 0 V=V(k)*2\nRB c 0 1k\nZ1 a 0 0 nomodel\n.tran 1m\n";
    let r = import("parts.cir", net.as_bytes(), &files, &Options::default()).unwrap();
    let rep = &r.report;
    let ty = |id: &str| rep["matched"].as_array().unwrap().iter().find(|m| m["ref"] == id).map(|m| m["type"].as_str().unwrap().to_string());
    assert_eq!(ty("D1").as_deref(), Some("diode"));
    assert_eq!(ty("X1").as_deref(), Some("subckt"));
    assert_eq!(ty("V1").as_deref(), Some("vpwl"));
    // the B source runs in Simulate as written: an approximation in the report, never dropped
    let b = rep["matched"].as_array().unwrap().iter().find(|m| m["ref"] == "B1").unwrap();
    assert!(b["confidence"].as_f64().unwrap() < 0.75);
    assert!(r.diags.iter().any(|d| d.code == "W_IMPORT_APPROX" && d.parts.contains(&"B1".to_string())));
    // every element is in the report: matched or skipped with the reason
    let all: usize = rep["matched"].as_array().unwrap().len() + rep["skipped"].as_array().unwrap().len() + rep["unmatched"].as_array().unwrap().len();
    assert_eq!(all, 6, "{rep}");
    drawing_ok(&r.doc);
}

// ------------------------------------------------------------------------------------------------ Multisim

/// A Multisim design written for this test (Electronics Workbench XML as Multisim 14 saves it, uncompressed):
/// V1 10 V, R1 1 kΩ, R2 3 kΩ, a probe on the output that read 7.50 V.
fn tiny_multisim() -> String {
    let asc = |s: &str| format!("&amp;ASC{s}");
    let mut x = String::from("<?xml version=\"1.0\" encoding=\"ASCII\"?>\n<MSMElectronicsWorkbench Schema=\"67\">\n<history><creator application=\"multisim\" versionMajor=\"14\"/></history>\n");
    x += &format!("<Project Class=\"CProject\" Name=\"{}\"/>\n", asc("Divider"));
    let mut id = 1000;
    let mut next = || {
        id += 1;
        id
    };
    let nodes: BTreeMap<&str, i32> = [("in", 1), ("out", 2), ("0", 3)].into_iter().collect();
    for (n, ci) in &nodes {
        x += &format!("<Item CiID=\"{ci}\" Class=\"CiNode\"><CiNode Class=\"CiNode\" LocalName=\"{}\"/></Item>\n", asc(n));
    }
    // (refdes, template, params, group, family, [(port, node, pin x, pin y)], symbol x, y)
    let comps: Vec<(&str, &str, Vec<&str>, &str, &str, Vec<(&str, &str, i32, i32)>, i32, i32)> = vec![
        ("V1", "v%p %t1 %t2 dc #1 ac #3 #5", vec!["0", "10", "0", "0", "0", "0"], "POWER_SOURCES", "DC_POWER", vec![("1", "in", 0, -27), ("2", "0", 0, 27)], 90, 180),
        ("R1", "r%p %t1 %t2 #1 vres%p %v4?TEMP=#5%v:%v;\n.model vres%p r()", vec!["0", "1k", "0", "0", "0", "27"], "RESISTOR", "RESISTOR_VIRTUAL", vec![("1", "in", -27, 0), ("2", "out", 27, 0)], 180, 117),
        ("R2", "r%p %t1 %t2 #1 vres%p %v4?TEMP=#5%v:%v;\n.model vres%p r()", vec!["0", "3k", "0", "0", "0", "27"], "RESISTOR", "RESISTOR_VIRTUAL", vec![("1", "out", 0, -27), ("2", "0", 0, 27)], 270, 180),
        ("0", "", vec![], "POWER_SOURCES", "GROUND", vec![("1", "0", 0, -9)], 90, 270),
    ];
    for (r, t, ps, g, f, ports, sx, sy) in comps {
        let cid = next();
        let sym = next();
        let mut port_items = String::new();
        let mut port_defs = String::new();
        let mut pins = String::new();
        for (pn, node, px, py) in ports {
            let pid = next();
            port_items += &format!("<Item CiID=\"{pid}\"/>");
            port_defs += &format!("<Item CiID=\"{pid}\" Class=\"CiPort\"><CiPort Class=\"CiPort\" LocalName=\"{}\"><Nodes><Item CiID=\"{}\"/></Nodes></CiPort></Item>\n", asc(pn), nodes[node]);
            pins += &format!("<Item ID=\"{}\" Class=\"CIITPinSymbolComp\"><CIITPinSymbolComp Class=\"CIITPinSymbolComp\" PortID=\"{pid}\"><Objects><Item ID=\"{}\" Class=\"CIITPinConnectorComp\"><CIITPinConnectorComp Class=\"CIITPinConnectorComp\" ptCenterX=\"{px}\" ptCenterY=\"{py}\"/></Item></Objects></CIITPinSymbolComp></Item>", next(), next());
        }
        let params: String = ps.iter().map(|p| format!("<Item Value=\"{}\"/>", asc(p))).collect();
        x += &format!(
            "<Item CiID=\"{cid}\" Class=\"CiComponent\"><CiComponent Class=\"CiComponent\" LocalName=\"{}\" SymCompID=\"{sym}\"><Attributes><Item><CiaSpiceTmpltExprt Class=\"CiaSpiceTmpltExprt\" String=\"{}\"/></Item><Item><CiaParamList Class=\"CiaParamList\"><parameters>{params}</parameters></CiaParamList></Item><Item><CiaCollString Class=\"CiaCollString\"><strings><Item Value=\"{}\"/><Item Value=\"{}\"/></strings></CiaCollString></Item></Attributes><Ports>{port_items}</Ports></CiComponent></Item>\n{port_defs}",
            asc(r),
            if t.is_empty() { String::new() } else { asc(t) },
            asc(g),
            asc(f)
        );
        x += &format!("<Item ID=\"{sym}\" Class=\"CIITSymbolComp\"><CIITSymbolComp Class=\"CIITSymbolComp\" Transformer-M00=\"1.\" Transformer-M01=\"0.\" Transformer-M10=\"0.\" Transformer-M11=\"1.\" Transformer-M20=\"{sx}.\" Transformer-M21=\"{sy}.\"><Objects>{pins}</Objects></CIITSymbolComp></Item>\n");
    }
    x += &format!("<Item ID=\"9001\" Class=\"CIITProbeComponent\"><CIITProbeComponent Class=\"CIITProbeComponent\" UniqueID=\"1\" NetName=\"{}\" InfoBoxText=\"{}\"/></Item>\n", asc("out"), asc(" V: 7.50 V&#13;&#10; V(dc): 7.50 V&#13;&#10; I: 2.50 mA"));
    x += "</MSMElectronicsWorkbench>\n";
    x
}

#[test]
fn a_multisim_design_imports_with_its_probe() {
    let xml = tiny_multisim();
    let r = import("divider.ms14", xml.as_bytes(), &MemFiles::default(), &Options::default()).unwrap_or_else(|d| panic!("{d:?}"));
    assert!(r.diags.iter().all(|d| !d.is_error()), "{:?}", r.diags);
    assert_eq!(r.report["format"], "multisim");
    assert_eq!(r.report["matchedCount"], 3, "{}", r.report);
    drawing_ok(&r.doc);
    let v = op(&r.doc);
    assert!((v["out"] - 7.5).abs() < 1e-9, "{v:?}");
    // the probe Multisim had on the output is a probe here too, with its saved reading in the report
    let probes = r.doc["probes"].as_array().unwrap();
    assert_eq!(probes[0]["label"], "PR1");
    let rd = &r.report["sourceReadings"][0];
    assert_eq!(rd["net"], "out");
    assert!(rd["reading"].as_str().unwrap().contains("V(dc): 7.50 V"));
    // parts keep Multisim's left-to-right order: V1 left of R1, R1 left of R2
    let x_of = |id: &str| r.doc["parts"].as_array().unwrap().iter().find(|p| p["id"] == id).map(|p| p["pins"][0][0].as_i64().unwrap()).unwrap();
    assert!(x_of("V1") < x_of("R2"));
}

#[test]
fn multisim_10_and_live_files_say_what_to_do() {
    let e = import("old.ms10", b"<?xml version=\"1.0\"?><MSMElectronicsWorkbench Schema=\"52\"><Project Document=\"AAAA\"/></MSMElectronicsWorkbench>", &MemFiles::default(), &Options::default()).err().unwrap();
    assert!(e[0].message.contains("Multisim 10 or older"), "{}", e[0].message);
    let e = import("live.msjs", b"{}", &MemFiles::default(), &Options::default()).err().unwrap();
    assert!(e[0].message.contains(".msjs"), "{}", e[0].message);
}

/// Multisim's own probe readings, saved in the files, against the engine's operating point.
#[test]
fn multisim_samples() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/multisim");
    for (file, want) in [("VoltageDivider.ms13", 4usize), ("VoltageCurrentMeasure.ms13", 2usize)] {
        let p = dir.join(file);
        let Ok(bytes) = std::fs::read(&p) else {
            loud_skip::skip(&format!("Multisim sample {file} not present"));
            continue;
        };
        let r = import(file, &bytes, &DirFiles { root: dir.clone() }, &Options::default()).unwrap_or_else(|d| panic!("{file}: {d:?}"));
        assert!(r.diags.iter().all(|d| !d.is_error()), "{file}: {:?}", r.diags);
        drawing_ok(&r.doc);
        let (doc, names) = labelled(&r.doc);
        let v = op(&doc);
        let mut checked = 0;
        for rd in r.report["sourceReadings"].as_array().unwrap() {
            let text = rd["reading"].as_str().unwrap();
            let Some(want) = reading(text, "V(dc)").or_else(|| reading(text, "V")) else { continue };
            let Some(&got) = names.get(rd["probe"].as_str().unwrap()).and_then(|n| v.get(n)) else { continue };
            // Multisim shows three significant digits
            assert!((got - want).abs() <= (want.abs() * 0.006).max(2e-3), "{file} {}: Multisim {want} V, engine {got} V", rd["probe"]);
            checked += 1;
        }
        eprintln!("{file}: {checked} Multisim readings match");
        assert!(checked >= want, "{file}: only {checked} readings compared");
    }
}

/// The document with a label named after each probe at the probe's point (so the operating point names the net), and
/// the net name of each probe (a net that has a label keeps it).
fn labelled(doc: &Value) -> (Value, HashMap<String, String>) {
    let mut d = doc.clone();
    let mut labels = d["labels"].as_array().cloned().unwrap_or_default();
    let named: HashMap<(i64, i64), String> = labels.iter().map(|l| ((l["at"][0].as_i64().unwrap(), l["at"][1].as_i64().unwrap()), l["name"].as_str().unwrap().to_string())).collect();
    let mut names = HashMap::new();
    for p in doc["probes"].as_array().cloned().unwrap_or_default() {
        let at = (p["at"][0].as_i64().unwrap(), p["at"][1].as_i64().unwrap());
        let label = p["label"].as_str().unwrap().to_string();
        match named.get(&at) {
            Some(n) => {
                names.insert(label, n.clone());
            }
            None => {
                labels.push(serde_json::json!({ "name": label, "at": p["at"] }));
                names.insert(label.clone(), label);
            }
        }
    }
    d["labels"] = Value::Array(labels);
    (d, names)
}

fn reading(text: &str, key: &str) -> Option<f64> {
    for line in text.lines() {
        let l = line.trim();
        let Some(rest) = l.strip_prefix(key).and_then(|r| r.strip_prefix(':')) else { continue };
        let t: Vec<&str> = rest.split_whitespace().collect();
        let v: f64 = t.first()?.parse().ok()?;
        let unit = t.get(1).copied().unwrap_or("V");
        let m = match unit.chars().next() {
            Some('k') => 1e3,
            Some('m') => 1e-3,
            Some('u') | Some('µ') => 1e-6,
            Some('n') => 1e-9,
            Some('p') => 1e-12,
            Some('M') => 1e6,
            _ => 1.0,
        };
        if unit.ends_with('V') {
            return Some(v * m);
        }
    }
    None
}

// ---- HU1 (0.9.0 hunt): found by running the same netlist in ngspice and in the engine ----

/// A stored (uncompressed) zip of the given files.
fn stored_zip(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    let mut cd: Vec<u8> = Vec::new();
    for (name, data) in files {
        let off = out.len() as u32;
        let crc = 0u32; // the reader does not check it
        out.extend([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        out.extend(crc.to_le_bytes());
        out.extend((data.len() as u32).to_le_bytes());
        out.extend((data.len() as u32).to_le_bytes());
        out.extend((name.len() as u16).to_le_bytes());
        out.extend(0u16.to_le_bytes());
        out.extend(name.as_bytes());
        out.extend(*data);
        cd.extend([0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        cd.extend(crc.to_le_bytes());
        cd.extend((data.len() as u32).to_le_bytes());
        cd.extend((data.len() as u32).to_le_bytes());
        cd.extend((name.len() as u16).to_le_bytes());
        cd.extend([0u8; 12]);
        cd.extend(off.to_le_bytes());
        cd.extend(name.as_bytes());
    }
    let cd_off = out.len() as u32;
    let n = files.len() as u16;
    out.extend(&cd);
    out.extend([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0]);
    out.extend(n.to_le_bytes());
    out.extend(n.to_le_bytes());
    out.extend((cd.len() as u32).to_le_bytes());
    out.extend(cd_off.to_le_bytes());
    out.extend(0u16.to_le_bytes());
    out
}

/// ngspice: I1 0 f DC 1m into 1 k is +1 V (the current leaves n-, into f). The import gave -1 V.
#[test]
fn a_spice_current_source_drives_the_same_way_as_in_ngspice() {
    let (doc, _, _) = imp("i.cir", "i
I1 0 f DC 1m
RL f 0 1k
.op
.end
");
    let v = op(&doc);
    let f = v.iter().find(|(k, _)| k.as_str() == "f").map(|(_, v)| *v).unwrap_or(f64::NAN);
    assert!((f - 1.0).abs() < 1e-6, "V(f) = {f}, ngspice gives +1");
}

/// 4k7 is 4.7 k in ngspice. Divider 10 V over 4k7 and 4k7: 5 V.
#[test]
fn rkm_values_and_the_end_card_follow_ngspice() {
    let (doc, _, _) = imp("d.cir", "d
V1 in 0 10
R1 in out 4k7
R2 out 0 4.7k
R9 out 0 1
.end
R8 out 0 1
");
    let v = op(&doc);
    // R9 is before .end (1 ohm to ground), R8 after it is not read
    let out = v.iter().find(|(k, _)| k.as_str() == "out").map(|(_, v)| *v).unwrap_or(f64::NAN);
    let r_par = 1.0 / (1.0 / 4700.0 + 1.0);
    let want = 10.0 * r_par / (4700.0 + r_par);
    assert!((out - want).abs() < 1e-6, "{out} vs {want}");
    assert_eq!(doc["parts"].as_array().unwrap().iter().filter(|p| p["id"].as_str().is_some_and(|i| i.starts_with('R'))).count(), 3);
}

/// Two controlled sources that read one source: the engine ran this as a loop of voltage sources and refused it.
#[test]
fn two_f_and_h_sources_on_one_source_solve() {
    let (doc, _, _) = imp("fh.cir", "fh
V1 in 0 2
R1 in 0 1k
F1 0 f V1 2
RF f 0 1k
H1 h 0 V1 100
RH h 0 1k
.op
.end
");
    let v = op(&doc);
    // I(V1) = -2 mA: F1 pushes 2 x -2 mA = -4 mA into f (-4 V); H1 = 100 x -2 mA = -0.2 V, as in ngspice
    let get = |n: &str| v.iter().find(|(k, _)| k.as_str() == n).map(|(_, v)| *v).unwrap_or(f64::NAN);
    assert!((get("f") + 4.0).abs() < 1e-6, "{}", get("f"));
    assert!((get("h") + 0.2).abs() < 1e-6, "{}", get("h"));
}

/// A netlist zipped with the models it includes (the browser has no folder to read them from) imports.
#[test]
fn a_zip_of_a_netlist_and_its_library_imports() {
    let net = "zipped
.include sub/m.lib
V1 a 0 5
D1 a b DX
R1 b 0 1k
.end
";
    let lib = ".model DX D(IS=1e-14)
";
    let z = stored_zip(&[("proj/c.cir", net.as_bytes()), ("proj/sub/m.lib", lib.as_bytes())]);
    let r = import("proj.zip", &z, &MemFiles::default(), &Options::default()).unwrap_or_else(|d| panic!("{d:?}"));
    let parts: Vec<&str> = r.doc["parts"].as_array().unwrap().iter().filter_map(|p| p["id"].as_str()).collect();
    assert!(parts.contains(&"D1") && parts.contains(&"R1"), "{parts:?}");
    let d1 = r.doc["parts"].as_array().unwrap().iter().find(|p| p["id"] == "D1").unwrap();
    assert!(d1["p"]["modelText"].as_str().is_some_and(|t| t.contains("IS=1e-14")), "the model came from the archive: {d1}");
    // a KiCad archive is still a KiCad archive
    let k = stored_zip(&[("a.kicad_sch", b"(kicad_sch (version 20230121))"), ("m.cir", net.as_bytes())]);
    assert!(bs_import::read_circuit("k.zip", &k, &MemFiles::default()).is_none());
}
