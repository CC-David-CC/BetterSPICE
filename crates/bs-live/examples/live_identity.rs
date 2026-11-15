//! Native side of the live identity checks (beta suite WP2, tools/qa/live): drives `bs_live::Session` (the desktop
//! app's native live engine) through the call schedule that tools/qa/live/lib.mjs `liveSchedule` drives the WASM
//! Engine through, and hashes every answer the same way (FNV-1a 32 over little-endian f64s). Also runs Simulate
//! (`bs_engine::analysis::tran`, what the WASM `tran` export calls) for LV-ID3.
//!
//! usage: live_identity <cases.tsv> [--dump DIR] [--twice] [--root DIR]
//!   live \t <bsc> \t <total s> \t <chunks> [\t <edit bsc or -> [\t ext]]   one live session per line
//!   tran \t <bsc> \t <stop s> \t <max step s>                             one Simulate run per line
//! Relative paths are taken from --root (default: the current folder). Numbers are parsed with the standard
//! library's correctly rounded parser, as JavaScript's Number() parses them, so both sides use the same bits.
//! Output, one line per case: `<kind> \t <bsc> \t <hash | LOADERR | ERR> \t <ms> \t <lr4 note>`; with --twice the
//! session runs twice and the second hash follows (LV-ID6).
use bs_live::{decode, head_f64, Session};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// The step budget of an advance call that is not cut short on purpose: a session whose step collapses still ends
/// (both drivers use the same number, so the hashes stay comparable).
const BUDGET: f64 = 1e5;

struct H(u32);
impl H {
    fn bytes(&mut self, b: &[u8]) {
        for &x in b {
            self.0 ^= x as u32;
            self.0 = self.0.wrapping_mul(16777619);
        }
    }
    fn f(&mut self, x: f64) {
        self.bytes(&x.to_le_bytes());
    }
    fn fs(&mut self, xs: &[f64]) {
        for &x in xs {
            self.f(x);
        }
    }
}
fn hx(x: f64) -> String {
    format!("\"x{:x}\"", x.to_bits())
}
/// (part, name, value) triples of the frame header's `extra` object, values parsed exactly (std parser).
fn extra_triples(buf: &[u8]) -> Vec<(String, String, u64)> {
    let hl = u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
    let h = std::str::from_utf8(&buf[4..4 + hl]).unwrap_or("");
    let Some(i) = h.find("\"extra\":{") else { return vec![] };
    let s = &h[i + 9..];
    let b = s.as_bytes();
    let mut out = vec![];
    let mut k = 0;
    let mut part = String::new();
    let mut depth = 1;
    while k < b.len() && depth > 0 {
        match b[k] {
            b'"' => {
                let e = k + 1 + s[k + 1..].find('"').unwrap_or(0);
                let key = s[k + 1..e].to_string();
                k = e + 2; // past '":'
                if k < b.len() && b[k] == b'{' {
                    part = key;
                    depth += 1;
                    k += 1;
                } else {
                    let end = k + s[k..].find([',', '}']).unwrap_or(s.len() - k);
                    let v: f64 = s[k..end].parse().unwrap_or(f64::NAN);
                    out.push((part.clone(), key, v.to_bits()));
                    k = end;
                }
            }
            b'}' => {
                depth -= 1;
                k += 1;
            }
            _ => k += 1,
        }
    }
    out.sort();
    out
}

struct D {
    s: Session,
    smp: Vec<f64>,
    lg: Vec<f64>,
    dg: Vec<f64>,
    bufs: Vec<Vec<u8>>,
    dump: bool,
}
impl D {
    /// One call; what it drained (rows, logic, digital) is kept like native.ts keeps it.
    fn call(&mut self, op: &str, body: &[u8]) -> Vec<u8> {
        let b = self.s.call(op, body);
        let (_, blk) = decode(&b);
        self.smp.extend_from_slice(&blk[0]);
        self.lg.extend_from_slice(&blk[1]);
        self.dg.extend_from_slice(&blk[2]);
        if self.dump && self.bufs.len() < 600 {
            let mut rec = (op.len() as u32).to_le_bytes().to_vec();
            rec.extend_from_slice(op.as_bytes());
            rec.extend_from_slice(&b);
            self.bufs.push(rec);
        }
        b
    }
}

fn first_of(doc: &Value, ty: &str) -> Option<(String, Option<f64>)> {
    doc["parts"].as_array()?.iter().find(|p| p["type"] == ty).map(|p| (p["id"].as_str().unwrap_or("").to_string(), p["p"]["c"].as_f64()))
}

/// One live session under the fixed schedule; returns (hash, lr4 note, replies for --dump).
fn live_session(json: &str, edit_json: &str, total: f64, chunks: usize, ext: bool, dump: bool) -> Option<(u32, String, Vec<Vec<u8>>)> {
    let mut d = D { s: Session::new(), smp: vec![], lg: vec![], dg: vec![], bufs: vec![], dump };
    let mut h = H(2166136261);
    let b = d.call("new", json.as_bytes());
    let (hd, _) = decode(&b);
    if hd["ok"] != Value::Bool(true) {
        return None;
    }
    let (nop, _) = decode(&d.call("netOfPoint", b"[]"));
    let mut nets: Vec<i64> = nop["v"].as_object().map(|o| o.values().filter_map(Value::as_i64).collect()).unwrap_or_default();
    nets.sort();
    nets.dedup();
    nets.truncate(4);
    let (pid, _) = decode(&d.call("partIds", b"[]"));
    let np = pid["v"].as_array().map(|v| v.len()).unwrap_or(0);
    let parts: Vec<u32> = (0..np.min(2) as u32).map(|k| k | (k << 24)).collect();
    let bin = total / 400.0;
    d.call("setSampler", format!("[{:?},{:?},{}]", nets, parts, hx(bin)).as_bytes());
    let ln: Vec<i64> = nets.iter().take(2).copied().collect();
    d.call("setLogic", format!("[{:?},[{},{}]]", ln, hx(2.5), hx(2.5)).as_bytes());
    let doc: Value = serde_json::from_str(json).unwrap_or(Value::Null);
    let res = first_of(&doc, "res").map(|x| x.0);
    let cap = first_of(&doc, "cap");
    let step = total / chunks as f64;
    let mut steps_sum = 0.0;
    let mut stalled = false;
    for k in 0..chunks {
        if ext && k == 10 {
            if let Some(id) = &res {
                d.call("rampParam", format!("[\"{id}\",\"r\",{},{},{}]", hx(900.25), hx(2.0 * step), hx(4.0 * step)).as_bytes());
            }
        }
        if ext && k == 15 {
            if let Some((id, Some(c))) = &cap {
                d.call("setParam", format!("[\"{id}\",\"c\",{}]", hx(c * 1.1)).as_bytes());
            }
        }
        if k == 20 {
            if let Some(id) = &res {
                d.call("setParam", format!("[\"{id}\",\"r\",{}]", hx(1234.5)).as_bytes());
            }
        }
        if k == 30 {
            d.call("edit", edit_json.as_bytes());
        }
        let ms = if k % 7 == 3 { 37.0 } else { BUDGET };
        let b = d.call("advance", format!("[{},{}]", hx(step), hx(ms)).as_bytes());
        let (hd, _) = decode(&b);
        if hd["ok"] != Value::Bool(true) {
            h.bytes(b"ERR");
            break;
        }
        h.f(head_f64(&b, "t"));
        let st = hd["steps"].as_f64().unwrap_or(-1.0);
        steps_sum += st;
        if st >= BUDGET {
            stalled = true;
        }
        h.f(st);
        let fb = d.call("frame", b"[]");
        let (fh, blk) = decode(&fb);
        h.f(head_f64(&fb, "t"));
        h.f(head_f64(&fb, "dt"));
        h.f(fh["iters"].as_f64().unwrap_or(-1.0));
        let nv = fh["nv"].as_u64().unwrap_or(0) as usize;
        let npins = fh["np"].as_u64().unwrap_or(0) as usize;
        h.fs(&blk[3][..(nv + npins).min(blk[3].len())]);
        for (p, n, v) in extra_triples(&fb) {
            h.bytes(p.as_bytes());
            h.bytes(n.as_bytes());
            h.f(f64::from_bits(v));
        }
        h.fs(&d.smp);
        d.smp.clear();
        h.fs(&d.lg);
        d.lg.clear();
        h.fs(&d.dg);
        d.dg.clear();
    }
    let note = if stalled { format!("steps={steps_sum} STALLED") } else { format!("steps={steps_sum}") };
    Some((h.0, note, std::mem::take(&mut d.bufs)))
}

/// LV-LR4 on the native engine: rows on every step (bin below any step) must come one per accepted step, in strictly
/// increasing time, the last one at the frame's time, and the frame time at least the time asked for.
fn lr4(json: &str, total: f64, chunks: usize) -> String {
    let mut s = Session::new();
    let (hd, _) = decode(&s.call("new", json.as_bytes()));
    if hd["ok"] != Value::Bool(true) {
        return "lr4=LOADERR".into();
    }
    let (nop, _) = decode(&s.call("netOfPoint", b"[]"));
    let mut nets: Vec<i64> = nop["v"].as_object().map(|o| o.values().filter_map(Value::as_i64).collect()).unwrap_or_default();
    nets.sort();
    nets.dedup();
    nets.truncate(1);
    s.call("setSampler", format!("[{:?},[],{}]", nets, hx(1e-300)).as_bytes());
    let w = 1 + nets.len();
    let (mut rows, mut steps, mut last_t, mut asked) = (0usize, 0.0, f64::NEG_INFINITY, 0.0);
    for _ in 0..chunks {
        let b = s.call("advance", format!("[{},{}]", hx(total / chunks as f64), hx(BUDGET)).as_bytes());
        asked += total / chunks as f64;
        let (hd, blk) = decode(&b);
        if hd["ok"] != Value::Bool(true) {
            return "lr4=ERR".into();
        }
        steps += hd["steps"].as_f64().unwrap_or(0.0);
        for r in blk[0].chunks(w) {
            if !(r[0] > last_t) {
                return format!("lr4=FAIL row time {} after {}", r[0], last_t);
            }
            last_t = r[0];
            rows += 1;
        }
        if hd["stopped"] == Value::Bool(true) {
            break;
        }
    }
    let fb = s.call("frame", b"[]");
    let ft = head_f64(&fb, "t");
    if rows as f64 != steps {
        return format!("lr4=FAIL rows {rows} steps {steps}");
    }
    if rows > 0 && last_t != ft {
        return format!("lr4=FAIL last row {last_t} frame {ft}");
    }
    if ft < asked * (1.0 - 1e-12) {
        return format!("lr4=FAIL frame t {ft} < asked {asked}");
    }
    format!("lr4=ok rows {rows}")
}

/// Simulate's result hashed: every time point, then each series' name and values in order.
fn tran(json: &str, stop: f64, max_step: f64) -> Result<(u32, usize), String> {
    let c = bs_engine::load(json).map_err(|d| d.first().map(|x| x.code.to_string()).unwrap_or_default())?;
    let w = bs_engine::analysis::tran(&c, stop, max_step).map_err(|d| d.first().map(|x| x.code.to_string()).unwrap_or_default())?;
    let mut h = H(2166136261);
    h.fs(&w.t);
    for s in &w.series {
        h.bytes(s.name.as_bytes());
        h.fs(&s.values);
    }
    Ok((h.0, w.t.len()))
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let Some(list) = a.get(1) else {
        eprintln!("usage: live_identity <cases.tsv> [--dump DIR] [--twice] [--root DIR]");
        std::process::exit(2);
    };
    let opt = |k: &str| a.iter().position(|x| x == k).and_then(|i| a.get(i + 1)).cloned();
    let dump = opt("--dump");
    let twice = a.iter().any(|x| x == "--twice");
    let root = PathBuf::from(opt("--root").unwrap_or_else(|| ".".into()));
    let path = |p: &str| if Path::new(p).is_absolute() { PathBuf::from(p) } else { root.join(p) };
    let text = std::fs::read_to_string(list).expect("cases file");
    for line in text.lines() {
        let f: Vec<&str> = line.trim_end_matches('\r').split('\t').collect();
        if f.len() < 4 {
            continue;
        }
        let Ok(json) = std::fs::read_to_string(path(f[1])) else {
            println!("{}\t{}\tNOFILE\t0\t", f[0], f[1]);
            continue;
        };
        let t0 = std::time::Instant::now();
        let (x, y): (f64, f64) = (f[2].parse().unwrap_or(f64::NAN), f[3].parse().unwrap_or(f64::NAN));
        match f[0] {
            "live" => {
                let edit = match f.get(4) {
                    Some(p) if !p.is_empty() && *p != "-" => std::fs::read_to_string(path(p)).unwrap_or_else(|_| json.clone()),
                    _ => json.clone(),
                };
                let ext = f.get(5) == Some(&"ext");
                let chunks = y as usize;
                let r = live_session(&json, &edit, x, chunks, ext, dump.is_some());
                let ms = t0.elapsed().as_secs_f64() * 1e3;
                let Some((h1, note, bufs)) = r else {
                    println!("live\t{}\tLOADERR\t{ms:.1}\t", f[1]);
                    continue;
                };
                let mut out = format!("live\t{}\t{h1:08x}\t{ms:.1}\t{note} {}", f[1], lr4(&json, x, chunks));
                if twice {
                    let h2 = live_session(&json, &edit, x, chunks, ext, false).map(|r| format!("{:08x}", r.0)).unwrap_or("LOADERR".into());
                    out.push_str(&format!("\t{h2}"));
                }
                println!("{out}");
                if let Some(d) = &dump {
                    let name = Path::new(f[1]).file_stem().unwrap_or_default().to_string_lossy().to_string();
                    let mut o = vec![];
                    for b in &bufs {
                        o.extend_from_slice(&(b.len() as u32).to_le_bytes());
                        o.extend_from_slice(b);
                    }
                    let tag = if ext { "-ext" } else { "" };
                    let _ = std::fs::write(format!("{d}/{name}{tag}.bin"), o);
                }
            }
            "tran" => {
                let r = tran(&json, x, y);
                let ms = t0.elapsed().as_secs_f64() * 1e3;
                match r {
                    Ok((h, n)) => println!("tran\t{}\t{h:08x}\t{ms:.1}\tpts={n}", f[1]),
                    Err(code) => println!("tran\t{}\tERR {code}\t{ms:.1}\t", f[1]),
                }
            }
            _ => {}
        }
        use std::io::Write;
        let _ = std::io::stdout().flush();
    }
}
