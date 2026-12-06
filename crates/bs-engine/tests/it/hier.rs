//! Hierarchy, power flags and global labels (docs/SYMBOLS.md "Connectivity rules").
use crate::common;
use bs_engine::*;

fn path(name: &str) -> std::path::PathBuf {
    std::path::PathBuf::from(format!("{}/tests/circuits/hier/{}", env!("CARGO_MANIFEST_DIR"), name))
}

/// Net membership as sorted "part.pin" sets (pin index 1-based), sorted.
fn membership(c: &Circuit) -> Vec<Vec<String>> {
    let mut v: Vec<Vec<String>> = c
        .nets
        .iter()
        .map(|n| {
            let mut m: Vec<String> = n.pins.iter().map(|r| format!("{}.{}", c.parts[r.part].id, r.pin + 1)).collect();
            m.sort();
            m
        })
        .filter(|m| !m.is_empty())
        .collect();
    v.sort();
    v
}

fn set(items: &[&str]) -> Vec<String> {
    let mut v: Vec<String> = items.iter().map(|s| s.to_string()).collect();
    v.sort();
    v
}

#[test]
fn fixture_nets_follow_the_rules() {
    let c = load_path(&path("hier_flags.bsc")).unwrap_or_else(|d| panic!("{d:#?}"));
    let m = membership(&c);
    let want = vec![
        // rule 3: gnd parts, the gnd-style flag and flags named GND are ground, in every sheet
        set(&["G1.1", "G2.1", "G3.1", "R10.2", "R9.2", "R2.2", "RL.2", "S1/G1.1", "S1/R4.2", "S1/R5.2", "S2/G1.1", "S2/R4.2", "S2/R5.2", "V1.2"]),
        // rule 4: power flags are global
        set(&["R7.1", "S1/R4.1", "S2/R4.1", "V1.1"]),
        set(&["R7.2", "S1/R8.2", "S2/R8.2"]),
        // root local label A (twice) joins sheet S2's pin VIN, i.e. S2's port VIN; the child's own label A stays local
        set(&["R1.1", "S2/R3.1"]),
        // sheet pin S1:VIN <-> child port VIN
        set(&["R1.2", "S1/R3.1"]),
        set(&["RL.1", "S1/R3.2"]),
        set(&["S2/R3.2"]),
        set(&["S1/R8.1"]),
        set(&["S2/R8.1"]),
        // rule 8: members join by plain labels; the bus label D[0..1] and the bus wires connect nothing
        set(&["R10.1", "R9.1"]),
        // global label SDA
        set(&["R2.1", "S1/R5.1", "S2/R5.1"]),
    ];
    let mut want = want;
    want.sort();
    assert_eq!(m, want);
    // ids and probes carry the instance prefix (rule 5)
    assert!(c.part("S2/R3").is_some());
    let pr: Vec<&str> = c.file.probes.iter().map(|p| p.label.as_str()).collect();
    assert!(pr.contains(&"S1/I R3") && pr.contains(&"S2/I R3") && pr.contains(&"V out"), "{pr:?}");
    assert_eq!(c.file.probes.iter().find(|p| p.label == "S1/I R3").unwrap().part.as_deref(), Some("S1/R3"));
    // instance blocks: S1 at x + 4000, S2 at x + 8000 (same as the editor's flatten.ts)
    assert_eq!(c.part("S1/R3").unwrap().pins[0], [4000, 0]);
    assert_eq!(c.part("S2/R3").unwrap().pins[0], [8000, 0]);
    // net names: global names unprefixed, locals prefixed
    let names: Vec<&str> = c.nets.iter().map(|n| n.name.as_str()).collect();
    assert!(names.contains(&"VCC") && names.contains(&"SDA") && names.contains(&"VSS") && names.contains(&"A"), "{names:?}");
    // it simulates: VCC = 5 V everywhere
    let op = analysis::op(&c).unwrap();
    let k = c.part("S2/R4").unwrap().nets[0];
    assert!((op.node_v[k] - 5.0).abs() < 1e-9);
}

#[test]
fn diags_name_prefixed_parts() {
    let c = load_path(&path("hier_flags.bsc")).unwrap();
    // S1/R8 pin 1 touches nothing: the warning names the prefixed id
    let w: Vec<&Diag> = c.diags.iter().filter(|d| d.code == codes::E_UNCONNECTED_PIN).collect();
    assert!(w.iter().any(|d| d.parts.contains(&"S1/R8".to_string()) && d.message.contains("S1/R8")), "{w:#?}");
}

#[test]
fn missing_sheet_file_is_an_exact_error() {
    let txt = std::fs::read_to_string(path("hier_flags.bsc")).unwrap();
    match load(&txt) {
        Ok(_) => panic!("S2 has no loaded document"),
        Err(d) => {
            let e = d.iter().find(|d| d.code == codes::E_MODEL).unwrap();
            assert_eq!(e.message, "Sheet S2 (Stage) refers to stage.bsc, which is not loaded.");
        }
    }
}

#[test]
fn local_label_shares_the_sheet_namespace_with_flags_and_ports() {
    // rule 2 inside a child: a local label named like a power flag of that sheet is that global net,
    // a local label named like a port is that port
    let json = r#"{"bsc":1,"parts":[{"id":"V1","type":"vdc","pins":[[0,0],[0,4]]},{"id":"G","type":"gnd","pins":[[0,4]]}],
      "power":[{"net":"VCC","at":[0,0]}],
      "sheets":[{"id":"S1","name":"x","at":[10,0],"size":[4,4],"pins":[{"name":"IN","side":"l","offset":2}],
        "doc":{"bsc":1,"parts":[{"id":"R1","type":"res","pins":[[0,0],[4,0]]},{"id":"R2","type":"res","pins":[[0,6],[4,6]]},{"id":"G","type":"gnd","pins":[[4,0]]}],
          "labels":[{"name":"VCC","at":[0,0]},{"name":"IN","at":[4,6]}],
          "power":[{"net":"VCC","at":[20,20]}],
          "ports":[{"name":"IN","at":[0,6]}]}}],
      "wires":[[0,0,10,2]]}"#;
    let c = load(json).unwrap_or_else(|d| panic!("{d:#?}"));
    let m = membership(&c);
    assert!(m.contains(&set(&["S1/R1.1", "S1/R2.1", "S1/R2.2", "V1.1"])), "{m:?}");
    // V1+ is also wired to sheet pin IN -> port IN -> R2 both ends (label IN = port IN)
    let k = c.part("S1/R2").unwrap();
    assert_eq!(k.nets[0], k.nets[1]);
    assert_eq!(k.nets[0], c.part("V1").unwrap().nets[0]);
}

#[test]
fn root_local_label_does_not_join_a_child_global() {
    // rule 4: plain labels are local to their sheet
    let json = r#"{"bsc":1,"parts":[{"id":"R1","type":"res","pins":[[0,0],[0,4]]},{"id":"G","type":"gnd","pins":[[0,4]]}],
      "labels":[{"name":"SDA","at":[0,0]}],
      "sheets":[{"id":"S1","name":"x","at":[10,0],"size":[4,4],"pins":[],
        "doc":{"bsc":1,"parts":[{"id":"R2","type":"res","pins":[[0,0],[4,0]]},{"id":"G","type":"gnd","pins":[[4,0]]}],"globals":[{"name":"SDA","at":[0,0]}]}}]}"#;
    let c = load(json).unwrap_or_else(|d| panic!("{d:#?}"));
    assert_ne!(c.part("R1").unwrap().nets[0], c.part("S1/R2").unwrap().nets[0]);
}

#[test]
fn flat_files_are_unchanged() {
    // legacy: labels 0 / GND are ground, equal labels join
    let c = common::net(&[("V1", "vdc", &["a", "0"], "{}"), ("R1", "res", &["a", "0"], "{}")]);
    let op = analysis::op(&c).unwrap();
    assert!((common::v(&op, "a") - 5.0).abs() < 1e-9);
    // re-netlisting the flat file of a hierarchical circuit gives the same nets
    let h = load_path(&path("hier_flags.bsc")).unwrap();
    let again = bs_engine::parse(&serde_json::to_string(&h.file).unwrap()).unwrap();
    assert_eq!(membership(&h), membership(&again));
}

#[test]
fn fixture_matches_the_editor_topology() {
    // hier_flags.editor-nets.json = membership computed by ui/src/editor/flatten.ts + ui/src/engine/topology.ts
    // (node, type stripping) on the same fixture; regenerate when the editor's rules change
    let want: Vec<Vec<String>> = serde_json::from_str(&std::fs::read_to_string(path("hier_flags.editor-nets.json")).unwrap()).unwrap();
    let mut want = want;
    want.sort();
    let c = load_path(&path("hier_flags.bsc")).unwrap();
    assert_eq!(membership(&c), want);
}

#[test]
fn net_names_match_the_editor() {
    let c = load_path(&path("hier_flags.bsc")).unwrap();
    let name_of = |id: &str, pin: usize| c.nets[c.part(id).unwrap().nets[pin]].name.clone();
    assert_eq!(name_of("R1", 1), "S1/VIN"); // port of S1 (the parent's sheet pin is not a name)
    assert_eq!(name_of("R1", 0), "A");
    assert_eq!(name_of("RL", 0), "OUT"); // shallowest sheet wins over S1's port VOUT
    assert_eq!(name_of("S2/R3", 1), "S2/VOUT"); // port beats S2's local label A at the same point
    assert_eq!(name_of("V1", 0), "VCC");
    assert_eq!(name_of("V1", 1), "GND"); // power flag GND names ground, as in the editor
    assert_eq!(name_of("R7", 1), "VSS");
    assert_eq!(name_of("R2", 0), "SDA");
    assert_eq!(name_of("R9", 0), "D0"); // the bus label at the same point is not a net name
    assert_eq!(name_of("S1/R8", 0), "S1/N@12,0"); // unnamed: smallest point, sheet-local coordinates
    let w = analysis::op(&c).unwrap();
    assert!(w.net_names.contains(&"S1/N@12,0".to_string()));
    // flat circuit: unnamed ground is "0", other unnamed nets N@x,y with the smallest point
    let c = bs_engine::load(r#"{"bsc":1,"parts":[{"id":"V1","type":"vdc","pins":[[4,0],[4,4]]},{"id":"R1","type":"res","pins":[[4,0],[8,0]]},
        {"id":"R2","type":"res","pins":[[8,0],[8,4]]},{"id":"G","type":"gnd","pins":[[4,4]]}],"wires":[[8,4,4,4],[2,0,4,0]],"labels":[{"name":"X","at":[8,0]},{"name":"Y","at":[8,0]}]}"#).unwrap();
    let name_of = |id: &str, pin: usize| c.nets[c.part(id).unwrap().nets[pin]].name.clone();
    assert_eq!(name_of("V1", 1), "0");
    assert_eq!(name_of("V1", 0), "N@2,0");
    assert_eq!(name_of("R2", 0), "Y"); // last label wins, as topology.ts
}

#[test]
fn bus_names() {
    use bs_engine::hier::bus_members;
    assert_eq!(bus_members("D[0..3]").unwrap(), vec!["D0", "D1", "D2", "D3"]);
    assert_eq!(bus_members("ADDR[2:0]").unwrap(), vec!["ADDR0", "ADDR1", "ADDR2"]);
    assert!(bus_members("D3").is_none() && bus_members("X[a..b]").is_none());
    // a huge range is still a bus name, but its members are not listed (no million-name allocation)
    let t0 = std::time::Instant::now();
    assert!(bus_members("D[0..4000000000]").is_none() && bs_engine::hier::is_bus_name("D[0..4000000000]"));
    assert_eq!(bus_members("D[0..1023]").unwrap().len(), 1024);
    assert!(t0.elapsed().as_secs_f64() < 1.0);
}

#[test]
fn net_tie_and_mated_connectors_join() {
    // J1 and J2 mated (same mate id) join pin for pin; NT1 merges its two pins into one net
    let json = r#"{"bsc":1,"parts":[
      {"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{"v":5}},{"id":"G","type":"gnd","pins":[[0,4]]},
      {"id":"J1","type":"conn","pins":[[0,0],[0,4]],"p":{"n":2,"mate":"cable1"}},
      {"id":"J2","type":"conn","pins":[[20,0],[20,4]],"p":{"n":2,"mate":"cable1"}},
      {"id":"R1","type":"res","pins":[[20,0],[30,0]]},
      {"id":"NT1","type":"net_tie","pins":[[30,0],[34,0]]},
      {"id":"R2","type":"res","pins":[[34,0],[20,4]]}]}"#;
    let c = match bs_engine::parse(json) { Ok(c) => c, Err(d) => panic!("{d:#?}") };
    let n = |id: &str, k: usize| c.part(id).unwrap().nets[k];
    assert_eq!(n("J2", 0), n("V1", 0));
    assert_eq!(n("J2", 1), 0);
    assert_eq!(n("R1", 1), n("R2", 0));
}

#[test]
fn sympins_tie_extra_package_pins() {
    // custom LDO symbol with GND on pin 2 and the exposed tab; placed rotated 90 degrees.
    // Only the tab is wired to ground: the device gnd pin must be on the same net.
    let json = r#"{"bsc":1,
      "symbols":{"ldo5":{"id":"ldo5","body":[-3,-2,3,3],"pins":[
        {"name":"VIN","number":"1","at":[-5,-1],"side":"l"},{"name":"VOUT","number":"5","at":[5,-1],"side":"r"},
        {"name":"GND","number":"2","at":[0,4],"side":"b"},{"name":"TAB","number":"tab","at":[2,4],"side":"b"}]}},
      "parts":[
        {"id":"U1","type":"reg","symbol":"ldo5","symPins":["1","5",["2","tab"]],"pins":[[11,5],[11,15],[6,10]],"p":{"kind":"ldo","vset":3.3}},
        {"id":"V1","type":"vdc","pins":[[11,5],[20,5]],"p":{"v":5}},
        {"id":"RL","type":"res","pins":[[11,15],[20,5]],"p":{"r":100}},
        {"id":"G","type":"gnd","pins":[[6,12]]},{"id":"G2","type":"gnd","pins":[[20,5]]}]}"#;
    let c = bs_engine::load(json).unwrap_or_else(|d| panic!("{d:#?}"));
    assert_eq!(c.part("U1").unwrap().nets[2], 0, "gnd pin joined to the grounded tab");
    let op = analysis::op(&c).unwrap();
    let k = c.part("U1").unwrap().nets[1];
    assert!((op.node_v[k] - 3.3).abs() < 0.05, "{}", op.node_v[k]);
}

/// A module with one resistor between pin IN and pin OUT, tied inside by net labels only (no port anywhere).
fn lab_module(id: &str, x: i32, name: &str) -> String {
    format!(
        r#"{{"id":"{id}","name":"{name}","at":[{x},0],"size":[6,4],"pins":[{{"name":"IN","side":"l","offset":2}},{{"name":"OUT","side":"r","offset":2}}],
        "doc":{{"bsc":1,"parts":[{{"id":"R1","type":"res","p":{{"r":1000}},"pins":[[0,0],[6,0]]}}],
          "labels":[{{"name":"IN","at":[0,0]}},{{"name":"OUT","at":[6,0]}},{{"name":"MID","at":[3,5]}}]}}}}"#
    )
}

#[test]
fn label_named_like_a_pin_ties_it_without_a_port() {
    // 5 V -> module S1 (1k) -> module S2 (1k) -> load 2k to ground. S1 and S2 are tied to each other and to the
    // source only by labels on the parent (no wire between the boxes), and to their resistors by labels inside.
    let json = format!(
        r#"{{"bsc":1,"parts":[{{"id":"V1","type":"vdc","p":{{"v":5}},"pins":[[0,0],[0,4]]}},{{"id":"RL","type":"res","p":{{"r":2000}},"pins":[[60,0],[60,4]]}},{{"id":"G","type":"gnd","pins":[[0,4]]}},{{"id":"G2","type":"gnd","pins":[[60,4]]}}],
          "labels":[{{"name":"A","at":[0,0]}},{{"name":"A","at":[20,2]}},{{"name":"B","at":[26,2]}},{{"name":"B","at":[30,2]}},{{"name":"C","at":[36,2]}},{{"name":"C","at":[60,0]}}],
          "sheets":[{},{}]}}"#,
        lab_module("S1", 20, "m1"),
        lab_module("S2", 30, "m2")
    );
    let c = load(&json).unwrap_or_else(|d| panic!("{d:#?}"));
    let op = analysis::op(&c).unwrap();
    let v = |id: &str, k: usize| op.node_v[c.part(id).unwrap().nets[k]];
    // total 4k, 5 V -> 1.25 mA; after S1 3.75 V; after S2 2.5 V
    assert!((v("S1/R1", 0) - 5.0).abs() < 1e-9, "{}", v("S1/R1", 0));
    assert!((v("S1/R1", 1) - 3.75).abs() < 1e-9);
    assert!((v("S2/R1", 1) - 2.5).abs() < 1e-9);
    assert!((v("RL", 0) - 2.5).abs() < 1e-9);
    // the label MID inside each module is local: S1's and S2's MID never meet
    assert!(!c.nets.iter().any(|n| n.name == "MID"), "an unmatched label inside a module must not become a root net");
}

#[test]
fn unmatched_label_inside_a_module_stays_local_and_copies_stay_apart() {
    let json = format!(
        r#"{{"bsc":1,"parts":[{{"id":"V1","type":"vdc","p":{{"v":5}},"pins":[[0,0],[0,4]]}},{{"id":"G","type":"gnd","pins":[[0,4]]}}],
          "labels":[{{"name":"MID","at":[0,0]}},{{"name":"IN","at":[0,0]}}],
          "sheets":[{},{}]}}"#,
        lab_module("S1", 20, "m1"),
        lab_module("S2", 30, "m2")
    );
    let c = load(&json).unwrap_or_else(|d| panic!("{d:#?}"));
    // root labels MID / IN are not module pins: they do not reach inside either copy, and the copies stay apart
    let n = |id: &str, k: usize| c.part(id).unwrap().nets[k];
    assert_ne!(n("S1/R1", 0), n("S2/R1", 0));
    assert_ne!(n("S1/R1", 0), n("V1", 0));
    assert_ne!(n("S1/R1", 1), n("S2/R1", 1));
}

#[test]
fn pin_direction_is_a_label_only() {
    // the same circuit with and without directions on the pins solves to the same numbers, and a file keeps the key
    let mk = |dirs: bool| {
        let d = |d: &str| if dirs { format!(r#","dir":"{d}""#) } else { String::new() };
        format!(
            r#"{{"bsc":1,"parts":[{{"id":"V1","type":"vdc","p":{{"v":5}},"pins":[[0,0],[0,4]]}},{{"id":"RL","type":"res","p":{{"r":2000}},"pins":[[40,0],[40,4]]}},{{"id":"G","type":"gnd","pins":[[0,4]]}},{{"id":"G2","type":"gnd","pins":[[40,4]]}}],
              "labels":[{{"name":"A","at":[0,0]}},{{"name":"A","at":[20,2]}},{{"name":"B","at":[26,2]}},{{"name":"B","at":[40,0]}}],
              "sheets":[{{"id":"S1","name":"m","at":[20,0],"size":[6,4],"pins":[{{"name":"IN","side":"l","offset":2{}}},{{"name":"OUT","side":"r","offset":2{}}}],
                "doc":{{"bsc":1,"parts":[{{"id":"R1","type":"res","p":{{"r":1000}},"pins":[[0,0],[6,0]]}}],"labels":[{{"name":"IN","at":[0,0]}},{{"name":"OUT","at":[6,0]}}]}}}}]}}"#,
            d("in"), d("out")
        )
    };
    let (a, b) = (load(&mk(false)).unwrap(), load(&mk(true)).unwrap());
    let (oa, ob) = (analysis::op(&a).unwrap(), analysis::op(&b).unwrap());
    assert_eq!(oa.node_v.len(), ob.node_v.len());
    for (x, y) in oa.node_v.iter().zip(&ob.node_v) {
        assert_eq!(x, y);
    }
    // the file reads back with the direction on the pin (unknown keys survive a round trip)
    let f = bs_engine::circuit::parse_file(&mk(true)).unwrap();
    let out = serde_json::to_value(&f).unwrap();
    assert_eq!(out["sheets"][0]["pins"][0]["dir"], "in");
    assert_eq!(out["sheets"][0]["pins"][1]["dir"], "out");
}

/// A label whose name holds "/" must not join an inner net with the same text path: label "S1/X" in module M and
/// net "X" in M's nested module S1 are two nets (7 V over 2 k = 3.5 V; 10 V over 2 k = 5 V; they were one at 4.25 V).
#[test]
fn slash_in_a_label_name_never_joins_a_path() {
    let leaf = |v: f64, name: &str| {
        format!(
            r#"{{"bsc":1,"parts":[{{"id":"V","type":"vdc","pins":[[4,4],[4,8]],"p":{{"v":{v}}}}},{{"id":"G1","type":"gnd","pins":[[4,10]],"p":{{}}}},{{"id":"R1","type":"res","pins":[[8,2],[12,2]],"p":{{"r":1000}}}},{{"id":"R2","type":"res","pins":[[14,4],[14,8]],"p":{{"r":1000}}}},{{"id":"G2","type":"gnd","pins":[[14,10]],"p":{{}}}}],
              "wires":[[4,4,4,2],[4,2,8,2],[12,2,14,2],[14,2,14,4],[4,8,4,10],[14,8,14,10]],"labels":[{{"name":"{name}","at":[14,2]}}]"#
        )
    };
    let child = format!("{}}}", leaf(10.0, "X"));
    let m = format!(r#"{},"sheets":[{{"id":"S1","name":"N","at":[14,2],"size":[8,6],"pins":[],"doc":{child}}}]}}"#, leaf(7.0, "S1/X"));
    let root = format!(r#"{{"bsc":1,"sheets":[{{"id":"S1","name":"M","at":[2,2],"size":[8,6],"pins":[],"doc":{m}}}]}}"#);
    let c = load(&root).unwrap_or_else(|d| panic!("{d:#?}"));
    let op = analysis::op(&c).unwrap();
    let v = |id: &str| op.node_v[c.part(id).unwrap().nets[0]];
    assert!((v("S1/R2") - 3.5).abs() < 1e-9, "outer {}", v("S1/R2"));
    assert!((v("S1/S1/R2") - 5.0).abs() < 1e-9, "inner {}", v("S1/S1/R2"));
    // net names stay distinct
    let mut names: Vec<&str> = c.nets.iter().map(|n| n.name.as_str()).collect();
    let n = names.len();
    names.sort();
    names.dedup();
    assert_eq!(names.len(), n);
}

/// A sheet id is a path element of every part, net and key inside it: one holding / : or a backslash is refused, not read.
#[test]
fn sheet_ids_with_path_characters_are_refused() {
    for id in ["A/B", "A:B", r"A\\B"] {
        let txt = format!(r#"{{"bsc":1,"sheets":[{{"id":"{id}","name":"m","at":[0,0],"size":[6,4],"pins":[],"doc":{{"bsc":1,"parts":[{{"id":"R1","type":"res","p":{{"r":1000}},"pins":[[0,0],[4,0]]}}]}}}}]}}"#);
        let e = match load(&txt) {
            Ok(c) => c.diags.iter().chain(c.load_diags.iter()).any(|d| d.code == bs_engine::codes::E_MODEL),
            Err(d) => d.iter().any(|x| x.code == bs_engine::codes::E_MODEL),
        };
        assert!(e, "{id}");
    }
}

/// OR2 A3: a sheet that names its own file took 2^17 file reads (57 s for two sheets). Now one clear error at once.
fn self_ref_dir(tag: &str, n: usize, other: bool) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("bs-selfref-{}-{tag}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let sheets = |file: &str| -> String {
        (1..=n).map(|i| format!(r#"{{"id":"S{i}","name":"S{i}","at":[0,0],"size":[4,4],"file":"{file}","pins":[]}}"#)).collect::<Vec<_>>().join(",")
    };
    std::fs::write(dir.join("a.bsc"), format!(r#"{{"bsc":1,"name":"a","parts":[],"wires":[],"sheets":[{}]}}"#, sheets(if other { "b.bsc" } else { "a.bsc" }))).unwrap();
    std::fs::write(dir.join("b.bsc"), format!(r#"{{"bsc":1,"name":"b","parts":[],"wires":[],"sheets":[{}]}}"#, sheets("a.bsc"))).unwrap();
    dir
}

#[test]
fn a_sheet_naming_its_own_file_is_refused_at_once() {
    for (n, other) in [(1, false), (3, false), (3, true)] {
        let dir = self_ref_dir(&format!("{n}{other}"), n, other);
        let t0 = std::time::Instant::now();
        let err = load_path(&dir.join("a.bsc")).err().expect("a self-referencing sheet must be an error");
        assert!(t0.elapsed() < std::time::Duration::from_secs(5), "took {:?}", t0.elapsed());
        let e = err.iter().find(|d| d.code == codes::E_MODEL).expect("E_MODEL diag");
        assert!(e.message.contains("already open further up"), "{}", e.message);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[test]
fn the_same_sheet_file_used_twice_side_by_side_is_not_a_cycle() {
    let dir = std::env::temp_dir().join(format!("bs-twice-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("leaf.bsc"), r#"{"bsc":1,"name":"leaf","parts":[],"wires":[]}"#).unwrap();
    let sh = |i: u32| format!(r#"{{"id":"S{i}","name":"S{i}","at":[0,0],"size":[4,4],"file":"leaf.bsc","pins":[]}}"#);
    std::fs::write(dir.join("top.bsc"), format!(r#"{{"bsc":1,"name":"top","parts":[],"wires":[],"sheets":[{},{}]}}"#, sh(1), sh(2))).unwrap();
    let r = load_path(&dir.join("top.bsc"));
    if let Err(d) = &r {
        assert!(!d.iter().any(|d| d.message.contains("already open")), "{d:#?}");
    }
    let _ = std::fs::remove_dir_all(&dir);
}
