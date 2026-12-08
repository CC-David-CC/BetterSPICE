//! `bspice models smoke`: does a catalog model simulate the way the user gets it? Each sampled entry is placed like the
//! library places it (device type + pin map from model-params, else the subcircuit's own pins as an IC box), wired
//! into a small working circuit for its kind (diode forward bias, transistor switch, op-amp buffer, LDO with a load,
//! shunt reference, ...), and run through the accurate path (`simulate_accurate`, `.op`, the real vendor model in
//! ngspice). Each run is its own process (`models smoke-one`), so a hanging or crashing model cannot stop the sweep.

use crate::catalog::{Catalog, Entry};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// How the library places an entry: device type, variant and pin map (None for an IC box with identity pins).
pub fn placement(e: &Entry, fit: Option<&Value>) -> (String, Option<String>, Option<Vec<usize>>) {
    let fit_type = fit.and_then(|f| f.get("type")).and_then(|t| t.as_str()).filter(|t| !t.is_empty());
    let mut variant = fit.and_then(|f| f.get("variant")).and_then(|t| t.as_str()).map(|s| s.to_string());
    let pinmap: Option<Vec<usize>> = fit.and_then(|f| f.get("pinmap")).and_then(|p| p.as_array()).map(|a| a.iter().filter_map(|x| x.as_u64().map(|u| u as usize)).collect());
    let class = fit.and_then(|f| f.get("class")).and_then(|c| c.as_str()).unwrap_or("");
    if !e.is_subckt() {
        let t = match e.model_type() {
            "D" => if e.kind == "led" { "led" } else { "diode" },
            "NPN" => "npn",
            "PNP" | "LPNP" => "pnp",
            "NMOS" => "nmos",
            "PMOS" => "pmos",
            "VDMOS" => if e.kind == "pmos" { "pmos" } else { "nmos" },
            "NJF" | "NMF" => "njf",
            "PJF" | "PMF" => "pjf",
            _ => "subckt",
        };
        return (fit_type.filter(|_| class != "accurate-only").unwrap_or(t).to_string(), variant, None);
    }
    match (fit_type, pinmap) {
        (Some(t), Some(pm)) if class != "accurate-only" => {
            // UI rule (fits.ts): a 2-pin shunt reference is drawn as the 2-pin series symbol
            if t == "vref" && variant.as_deref() == Some("shunt") && pm.len() == 2 {
                variant = None;
            }
            // UI rule (placementOf): a reference / regulator whose fit drops a pin is placed as its own IC box
            if (t == "vref" || t == "reg") && pm.len() < e.pins.len() {
                return ("subckt".into(), None, None);
            }
            (t.to_string(), variant, Some(pm))
        }
        _ => ("subckt".into(), None, None),
    }
}

/// Device pin count for the bench (pins.ts order).
fn device_pins(t: &str, variant: Option<&str>) -> usize {
    match (t, variant) {
        ("diode" | "led", _) => 2,
        ("npn" | "pnp" | "njf" | "pjf", _) => 3,
        ("nmos" | "pmos", Some("4pin")) => 4,
        ("nmos" | "pmos", _) => 3,
        ("opamp", Some("3pin")) => 3,
        ("opamp", Some("8pin")) => 7,
        ("opamp", Some("sd")) => 6,
        ("opamp" | "comparator", _) => 5,
        ("vref", Some("shunt")) => 3,
        ("vref", _) => 2,
        ("reg", _) => 3,
        ("timer555", _) => 8,
        _ => 0,
    }
}

/// A `.bsc` with one vendor part (id DUT) in a working circuit for its type. Nets sit on the x axis (net k at x = 4k,
/// net 0 = ground); `checks` are (net label, min V, max V) the operating point must satisfy.
pub fn bench(e: &Entry, t: &str, variant: Option<&str>, pinmap: Option<&[usize]>, vs: f64) -> (String, Vec<(String, f64, f64)>) {
    let mut parts: Vec<Value> = vec![];
    let mut labels: Vec<Value> = vec![];
    let pt = |n: usize| json!([n as i32 * 4, 0]);
    let mut nets_used = 1usize;
    let mut new_net = |name: &str, labels: &mut Vec<Value>| {
        let k = nets_used;
        nets_used += 1;
        labels.push(json!({ "name": name, "at": [k as i32 * 4, 0] }));
        k
    };
    let vsrc = |parts: &mut Vec<Value>, id: &str, plus: usize, v: f64| parts.push(json!({ "id": id, "type": "vdc", "pins": [pt(plus), pt(0)], "p": { "v": v } }));
    let res = |parts: &mut Vec<Value>, id: &str, a: usize, b: usize, r: f64| parts.push(json!({ "id": id, "type": "res", "pins": [pt(a), pt(b)], "p": { "r": r } }));
    let mut p = Map::new();
    p.insert("model".into(), json!(e.mpn));
    p.insert("lib".into(), json!(e.file));
    p.insert("libSource".into(), json!(e.source));
    p.insert("modelId".into(), json!(e.id));
    p.insert("modelLine".into(), json!(e.line));
    if let Some(pm) = pinmap {
        p.insert("pinmap".into(), json!(pm));
    }
    let mut checks = vec![];
    let dut_pins: Vec<usize> = match t {
        "diode" | "led" => {
            let (s, a) = (new_net("VS", &mut labels), new_net("A", &mut labels));
            vsrc(&mut parts, "V1", s, 5.0);
            res(&mut parts, "R1", s, a, 1000.0);
            checks.push(("A".into(), 0.05, 4.95));
            vec![a, 0]
        }
        "npn" | "pnp" => {
            let (s, c, b) = (new_net("VS", &mut labels), new_net("C", &mut labels), new_net("B", &mut labels));
            if t == "npn" {
                vsrc(&mut parts, "V1", s, 5.0);
                res(&mut parts, "RC", s, c, 1000.0);
                res(&mut parts, "RB", s, b, 100e3);
                checks.push(("C".into(), -0.1, 4.999));
                vec![c, b, 0]
            } else {
                vsrc(&mut parts, "V1", s, 5.0);
                res(&mut parts, "RC", c, 0, 1000.0);
                res(&mut parts, "RB", b, 0, 100e3);
                checks.push(("C".into(), 0.001, 5.1));
                vec![c, b, s]
            }
        }
        "nmos" | "pmos" | "njf" | "pjf" => {
            let (s, d, g) = (new_net("VS", &mut labels), new_net("D", &mut labels), new_net("G", &mut labels));
            let n_ch = t == "nmos" || t == "njf";
            vsrc(&mut parts, "V1", s, 10.0);
            let vg = match t {
                "nmos" => 10.0,
                "pmos" => 0.0,
                _ => 0.0, // JFETs conduct at Vgs = 0
            };
            vsrc(&mut parts, "VG", g, if t == "pjf" { 10.0 } else { vg });
            let mut pins = if n_ch {
                res(&mut parts, "RD", s, d, 1000.0);
                checks.push(("D".into(), -0.1, 9.99));
                vec![d, g, 0]
            } else {
                res(&mut parts, "RD", d, 0, 1000.0);
                checks.push(("D".into(), 0.01, 10.1));
                vec![d, g, s]
            };
            if device_pins(t, variant) == 4 {
                pins.push(pins[2]);
            }
            pins
        }
        "opamp" | "comparator" => {
            let (vp, vn, inp, out) = (new_net("VP", &mut labels), new_net("VN", &mut labels), new_net("INP", &mut labels), new_net("OUT", &mut labels));
            vsrc(&mut parts, "VP1", vp, if t == "opamp" { vs } else { 5.0 });
            vsrc(&mut parts, "VN1", vn, if t == "opamp" { -vs } else { 0.0 });
            if t == "opamp" {
                vsrc(&mut parts, "VI", inp, 1.0);
                res(&mut parts, "RL", out, 0, 10e3);
                checks.push(("OUT".into(), 0.9, 1.1));
                // in+ in- out v+ v-: unity buffer (in- = out)
                vec![inp, out, out, vp, vn]
            } else {
                let inn = new_net("INN", &mut labels);
                vsrc(&mut parts, "VI", inp, 3.0);
                vsrc(&mut parts, "VR", inn, 2.0);
                res(&mut parts, "RP", vp, out, 10e3);
                checks.push(("OUT".into(), 2.5, 5.2));
                vec![inp, inn, out, vp, vn]
            }
        }
        "reg" => {
            let (vin, out) = (new_net("VIN", &mut labels), new_net("OUT", &mut labels));
            vsrc(&mut parts, "V1", vin, 12.0);
            res(&mut parts, "RL", out, 0, 1000.0);
            checks.push(("OUT".into(), 0.5, 12.0));
            vec![vin, out, 0]
        }
        "vref" if variant == Some("shunt") => {
            let (s, k) = (new_net("VS", &mut labels), new_net("K", &mut labels));
            vsrc(&mut parts, "V1", s, 12.0);
            res(&mut parts, "R1", s, k, 2200.0);
            checks.push(("K".into(), 0.5, 11.9));
            vec![k, 0, k]
        }
        "vref" => {
            // 2-pin series symbol on a shunt part: cathode (out) through 2.2 kΩ from 12 V
            let (s, k) = (new_net("VS", &mut labels), new_net("K", &mut labels));
            vsrc(&mut parts, "V1", s, 12.0);
            res(&mut parts, "R1", s, k, 2200.0);
            checks.push(("K".into(), 0.5, 11.9));
            vec![k, 0]
        }
        "subckt" if csa_roles(&e.pins).is_some() => {
            // a current-sense amplifier (IN+ IN- VS GND OUT [REF..]): the way its datasheet uses it, 12 V bus through a
            // 10 mΩ shunt into a 12 Ω load (1 A, 10 mV across the shunt), 5 V supply, REF pins to ground. Unpowered in the
            // IC box below (every pin through 1 MΩ) or as an op-amp follower, ngspice found no operating point for
            // INA293A1 in 120 s (edge-m01, F2); here it settles at once (OUT 0.200 V = 20 V/V x 10 mV)
            let roles = csa_roles(&e.pins).unwrap_or_default();
            let (bus, load, vcc, out) = (new_net("BUS", &mut labels), new_net("LOAD", &mut labels), new_net("VCC", &mut labels), new_net("OUT", &mut labels));
            vsrc(&mut parts, "V1", bus, 12.0);
            res(&mut parts, "RSH", bus, load, 0.01);
            res(&mut parts, "RL", load, 0, 12.0);
            vsrc(&mut parts, "V2", vcc, 5.0);
            res(&mut parts, "RO", out, 0, 100e3);
            // the output follows the sense voltage (gains of 10 to 1000 V/V: 0.1 to 5 V, at the rail when clipped)
            checks.push(("OUT".into(), 0.01, 5.1));
            roles.iter().map(|r| match *r { Csa::InP => bus, Csa::InN => load, Csa::Vs => vcc, Csa::Out => out, Csa::Gnd | Csa::Ref => 0 }).collect()
        }
        _ => {
            // IC box / timer: every pin to ground through 1 MΩ, the first pin also fed from 5 V through 10 kΩ
            let n = if t == "subckt" { e.pins.len() } else { device_pins(t, variant) };
            let s = new_net("VS", &mut labels);
            vsrc(&mut parts, "V1", s, 5.0);
            (0..n)
                .map(|k| {
                    let net = new_net(&format!("P{k}"), &mut labels);
                    res(&mut parts, &format!("RP{k}"), net, 0, 1e6);
                    if k == 0 {
                        res(&mut parts, "RS", s, net, 10e3);
                    }
                    net
                })
                .collect()
        }
    };
    let mut dut_pins = dut_pins;
    while t != "subckt" && dut_pins.len() < device_pins(t, variant) {
        // extra pins of a variant (offset null, shutdown): 1 MΩ to ground, like the validation benches
        let k = dut_pins.len();
        let net = new_net(&format!("X{k}"), &mut labels);
        res(&mut parts, &format!("RX{k}"), net, 0, 1e6);
        dut_pins.push(net);
    }
    if t == "subckt" {
        let pinout: Vec<String> = (0..dut_pins.len()).map(|k| format!("p{k}:{}", if k % 2 == 0 { "l" } else { "r" })).collect();
        p.insert("pinout".into(), json!(pinout.join(" ")));
    }
    let mut dut = json!({ "id": "DUT", "type": t, "pins": dut_pins.iter().map(|&n| pt(n)).collect::<Vec<_>>(), "p": p });
    if let Some(v) = variant {
        dut["variant"] = json!(v);
    }
    parts.push(dut);
    parts.push(json!({ "id": "GND", "type": "gnd", "pins": [pt(0)] }));
    let doc = json!({ "bsc": 1, "name": format!("smoke {}", e.mpn), "parts": parts, "wires": [], "labels": labels });
    (doc.to_string(), checks)
}

/// The stored verdict's reason of a switching regulator or controller (ic.rs, the regulator bench), and why the smoke
/// bench does not run one placed as an IC box.
const SWITCHER_REASON: &str = "Switching regulator or controller";
pub const SWITCHER_SKIP: &str = "skipped: a switching regulator or controller's transient model has no DC operating point in the unpowered IC box (every pin through 1 MOhm, ngspice's gmin and source stepping fail as well); the regulator bench ran it powered";

/// A sampled entry the smoke bench does not run, with the reason: a switching regulator or controller (its stored
/// verdict says so) placed as an IC box. LM2854X_TRANS (edge-m01, F2): ngspice itself, on the exported deck of that box,
/// found no operating point in 120 s (dynamic and true gmin stepping, source stepping and the transient op all failed),
/// while the regulator bench ran it in 375 ms.
/// Only the switching (transient) models: TI names them `..._TRANS` (the `_AVG` average models of the same parts run in
/// the box, 8 of them in the week 202648 sample, and keep running).
pub fn skip_reason(mpn: &str, placed: &str, status: Option<&Value>) -> Option<&'static str> {
    let why = status.and_then(|v| v.get("reason")).and_then(|r| r.as_str()).unwrap_or("");
    let transient = mpn.to_ascii_uppercase().contains("TRANS");
    (placed == "subckt" && transient && why.starts_with(SWITCHER_REASON)).then_some(SWITCHER_SKIP)
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Csa {
    InP,
    InN,
    Vs,
    Gnd,
    Out,
    Ref,
}

/// The pin roles of a current-sense amplifier's subcircuit (IN+ IN- VS GND OUT and only REF pins besides: TI INA19x /
/// 21x / 24x / 28x / 29x), or None for any other pin list. Filed under `other` (tools/model-index CURRENT_SENSE_NAME).
fn csa_roles(pins: &[String]) -> Option<Vec<Csa>> {
    let role = |p: &str| -> Option<Csa> {
        let p = p.trim().to_ascii_lowercase();
        Some(match p.as_str() {
            "in+" | "inp" | "vin+" | "+in" | "vinp" => Csa::InP,
            "in-" | "inn" | "inm" | "vin-" | "-in" | "vinn" => Csa::InN,
            "vs" | "v+" | "vcc" | "vdd" | "vs+" => Csa::Vs,
            "gnd" | "agnd" => Csa::Gnd,
            "out" | "vout" | "vo" => Csa::Out,
            _ if p.starts_with("ref") => Csa::Ref,
            _ => return None,
        })
    };
    let roles: Vec<Csa> = pins.iter().map(|p| role(p)).collect::<Option<_>>()?;
    let one = |r: Csa| roles.iter().filter(|x| **x == r).count() == 1;
    (one(Csa::InP) && one(Csa::InN) && one(Csa::Vs) && one(Csa::Gnd) && one(Csa::Out)).then_some(roles)
}

/// `models smoke-one <file.bsc.json> <checks.json>`: run one bench, print a JSON verdict.
pub fn smoke_one(bsc: &Path) -> i32 {
    let txt = std::fs::read_to_string(bsc).unwrap_or_default();
    let v: Value = serde_json::from_str(&txt).unwrap_or(Value::Null);
    let doc = v.get("doc").and_then(|d| d.as_str()).unwrap_or("");
    let checks: Vec<(String, f64, f64)> = serde_json::from_value(v.get("checks").cloned().unwrap_or(json!([]))).unwrap_or_default();
    let out = match crate::accurate::simulate_accurate(doc, "op", &json!({}), Path::new(".")) {
        Err(d) => json!({ "ok": false, "stage": "run", "error": d.iter().map(|x| x.message.clone()).collect::<Vec<_>>().join(" | ") }),
        Ok(r) => {
            let waves: bs_ngspice::NgWaves = serde_json::from_value(r["waves"].clone()).unwrap_or_default();
            let mut bad = vec![];
            let mut got = Map::new();
            for (n, lo, hi) in &checks {
                match waves.get(&format!("V({})", n.to_ascii_uppercase())).and_then(|s| s.values.first().copied()) {
                    Some(x) if x.is_finite() && x >= *lo && x <= *hi => {
                        got.insert(n.clone(), json!(x));
                    }
                    Some(x) => {
                        got.insert(n.clone(), json!(x));
                        bad.push(format!("V({n}) = {x:.4} outside {lo}..{hi}"));
                    }
                    None => bad.push(format!("no V({n})")),
                }
            }
            let nan = waves.series.iter().any(|s| s.values.iter().any(|x| !x.is_finite()));
            if nan {
                bad.push("non-finite node voltages".into());
            }
            json!({ "ok": bad.is_empty(), "stage": if bad.is_empty() { "pass" } else { "check" }, "error": bad.join("; "), "v": got, "warnings": r["diags"].as_array().map(|a| a.len()).unwrap_or(0) })
        }
    };
    println!("{out}");
    0
}

#[derive(Debug, Default, serde::Serialize)]
pub struct SmokeResult {
    pub id: String,
    pub mpn: String,
    pub kind: String,
    pub source: String,
    pub placed: String,
    pub status: String,
    pub verdict: String,
    pub error: String,
}

/// Sample `per` entries of every kind (spread over the kind, not encrypted unless `with_enc`), run each bench.
pub fn smoke(cat: &Catalog, kinds: &[String], per: usize, jobs: usize, timeout: Duration, exe: &Path, only: Option<&str>) -> Vec<SmokeResult> {
    let tmp = match tempfile::Builder::new().prefix("bs-smoke-").tempdir() {
        Ok(d) => d,
        Err(e) => {
            eprintln!("bspice models smoke: cannot make a scratch folder: {e}");
            return vec![];
        }
    };
    let mut work: Vec<(Entry, String, String, PathBuf)> = vec![];
    let mut skipped: Vec<SmokeResult> = vec![];
    // `only` is an id or a part number; with no exact name a plain part number finds the vendor models (partname.rs)
    let only = only.map(str::trim);
    let mut only_ids: Option<Vec<String>> = None;
    if let Some(o) = only {
        let exact = kinds.iter().any(|k| cat.entries(k).is_ok_and(|es| es.iter().any(|e| e.id == o || e.named(o))));
        if !exact {
            match crate::partname::find_part(cat, o, &|k| kinds.iter().any(|x| x == k)) {
                Some(ph) => {
                    eprintln!("bspice models smoke: {}", ph.note);
                    only_ids = Some(ph.hits.iter().map(|e| e.id.clone()).collect());
                }
                None => eprintln!("bspice models smoke: no model `{o}` in the catalog (match is on the id, the part number, or a plain part number's vendor names)."),
            }
        }
    }
    for k in kinds {
        let Ok(es) = cat.entries(k) else { continue };
        let status = crate::pool::load_status(&cat.dir.join("model-status"), k);
        let params = crate::pool::load_shards(&cat.dir.join("model-params"), k);
        let st = |e: &Entry| status.get(&e.id).and_then(|v| v.get("s")).and_then(|s| s.as_str()).unwrap_or("?").to_string();
        // models that validated (works / converted): a smoke failure there is a placement or accurate-path bug
        let pool: Vec<&Entry> = es.iter().filter(|e| only.map(|o| match &only_ids { Some(ids) => ids.contains(&e.id), None => e.id == o || e.named(o) }).unwrap_or(true)).filter(|e| only.is_some() || matches!(st(e).as_str(), "works" | "converted")).collect();
        if pool.is_empty() {
            continue;
        }
        let n = per.min(pool.len());
        for i in 0..n {
            let e = pool[(i as f64 * pool.len() as f64 / n as f64) as usize].clone();
            let (t, v, pm) = placement(&e, params.get(&e.id));
            // op-amps run at the supply their fit was measured at (validation tries ±5 V, ±15 V, ±2.5 V)
            let vs = params.get(&e.id).and_then(|f| f.get("at")).and_then(|a| a.get("vs")).and_then(|v| v.as_f64()).unwrap_or(5.0);
            let (doc, checks) = bench(&e, &t, v.as_deref(), pm.as_deref(), vs);
            let f = tmp.path().join(format!("{}.json", e.id));
            let _ = std::fs::write(&f, json!({ "doc": doc, "checks": checks }).to_string());
            let s = st(&e);
            let placed = format!("{t}{}", v.map(|x| format!("/{x}")).unwrap_or_default());
            if let Some(why) = skip_reason(&e.mpn, &placed, status.get(&e.id)) {
                skipped.push(SmokeResult { id: e.id.clone(), mpn: e.mpn.clone(), kind: e.kind.clone(), source: crate::check::group_of(&e), placed, status: s, verdict: "skip".into(), error: why.into() });
                continue;
            }
            work.push((e, placed, s, f));
        }
    }
    let next = AtomicUsize::new(0);
    let out = Mutex::new(vec![]);
    let total = work.len();
    std::thread::scope(|sc| {
        for _ in 0..jobs.max(1) {
            sc.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                let Some((e, placed, s, f)) = work.get(i) else { break };
                let (verdict, error) = run_child(exe, f, timeout, &cat.dir);
                let r = SmokeResult { id: e.id.clone(), mpn: e.mpn.clone(), kind: e.kind.clone(), source: crate::check::group_of(e), placed: placed.clone(), status: s.clone(), verdict, error };
                eprintln!("  smoke {}/{total} {:<6} {} [{}] {} {}", i + 1, r.verdict, r.mpn, r.kind, r.placed, crate::parse::shorten(&r.error, 160));
                out.lock().unwrap().push(r);
            });
        }
    });
    // the scratch folder and its files go when `tmp` drops
    let mut v = out.into_inner().unwrap();
    v.extend(skipped);
    v.sort_by(|a, b| (&a.kind, &a.mpn).cmp(&(&b.kind, &b.mpn)));
    v
}

/// One model in its own process. The child gets the parent's catalog (D21): left to find one itself it looked only for
/// `<BSPICE_MODELS>/catalog`, the repository above its working folder and the folder of bspice, so with `--catalog`, or with
/// BSPICE_MODELS naming a model base that holds library/raw but no catalog, every model came out "not installed" while the
/// parent had resolved all of their files.
fn run_child(exe: &Path, f: &Path, timeout: Duration, catalog: &Path) -> (String, String) {
    let catalog = std::path::absolute(catalog).unwrap_or_else(|_| catalog.to_path_buf());
    let mut child = match std::process::Command::new(exe)
        .args(["models", "smoke-one"])
        .arg(f)
        .env("BETTERSPICE_CATALOG", &catalog)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
    {
        Ok(c) => c,
        Err(e) => return ("error".into(), format!("cannot start {}: {e}", exe.display())),
    };
    let t0 = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if t0.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return ("timeout".into(), format!("no result after {} s", timeout.as_secs()));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return ("error".into(), e.to_string()),
        }
    }
    let mut s = String::new();
    if let Some(mut o) = child.stdout.take() {
        use std::io::Read;
        let _ = o.read_to_string(&mut s);
    }
    let v: Value = s.lines().rev().find_map(|l| serde_json::from_str(l).ok()).unwrap_or(Value::Null);
    if v.is_null() {
        return ("crash".into(), "ngspice process ended without a result".into());
    }
    let stage = v["stage"].as_str().unwrap_or("?").to_string();
    (if stage == "pass" { "pass".into() } else { stage }, v["error"].as_str().unwrap_or("").to_string())
}

/// Counts per kind and verdict.
pub fn summary(rs: &[SmokeResult]) -> BTreeMap<String, BTreeMap<String, usize>> {
    let mut m: BTreeMap<String, BTreeMap<String, usize>> = BTreeMap::new();
    for r in rs {
        *m.entry(r.kind.clone()).or_default().entry(r.verdict.clone()).or_insert(0) += 1;
    }
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(mpn: &str, pins: &[&str]) -> Entry {
        serde_json::from_value(json!({"id": "x", "mpn": mpn, "kind": "other", "pins": pins, "file": "ti-pspice/x.lib", "line": 1, "source": "raw", "type": "subckt"})).unwrap()
    }

    /// edge-m01 (F2): INA293A1 found no operating point as an op-amp follower or unpowered in the IC box; a
    /// current-sense amplifier gets the datasheet's circuit, every pin on its role's net.
    #[test]
    fn a_current_sense_amplifier_gets_a_shunt_and_a_supply() {
        let e = entry("INA293A1", &["IN+", "IN-", "VS", "GND", "OUT"]);
        let (doc, checks) = bench(&e, "subckt", None, None, 15.0);
        let d: Value = serde_json::from_str(&doc).unwrap();
        let dut = d["parts"].as_array().unwrap().iter().find(|p| p["id"] == "DUT").unwrap();
        let at = |name: &str| d["labels"].as_array().unwrap().iter().find(|l| l["name"] == name).map(|l| l["at"].clone()).unwrap();
        assert_eq!(dut["pins"], json!([at("BUS"), at("LOAD"), at("VCC"), [0, 0], at("OUT")]));
        assert!(d["parts"].as_array().unwrap().iter().any(|p| p["id"] == "RSH" && p["p"]["r"] == json!(0.01)));
        assert_eq!(checks, vec![("OUT".to_string(), 0.01, 5.1)]);
        let e = entry("INA241A1", &["IN+", "IN-", "VS", "OUT", "GND", "REF1", "REF2"]);
        assert_eq!(csa_roles(&e.pins), Some(vec![Csa::InP, Csa::InN, Csa::Vs, Csa::Out, Csa::Gnd, Csa::Ref, Csa::Ref]));
    }

    #[test]
    fn a_switching_regulator_in_the_ic_box_is_a_named_skip() {
        let sw = json!({"s": "converted", "reason": "Switching regulator or controller: it runs (operating point). The inductor, diode and feedback parts are external, so the DC bench cannot show it regulating; no live-view fit."});
        assert_eq!(skip_reason("LM2854X_TRANS", "subckt", Some(&sw)), Some(SWITCHER_SKIP));
        assert!(SWITCHER_SKIP.starts_with("skipped: ") && SWITCHER_SKIP.contains("no DC operating point"));
        // the average model of a switcher, a fitted placement, a linear regulator or no stored reason still runs
        assert_eq!(skip_reason("LM22674-ADJ_AVG", "subckt", Some(&sw)), None);
        assert_eq!(skip_reason("LM2854X_TRANS", "reg", Some(&sw)), None);
        assert_eq!(skip_reason("LM2854X_TRANS", "subckt", Some(&json!({"s": "works", "reason": "LDO: 5.0 V out"}))), None);
        assert_eq!(skip_reason("LM2854X_TRANS", "subckt", None), None);
    }

    #[test]
    fn other_ic_boxes_keep_the_generic_bench() {
        for pins in [&["1", "2", "3", "4", "5"][..], &["IN+", "IN-", "V+", "V-", "OUT"], &["VINN", "VINP", "INN", "INP", "SHP", "SHN", "VCC", "GND", "REF", "OUT"]] {
            let e = entry("X", pins);
            assert!(csa_roles(&e.pins).is_none(), "{pins:?}");
            let (doc, _) = bench(&e, "subckt", None, None, 15.0);
            assert!(doc.contains("RP0"), "{pins:?}");
        }
    }
}
