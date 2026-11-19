//! Bypassed parts (`"bypass": "open"` / `"short"` on a part, docs/ARCHITECTURE.md): an open part is the circuit with the
//! part deleted, a shorted two-pin part is the circuit with a wire drawn from its first pin to its second. Both must give
//! the same numbers as that circuit to the last bit (operating point, transient, AC, live view), and the hand-calculated
//! values of the small dividers below.
use bs_engine::*;
use serde_json::{json, Value};

/// A part: id, type, pins, params, and an optional bypass.
fn part(id: &str, ty: &str, pins: [[i32; 2]; 2], p: Value, bypass: Option<&str>) -> Value {
    let mut v = json!({ "id": id, "type": ty, "pins": pins, "p": p });
    if let Some(b) = bypass {
        v["bypass"] = json!(b);
    }
    v
}

fn doc(parts: Vec<Value>, wires: Vec<[i32; 4]>, labels: &[(&str, [i32; 2])]) -> String {
    let labels: Vec<Value> = labels.iter().map(|(n, at)| json!({ "name": n, "at": at })).collect();
    json!({ "bsc": 1, "name": "bypass", "parts": parts, "wires": wires, "labels": labels, "probes": [] }).to_string()
}

/// 10 V into R1 1k to OUT; R2 1k and R3 1k from OUT to ground. With R3 bypassed (open) OUT is 5 V, with R3 in 10/3 V.
fn divider(r3: Option<&str>, keep_r3: bool) -> String {
    let mut parts = vec![
        part("V1", "vdc", [[0, 0], [0, 8]], json!({ "v": 10 }), None),
        part("R1", "res", [[0, 0], [8, 0]], json!({ "r": 1000 }), None),
        part("R2", "res", [[8, 0], [8, 8]], json!({ "r": 1000 }), None),
        part("G1", "gnd", [[0, 8], [0, 8]], json!({}), None),
    ];
    parts[3]["pins"] = json!([[0, 8]]);
    if keep_r3 {
        parts.push(part("R3", "res", [[12, 0], [12, 8]], json!({ "r": 1000 }), r3));
    }
    doc(parts, vec![[0, 8, 8, 8], [8, 0, 12, 0], [8, 8, 12, 8]], &[("OUT", [8, 0])])
}

/// 10 V into R1 1k to A, R2 1k from A to OUT, R3 1k from OUT to ground; C1 1 uF across R3.
fn chain(r2: Option<&str>, r2_as_wire: bool) -> String {
    let mut parts = vec![
        part("V1", "vpulse", [[0, 0], [0, 8]], json!({ "v1": 0, "v2": 10, "rise": 1e-6, "fall": 1e-6, "width": 5e-4, "period": 1e-3 }), None),
        part("R1", "res", [[0, 0], [6, 0]], json!({ "r": 1000 }), None),
        part("R3", "res", [[14, 0], [14, 8]], json!({ "r": 1000 }), None),
        part("C1", "cap", [[18, 0], [18, 8]], json!({ "c": 1e-6 }), None),
        json!({ "id": "G1", "type": "gnd", "pins": [[0, 8]], "p": {} }),
    ];
    let mut wires = vec![[0, 8, 14, 8], [14, 8, 18, 8], [14, 0, 18, 0]];
    if r2_as_wire {
        wires.push([6, 0, 14, 0]);
    } else {
        parts.insert(2, part("R2", "res", [[6, 0], [14, 0]], json!({ "r": 1000 }), r2));
    }
    doc(parts, wires, &[("A", [6, 0]), ("OUT", [14, 0])])
}

fn v_of(op: &OpResult, net: &str) -> f64 {
    let k = op.net_names.iter().position(|n| n == net).unwrap_or_else(|| panic!("no V({net}) in {:?}", op.net_names));
    op.node_v[k]
}

fn same_waves(a: &Waves, b: &Waves, what: &str) {
    assert_eq!(a.t.len(), b.t.len(), "{what}: time points");
    for (x, y) in a.t.iter().zip(&b.t) {
        assert_eq!(x.to_bits(), y.to_bits(), "{what}: time");
    }
    let names = |w: &Waves| w.series.iter().map(|s| s.name.clone()).collect::<Vec<_>>();
    assert_eq!(names(a), names(b), "{what}: signal names");
    for (s, r) in a.series.iter().zip(&b.series) {
        for (k, (x, y)) in s.values.iter().zip(&r.values).enumerate() {
            assert_eq!(x.to_bits(), y.to_bits(), "{what}: {} at point {k}: {x:e} against {y:e}", s.name);
        }
    }
}

#[test]
fn open_is_the_part_deleted() {
    let by = load(&divider(Some("open"), true)).unwrap_or_else(|d| panic!("{d:#?}"));
    let del = load(&divider(None, false)).unwrap();
    let inn = load(&divider(None, true)).unwrap();
    assert!(by.part("R3").is_none(), "an open part is not in the netlist");
    assert_eq!(by.bypassed.len(), 1);
    assert_eq!(by.bypassed[0].mode, "open");
    let (ob, od, oi) = (analysis::op(&by).unwrap(), analysis::op(&del).unwrap(), analysis::op(&inn).unwrap());
    // hand calculation: 10 V * 1k / (1k + 1k) = 5 V; with R3 in, 10 V * 500 / 1500 = 3.333 V
    assert!((v_of(&ob, "OUT") - 5.0).abs() < 1e-9, "{}", v_of(&ob, "OUT"));
    assert!((v_of(&oi, "OUT") - 10.0 / 3.0).abs() < 1e-9, "{}", v_of(&oi, "OUT"));
    assert_eq!(v_of(&ob, "OUT").to_bits(), v_of(&od, "OUT").to_bits());
    assert_eq!(ob.node_v, od.node_v);
    // the note says what happened, and the export leaves the part out with a comment
    assert!(by.diags.iter().any(|d| d.code == "W_BYPASSED" && d.parts == ["R3"]), "{:#?}", by.diags);
    let net = to_spice(&by);
    assert!(net.contains("* R3 bypassed (open: left out)"), "{net}");
    assert!(!net.lines().any(|l| l.starts_with("R3 ")), "{net}");
    assert_eq!(net.lines().filter(|l| !l.starts_with('*')).collect::<Vec<_>>(), to_spice(&del).lines().filter(|l| !l.starts_with('*')).collect::<Vec<_>>());
}

#[test]
fn short_is_a_wire_across_the_part() {
    let by = load(&chain(Some("short"), false)).unwrap_or_else(|d| panic!("{d:#?}"));
    let wire = load(&chain(None, true)).unwrap();
    assert!(by.part("R2").is_none());
    assert_eq!(by.bypassed[0].mode, "short");
    // hand calculation at DC: R2 shorted, A = OUT = 10 V * 1k / 2k = 5 V (the pulse source is at v1 = 0 at t = 0, so the
    // divider is checked with a DC run of the same chain below)
    let ob = analysis::op(&by).unwrap();
    let ow = analysis::op(&wire).unwrap();
    assert_eq!(ob.node_v, ow.node_v);
    assert_eq!(ob.net_names, ow.net_names);
    let tb = analysis::tran(&by, 3e-3, 1e-5).unwrap_or_else(|d| panic!("{d:#?}"));
    let tw = analysis::tran(&wire, 3e-3, 1e-5).unwrap();
    same_waves(&tb, &tw, "transient, R2 short against a wire");
    // A and OUT are one net now (named OUT by the label rules)
    let a = tb.get("V(A)").or_else(|| tb.get("V(OUT)")).expect("V(A) or V(OUT)");
    let last = *a.values.last().unwrap();
    assert!(last.is_finite());
    let ac_b = analysis::ac(&by, "V1", 10.0, 1e5, 10).unwrap_or_else(|d| panic!("{d:#?}"));
    let ac_w = analysis::ac(&wire, "V1", 10.0, 1e5, 10).unwrap();
    assert_eq!(serde_json::to_string(&ac_b.series).unwrap(), serde_json::to_string(&ac_w.series).unwrap());
    // DC: replace the pulse by 10 V DC
    let dc = |s: String| s.replace(r#""type":"vpulse""#, r#""type":"vdc""#).replace(r#""p":{"fall":1e-6,"period":0.001,"rise":1e-6,"v1":0,"v2":10,"width":0.0005}"#, r#""p":{"v":10}"#);
    let db = load(&dc(chain(Some("short"), false))).unwrap();
    let o = analysis::op(&db).unwrap();
    let net_out = v_of(&o, "OUT");
    assert!((net_out - 5.0).abs() < 1e-9, "{:?} {:?}", o.net_names, o.node_v);
    let net = to_spice(&by);
    assert!(net.contains("* R2 bypassed (short: its pins are joined, no element)"), "{net}");
    assert!(!net.lines().any(|l| l.starts_with("R2 ")), "{net}");
    // the ngspice deck is the wire circuit's, card for card
    let cards = |s: String| s.lines().filter(|l| !l.starts_with('*')).map(str::to_string).collect::<Vec<_>>();
    assert_eq!(cards(net), cards(to_spice(&wire)));
}

#[test]
fn open_and_short_transient_equal_their_edited_circuits() {
    // open: the circuit with R2 deleted (OUT is then held only by R3 and C1)
    let by = load(&chain(Some("open"), false)).unwrap_or_else(|d| panic!("{d:#?}"));
    let mut v: Value = serde_json::from_str(&chain(None, false)).unwrap();
    v["parts"].as_array_mut().unwrap().retain(|p| p["id"] != "R2");
    let del = load(&v.to_string()).unwrap_or_else(|d| panic!("{d:#?}"));
    let tb = analysis::tran(&by, 2e-3, 1e-5).unwrap_or_else(|d| panic!("{d:#?}"));
    let td = analysis::tran(&del, 2e-3, 1e-5).unwrap();
    same_waves(&tb, &td, "transient, R2 open against R2 deleted");
}

#[test]
fn floating_net_names_the_bypassed_part() {
    // C1 blocks DC from the source side, so R5 (bypassed) was the only DC path of net X to ground
    let parts = vec![
        part("V1", "vdc", [[0, 0], [0, 8]], json!({ "v": 5 }), None),
        part("R1", "res", [[0, 0], [6, 0]], json!({ "r": 1000 }), None),
        part("C1", "cap", [[6, 0], [12, 0]], json!({ "c": 1e-6 }), None),
        part("R5", "res", [[12, 0], [12, 8]], json!({ "r": 1000 }), Some("open")),
        part("R6", "res", [[12, 0], [16, 0]], json!({ "r": 1000 }), None),
        part("C2", "cap", [[16, 0], [16, 8]], json!({ "c": 1e-6 }), None),
        json!({ "id": "G1", "type": "gnd", "pins": [[0, 8]], "p": {} }),
    ];
    let d = doc(parts, vec![[0, 8, 12, 8], [12, 8, 16, 8]], &[("X", [12, 0])]);
    let ds = load(&d).expect_err("net X floats");
    let fl = ds.iter().find(|d| d.code == "E_FLOATING_NET").unwrap_or_else(|| panic!("{ds:#?}"));
    assert!(fl.message.contains("R5 is bypassed (open), so net X floats."), "{}", fl.message);
    assert!(fl.fix.starts_with("Put R5 back in the circuit"), "{}", fl.fix);
    assert!(fl.parts.contains(&"R5".to_string()));
}

#[test]
fn bad_bypass_values_are_refused_with_the_part_kept() {
    let mut v: Value = serde_json::from_str(&divider(Some("open"), true)).unwrap();
    v["parts"][4]["bypass"] = json!("sideways");
    let ds = load(&v.to_string()).expect_err("bad value");
    assert!(ds.iter().any(|d| d.code == "E_PARAM" && d.message.contains("R3 has \"bypass\": \"sideways\"")), "{ds:#?}");
    // a short needs two pins
    let q = json!({ "bsc": 1, "name": "q", "parts": [
        { "id": "V1", "type": "vdc", "pins": [[0, 0], [0, 8]], "p": { "v": 5 } },
        { "id": "R1", "type": "res", "pins": [[0, 0], [4, 0]], "p": { "r": 1000 } },
        { "id": "Q1", "type": "npn", "pins": [[8, -2], [4, 0], [8, 2]], "p": {}, "bypass": "short" },
        { "id": "G1", "type": "gnd", "pins": [[0, 8]], "p": {} }], "wires": [[0, 8, 8, 8], [8, 2, 8, 8], [8, -2, 0, -2], [0, -2, 0, 0]], "labels": [], "probes": [] });
    let ds = load(&q.to_string()).expect_err("short on three pins");
    assert!(ds.iter().any(|d| d.code == "E_PARAM" && d.message.contains("Q1 has 3 pins")), "{ds:#?}");
    // an open three-pin part is fine
    let mut q2 = q.clone();
    q2["parts"][2]["bypass"] = json!("open");
    let c = load(&q2.to_string()).unwrap_or_else(|d| panic!("{d:#?}"));
    assert!(c.part("Q1").is_none());
    // a ground cannot be bypassed
    let mut g = q2.clone();
    g["parts"][3]["bypass"] = json!("open");
    let ds = load(&g.to_string()).expect_err("ground");
    assert!(ds.iter().any(|d| d.code == "E_PARAM" && d.message.contains("G1 is a ground symbol")), "{ds:#?}");
    // null or absent: in the circuit
    let mut n = q2.clone();
    n["parts"][2]["bypass"] = Value::Null;
    assert!(load(&n.to_string()).unwrap().part("Q1").is_some());
}

#[test]
fn unknown_keys_and_the_bypass_survive_a_round_trip() {
    let f = circuit::parse_file(&divider(Some("short"), true)).unwrap();
    let back = serde_json::to_value(&f).unwrap();
    assert_eq!(back["parts"][4]["bypass"], "short");
}

#[test]
fn shorted_source_names_the_bypass() {
    // R1 sits straight across V1: shorting R1 shorts V1
    let parts = vec![
        part("V1", "vdc", [[0, 0], [0, 8]], json!({ "v": 5 }), None),
        part("R1", "res", [[0, 0], [0, 8]], json!({ "r": 1000 }), Some("short")),
        json!({ "id": "G1", "type": "gnd", "pins": [[0, 8]], "p": {} }),
    ];
    let ds = load(&doc(parts, vec![], &[])).expect_err("V1 shorted");
    let s = ds.iter().find(|d| d.code == "E_VSRC_SHORT").unwrap_or_else(|| panic!("{ds:#?}"));
    assert!(s.message.contains("R1 is bypassed (short)"), "{}", s.message);
}

#[test]
fn live_set_param_on_a_bypassed_part_is_kept_for_later() {
    let c = load(&divider(Some("open"), true)).unwrap();
    let mut l = Live::new(&c).unwrap();
    l.set_param("R3", "r", 2000.0).expect("a bypassed part takes a value without an error");
    assert!(l.set_param("R9", "r", 2000.0).is_err());
}

#[test]
fn analyses_name_a_bypassed_source() {
    let mut v: Value = serde_json::from_str(&divider(None, true)).unwrap();
    v["parts"][0]["bypass"] = json!("open");
    let c = parse(&v.to_string()).unwrap();
    let e = analysis::ac(&c, "V1", 10.0, 1e3, 5).expect_err("bypassed source");
    assert!(e[0].message.contains("V1 is bypassed (open)"), "{:?}", e[0].message);
}

/// The live view at Simulate's max step gives Simulate's numbers to the last bit on a circuit with a bypassed part, as
/// tests/live_sim_identity.rs checks on the examples.
#[test]
fn live_equals_simulate_with_a_bypassed_part() {
    for mode in ["open", "short"] {
        let (stop, ms) = (2e-3, 1e-5);
        let mut v: Value = serde_json::from_str(&chain(Some(mode), false)).unwrap();
        if mode == "open" {
            // keep OUT grounded through R3 and fed through a 10k across R2's place
            v["parts"].as_array_mut().unwrap().push(part("R4", "res", [[6, 0], [6, -4]], json!({ "r": 10000 }), None));
            v["wires"].as_array_mut().unwrap().push(json!([6, -4, 14, -4]));
            v["wires"].as_array_mut().unwrap().push(json!([14, -4, 14, 0]));
        }
        v["sim"] = json!({ "dt": ms });
        let c = load(&v.to_string()).unwrap_or_else(|d| panic!("{mode}: {d:#?}"));
        let sim = analysis::tran(&c, stop, ms).unwrap_or_else(|d| panic!("{d:#?}"));
        let names: Vec<String> = sim.series.iter().map(|s| s.name.clone()).filter(|n| n.starts_with("V(") && !n.starts_with("V(N@")).collect();
        assert!(!names.is_empty());
        let nets: Vec<i32> = names.iter().map(|n| c.nets.iter().position(|x| format!("V({})", x.name) == *n).unwrap() as i32).collect();
        let mut l = Live::new(&c).unwrap();
        l.set_dt(ms);
        l.set_steps_per_ms(1.0);
        l.set_sampler(&nets, &[], 1e-300);
        let w = 1 + nets.len();
        let f = l.frame();
        let mut rows = vec![f.t];
        rows.extend(nets.iter().map(|&k| f.node_v[k as usize]));
        let mut t = 0.0;
        while t < stop {
            let r = l.advance(stop / 200.0, 1e9);
            assert!(!r.stopped, "{:#?}", r.diags);
            t = r.t;
            let mut b = vec![0.0; l.sampled_len()];
            l.take_samples(&mut b);
            rows.extend(b);
        }
        let n = rows.len() / w;
        let (mut matched, mut differ) = (0, 0);
        for (j, nm) in names.iter().enumerate() {
            let sv = &sim.get(nm).unwrap().values;
            let mut q = 0;
            for (k, &tt) in sim.t.iter().enumerate() {
                if tt > stop - 3.0 * ms {
                    break;
                }
                while q + 1 < n && rows[q * w] < tt {
                    q += 1;
                }
                if rows[q * w] != tt {
                    continue;
                }
                matched += 1;
                if rows[q * w + 1 + j].to_bits() != sv[k].to_bits() {
                    differ += 1;
                }
            }
        }
        assert!(matched >= 100, "{mode}: {matched} shared points");
        assert_eq!(differ, 0, "{mode}: {differ} of {matched} values differ between live and Simulate");
    }
}
