//! Compare our EasyEDA schematic netlist with the PCB's pad nets (PAD_NET lines of the .epcb in the same .epro).
use bs_import::*;
use std::collections::HashMap;
fn main() {
    for a in std::env::args().skip(1) {
        let bytes = std::fs::read(&a).unwrap();
        let Ok(entries) = zip::read(&bytes) else { println!("not zip {a}"); continue };
        let ir = match read_ir(&a, &bytes, &MemFiles::default()) { Ok(i) => i, Err(d) => { println!("ERR {a}: {}", d[0].message); continue } };
        let nl = netlist::build(&ir);
        let ours = oracle::ours(&ir, &nl);
        let mut best: Option<oracle::Compare> = None;
        for (n, b) in entries.iter().filter(|(n, _)| n.ends_with(".epcb")) {
            let mut des: HashMap<String, String> = HashMap::new();
            let mut theirs: oracle::Membership = HashMap::new();
            let mut names: HashMap<String, usize> = HashMap::new();
            let text = String::from_utf8_lossy(b);
            let ls = easyeda::lines(&text);
            for l in &ls { let v = l.as_array().unwrap(); if v[0] == "ATTR" && v.get(7).and_then(|x| x.as_str()) == Some("Designator") { des.insert(v[3].as_str().unwrap_or("").into(), v[8].as_str().unwrap_or("").into()); } }
            for l in &ls { let v = l.as_array().unwrap(); if v[0] == "PAD_NET" {
                let comp = v[1].as_str().unwrap_or(""); let pad = match &v[2] { serde_json::Value::String(s) => s.clone(), x => x.to_string() }; let net = v[3].as_str().unwrap_or("").to_string();
                if net.is_empty() { continue; }
                let Some(d) = des.get(comp) else { continue };
                let k = names.len(); let id = *names.entry(net).or_insert(k);
                theirs.insert((d.clone(), pad), id);
            } }
            let c = oracle::compare(&theirs, &ours);
            println!("  {n}: pins {} mismatched {} nets pcb {} ours {} onlyPCB {} onlySch {}", c.pins, c.mismatched, c.nets_theirs, c.nets_ours, c.only_theirs, c.only_ours);
            for e in c.examples.iter().take(5) { println!("      {e}"); }
            if best.as_ref().map(|b| (c.pins, std::cmp::Reverse(c.mismatched)) > (b.pins, std::cmp::Reverse(b.mismatched))).unwrap_or(true) { best = Some(c); }
        }
        if let Some(b) = best { println!("{} {a}: pins {} mismatched {}", if b.mismatched == 0 { "OK " } else { "BAD" }, b.pins, b.mismatched); }
    }
}
