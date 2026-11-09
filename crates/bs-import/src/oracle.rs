//! Compare our netlist against KiCad's own (`kicad-cli sch export netlist --format kicadxml`).
//! Used by the integration tests and `bspice import --check-kicad`.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use crate::ir::Ir;
use crate::netlist::Netlist;

/// Net membership: (reference, pin number) -> net index.
pub type Membership = HashMap<(String, String), usize>;

fn attr<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let pat = format!("{name}=\"");
    let i = tag.find(&pat)? + pat.len();
    let j = tag[i..].find('"')? + i;
    Some(&tag[i..j])
}

fn unxml(s: &str) -> String {
    s.replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">").replace("&apos;", "'").replace("&amp;", "&")
}

/// Parse a KiCad XML netlist into membership + net names.
pub fn parse_kicad_xml(xml: &str) -> (Membership, Vec<String>) {
    let mut m = Membership::new();
    let mut names = Vec::new();
    let Some(start) = xml.find("<nets>") else { return (m, names) };
    let body = &xml[start..];
    let mut cur: Option<usize> = None;
    for tag in body.split('<').skip(1) {
        if tag.starts_with("net ") {
            names.push(unxml(attr(tag, "name").unwrap_or("")));
            cur = Some(names.len() - 1);
        } else if tag.starts_with("node ") {
            if let (Some(n), Some(r), Some(p)) = (cur, attr(tag, "ref"), attr(tag, "pin")) {
                m.insert((unxml(r), unxml(p)), n);
            }
        }
    }
    (m, names)
}

/// Our membership (power symbols and flags excluded).
pub fn ours(ir: &Ir, nl: &Netlist) -> Membership {
    let mut m = Membership::new();
    for (si, s) in ir.syms.iter().enumerate() {
        if s.power.is_some() || s.reference.starts_with('#') {
            continue;
        }
        for (pi, p) in s.pins.iter().enumerate() {
            m.insert((s.reference.clone(), p.number.clone()), nl.pin_net[si][pi]);
        }
    }
    m
}

#[derive(Debug, Default)]
pub struct Compare {
    /// Pins compared (present in both).
    pub pins: usize,
    /// Pins whose net members differ.
    pub mismatched: usize,
    /// Nets (with at least two compared pins) in KiCad / ours.
    pub nets_theirs: usize,
    pub nets_ours: usize,
    pub only_theirs: usize,
    pub only_ours: usize,
    /// A few examples: "R5.1: kicad {R5.1, C3.2} ours {R5.1}".
    pub examples: Vec<String>,
}

pub fn compare(theirs: &Membership, ours: &Membership) -> Compare {
    let common: BTreeSet<&(String, String)> = theirs.keys().filter(|k| ours.contains_key(*k)).collect();
    let group = |m: &Membership| -> HashMap<usize, BTreeSet<(String, String)>> {
        let mut g: HashMap<usize, BTreeSet<(String, String)>> = HashMap::new();
        for k in &common {
            g.entry(m[*k]).or_default().insert((*k).clone());
        }
        g
    };
    let gt = group(theirs);
    let go = group(ours);
    let mut c = Compare { pins: common.len(), ..Default::default() };
    c.only_theirs = theirs.keys().filter(|k| !ours.contains_key(*k)).count();
    c.only_ours = ours.keys().filter(|k| !theirs.contains_key(*k)).count();
    c.nets_theirs = gt.values().filter(|s| s.len() > 1).count();
    c.nets_ours = go.values().filter(|s| s.len() > 1).count();
    let fmt = |s: &BTreeSet<(String, String)>| -> String {
        let v: Vec<String> = s.iter().take(6).map(|(r, p)| format!("{r}.{p}")).collect();
        format!("{{{}{}}}", v.join(", "), if s.len() > 6 { ", ..." } else { "" })
    };
    let mut ex: BTreeMap<String, String> = BTreeMap::new();
    for k in &common {
        let a = &gt[&theirs[*k]];
        let b = &go[&ours[*k]];
        if a != b {
            c.mismatched += 1;
            if ex.len() < 8 {
                let only_k: BTreeSet<_> = a.difference(b).cloned().collect();
                let only_o: BTreeSet<_> = b.difference(a).cloned().collect();
                ex.insert(format!("{}.{}", k.0, k.1), format!("{}.{} (net of {} pins): only in kicad {} only in ours {}", k.0, k.1, a.len(), fmt(&only_k), fmt(&only_o)));
            }
        }
    }
    c.examples = ex.into_values().collect();
    c
}

/// Parse an LTspice netlist (`LTspice -netlist x.asc`) into membership: each element line `REF n1 n2 ... rest`, with as
/// many nodes as the schematic's symbol has pins (pin numbers = SPICE order, as `ltspice::read` numbers them). LTspice
/// adds the prefix letter to an instance name that does not start with it (`U1` with prefix X is `XU1`).
pub fn parse_ltspice_netlist(text: &str, ir: &Ir) -> (Membership, Vec<String>) {
    let mut m = Membership::new();
    let mut names: Vec<String> = Vec::new();
    let mut idx: HashMap<String, usize> = HashMap::new();
    // per part: the SPICE positions its symbol has pins for (a digital A-device has 8 nodes, the unused ones tied to 0)
    let pins_of: HashMap<String, (usize, std::collections::HashSet<String>)> = ir.syms.iter().map(|s| { let nums: std::collections::HashSet<String> = s.pins.iter().map(|p| p.number.clone()).collect(); let max = s.pins.iter().filter_map(|p| p.number.parse::<usize>().ok()).max().unwrap_or(s.pins.len()); (s.reference.to_ascii_uppercase(), (max, nums)) }).collect();
    let mut in_sub = false;
    for line in text.lines() {
        let t: Vec<&str> = line.split_whitespace().collect();
        if let Some(k) = t.first().map(|x| x.to_ascii_lowercase()) {
            // the bodies of .subckt definitions the netlist carries have their own element names
            if k == ".subckt" {
                in_sub = true;
            } else if k == ".ends" {
                in_sub = false;
                continue;
            }
        }
        if in_sub || t.is_empty() || t[0].starts_with(['*', '.', '+']) {
            continue;
        }
        // `X§U1`: LTspice marks parts with protected models with §
        let up = t[0].to_ascii_uppercase().replace('§', "");
        let (rf, (n, nums)) = match pins_of.get(&up) {
            Some(x) => (up.clone(), x.clone()),
            None => match pins_of.get(&up[1..]) {
                Some(x) => (up[1..].to_string(), x.clone()),
                None => continue,
            },
        };
        let reference = ir.syms.iter().find(|s| s.reference.eq_ignore_ascii_case(&rf)).map(|s| s.reference.clone()).unwrap_or(rf);
        for (k, node) in t.iter().skip(1).take(n).enumerate() {
            if !nums.contains(&(k + 1).to_string()) {
                continue;
            }
            let key = node.to_ascii_uppercase();
            let ni = *idx.entry(key.clone()).or_insert_with(|| {
                names.push(key.clone());
                names.len() - 1
            });
            m.insert((reference.clone(), (k + 1).to_string()), ni);
        }
    }
    (m, names)
}
