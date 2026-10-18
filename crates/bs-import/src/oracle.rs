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
