//! Dev helper (agent CE): damaged-file sweep of the circuit reader and the first analyses.
//! usage: ce_damage <rounds-per-seed> <seed number> <file.bsc>...
//! Each round damages the document (JSON level: a value replaced by an extreme number, string, null, list, object or
//! another type, a key dropped or duplicated; byte level: truncation, a flipped byte, an inserted NUL) and runs
//! `load`, `op`, a short `tran` and an `ac` on it, in a thread with a time limit. A panic, a hang (over 20 s) or a
//! non-finite number inside a successful result is printed with the damage that caused it.
use serde_json::{json, Value};
use std::sync::mpsc;
use std::time::Duration;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: usize) -> usize {
        if n == 0 {
            0
        } else {
            (self.next() % n as u64) as usize
        }
    }
}

fn paths(v: &Value, cur: &mut Vec<String>, out: &mut Vec<Vec<String>>) {
    out.push(cur.clone());
    match v {
        Value::Object(m) => {
            for (k, x) in m {
                cur.push(k.clone());
                paths(x, cur, out);
                cur.pop();
            }
        }
        Value::Array(a) => {
            for (i, x) in a.iter().enumerate() {
                cur.push(i.to_string());
                paths(x, cur, out);
                cur.pop();
            }
        }
        _ => {}
    }
}

fn get_mut<'a>(v: &'a mut Value, p: &[String]) -> Option<&'a mut Value> {
    let mut cur = v;
    for k in p {
        cur = match cur {
            Value::Object(m) => m.get_mut(k)?,
            Value::Array(a) => a.get_mut(k.parse::<usize>().ok()?)?,
            _ => return None,
        };
    }
    Some(cur)
}

fn extreme(r: &mut Rng) -> Value {
    match r.below(22) {
        0 => json!(1e308),
        1 => json!(-1e308),
        2 => json!(1e-308),
        3 => json!(0),
        4 => json!(-1),
        5 => json!(-0.0),
        6 => json!(1e15),
        7 => json!(i64::MAX),
        8 => json!(i64::MIN),
        9 => json!(u64::MAX),
        10 => json!("nan"),
        11 => json!("inf"),
        12 => json!("1e999"),
        13 => json!(""),
        14 => json!("x".repeat(100_000)),
        15 => Value::Null,
        16 => json!([]),
        17 => json!({}),
        18 => json!([[1, 2], [3]]),
        19 => json!(true),
        20 => json!(0.5),
        _ => json!(1e-12),
    }
}

fn damage(doc: &Value, r: &mut Rng) -> (String, String) {
    let mut d = doc.clone();
    let mut ps = Vec::new();
    paths(&d, &mut Vec::new(), &mut ps);
    // CE_MODE=p: only the parameters of parts (the circuit then loads far more often and the devices see the values)
    if std::env::var("CE_MODE").is_ok_and(|m| m == "p") {
        let only: Vec<Vec<String>> = ps.iter().filter(|p| p.len() >= 4 && p[0] == "parts" && p[2] == "p").cloned().collect();
        if !only.is_empty() {
            ps = only;
        }
    }
    let mut what = String::new();
    let n = 1 + r.below(3);
    for _ in 0..n {
        let p = ps[r.below(ps.len())].clone();
        let m = r.below(10);
        if p.is_empty() {
            continue;
        }
        let (last, parent) = p.split_last().unwrap();
        what += &format!("[{}:{m}] ", p.join("/"));
        match m {
            0..=5 => {
                let e = extreme(r);
                if let Some(x) = get_mut(&mut d, &p) {
                    *x = e;
                }
            }
            6 => {
                if let Some(Value::Object(o)) = get_mut(&mut d, parent) {
                    o.remove(last);
                } else if let Some(Value::Array(a)) = get_mut(&mut d, parent) {
                    if let Ok(i) = last.parse::<usize>() {
                        if i < a.len() {
                            a.remove(i);
                        }
                    }
                }
            }
            7 => {
                if let Some(Value::Array(a)) = get_mut(&mut d, parent) {
                    if let Ok(i) = last.parse::<usize>() {
                        if i < a.len() {
                            let c = a[i].clone();
                            a.push(c);
                        }
                    }
                }
            }
            8 => {
                // swap with a sibling of another type
                let sib = ps[r.below(ps.len())].clone();
                let other = {
                    let mut dd = d.clone();
                    get_mut(&mut dd, &sib).cloned()
                };
                if let (Some(o), Some(x)) = (other, get_mut(&mut d, &p)) {
                    *x = o;
                }
            }
            _ => {
                // numbers: scale
                if let Some(x) = get_mut(&mut d, &p) {
                    if let Some(f) = x.as_f64() {
                        *x = json!(f * [1e6, 1e-6, -1.0, 1e12, 0.0][r.below(5)]);
                    }
                }
            }
        }
    }
    let mut text = serde_json::to_string(&d).unwrap();
    if r.below(8) == 0 {
        let b = unsafe { text.as_bytes_mut() };
        if !b.is_empty() {
            let i = r.below(b.len());
            b[i] = b"{}[]\",:0-e\0 "[r.below(12)];
        }
        what += "[byte] ";
    }
    if r.below(12) == 0 {
        let mut i = r.below(text.len().max(1));
        while !text.is_char_boundary(i) {
            i -= 1;
        }
        text.truncate(i);
        what += "[cut] ";
    }
    (text, what)
}

fn run_one(text: &str) -> Result<String, String> {
    let c = match bs_engine::load(text) {
        Ok(c) => c,
        Err(_) => return Ok("load refused".into()),
    };
    let mut note = String::from("loaded");
    match bs_engine::analysis::op(&c) {
        Ok(o) => {
            if o.node_v.iter().any(|v| !v.is_finite()) {
                return Err("op: non-finite node voltage in an Ok result".into());
            }
            note += " op-ok";
        }
        Err(_) => note += " op-err",
    }
    let mut o = bs_engine::analysis::SimOptions::default();
    o.max_points = 0;
    match bs_engine::analysis::tran_with(&c, 2e-5, 1e-6, &o) {
        Ok(w) => {
            for s in &w.series {
                if s.values.iter().any(|v| !v.is_finite()) {
                    return Err(format!("tran: non-finite value in {} of an Ok result", s.name));
                }
            }
            note += " tran-ok";
        }
        Err(_) => note += " tran-err",
    }
    if let Some(p) = c.parts.iter().find(|p| matches!(p.kind.as_str(), "vsin" | "vdc")) {
        let id = p.id.clone();
        if bs_engine::analysis::ac(&c, &id, 10.0, 1e6, 5).is_ok() {
            note += " ac-ok";
        }
    }
    Ok(note)
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let rounds: usize = a[1].parse().unwrap();
    let seed: u64 = a[2].parse().unwrap();
    std::panic::set_hook(Box::new(|_| {}));
    let mut bad = 0;
    for f in &a[3..] {
        let text = std::fs::read_to_string(f).unwrap();
        let doc: Value = serde_json::from_str(&text).unwrap();
        let mut r = Rng(seed.wrapping_mul(0x9E3779B97F4A7C15) | 1);
        let mut kinds = std::collections::BTreeMap::<String, usize>::new();
        for i in 0..rounds {
            let (t, what) = damage(&doc, &mut r);
            let (tx, rx) = mpsc::channel();
            let t2 = t.clone();
            std::thread::Builder::new()
                .stack_size(64 << 20)
                .spawn(move || {
                    let res = std::panic::catch_unwind(|| run_one(&t2));
                    let _ = tx.send(match res {
                        Ok(x) => x,
                        Err(p) => Err(format!("PANIC {}", p.downcast_ref::<String>().cloned().or_else(|| p.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default())),
                    });
                })
                .unwrap();
            match rx.recv_timeout(Duration::from_secs(20)) {
                Ok(Ok(n)) => *kinds.entry(n).or_default() += 1,
                Ok(Err(e)) => {
                    bad += 1;
                    println!("{f} round {i}: {e}\n   damage: {}", what.chars().take(300).collect::<String>());
                    let out = format!("{}/ce_bad_{bad}.bsc", std::env::var("CE_OUT").unwrap_or_else(|_| ".".into()));
                    let _ = std::fs::write(&out, &t);
                    println!("   saved {out}");
                }
                Err(_) => {
                    bad += 1;
                    println!("{f} round {i}: HANG over 20 s\n   damage: {}", what.chars().take(300).collect::<String>());
                    let out = format!("{}/ce_hang_{bad}.bsc", std::env::var("CE_OUT").unwrap_or_else(|_| ".".into()));
                    let _ = std::fs::write(&out, &t);
                    println!("   saved {out}");
                    if bad > 6 {
                        std::process::exit(3);
                    }
                }
            }
        }
        println!("{f}: {rounds} rounds, outcomes {kinds:?}");
    }
    println!("bad {bad}");
}
