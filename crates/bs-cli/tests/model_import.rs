//! Model import, first slice: a maker's model file (with or without its LTspice `.asy` symbol, as loose
//! files or the maker's zip) becomes one ready `.bspart` through `bspice models import`, the part validates, and
//! `--place` writes it into a `.bsc` circuit. Hermetic: the fixtures under `tests/fixtures/model-import/` have the
//! shapes of real maker files, not the vendor text. The real Diotec file is the gated case at the end (a loud skip when
//! the folder is not in the git-ignored `local-tests.txt` / `BSPICE_P28_VENDOR`).
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

fn bin() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_bspice"))
}

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/model-import").join(name)
}

fn fixture_text(name: &str) -> String {
    std::fs::read_to_string(fixture(name)).unwrap()
}

/// A fresh folder for one case: `work` is the child's working directory, `config` its user library, `home` its temp.
fn scratch(tag: &str) -> PathBuf {
    let root = std::env::temp_dir().join(format!("bs-model-import-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    for d in ["work", "config/BetterSPICE", "home", "tmp"] {
        std::fs::create_dir_all(root.join(d)).unwrap();
    }
    root
}

fn sandboxed(root: &Path) -> Command {
    let mut c = Command::new(bin());
    c.env("BSPICE_PORT", "1")
        .env("BSPICE_HEADLESS", "1")
        .env("BSPICE_PSPICE", "off")
        .env("BSPICE_AGENT_TOKEN", root.join("home/no-token"))
        .env("APPDATA", root.join("config"))
        .env("XDG_CONFIG_HOME", root.join("config"))
        .env("HOME", root.join("home"))
        .env("USERPROFILE", root.join("home"))
        .env("LOCALAPPDATA", root.join("home"))
        .env("TMP", root.join("tmp"))
        .env("TEMP", root.join("tmp"))
        .env("TMPDIR", root.join("tmp"))
        .current_dir(root.join("work"))
        .stdin(Stdio::null());
    c
}

fn run(root: &Path, args: &[&str]) -> Output {
    sandboxed(root).args(args).output().unwrap()
}

fn shown(o: &Output) -> String {
    format!("stdout:\n{}\nstderr:\n{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr))
}

fn json_out(o: &Output) -> Value {
    let t = String::from_utf8_lossy(&o.stdout).to_string();
    serde_json::from_str(t.trim()).unwrap_or_else(|e| panic!("stdout is not one JSON object ({e}): {t}"))
}

fn import(root: &Path, extra: &[&str]) -> Output {
    let mut args: Vec<String> = vec!["models".into(), "import".into()];
    args.extend(extra.iter().map(|s| s.to_string()));
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    run(root, &refs)
}

fn import_ok(root: &Path, extra: &[&str]) -> Value {
    let o = import(root, extra);
    assert!(o.status.success(), "import failed: {}", shown(&o));
    json_out(&o)
}

fn sha_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn s(p: &Path) -> String {
    p.to_string_lossy().to_string()
}

fn write_circuit(root: &Path, name: &str) -> PathBuf {
    let p = root.join("work").join(name);
    std::fs::write(&p, fixture_text("ce.bsc")).unwrap();
    p
}

/// A bare circuit for `--place`: the sources and resistors are added after the part is placed, at the coordinates of
/// its own pins, so the proof does not depend on the maker's symbol drawing.
fn bare_circuit(root: &Path, name: &str) -> PathBuf {
    let p = root.join("work").join(name);
    std::fs::write(&p, r#"{"bsc": 1, "name": "common emitter", "parts": [], "wires": [], "labels": []}"#).unwrap();
    p
}

fn pin_xy(part: &Value, i: usize) -> (i64, i64) {
    let p = &part["pins"][i];
    (p[0].as_i64().expect("a pin x"), p[1].as_i64().expect("a pin y"))
}

/// The design's common-emitter proof around the placed part: 12 V through Rc 470 into the collector, Vbb 5 V through
/// Rb 100k into the base, the emitter to ground, at the coordinates of the part's pins (c, b, e in engine order).
/// `live` removes the vendor text, so the engine runs the card's live parameters instead of the ngspice path.
fn ce_proof(doc: &Value, id: &str, live: bool) -> Value {
    let mut d = doc.clone();
    let mut part = d["parts"].as_array().unwrap().iter().find(|p| p["id"] == id).expect("the placed part").clone();
    let (cx, cy) = pin_xy(&part, 0);
    let (bx, by) = pin_xy(&part, 1);
    let (ex, ey) = pin_xy(&part, 2);
    if live {
        let p = part["p"].as_object_mut().expect("the part's parameters");
        p.remove("model");
        p.remove("modelText");
    }
    let mut parts = vec![part];
    parts.push(json!({"id":"V1","type":"vdc","pins":[[cx, cy-7],[cx+6, cy-7]],"p":{"v":12}}));
    parts.push(json!({"id":"RC","type":"res","pins":[[cx, cy-7],[cx, cy]],"p":{"r":470}}));
    parts.push(json!({"id":"VBB","type":"vdc","pins":[[bx-6, by],[bx-6, by+6]],"p":{"v":5}}));
    parts.push(json!({"id":"RB","type":"res","pins":[[bx-6, by],[bx, by]],"p":{"r":100000}}));
    parts.push(json!({"id":"G1","type":"gnd","pins":[[cx+6, cy-7]]}));
    parts.push(json!({"id":"G2","type":"gnd","pins":[[bx-6, by+6]]}));
    parts.push(json!({"id":"G3","type":"gnd","pins":[[ex, ey]]}));
    d["parts"] = Value::Array(parts);
    d["wires"] = json!([]);
    d
}

/// A path a case needs from the git-ignored `local-tests.txt` (`<key> = <path>`): the model library
/// (`bspice_models`) or the Diotec folder (`p28_vendor`). `None` when the file or the key is not there.
fn local_tests_path(key: &str) -> Option<PathBuf> {
    let text = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../local-tests.txt")).unwrap_or_default();
    text.lines()
        .filter_map(|l| l.split_once('='))
        .find(|(k, _)| k.trim() == key)
        .map(|(_, v)| PathBuf::from(v.split(';').next().unwrap_or("").trim()))
        .filter(|p| p.is_dir())
}

fn no_machine_paths(text: &str) {
    for bad in ["C:\\", "D:\\", "notes/", "notes\\", "agents/", "agents\\", "/tmp/", "bspice-model-import-"] {
        assert!(!text.contains(bad), "the part text holds {bad:?}:\n{text}");
    }
}

/// A stored (uncompressed) zip of the given entries, built here so the test needs no zip writer.
fn zip_store(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (name, data) in entries {
        let off = out.len() as u32;
        out.extend([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        out.extend((data.len() as u32).to_le_bytes());
        out.extend((data.len() as u32).to_le_bytes());
        out.extend((name.len() as u16).to_le_bytes());
        out.extend(0u16.to_le_bytes());
        out.extend(name.as_bytes());
        out.extend(*data);
        central.extend([0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        central.extend((data.len() as u32).to_le_bytes());
        central.extend((data.len() as u32).to_le_bytes());
        central.extend((name.len() as u16).to_le_bytes());
        central.extend([0u8; 12]);
        central.extend(off.to_le_bytes());
        central.extend(name.as_bytes());
    }
    let cd_off = out.len() as u32;
    out.extend(&central);
    out.extend([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0]);
    out.extend((entries.len() as u16).to_le_bytes());
    out.extend((entries.len() as u16).to_le_bytes());
    out.extend((central.len() as u32).to_le_bytes());
    out.extend(cd_off.to_le_bytes());
    out.extend(0u16.to_le_bytes());
    out
}

#[test]
fn the_vendor_like_pile_becomes_a_part() {
    let root = scratch("part");
    let out = root.join("work/qdemo.bspart");
    let v = import_ok(
        &root,
        &[&s(&fixture("qdemo.lib")), &s(&fixture("qdemo.asy")), "--out", &s(&out), "--quiet"],
    );
    assert_eq!(v["ok"], true, "{v}");
    assert!(out.exists(), "the .bspart was not written");
    let sm = &v["summary"];
    assert_eq!(sm["mpn"], "QDEMO");
    assert_eq!(sm["manufacturer"], "Acme Semiconductors");
    assert_eq!(sm["kind"], "transistor.npn");
    assert_eq!(sm["type"], "npn");
    assert_eq!(sm["model"], "QDEMO");
    assert_eq!(sm["modelType"], "subckt");
    assert_eq!(sm["dialect"], "ltspice");
    assert_eq!(sm["pins"], json!([{"name":"C","role":"c"},{"name":"B","role":"b"},{"name":"E","role":"e"}]));
    assert_eq!(sm["live"]["class"], "exact");
    assert_eq!(sm["live"]["device"], "npn");
    assert_eq!(sm["live"]["params"]["bf"], 630.0);
    assert_eq!(sm["live"]["params"]["is"], 1e-9);
    assert_eq!(sm["live"]["params"]["vje"], 1.2);
    assert_eq!(sm["live"]["params"]["cjc"], 7e-12);
    assert_eq!(sm["live"]["params"]["cje"], 1.8e-11);
    let tf = sm["live"]["params"]["tf"].as_f64().unwrap();
    assert!((tf - 1.5915494309189535e-9).abs() < 1e-18, "{tf}");
    assert_eq!(sm["symbol"]["id"], "ltspice-qdemo");
    assert_eq!(sm["symbol"]["source"], "qdemo.asy");
    assert_eq!(sm["symbol"]["pins"], 3);
    assert_eq!(sm["provenance"]["file"], "qdemo.lib");
    assert_eq!(sm["provenance"]["encoding"], "utf-8");
    assert_eq!(sm["text"]["definitions"], json!(["QDEMO"]));

    // the file holds exactly the JSON's `part`
    let text = std::fs::read_to_string(&out).unwrap();
    let file: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(file, v["part"]);
    let part = &v["part"];
    assert_eq!(part["bspart"], "1.2");
    assert_eq!(part["kind"], "transistor.npn");
    assert_eq!(part["identity"]["mpn"], "QDEMO");
    assert_eq!(part["package"]["pins"], json!([{"number":"1","name":"C","function":"c"},{"number":"2","name":"B","function":"b"},{"number":"3","name":"E","function":"e"}]));
    assert_eq!(part["electrical"]["hfe"]["typ"], 630.0);
    assert_eq!(part["electrical"]["hfe"]["source"]["table"], "SPICE model card");
    assert_eq!(part["electrical"]["hfe"]["source"]["row"], "BF");
    assert_eq!(part["electrical"]["vceo"]["max"], 45.0);
    assert_eq!(part["electrical"]["ic_max"]["max"], 0.8);
    assert_eq!(part["electrical"]["ft"]["typ"], 1e8);
    assert_eq!(part["electrical"]["cob"]["typ"], 7e-12);
    assert_eq!(part["electrical"]["cib"]["typ"], 1.8e-11);
    assert_eq!(part["model"]["live"]["p"]["bf"], 630.0);
    assert_eq!(part["model"]["live"]["pins"], json!({"c":"1","b":"2","e":"3"}));
    assert_eq!(part["model"]["spice"]["file"], "");
    assert_eq!(part["model"]["spice"]["name"], "QDEMO");
    assert_eq!(part["model"]["spice"]["type"], "subckt");
    assert_eq!(part["model"]["spice"]["pins"], json!(["1","2","3"]));
    let embedded = part["model"]["spice"]["text"].as_str().unwrap();
    assert!(embedded.contains(".subckt QDEMO"), "{embedded}");
    assert!(embedded.contains(".model Transistor NPN"), "{embedded}");
    assert_eq!(part["model"]["spice"]["sha256"].as_str().unwrap(), sha_hex(embedded.as_bytes()));
    assert_eq!(part["symbol"]["id"], "ltspice-qdemo");
    assert_eq!(part["symbol"]["body"], json!([-2.0, -3.0, 2.0, 3.0]));
    let pins = part["symbol"]["pins"].as_array().unwrap();
    assert_eq!(pins[0]["name"], "C");
    assert_eq!(pins[0]["at"], json!([2, -3]));
    assert_eq!(pins[0]["side"], "r");
    assert_eq!(pins[1]["at"], json!([-2, 0]));
    assert_eq!(pins[2]["at"], json!([2, 3]));
    // the corner-pin warning is a warning, not a refusal
    let codes: Vec<&str> = v["diags"].as_array().unwrap().iter().filter_map(|d| d["code"].as_str()).collect();
    assert!(codes.contains(&"W_IMPORT_SYMBOL_EDGE"), "{v}");
    assert_eq!(v["written"]["part"], s(&out).replace('\\', "/"));
    assert!(v["written"]["library"].is_null());
    assert!(v["placed"].is_null());
}

#[test]
fn the_part_validates_and_has_no_machine_paths() {
    let root = scratch("valid");
    let out = root.join("work/qdemo.bspart");
    import_ok(&root, &[&s(&fixture("qdemo.lib")), &s(&fixture("qdemo.asy")), "--out", &s(&out), "--quiet"]);
    let text = std::fs::read_to_string(&out).unwrap();
    no_machine_paths(&text);
    let file: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(file["model"]["spice"]["file"], "");
    assert!(!file["model"]["spice"]["text"].as_str().unwrap().is_empty());
    assert_eq!(file["model"]["spice"]["sha256"].as_str().unwrap(), sha_hex(file["model"]["spice"]["text"].as_str().unwrap().as_bytes()));
    let o = run(&root, &["parts", "validate", &s(&out)]);
    let err = String::from_utf8_lossy(&o.stderr);
    assert!(o.status.success(), "the part did not validate: {}\n{err}", shown(&o));
    assert!(err.contains("0 error(s)"), "{err}");
    // the three on-edge pins are warnings (the LTspice drawing holds the leads)
    let warns: usize = err.split(',').nth(1).and_then(|w| w.split_whitespace().next()).and_then(|n| n.parse().ok()).unwrap_or(0);
    assert!(warns >= 3, "the on-edge pins are not warned about: {err}");
}

#[test]
fn the_part_is_self_contained() {
    let root = scratch("self");
    let out = root.join("work/qdemo.bspart");
    import_ok(&root, &[&s(&fixture("qdemo.lib")), &s(&fixture("qdemo.asy")), "--out", &s(&out), "--quiet"]);
    // a bare folder: no model file, no .asy, no source folder
    let alone = root.join("alone");
    std::fs::create_dir_all(&alone).unwrap();
    let copy = alone.join("renamed.bspart");
    std::fs::copy(&out, &copy).unwrap();
    let o = run(&root, &["parts", "validate", &s(&copy)]);
    assert!(o.status.success(), "the copied part did not validate: {}", shown(&o));
}

#[test]
fn place_writes_the_bsc_part() {
    let root = scratch("place");
    let ce = write_circuit(&root, "ce.bsc");
    let before = std::fs::read_to_string(&ce).unwrap();
    let v = import_ok(
        &root,
        &[&s(&fixture("qdemo.lib")), &s(&fixture("qdemo.asy")), "--place", &s(&ce), "--at", "20,10", "--id", "Q1", "--quiet"],
    );
    assert_eq!(v["part"]["identity"]["mpn"], "QDEMO");
    assert_eq!(v["placed"]["circuit"], s(&ce).replace('\\', "/"));
    assert_eq!(v["placed"]["id"], "Q1");
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(&ce).unwrap()).unwrap();
    let p = doc["parts"].as_array().unwrap().iter().find(|p| p["id"] == "Q1").expect("Q1 in the circuit");
    assert_eq!(p["type"], "npn");
    assert_eq!(p["p"]["model"], "QDEMO");
    assert!(p["p"]["modelText"].as_str().unwrap().contains(".subckt QDEMO"));
    assert_eq!(p["p"]["pinmap"], json!([0, 1, 2]));
    assert_eq!(p["p"]["bf"], 630.0);
    assert_eq!(p["p"]["is"], 1e-9);
    assert_eq!(p["symbol"], "ltspice-qdemo");
    assert_eq!(p["symPins"], json!(["1", "2", "3"]));
    assert_eq!(p["pins"].as_array().unwrap().len(), 3);
    assert!(doc["symbols"]["ltspice-qdemo"].is_object());
    // the circuit's own parts, wires and values are untouched
    let old: Value = serde_json::from_str(&before).unwrap();
    assert_eq!(doc["parts"][0], old["parts"][0]);
    assert_eq!(doc["wires"], old["wires"]);
    // and the placed circuit validates
    let o = run(&root, &["validate", &s(&ce)]);
    assert!(o.status.success(), "the placed circuit does not validate: {}", shown(&o));
}

#[test]
fn no_symbol_uses_the_builtin() {
    let root = scratch("nosym");
    let ce = write_circuit(&root, "ce.bsc");
    let v = import_ok(&root, &[&s(&fixture("qdemo.lib")), "--place", &s(&ce), "--at", "20,10", "--id", "Q1", "--quiet"]);
    assert!(v["part"].get("symbol").is_none(), "no symbol in the pile, none in the part: {}", v["part"]);
    assert!(v["summary"]["symbol"].is_null());
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(&ce).unwrap()).unwrap();
    let p = doc["parts"].as_array().unwrap().iter().find(|p| p["id"] == "Q1").expect("Q1");
    assert!(p.get("symbol").is_none());
    assert!(p.get("symPins").is_none());
    assert_eq!(p["pins"].as_array().unwrap().len(), 3, "the built-in NPN layout gives three pins");
    let o = run(&root, &["validate", &s(&ce)]);
    assert!(o.status.success(), "{}", shown(&o));
}

#[test]
fn nothing_is_written_without_an_option() {
    let root = scratch("nowrite");
    let work_before: Vec<PathBuf> = std::fs::read_dir(root.join("work")).unwrap().flatten().map(|e| e.path()).collect();
    let v = import_ok(&root, &[&s(&fixture("qdemo.lib")), &s(&fixture("qdemo.asy"))]);
    assert_eq!(v["written"]["part"], Value::Null);
    assert_eq!(v["written"]["library"], Value::Null);
    assert_eq!(v["placed"], Value::Null);
    let work_after: Vec<PathBuf> = std::fs::read_dir(root.join("work")).unwrap().flatten().map(|e| e.path()).collect();
    assert_eq!(work_before.len(), work_after.len(), "a file was written without --out/--save/--place");
    assert!(std::fs::read_dir(root.join("config/BetterSPICE")).unwrap().next().is_none(), "the user library was touched");
}

#[test]
fn save_writes_the_user_library() {
    let root = scratch("save");
    let v = import_ok(&root, &[&s(&fixture("qdemo.lib")), &s(&fixture("qdemo.asy")), "--save", "--quiet"]);
    let lib = v["written"]["library"].as_str().unwrap().to_string();
    assert!(lib.ends_with("BetterSPICE/parts/qdemo.bspart") || lib.ends_with("BetterSPICE\\parts\\qdemo.bspart"), "{lib}");
    assert!(PathBuf::from(&lib).exists(), "{lib}");
    // a second save refuses without --replace
    let o = import(&root, &[&s(&fixture("qdemo.lib")), &s(&fixture("qdemo.asy")), "--save", "--quiet"]);
    assert!(!o.status.success());
    let v2 = json_out(&o);
    assert_eq!(v2["ok"], false);
    assert_eq!(v2["diags"][0]["code"], "E_IMPORT_PART_EXISTS");
    // and --replace overwrites
    let o = import(&root, &[&s(&fixture("qdemo.lib")), &s(&fixture("qdemo.asy")), "--save", "--replace", "--quiet"]);
    assert!(o.status.success(), "{}", shown(&o));
}

#[test]
fn existing_out_is_refused() {
    let root = scratch("exists");
    let out = root.join("work/qdemo.bspart");
    std::fs::write(&out, "{}").unwrap();
    let o = import(&root, &[&s(&fixture("qdemo.lib")), "--out", &s(&out), "--quiet"]);
    assert!(!o.status.success());
    assert_eq!(json_out(&o)["diags"][0]["code"], "E_IMPORT_PART_EXISTS");
    let o = import(&root, &[&s(&fixture("qdemo.lib")), "--out", &s(&out), "--replace", "--quiet"]);
    assert!(o.status.success(), "{}", shown(&o));
}

#[test]
fn ambiguous_pile_needs_model() {
    let root = scratch("ambig");
    let o = import(&root, &[&s(&fixture("multi.lib")), "--quiet"]);
    assert!(!o.status.success());
    let v = json_out(&o);
    assert_eq!(v["diags"][0]["code"], "E_IMPORT_MODEL_AMBIGUOUS");
    assert!(v["diags"][0]["message"].as_str().unwrap().contains("ALPHA"), "{v}");
    let v = import_ok(&root, &[&s(&fixture("multi.lib")), "--model", "BETA", "--quiet"]);
    assert_eq!(v["summary"]["model"], "BETA");
    assert_eq!(v["part"]["model"]["live"]["p"]["bf"], 200.0);
}

#[test]
fn a_many_model_file_gets_short_refusals() {
    // a vendor library file can hold thousands of definitions (the shipped standard.bjt has 4,276). Without --model the
    // record refuses the ambiguous file; with a wrong --model the pile refuses before the record is read and lists the
    // definitions itself. Both messages must stay short, count the rest, and point the fix at the listing command.
    let root = scratch("many");
    let mut text = String::new();
    for i in 0..100 {
        text.push_str(&format!(".model M{i} NPN(Bf=100)\n"));
    }
    let p = root.join("work/many.lib");
    std::fs::write(&p, &text).unwrap();
    let o = import(&root, &[&s(&p), "--quiet"]);
    assert!(!o.status.success(), "a 100-model file imported without --model: {}", shown(&o));
    let v = json_out(&o);
    assert_eq!(v["diags"][0]["code"], "E_IMPORT_MODEL_AMBIGUOUS");
    let message = v["diags"][0]["message"].as_str().unwrap();
    assert!(message.len() < 400, "{} bytes: {message}", message.len());
    assert!(message.contains("holds 100 models"), "{message}");
    assert!(message.contains("and 88 more"), "{message}");
    assert!(!message.contains("M99"), "the tail is not named: {message}");
    assert!(v["diags"][0]["fix"].as_str().unwrap().contains("bspice models parse <file>"), "{v}");
    let o = import(&root, &[&s(&p), "--model", "NOPE", "--quiet"]);
    assert!(!o.status.success(), "a wrong --model imported: {}", shown(&o));
    let v = json_out(&o);
    assert_eq!(v["diags"][0]["code"], "E_IMPORT_MODEL_NOT_FOUND");
    let message = v["diags"][0]["message"].as_str().unwrap();
    assert!(message.len() < 400, "{} bytes: {message}", message.len());
    assert!(message.contains("and 88 more"), "{message}");
    assert!(message.contains("NOPE"), "{message}");
    assert!(v["diags"][0]["fix"].as_str().unwrap().contains("bspice models parse <file>"), "{v}");
}

#[test]
fn a_vendor_zip_imports_as_one_part() {
    let root = scratch("zip");
    let zip = zip_store(&[
        ("qdemo.lib", fixture_text("qdemo.lib").as_bytes()),
        ("qdemo.asy", fixture_text("qdemo.asy").as_bytes()),
    ]);
    let p = root.join("work/qdemo.zip");
    std::fs::write(&p, &zip).unwrap();
    let v = import_ok(&root, &[&s(&p), "--quiet"]);
    assert_eq!(v["summary"]["model"], "QDEMO");
    assert_eq!(v["summary"]["symbol"]["source"], "qdemo.asy");
    let out = root.join("work/zip.bspart");
    import_ok(&root, &[&s(&p), "--out", &s(&out), "--quiet"]);
    let file: Value = serde_json::from_str(&std::fs::read_to_string(&out).unwrap()).unwrap();
    assert_eq!(file["symbol"]["id"], "ltspice-qdemo");
}

#[test]
fn plain_cards_classify_by_their_model() {
    let cases: [(&str, &str, &str); 6] = [
        ("plain_npn.lib", "transistor.npn", "npn"),
        ("plain_nmos.lib", "transistor.nmos", "nmos"),
        ("plain_vdmos.lib", "transistor.nmos", "nmos"),
        ("plain_diode.lib", "diode.rectifier", "diode"),
        ("plain_zener.lib", "diode.zener", "diode"),
        ("plain_njf.lib", "transistor.jfet", "njf"),
    ];
    for (file, kind, device) in cases {
        let root = scratch(&format!("card-{file}"));
        let v = import_ok(&root, &[&s(&fixture(file)), "--quiet"]);
        assert_eq!(v["summary"]["kind"], kind, "{file}: {v}");
        assert_eq!(v["summary"]["type"], device, "{file}");
        assert!(v["summary"]["symbol"].is_null(), "{file}: no symbol file in the pile");
        assert_eq!(v["part"]["model"]["spice"]["file"], "", "{file}");
        assert!(v["part"]["model"]["spice"]["text"].as_str().unwrap().contains(".model"), "{file}");
        // a three-node card never takes a four-pin part variant (`4pin` needs a bulk pin the model does not have)
        if v["summary"]["type"] == "nmos" || v["summary"]["type"] == "pmos" {
            assert!(v["part"]["model"]["live"].get("variant").is_none(), "{file}: {}", v["part"]["model"]["live"]);
            let ce = write_circuit(&root, "card.bsc");
            let placed = import_ok(&root, &[&s(&fixture(file)), "--place", &s(&ce), "--at", "20,10", "--quiet"]);
            assert_eq!(placed["placed"]["id"].as_str().unwrap_or("").chars().next(), Some('M'), "{file}");
            let o = run(&root, &["validate", &s(&ce)]);
            assert!(o.status.success(), "{file}: {}", shown(&o));
        }
    }
    // the 1N4148 card: BV=100 IBV=100u stays a diode (the zener rule needs BV < 60 or NBV/IBVL/IZT/TBV1)
    let root = scratch("diode4148");
    let v = import_ok(&root, &[&s(&fixture("plain_diode.lib")), "--quiet"]);
    assert_eq!(v["summary"]["kind"], "diode.rectifier");
    // the p-channel JFET is a PJF (its polarity comes from the card, not the name)
    let root = scratch("pjf");
    let v = import_ok(&root, &[&s(&fixture("plain_pjf.lib")), "--quiet"]);
    assert_eq!(v["summary"]["type"], "pjf");
    assert_eq!(v["part"]["identity"]["polarity"], "p");
}

#[test]
fn an_ecb_subckt_maps_the_pins() {
    let root = scratch("ecb");
    let v = import_ok(&root, &[&s(&fixture("subckt_ecb.lib")), "--quiet"]);
    assert_eq!(v["summary"]["pins"], json!([{"name":"E","role":"e"},{"name":"C","role":"c"},{"name":"B","role":"b"}]));
    assert_eq!(v["part"]["model"]["live"]["pins"], json!({"c":"2","b":"3","e":"1"}));
}

#[test]
fn a_complex_subckt_is_a_generic_box() {
    let root = scratch("generic");
    let v = import_ok(&root, &[&s(&fixture("complex.subckt.lib")), "--quiet"]);
    assert_eq!(v["summary"]["kind"], "generic.subckt");
    assert_eq!(v["summary"]["type"], "subckt");
    assert!(v["summary"]["live"].is_null());
    let codes: Vec<&str> = v["diags"].as_array().unwrap().iter().filter_map(|d| d["code"].as_str()).collect();
    assert!(codes.contains(&"W_IMPORT_MODEL_OTHER"), "{v}");
    assert_eq!(v["part"]["package"]["pins"].as_array().unwrap().len(), 5);
    assert_eq!(v["part"]["model"]["spice"]["pins"], json!(["1","2","3","4","5"]));
    // and it places as a box with the file's pin names
    let ce = write_circuit(&root, "box.bsc");
    let v = import_ok(&root, &[&s(&fixture("complex.subckt.lib")), "--place", &s(&ce), "--at", "20,10", "--quiet"]);
    let id = v["placed"]["id"].as_str().unwrap().to_string();
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(&ce).unwrap()).unwrap();
    let p = doc["parts"].as_array().unwrap().iter().find(|p| p["id"] == id).expect("the box");
    assert_eq!(p["type"], "subckt");
    assert!(p["p"]["pinout"].as_str().unwrap().contains("INP"), "{p}");
}

#[test]
fn bad_models_are_refused_by_code() {
    let cases: [(&str, &str); 3] = [
        ("bad_expr.lib", "E_IMPORT_MODEL_EXPR"),
        ("encrypted.lib", "E_IMPORT_MODEL_ENCRYPTED"),
        ("ako_missing.lib", "E_IMPORT_MODEL_AKO"),
    ];
    for (file, code) in cases {
        let root = scratch(&format!("bad-{file}"));
        let o = import(&root, &[&s(&fixture(file)), "--quiet"]);
        assert!(!o.status.success(), "{file} was imported");
        let v = json_out(&o);
        assert_eq!(v["ok"], false, "{file}");
        assert_eq!(v["diags"][0]["code"], code, "{file}: {v}");
    }
    // an AKO base fills the rest of the card
    let root = scratch("ako");
    let v = import_ok(&root, &[&s(&fixture("ako.lib")), "--model", "DER", "--quiet"]);
    assert_eq!(v["part"]["model"]["live"]["p"]["is"], 1e-9);
    assert_eq!(v["part"]["model"]["live"]["p"]["bf"], 200.0);
}

#[test]
fn a_symbol_that_does_not_fit_falls_back() {
    let root = scratch("unfit");
    // a four-pin symbol for a three-pin model
    let four = format!(
        "{}PIN 16 48 LEFT 8\nPINATTR PinName S\nPINATTR SpiceOrder 4\n",
        fixture_text("qdemo.asy")
    );
    let p = root.join("work/four.asy");
    std::fs::write(&p, four).unwrap();
    let v = import_ok(&root, &[&s(&fixture("qdemo.lib")), &s(&p), "--quiet"]);
    assert!(v["part"].get("symbol").is_none(), "the 4-pin symbol must not be used: {}", v["part"]);
    let codes: Vec<&str> = v["diags"].as_array().unwrap().iter().filter_map(|d| d["code"].as_str()).collect();
    assert!(codes.contains(&"W_IMPORT_SYMBOL_UNFIT"), "{v}");
    // a pin off the 16-unit grid is refused too
    let off = fixture_text("qdemo.asy").replace("PIN -32 0 RIGHT 8", "PIN -24 0 RIGHT 8");
    let p2 = root.join("work/offgrid.asy");
    std::fs::write(&p2, off).unwrap();
    let v = import_ok(&root, &[&s(&fixture("qdemo.lib")), &s(&p2), "--quiet"]);
    assert!(v["part"].get("symbol").is_none(), "{}", v["part"]);
}

#[test]
fn a_model_file_is_refused_by_bspice_import_with_the_hint() {
    let root = scratch("door");
    let o = run(&root, &["import", &s(&fixture("qdemo.lib"))]);
    assert!(!o.status.success(), "a model file was imported as a schematic: {}", shown(&o));
    let out = String::from_utf8_lossy(&o.stdout);
    assert!(out.contains("bspice models import"), "{out}");
    assert!(!root.join("work/qdemo.bsc").exists(), "a .bsc was written");
}

#[test]
fn an_asy_alone_is_refused_by_bspice_import() {
    let root = scratch("fileasy");
    let o = run(&root, &["import", &s(&fixture("qdemo.asy"))]);
    assert!(!o.status.success(), "the symbol imported as an empty schematic: {}", shown(&o));
    let out = String::from_utf8_lossy(&o.stdout);
    assert!(out.contains("symbol"), "{out}");
    assert!(out.contains("bspice models import"), "{out}");
    assert!(!root.join("work/qdemo.bsc").exists(), "a .bsc was written");
}

#[test]
fn a_model_zip_is_hinted_by_bspice_import() {
    let root = scratch("zipdoor");
    let zip = zip_store(&[
        ("qdemo.lib", fixture_text("qdemo.lib").as_bytes()),
        ("qdemo.asy", fixture_text("qdemo.asy").as_bytes()),
    ]);
    let p = root.join("work/model.zip");
    std::fs::write(&p, &zip).unwrap();
    let o = run(&root, &["import", &s(&p)]);
    assert!(!o.status.success(), "{}", shown(&o));
    let out = String::from_utf8_lossy(&o.stdout);
    assert!(out.contains("bspice models import"), "{out}");
    assert!(!root.join("work/model.bsc").exists(), "a .bsc was written");
}

#[test]
fn an_empty_file_is_refused() {
    let root = scratch("empty");
    let o = import(&root, &[&s(&fixture("empty.lib")), "--quiet"]);
    assert!(!o.status.success());
    assert_eq!(json_out(&o)["diags"][0]["code"], "E_IMPORT_MODEL_EMPTY");
}

#[test]
fn a_pile_of_symbols_and_pictures_says_what_it_has() {
    let root = scratch("onlyother");
    let o = import(&root, &[&s(&fixture("picture.svg")), &s(&fixture("board.kicad_sch")), "--quiet"]);
    assert!(!o.status.success());
    let v = json_out(&o);
    assert!(v["diags"][0]["code"].as_str().unwrap().starts_with("E_IMPORT_MODEL_"), "{v}");
    // a lone symbol is refused with the way to import it
    let o = import(&root, &[&s(&fixture("qdemo.asy")), "--quiet"]);
    assert!(!o.status.success());
    assert_eq!(json_out(&o)["diags"][0]["code"], "E_IMPORT_MODEL_SYMBOL");
}

// ---------------------------------------------------------------- the real vendor proof (gated)

/// The folder a real model proof reads, from the git-ignored `local-tests.txt` (`p28_vendor = <folder>`) or the
/// `BSPICE_P28_VENDOR` environment variable. `None` on a machine that does not have it.
fn vendor_dir() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("BSPICE_P28_VENDOR") {
        let p = PathBuf::from(d);
        if p.is_dir() {
            return Some(p);
        }
    }
    local_tests_path("p28_vendor")
}

/// The loud skip: a line on stderr, or a panic when BS_REQUIRE_ALL=1 (the release tiers set it).
fn loud_skip(reason: &str) {
    if std::env::var("BS_REQUIRE_ALL").is_ok_and(|v| {
        let v = v.trim();
        !(v.is_empty() || v == "0" || v.eq_ignore_ascii_case("false"))
    }) {
        panic!("BS_REQUIRE_ALL=1: test cannot run and a skip counts as a failure: {reason}");
    }
    eprintln!("SKIPPED (set BS_REQUIRE_ALL=1 to make this a failure): {reason}");
}

/// The Diotec BC337-40 zip, the acceptance case: the numbers of docs/MODELS.md Appendix A. The vendor files are not
/// committed (they are the maker's art); without the folder this is a loud skip.
#[test]
fn p28_vendor_diotec_zip_imports() {
    let Some(dir) = vendor_dir() else {
        loud_skip("p28_vendor is not in local-tests.txt or BSPICE_P28_VENDOR (the Diotec bc337-40.zip and its files)");
        return;
    };
    let zip = dir.join("bc337-40.zip");
    if !zip.is_file() {
        loud_skip(&format!("p28_vendor has no bc337-40.zip: {}", zip.display()));
        return;
    }
    let root = scratch("diotec");
    let out = root.join("work/bc337-40.bspart");
    let v = import_ok(&root, &[&s(&zip), "--out", &s(&out), "--quiet"]);
    let sm = &v["summary"];
    assert_eq!(sm["kind"], "transistor.npn");
    assert_eq!(sm["model"], "BC337-40");
    assert_eq!(sm["pins"], json!([{"name":"C","role":"c"},{"name":"B","role":"b"},{"name":"E","role":"e"}]));
    assert_eq!(sm["live"]["params"]["bf"], 630.0);
    assert_eq!(sm["live"]["params"]["is"], 1e-9);
    let tf = sm["live"]["params"]["tf"].as_f64().unwrap();
    assert!((tf - 1.5915494309189535e-9).abs() < 1e-18, "{tf}");
    assert_eq!(sm["live"]["class"], "exact");
    assert!(sm["live"]["note"].as_str().unwrap().contains("BVCBO"), "{}", sm["live"]["note"]);
    assert_eq!(sm["symbol"]["id"], "ltspice-bc337-40");
    assert_eq!(sm["symbol"]["pins"], 3);
    assert_eq!(sm["manufacturer"], "Diotec Semiconductor AG");
    let o = run(&root, &["parts", "validate", &s(&out)]);
    assert!(o.status.success(), "{}", shown(&o));
    // the common-emitter proof: the part placed in the design's circuit, run once in ngspice on the embedded vendor
    // text (Simulate) and once in the live engine on the card's parameters (BF 630). Only the placement is free; the
    // two runs need the ngspice shared library, never skipped silently when it is here.
    let ce = bare_circuit(&root, "ce.bsc");
    let v = import_ok(&root, &[&s(&zip), "--place", &s(&ce), "--at", "20,10", "--quiet"]);
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(&ce).unwrap()).unwrap();
    let id = v["placed"]["id"].as_str().unwrap().to_string();
    let p = doc["parts"].as_array().unwrap().iter().find(|p| p["id"] == id).expect("the placed part");
    assert_eq!(p["p"]["bf"], 630.0);
    assert_eq!(p["p"]["pinmap"], json!([0, 1, 2]));
    assert!(p["p"]["modelText"].as_str().unwrap().contains(".subckt BC337-40"));
    if !bs_ngspice::testing::ngspice_present("the Diotec common-emitter comparison (set BSPICE_NGSPICE)") {
        return;
    }
    let proof = ce_proof(&doc, &id, false);
    let proof_path = root.join("work/ce_proof.bsc");
    std::fs::write(&proof_path, serde_json::to_string_pretty(&proof).unwrap()).unwrap();
    let o = run(&root, &["op", &s(&proof_path)]);
    assert!(o.status.success(), "the accurate op failed: {}", shown(&o));
    let acc = json_out(&o);
    assert_eq!(acc["engine"], "ngspice", "the accurate run must be ngspice, got {}: {}", acc["engine"], shown(&o));
    assert!(acc["netlist"].as_str().unwrap().contains(".subckt BC337-40"), "the converted vendor text must be the deck: {}", shown(&o));
    let ic_ngspice = acc["currents"]["I(RC)"].as_f64().expect("I(RC) of the accurate run");
    let live = ce_proof(&doc, &id, true);
    let live_path = root.join("work/ce_live.bsc");
    std::fs::write(&live_path, serde_json::to_string_pretty(&live).unwrap()).unwrap();
    let o = run(&root, &["op", &s(&live_path)]);
    assert!(o.status.success(), "the live-view op failed: {}", shown(&o));
    let lv = json_out(&o);
    let ids = lv["part_ids"].as_array().expect("part_ids of the engine op");
    let rc = ids.iter().position(|x| x == "RC").expect("the RC part in the engine op");
    let ic_engine = lv["pin_i"][rc][0].as_f64().expect("RC's pin current").abs();
    // the vendor BF 630 must give the saturated ~25 mA, never the repro's 4.3 mA (BF 100), and both engines agree
    assert!(ic_ngspice > 0.020, "Simulate Ic = {ic_ngspice} A: BF 630 must give more than 20 mA");
    assert!(ic_engine > 0.020, "live-view Ic = {ic_engine} A: BF 630 must give more than 20 mA");
    let off = (ic_engine - ic_ngspice).abs() / ic_ngspice;
    assert!(off < 0.01, "live-view Ic {ic_engine} A vs Simulate Ic {ic_ngspice} A differ by {:.4} %, over 1 %", off * 100.0);
    println!("Diotec common emitter: live-view Ic = {ic_engine:.9} A, ngspice Ic = {ic_ngspice:.9} A ({:.3} ppm apart)", off * 1e6);
}

/// Four more vendor models, resolved from the shipped catalog by MPN. A case is skipped only when its
/// model file is not on this machine (the checkout has no model library; an installed one is named by the git-ignored
/// `local-tests.txt` key `bspice_models`, whose `catalog/` is used so the catalog's own roots find the files). A file
/// that exists must import: a failure there is a test failure, never a skip.
#[test]
fn p28_vendor_catalog_models_import() {
    let installed_cat = local_tests_path("bspice_models").and_then(|root| {
        for c in [root.join("catalog"), root.clone()] {
            if c.join("categories.json").is_file() {
                return Some(c);
            }
        }
        None
    });
    let Some(cat_dir) = installed_cat.or_else(bs_models::catalog::Catalog::find_default) else {
        loud_skip("no model catalog: neither the installed `bspice_models` library nor ui/public/catalog is here");
        return;
    };
    let Ok(cat) = bs_models::catalog::Catalog::open(&cat_dir) else {
        loud_skip(&format!("the model catalog cannot be opened: {}", cat_dir.display()));
        return;
    };
    // the expected `.bspart` kind of each: the catalog's kind mapped through the classifier. 2N7002NXAK's file is a
    // behavioural subcircuit (one M plus E/G/V/TABLE elements), so it is the generic box, not a live nmos.
    let cases: [(&str, &str, &str); 4] = [
        ("2N3773", "npn", "transistor.npn"),
        ("2N7002NXAK", "nmos", "generic.subckt"),
        ("1N4148", "diode", "diode.rectifier"),
        ("BZV55-C5V1", "zener", "diode.zener"),
    ];
    let mut ran = 0;
    for (mpn, kind, part_kind) in cases {
        let Ok(rows) = cat.entries(kind) else {
            loud_skip(&format!("the catalog has no {kind} shard"));
            continue;
        };
        // the entry wanted: a `.model` card for the discrete cases, the subcircuit for the MOSFET. A 4-pin
        // bridge subcircuit under the 1N4148 name is the generic-box case, not the diode case.
        let wanted = rows.iter().find(|e| e.mpn.eq_ignore_ascii_case(mpn) && if kind == "nmos" { e.ty == "subckt" } else { e.ty.starts_with("model:") });
        let Some(entry) = wanted else {
            loud_skip(&format!("the catalog has no {mpn} of the expected shape ({kind})"));
            continue;
        };
        let named = cat.path_of(entry);
        let Some(file) = named.clone().filter(|p| p.is_file()) else {
            // only a missing model file may skip: the model library is not installed on this machine
            loud_skip(&format!("{mpn}: the model file is not on this machine ({})", named.map(|p| p.display().to_string()).unwrap_or_else(|| entry.file.clone())));
            continue;
        };
        let root = scratch(&format!("cat-{mpn}"));
        // a file that exists must import: a failure is an importer bug, so `import_ok` panics instead of skipping.
        // `--model` names the catalog entry's own definition: the 2N3773 file alone holds 4,276 models, so without it
        // the refusal is E_IMPORT_MODEL_AMBIGUOUS (a real failure, not a skip).
        let v = import_ok(&root, &[&s(&file), "--model", &entry.mpn, "--quiet"]);
        assert_eq!(v["summary"]["kind"], part_kind, "{mpn}: {}", v["summary"]);
        assert_eq!(v["summary"]["model"], entry.mpn, "{mpn}: {}", v["summary"]);
        eprintln!("catalog case {mpn}: imported as {part_kind}, model {} from {}", entry.mpn, file.display());
        ran += 1;
    }
    if ran == 0 {
        loud_skip("none of the four catalog vendor cases has its model file on this machine (the model library is not installed)");
    }
}
