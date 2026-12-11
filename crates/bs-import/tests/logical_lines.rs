//! Logical lines: a card split over `+` continuation lines imports exactly like the same card written on one line.
//! The source formats agree on the rule (docs/IMPORT.md, "Reading, as ngspice reads a deck: `+` continues a line"), and
//! the model parser in `bs-models` reads a card and its continuation lines as one card even when comment lines sit
//! between them (a real PDK file does that: `bs-models/tests/parse2.rs`, `gf180_design_parameters_resolve_from_the_folder`).
//!
//! Every case here is the same assertion, two ways: the split form and the one-line form give the same `.bsc`, and the
//! value the card carries (a model parameter, a diode's emission coefficient, a transient stop time) is the one the
//! one-line card has. A `*` comment line or a blank line between a card and its `+` line does not end the card.
//!
//! Run: cargo test -p bs-import --test logical_lines
use bs_import::{import, MemFiles, Options};
use serde_json::Value;

fn doc(name: &str, text: &str, files: &MemFiles) -> Value {
    import(name, text.as_bytes(), files, &Options { add_supplies: false, flat: true, schematic: None }).map_err(|d| format!("{name}: {d:?}")).unwrap().doc
}

fn part<'a>(d: &'a Value, id: &str) -> &'a Value {
    d["parts"].as_array().unwrap_or_else(|| panic!("no parts in {d}")).iter().find(|p| p["id"] == id).unwrap_or_else(|| panic!("no part {id} in {}", d["parts"]))
}

/// A part's numbers without `modelText`: a card written over two lines stays two lines in the text (valid SPICE), so the
/// text is compared by the values it carries, not byte for byte with the one-line spelling.
fn numbers(p: &Value) -> Value {
    let mut p = p["p"].clone();
    if let Some(o) = p.as_object_mut() {
        o.remove("modelText");
    }
    p
}

/// The split deck and the one-line deck must give the same document; returns the split one for the value checks.
fn same(label: &str, joined: &str, split: &str, files: &MemFiles) -> Value {
    let (a, b) = (doc("t.cir", joined, files), doc("t.cir", split, files));
    assert_eq!(a, b, "{label}: the split card does not import like the one-line card");
    b
}

#[test]
fn a_spice_deck_with_split_cards_imports_like_its_one_line_form() {
    let files = MemFiles::default();
    // an element and its `.tran`; a `.model`; a `.subckt` head and a body card; a `.param`; an `.include`
    let d = same(
        "element",
        "t\nV1 in 0 1\nR1 in out 1k\nR2 out 0 2k\n.tran 1m 10m\n.end\n",
        "t\nV1 in 0 1\nR1 in out\n+ 1k\nR2 out 0 2k\n.tran 1m\n+ 10m\n.end\n",
        &files,
    );
    assert_eq!(part(&d, "R1")["p"]["r"], 1000.0, "the split resistor lost its value");
    assert_eq!(d["sim"]["simulate"]["stop"], 0.01, "the split .tran lost its stop time");
    let d = same(
        ".model",
        "t\nV1 a 0 1\nD1 a k DM\nR1 k 0 1k\n.model DM D(IS=1n N=2)\n.end\n",
        "t\nV1 a 0 1\nD1 a k DM\nR1 k 0 1k\n.model DM D(IS=1n\n+ N=2)\n.end\n",
        &files,
    );
    assert_eq!(part(&d, "D1")["p"]["n"], 2.0, "the split .model lost N");
    // a comment line between the card and its continuation does not end the card, as in the model parser
    same(
        ".model with a comment between",
        "t\nV1 a 0 1\nD1 a k DM\nR1 k 0 1k\n.model DM D(IS=1n N=2)\n.end\n",
        "t\nV1 a 0 1\nD1 a k DM\nR1 k 0 1k\n.model DM D(IS=1n\n* beta group\n+ N=2)\n.end\n",
        &files,
    );
    same(
        ".model with a blank line between",
        "t\nV1 a 0 1\nD1 a k DM\nR1 k 0 1k\n.model DM D(IS=1n N=2)\n.end\n",
        "t\nV1 a 0 1\nD1 a k DM\nR1 k 0 1k\n.model DM D(IS=1n\n\n+ N=2)\n.end\n",
        &files,
    );
    let d = same(
        ".subckt",
        "t\nV1 in 0 1\nR1 in out 1k\nX1 out 0 amp PARAMS: g=2\nR2 out 0 1k\n.subckt amp a b params: g=1\nR3 a b {g*1k}\n.ends\n.end\n",
        "t\nV1 in 0 1\nR1 in out 1k\nX1 out 0 amp\n+ PARAMS: g=2\nR2 out 0 1k\n.subckt amp a b\n+ params: g=1\nR3 a b {g*1k}\n.ends\n.end\n",
        &files,
    );
    let x = part(&d, "X1")["p"].clone();
    assert!(x["model"].as_str().unwrap_or("").starts_with("amp_") && x["modelText"].as_str().unwrap_or("").contains("params: g=2"), "the split X card lost its parameter: {x}");
    let d = same(
        ".param",
        "t\n.param r=1k\nV1 in 0 1\nR1 in out {r}\nR2 out 0 2k\n.end\n",
        "t\n.param\n+ r=1k\nV1 in 0 1\nR1 in out {r}\nR2 out 0 2k\n.end\n",
        &files,
    );
    assert_eq!(part(&d, "R1")["p"]["r"], 1000.0, "the split .param lost its value");
    same(
        ".include",
        "t\n.include m.lib\nV1 a 0 1\nD1 a k DM\nR1 k 0 1k\n.end\n",
        "t\n.include\n+ m.lib\nV1 a 0 1\nD1 a k DM\nR1 k 0 1k\n.end\n",
        &files,
    );
}

#[test]
fn an_included_lib_file_with_a_split_model_card_imports_like_the_joined_file() {
    let mut joined = MemFiles::default();
    joined.insert("m.lib", b".model DM D(IS=1n N=2)\n".to_vec());
    let deck = "t\n.include m.lib\nV1 a 0 1\nD1 a k DM\nR1 k 0 1k\n.end\n";
    let j = doc("t.cir", deck, &joined);
    assert_eq!(part(&j, "D1")["p"]["n"], 2.0);
    for (label, lib) in [
        ("direct", ".model DM D(IS=1n\n+ N=2)\n"),
        ("a comment between", ".model DM D(IS=1n\n* beta group\n+ N=2)\n"),
        ("a blank line between", ".model DM D(IS=1n\n\n+ N=2)\n"),
    ] {
        let mut files = MemFiles::default();
        files.insert("m.lib", lib.as_bytes().to_vec());
        let s = doc("t.cir", deck, &files);
        assert_eq!(j, s, "an included .model card with {label} imports differently from the one-line card");
        assert_eq!(part(&s, "D1")["p"]["n"], 2.0, "an included .model card with {label} lost N");
    }
}

/// An LTspice `.lib` next to the schematic: a model card's continuation line after a comment or a blank line is still
/// part of the card, as the one-line card and the deck reader have it.
#[test]
fn an_ltspice_lib_model_card_keeps_its_continuation_after_a_comment_or_blank_line() {
    let joined = ".model MYD D(Is=1e-14 N=1.5)\n.subckt MYBUF in out\nE1 out 0 in 0 1\nR1 out 0 1meg\n.ends MYBUF\n";
    let want = bs_import::ltspice::card_params(&bs_import::ltspice::definitions(joined)["MYD"]);
    assert_eq!(want.get("n"), Some(&1.5), "the one-line card's numbers changed: {want:?}");
    let mut bad = Vec::new();
    for (label, lib) in [
        ("direct", ".model MYD D(Is=1e-14\n+ N=1.5)\n.subckt MYBUF in out\nE1 out 0 in 0 1\nR1 out 0 1meg\n.ends MYBUF\n"),
        ("a comment between", ".model MYD D(Is=1e-14\n* beta group\n+ N=1.5)\n.subckt MYBUF in out\nE1 out 0 in 0 1\nR1 out 0 1meg\n.ends MYBUF\n"),
        ("a blank line between", ".model MYD D(Is=1e-14\n\n+ N=1.5)\n.subckt MYBUF in out\nE1 out 0 in 0 1\nR1 out 0 1meg\n.ends MYBUF\n"),
    ] {
        let defs = bs_import::ltspice::definitions(lib);
        match defs.get("MYD") {
            Some(card) if bs_import::ltspice::card_params(card) == want => {}
            Some(card) => bad.push(format!("{label}: {card}")),
            None => bad.push(format!("{label}: no card")),
        }
    }
    assert!(bad.is_empty(), "a .lib .model card reads differently from the one-line card: {bad:?}");
    // and through the whole import: the diode's card and its numbers travel in the part
    let dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/ltspice-proj");
    let files_with = |lib: &str| {
        let mut f = MemFiles::default();
        for name in ["myamp.asy", "mymodels.lib"] {
            f.insert(name, std::fs::read(dir.join(name)).unwrap());
        }
        if !lib.is_empty() {
            f.insert("mymodels.lib", lib.as_bytes().to_vec());
        }
        f
    };
    let top = std::fs::read(dir.join("top.asc")).unwrap();
    let j = import("top.asc", &top, &files_with(""), &Options { add_supplies: false, flat: true, schematic: None }).map_err(|d| format!("{d:?}")).unwrap().doc;
    assert_eq!(part(&j, "D1")["p"]["n"], 1.5, "the fixture diode lost N");
    let mut bad = Vec::new();
    for (label, lib) in [
        ("a comment between", ".model MYD D(Is=1e-14\n* beta group\n+ N=1.5)\n.subckt MYBUF in out\nE1 out 0 in 0 1\nR1 out 0 1meg\n.ends MYBUF\n"),
        ("a blank line between", ".model MYD D(Is=1e-14\n\n+ N=1.5)\n.subckt MYBUF in out\nE1 out 0 in 0 1\nR1 out 0 1meg\n.ends MYBUF\n"),
    ] {
        let files = files_with(lib);
        let d = import("top.asc", &top, &files, &Options { add_supplies: false, flat: true, schematic: None }).map_err(|e| format!("{e:?}")).unwrap().doc;
        if numbers(part(&d, "D1")) != numbers(part(&j, "D1")) || !part(&d, "D1")["p"]["modelText"].as_str().unwrap_or("").contains("N=1.5") {
            bad.push(format!("{label}: {}", part(&d, "D1")["p"]));
        }
    }
    assert!(bad.is_empty(), "the imported diode of a .lib card reads differently from the one-line card: {bad:?}");
}

/// An LTspice `.asc`: a `.model` directive written as two text entries with a comment entry between them is one card,
/// the split form of the one-line directive.
#[test]
fn an_ltspice_asc_model_directive_keeps_its_continuation_across_a_comment_text() {
    let dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/ltspice-proj");
    let asc = |dirs: &[&str]| {
        let mut files = MemFiles::default();
        for f in ["myamp.asy", "mymodels.lib"] {
            files.insert(f, std::fs::read(dir.join(f)).unwrap());
        }
        let mut top = std::fs::read_to_string(dir.join("top.asc")).unwrap();
        top = top.replace("SYMATTR Value MYD", "SYMATTR Value DM2");
        top = top.replace("TEXT 0 300 Left 2 !.lib mymodels.lib", &dirs.iter().enumerate().map(|(k, d)| format!("TEXT 0 {} Left 2 !{d}", 300 + 20 * k)).collect::<Vec<_>>().join("\n"));
        import("top.asc", top.as_bytes(), &files, &Options { add_supplies: false, flat: true, schematic: None }).map_err(|e| format!("{e:?}")).unwrap().doc
    };
    // the one-line directive is the reference: one text entry, one line
    let one = asc(&[".lib mymodels.lib", ".model DM2 D(IS=1n N=2)"]);
    let want = numbers(part(&one, "D1"));
    assert_eq!(want["n"], 2.0, "the one-line directive did not reach the diode: {want}");
    let mut bad = Vec::new();
    for (label, dirs) in [
        ("direct", vec![".lib mymodels.lib", ".model DM2 D(IS=1n", "+ N=2)"]),
        ("a comment between", vec![".lib mymodels.lib", ".model DM2 D(IS=1n", "; beta group", "+ N=2)"]),
        ("a blank line between", vec![".lib mymodels.lib", ".model DM2 D(IS=1n", "", "+ N=2)"]),
    ] {
        let d = asc(&dirs);
        if numbers(part(&d, "D1")) != want || !part(&d, "D1")["p"]["modelText"].as_str().unwrap_or("").contains("N=2") {
            bad.push(format!("{label}: {}", part(&d, "D1")["p"]));
        }
    }
    assert!(bad.is_empty(), "the .asc directive reads differently from the one-line directive: {bad:?}");
}

/// A `.tran` card continued on a `+` line keeps its parameters in the two readers that carry a directive to the
/// document: the LTspice `.asc` text entries and a KiCad text item. (EasyEDA keeps the whole text; it goes through the
/// same directive reader.)
#[test]
fn a_tran_card_continued_on_a_plus_line_in_an_ltspice_asc_keeps_its_parameters() {
    // a multi-line directive text (the format's literal "\n") against the one-line directive
    let dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/ltspice-proj");
    let run_asc = |tran: &str| {
        let mut f = MemFiles::default();
        for x in ["myamp.asy", "mymodels.lib"] { f.insert(x, std::fs::read(dir.join(x)).unwrap()); }
        let top = std::fs::read_to_string(dir.join("top.asc")).unwrap().replace("!.op", tran);
        import("top.asc", top.as_bytes(), &f, &Options { add_supplies: false, flat: true, schematic: None }).map_err(|e| format!("{e:?}")).unwrap().doc
    };
    let joined = run_asc("!.tran 1u 10m");
    assert_eq!(joined["sim"]["simulate"]["stop"], 0.01, "the one-line .tran did not reach the document");
    let split = run_asc("!.tran 1u\\n+ 10m");
    assert_eq!(split["sim"], joined["sim"], "the split .tran of an .asc does not give the one-line .tran's settings");
}

#[test]
fn a_tran_card_continued_on_a_plus_line_in_a_kicad_text_keeps_its_parameters() {
    let fixture = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/divider.kicad_sch");
    let run_kicad = |tran: &str| {
        let src = std::fs::read_to_string(&fixture).unwrap().replace("(text \".tran 1u 1m\"", &format!("(text \"{tran}\""));
        import("divider.kicad_sch", src.as_bytes(), &MemFiles::default(), &Options::default()).map_err(|e| format!("{e:?}")).unwrap().doc
    };
    let joined = run_kicad(".tran 1u 10m");
    assert_eq!(joined["sim"]["simulate"]["stop"], 0.01, "the one-line .tran of a KiCad text did not reach the document");
    let split = run_kicad(".tran 1u\\n+ 10m");
    assert_eq!(split["sim"], joined["sim"], "the split .tran of a KiCad text does not give the one-line .tran's settings");
}
