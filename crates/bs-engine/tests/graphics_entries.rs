//! A graphics entry is an object with a "kind" and an [x, y] "at" (docs/ARCHITECTURE.md), as the app's editor reads it
//! (ui/src/editor/docops.ts refuses the file otherwise). The loader took any JSON there, so `bspice validate` passed files
//! the app cannot open (edge suite FZ1-differential, D31; T1).
use bs_engine::*;

fn doc(graphics: &str) -> String {
    format!(
        r#"{{"bsc":1,"name":"g","parts":[{{"id":"V1","type":"vdc","pins":[[0,0],[0,4]],"p":{{"v":1}}}},{{"id":"R1","type":"res","pins":[[0,0],[0,4]],"p":{{"r":1000}}}},{{"id":"G","type":"gnd","pins":[[0,4]]}}],"wires":[],"labels":[],"graphics":{graphics}}}"#
    )
}

#[test]
fn graphics_entries_that_are_not_drawings_are_refused_at_load() {
    for (g, i) in [("[1, 2]", 0), (r#"[{"kind":"text","at":[1,2],"text":"ok"}, {"kind":"line"}]"#, 1), (r#"[{"at":[0,0]}]"#, 0), (r#"[{"kind":"rect","at":[0,"x"]}]"#, 0), ("[null]", 0)] {
        let e = load(&doc(g)).err().unwrap_or_else(|| panic!("{g} loaded"));
        assert_eq!(e[0].code, "E_PARSE", "{g}: {e:?}");
        assert!(e[0].message.contains(&format!("graphics[{i}] needs \"kind\" and an [x, y] \"at\"")), "{g}: {}", e[0].message);
    }
}

#[test]
fn drawings_load_as_before() {
    let g = r#"[{"kind":"text","at":[1.5,2],"text":"note","size":1},{"kind":"polyline","at":[0,0],"pts":[[0,0],[2,2]]},{"kind":"rect","at":[0,0],"to":[4,4]}]"#;
    assert!(load(&doc(g)).is_ok());
    assert!(load(&doc("[]")).is_ok());
}
