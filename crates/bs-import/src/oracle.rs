//! Compare our netlist against KiCad's own (`kicad-cli sch export netlist --format kicadxml`).
//! Used by the integration tests and `bspice import --check-kicad`.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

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

/// A `.subckt` definition LTspice writes for a hierarchical sheet: the port names in pin order and the body lines.
#[derive(Default)]
struct SubDef {
    ports: Vec<String>,
    body: Vec<String>,
}

/// Membership builder of the netlist walk: the net of every (reference, pin) and one index per node name.
#[derive(Default)]
struct Member {
    m: Membership,
    names: Vec<String>,
    idx: HashMap<String, usize>,
}

impl Member {
    fn net(&mut self, key: String) -> usize {
        if let Some(&i) = self.idx.get(&key) {
            return i;
        }
        self.names.push(key.clone());
        self.idx.insert(key, self.names.len() - 1);
        self.names.len() - 1
    }
}

/// Node name in the flattened netlist: a port of the block being expanded becomes the node its pin joins on the parent
/// sheet, ground (`0`) and `$G_` names are global, and every other name belongs to the sheet instance, so two
/// placements of one sheet keep their own nets.
fn flat_node(node: &str, path: &str, bind: &HashMap<String, String>) -> String {
    let n = node.to_ascii_uppercase();
    if let Some(c) = bind.get(&n) {
        return c.clone();
    }
    if n == "0" || n.starts_with("$G_") {
        return n;
    }
    if path.is_empty() {
        n
    } else {
        format!("{path}/{n}")
    }
}

/// Walk the element lines of one sheet of an LTspice netlist into [`Member`]. `path` is the block path of the sheet
/// (`""` at the top, `X1`, `X1_X5`), `bind` maps the ports of that sheet to the node names of the parent sheet.
#[allow(clippy::too_many_arguments)]
fn walk_netlist(
    lines: &[String],
    path: &str,
    bind: &HashMap<String, String>,
    pins_of: &HashMap<String, (usize, HashSet<String>)>,
    defs: &HashMap<String, SubDef>,
    sheets: &HashMap<String, ()>,
    refs: &HashMap<String, String>,
    out: &mut Member,
    depth: usize,
) {
    if depth > 64 {
        return;
    }
    for line in lines {
        let t: Vec<&str> = line.split_whitespace().collect();
        if t.len() < 2 {
            continue;
        }
        let raw = t[0].to_ascii_uppercase().replace('§', "");
        // a hierarchical block instance: LTspice writes the sheet's own `.subckt` and an X line in the sheet above it
        let inst = if path.is_empty() { raw.clone() } else { format!("{path}_{raw}") };
        if sheets.contains_key(&inst) {
            let toks: Vec<&str> = t.iter().skip(1).filter(|x| !x.contains('=')).copied().collect();
            if toks.is_empty() {
                continue;
            }
            let n = toks.len();
            let defname = toks[n - 1];
            let nodes = &toks[..n - 1];
            let Some(def) = defs.get(&defname.to_ascii_uppercase()) else { continue };
            let mut child: HashMap<String, String> = HashMap::new();
            for (k, port) in def.ports.iter().enumerate() {
                if let Some(node) = nodes.get(k) {
                    child.insert(port.clone(), flat_node(node, path, bind));
                }
            }
            walk_netlist(&def.body, &inst, &child, pins_of, defs, sheets, refs, out, depth + 1);
            continue;
        }
        // an ordinary element: the first n nodes are its pins, n = the SPICE orders its symbol has
        let flat = if path.is_empty() { raw.clone() } else { format!("{raw}_{path}") };
        let (lookup, n, nums) = match pins_of.get(&flat) {
            Some(x) => (flat.as_str(), x.0, &x.1),
            None => {
                let Some((s, x)) = flat.get(1..).and_then(|s| pins_of.get(s).map(|x| (s, x))) else { continue };
                (s, x.0, &x.1)
            }
        };
        let reference = refs.get(lookup).cloned().unwrap_or_else(|| lookup.to_string());
        for (k, node) in t.iter().skip(1).take(n).enumerate() {
            if !nums.contains(&(k + 1).to_string()) {
                continue;
            }
            let ni = out.net(flat_node(node, path, bind));
            out.m.insert((reference.clone(), (k + 1).to_string()), ni);
        }
    }
}

/// Parse an LTspice netlist (`LTspice -netlist x.asc`) into membership: each element line `REF n1 n2 ... rest`, with as
/// many nodes as the schematic's symbol has pins (pin numbers = SPICE order, as `ltspice::read` numbers them). LTspice
/// adds the prefix letter to an instance name that does not start with it (`U1` with prefix X is `XU1`).
///
/// A hierarchical design's netlist carries one `.subckt` per block sheet (its ports in pin order) and one X line per
/// placement; every X line whose instance id matches a sheet path of the imported design is followed into that
/// `.subckt`, its port nodes bound to the X line's nodes, and the parts of the sheet named `<ref>_<block path>` as the
/// reader names them (`R1_X1`, `R1_X1_X5`). A device subcircuit X line (a library `.subckt`) stays an ordinary part.
pub fn parse_ltspice_netlist(text: &str, ir: &Ir) -> (Membership, Vec<String>) {
    // the SPICE-order pins of every part of the imported design, by reference
    let pins_of: HashMap<String, (usize, HashSet<String>)> = ir
        .syms
        .iter()
        .map(|s| {
            let nums: HashSet<String> = s.pins.iter().map(|p| p.number.clone()).collect();
            let max = s.pins.iter().filter_map(|p| p.number.parse::<usize>().ok()).max().unwrap_or(s.pins.len());
            (s.reference.to_ascii_uppercase(), (max, nums))
        })
        .collect();
    let refs: HashMap<String, String> = ir.syms.iter().map(|s| (s.reference.to_ascii_uppercase(), s.reference.clone())).collect();
    // sheets as LTspice places them: the instance id is the block path the reader names the parts with (`X1`, `X1_X5`)
    let sheets: HashMap<String, ()> = ir.sheets.iter().filter(|s| s.parent.is_some()).map(|s| (s.path.trim_matches('/').replace('/', "_").to_ascii_uppercase(), ())).collect();
    // `.subckt` definitions (LTspice writes one for each block sheet) and the top-level element lines
    let mut defs: HashMap<String, SubDef> = HashMap::new();
    let mut top: Vec<String> = Vec::new();
    let mut cur: Option<(String, SubDef)> = None;
    for line in text.lines() {
        let t: Vec<&str> = line.split_whitespace().collect();
        if t.is_empty() {
            continue;
        }
        let k = t[0].to_ascii_lowercase();
        if k == ".subckt" {
            let name = t.get(1).map(|s| s.to_ascii_uppercase()).unwrap_or_default();
            let ports = t.iter().skip(2).filter(|p| !p.contains('=')).map(|p| p.to_ascii_uppercase()).collect();
            cur = Some((name, SubDef { ports, body: Vec::new() }));
            continue;
        }
        if k == ".ends" {
            if let Some((name, d)) = cur.take() {
                if !name.is_empty() {
                    defs.insert(name, d);
                }
            }
            continue;
        }
        if t[0].starts_with(['*', '.', '+']) {
            continue;
        }
        match cur.as_mut() {
            Some((_, d)) => d.body.push(line.to_string()),
            None => top.push(line.to_string()),
        }
    }
    let mut out = Member::default();
    walk_netlist(&top, "", &HashMap::new(), &pins_of, &defs, &sheets, &refs, &mut out, 0);
    (out.m, out.names)
}
