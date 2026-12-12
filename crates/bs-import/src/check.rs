//! Verify the emitted document against the source netlist, the way the editor and engine will read it
//! (ui/src/editor/flatten.ts: local labels per sheet instance, globals and power flags by name everywhere,
//! child ports joined to the parent's sheet pins, `gnd` parts on node 0, wires join only at endpoints).
//! Nets that came apart are re-joined with global labels `~<net>` (or a `gnd` part); merged nets are errors.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use crate::diag::{codes, Diag};
use crate::emit::{Built, EPart, GND_NET, NO_NET};
use crate::netlist::{Netlist, Uf};
use crate::symbols::Gp;

#[derive(Debug, Default, Clone)]
pub struct CheckResult {
    /// device pins compared
    pub pins: usize,
    pub nets_source: usize,
    pub nets_bsc: usize,
    /// nets re-joined with `~` globals
    pub repaired: usize,
    /// merged nets (errors)
    pub merged: usize,
}

const GROUND: usize = usize::MAX - 7;

fn canon(nl: &Netlist, n: usize) -> usize {
    if n == GND_NET || (n < nl.nets.len() && nl.nets[n].ground) {
        GROUND
    } else {
        n
    }
}

struct Flat {
    uf: Uf,
    keys: HashMap<String, usize>,
    pts: HashMap<(usize, Gp), usize>,
}

impl Flat {
    fn key(&mut self, k: String) -> usize {
        if let Some(&i) = self.keys.get(&k) {
            return i;
        }
        let i = self.uf.add();
        self.keys.insert(k, i);
        i
    }
    fn pt(&mut self, s: usize, p: Gp) -> usize {
        if let Some(&i) = self.pts.get(&(s, p)) {
            return i;
        }
        let i = self.uf.add();
        self.pts.insert((s, p), i);
        i
    }
}

fn sheet_pin_at(at: Gp, size: Gp, side: char, off: i32) -> Gp {
    match side {
        'r' => (at.0 + size.0, at.1 + off),
        't' => (at.0 + off, at.1),
        'b' => (at.0 + off, at.1 + size.1),
        _ => (at.0, at.1 + off),
    }
}

fn flatten(b: &Built) -> Flat {
    let mut f = Flat { uf: Uf::new(), keys: HashMap::new(), pts: HashMap::new() };
    let gnd = f.key("GND0".into());
    for (si, d) in b.docs.iter().enumerate() {
        for w in &d.wires {
            let a = f.pt(si, (w[0], w[1]));
            let c = f.pt(si, (w[2], w[3]));
            f.uf.union(a, c);
        }
        for p in &d.parts {
            for &q in &p.pins {
                let i = f.pt(si, q);
                if p.ty == "gnd" {
                    // a named domain (`net` other than GND / 0) is its own net, as in the editor
                    match p.p.get("net").and_then(|v| v.as_str()).map(str::trim).filter(|n| !n.is_empty() && !crate::netlist::is_ground_name(n)) {
                        Some(n) => {
                            let k = f.key(format!("ISO|{n}"));
                            f.uf.union(i, k);
                        }
                        None => f.uf.union(i, gnd),
                    }
                }
            }
            // net ties join their nets in the simulation on purpose; the check compares against the
            // source netlist, where they stay separate nets, so they are not merged here
        }
        for (n, q) in &d.labels {
            let i = f.pt(si, *q);
            let k = f.key(format!("L|{si}|{n}"));
            f.uf.union(i, k);
        }
        for (n, q) in &d.globals {
            let i = f.pt(si, *q);
            let k = f.key(format!("G|{n}"));
            f.uf.union(i, k);
        }
        for (n, q, _) in &d.power {
            let i = f.pt(si, *q);
            let k = f.key(format!("P|{n}"));
            f.uf.union(i, k);
        }
        for (n, q) in &d.ports {
            let i = f.pt(si, *q);
            let k = f.key(format!("PORT|{si}|{n}"));
            f.uf.union(i, k);
        }
        for s in &d.sheets {
            for (n, side, off) in &s.pins {
                let q = sheet_pin_at(s.at, s.size, *side, *off);
                let i = f.pt(si, q);
                let k = f.key(format!("PORT|{}|{n}", s.child));
                f.uf.union(i, k);
            }
        }
    }
    f
}

fn pin_list(b: &Built) -> Vec<(usize, usize, usize)> {
    // (sheet, part index, pin index)
    let mut v = Vec::new();
    for (si, d) in b.docs.iter().enumerate() {
        for (pi, p) in d.parts.iter().enumerate() {
            for k in 0..p.pins.len() {
                v.push((si, pi, k));
            }
        }
    }
    v
}

fn part_label(p: &EPart, k: usize) -> String {
    format!("{} pin {}", p.id, k + 1)
}

/// Check and repair. Returns diagnostics (errors name the parts and nets).
pub fn check_and_repair(b: &mut Built, nl: &Netlist) -> (CheckResult, Vec<Diag>) {
    let mut diags = Vec::new();
    let mut res = CheckResult::default();
    for round in 0..3 {
        let mut f = flatten(b);
        // root -> canonical IR nets; IR net -> roots (with a sample pin per root)
        let mut by_root: BTreeMap<usize, BTreeSet<usize>> = BTreeMap::new();
        let mut by_net: BTreeMap<usize, BTreeMap<usize, (usize, usize, usize)>> = BTreeMap::new();
        let mut open_roots: BTreeMap<usize, (usize, usize, usize)> = BTreeMap::new();
        let pins = pin_list(b);
        res.pins = 0;
        for &(si, pi, k) in &pins {
            let p = &b.docs[si].parts[pi];
            let r = {
                let i = f.pt(si, p.pins[k]);
                f.uf.find(i)
            };
            let n = p.nets[k];
            if n == NO_NET {
                open_roots.insert(r, (si, pi, k));
                continue;
            }
            res.pins += 1;
            let c = canon(nl, n);
            by_root.entry(r).or_default().insert(c);
            by_net.entry(c).or_default().entry(r).or_insert((si, pi, k));
        }
        if std::env::var("BSI_DBG2").is_ok() && round == 0 {
            for (si, d) in b.docs.iter().enumerate() {
                let mut by: BTreeMap<usize, BTreeMap<usize, Vec<Gp>>> = BTreeMap::new();
                for (q, &n) in &d.occ {
                    if let Some(&i) = f.pts.get(&(si, *q)) {
                        let r = f.uf.find(i);
                        by.entry(n).or_default().entry(r).or_default().push(*q);
                    } else {
                        by.entry(n).or_default().entry(usize::MAX).or_default().push(*q);
                    }
                }
                for (n, roots) in by {
                    if roots.len() > 1 {
                        eprintln!("SRC SPLIT sheet {si} net {}: {:?}", nl.nets[n].name, roots.values().map(|v| v.iter().take(5).collect::<Vec<_>>()).collect::<Vec<_>>());
                    }
                }
            }
        }
        let gnd_root = {
            let g = f.key("GND0".into());
            f.uf.find(g)
        };
        res.nets_source = by_net.len();
        res.nets_bsc = by_root.len();
        // repairs
        let mut todo: Vec<(usize, String, Gp, bool)> = Vec::new(); // (sheet, name, at, ground)
        for (&c, roots) in &by_net {
            if c == GROUND {
                for (&r, &(si, pi, k)) in roots {
                    if r != gnd_root {
                        todo.push((si, String::new(), b.docs[si].parts[pi].pins[k], true));
                    }
                }
                continue;
            }
            if roots.len() > 1 {
                let name = format!("~{}", crate::ir::clean_name(&nl.nets[c].name));
                if std::env::var("BSI_DBG").is_ok() && round == 0 {
                    let mut frag: Vec<String> = Vec::new();
                    for (&r, _) in roots {
                        let mem: Vec<String> = pins.iter().filter(|&&(si, pi, k)| { let p = &b.docs[si].parts[pi]; p.nets[k] == c && { let i = *f.pts.get(&(si, p.pins[k])).unwrap(); f.uf.find(i) == r } }).map(|&(si, pi, k)| format!("s{si}:{}.{}@{:?}", b.docs[si].parts[pi].id, k + 1, b.docs[si].parts[pi].pins[k])).collect();
                        frag.push(mem.join(" "));
                    }
                    eprintln!("SPLIT {name}: {}", frag.join("  |  "));
                }
                for (_, &(si, pi, k)) in roots {
                    todo.push((si, name.clone(), b.docs[si].parts[pi].pins[k], false));
                }
            }
        }
        if round == 2 || todo.is_empty() {
            // final verdict: merges
            for (r, set) in &by_root {
                if set.len() > 1 {
                    res.merged += 1;
                    if std::env::var("BSI_DBG3").is_ok() {
                        // which emitted items carry each source net in this merged root
                        for (si, d) in b.docs.iter().enumerate() {
                            for (_pi, p) in d.parts.iter().enumerate() {
                                for (k, q) in p.pins.iter().enumerate() {
                                    let i = *f.pts.get(&(si, *q)).unwrap();
                                    if f.uf.find(i) == *r {
                                        eprintln!("  merged root: s{si} part {} pin {k} at {:?} net {}", p.id, q, if p.nets[k] < nl.nets.len() { nl.nets[p.nets[k]].name.clone() } else { format!("{}", p.nets[k]) });
                                    }
                                }
                            }
                            let _ = pi_dummy();
                            for w in &d.wires {
                                let i = *f.pts.get(&(si, (w[0], w[1]))).unwrap();
                                if f.uf.find(i) == *r {
                                    let na = d.occ.get(&(w[0], w[1])).map(|&n| nl.nets[n].name.clone());
                                    let nb = d.occ.get(&(w[2], w[3])).map(|&n| nl.nets[n].name.clone());
                                    if na.is_some() && nb.is_some() && na != nb {
                                        eprintln!("  BRIDGING wire s{si} {:?} ({:?} -> {:?})", w, na, nb);
                                    }
                                }
                            }
                        }
                    }
                    let names: Vec<String> = set.iter().map(|&c| if c == GROUND { "ground".to_string() } else { nl.nets[c].name.clone() }).collect();
                    let sample: Vec<String> = pins
                        .iter()
                        .filter(|&&(si, pi, k)| {
                            let p = &b.docs[si].parts[pi];
                            if p.nets[k] == NO_NET {
                                return false;
                            }
                            let i = *f.pts.get(&(si, p.pins[k])).unwrap();
                            f.uf.find(i) == *r
                        })
                        .take(6)
                        .map(|&(si, pi, k)| part_label(&b.docs[si].parts[pi], k))
                        .collect();
                    diags.push(Diag::error(codes::E_IMPORT_CHECK, format!("Import check: source nets {} became one net in the .bsc (pins {}).", names.join(", "), sample.join(", ")), "Report this file to the importer maintainers. Check these parts by hand before simulating."));
                }
            }
            for (r, &(si, pi, k)) in &open_roots {
                if let Some(set) = by_root.get(r) {
                    let p = &b.docs[si].parts[pi];
                    let names: Vec<String> = set.iter().map(|&c| if c == GROUND { "ground".to_string() } else { nl.nets[c].name.clone() }).collect();
                    diags.push(Diag::warning(codes::E_IMPORT_CHECK, format!("Import check: {} ({}) is unconnected in the source but touches net {} in the .bsc.", part_label(p, k), p.ty, names.join(", ")), "Move the part slightly in the editor if this matters.").part(&p.id));
                }
            }
            break;
        }
        for (si, name, at, ground) in todo {
            res.repaired += 1;
            if ground {
                let id = format!("#GNDFIX{}", b.docs[si].parts.len());
                b.docs[si].parts.push(EPart { id, ty: "gnd".into(), variant: None, pins: vec![at], nets: vec![GND_NET], p: Default::default(), src: Default::default() });
            } else if !b.docs[si].globals.iter().any(|(n, q)| *n == name && *q == at) {
                b.docs[si].globals.push((name, at));
            }
        }
    }
    (res, diags)
}

fn pi_dummy() {}
