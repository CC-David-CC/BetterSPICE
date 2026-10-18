//! Geometric netlisting of the intermediate schematic with union-find, following KiCad's rules:
//! wire endpoints, pins, labels and junctions on the same point connect; a junction, a wire endpoint, a
//! pin or a label lying on the interior of a wire connects to it; labels join by name (local: per sheet
//! instance, global and power: everywhere), hierarchical labels join the matching sheet pin on the parent,
//! hidden power-input pins join the global net named after the pin.

use std::collections::{BTreeMap, HashMap};

use crate::ir::*;

pub struct Uf {
    p: Vec<usize>,
}
impl Uf {
    pub fn new() -> Uf {
        Uf { p: Vec::new() }
    }
    pub fn add(&mut self) -> usize {
        self.p.push(self.p.len());
        self.p.len() - 1
    }
    pub fn find(&mut self, mut x: usize) -> usize {
        while self.p[x] != x {
            self.p[x] = self.p[self.p[x]];
            x = self.p[x];
        }
        x
    }
    pub fn union(&mut self, a: usize, b: usize) {
        let (a, b) = (self.find(a), self.find(b));
        if a != b {
            self.p[a.max(b)] = a.min(b);
        }
    }
}

impl Default for Uf {
    fn default() -> Self {
        Uf::new()
    }
}

#[derive(Clone, Debug, Default)]
pub struct Net {
    /// Display / label name, unique within the netlist.
    pub name: String,
    /// True when the net carries an explicit name (label, power symbol, sheet pin).
    pub named: bool,
    /// Ground net (joined to node 0 in the simulation).
    pub ground: bool,
    /// (sym index, pin index) members.
    pub pins: Vec<(usize, usize)>,
    /// All names seen on the net (priority, name).
    pub aliases: Vec<String>,
}

#[derive(Clone, Debug, Default)]
pub struct Netlist {
    pub nets: Vec<Net>,
    /// Net of each pin: `pin_net[sym][pin]`.
    pub pin_net: Vec<Vec<usize>>,
    /// Net of every connection point (sheet, point).
    pub point_net: HashMap<(usize, Pt), usize>,
}

/// Names that mean "ground" (case-insensitive).
pub fn is_ground_name(n: &str) -> bool {
    let u = n.trim().trim_start_matches('/').to_ascii_uppercase();
    matches!(u.as_str(), "GND" | "0" | "GNDREF" | "EARTH" | "AGND" | "DGND" | "PGND" | "GNDA" | "GNDD" | "GNDPWR" | "SGND" | "GND0" | "GROUND" | "CGND" | "PE" | "GNDS")
}

fn on_segment(p: Pt, a: Pt, b: Pt) -> bool {
    // strictly inside the segment (endpoints excluded)
    if p == a || p == b {
        return false;
    }
    let (px, py) = (p.0 as i128, p.1 as i128);
    let (ax, ay, bx, by) = (a.0 as i128, a.1 as i128, b.0 as i128, b.1 as i128);
    let cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    if cross != 0 {
        return false;
    }
    px >= ax.min(bx) && px <= ax.max(bx) && py >= ay.min(by) && py <= ay.max(by)
}

pub fn build(ir: &Ir) -> Netlist {
    let mut uf = Uf::new();
    let mut pt_id: HashMap<(usize, Pt), usize> = HashMap::new();
    fn id(pt_id: &mut HashMap<(usize, Pt), usize>, uf: &mut Uf, k: (usize, Pt)) -> usize {
        *pt_id.entry(k).or_insert_with(|| uf.add())
    }

    // wires: endpoints join
    for w in &ir.wires {
        let a = id(&mut pt_id, &mut uf, (w.sheet, w.a));
        let b = id(&mut pt_id, &mut uf, (w.sheet, w.b));
        uf.union(a, b);
    }
    // segment index per sheet: horizontal by y, vertical by x, others in a list
    let mut hz: HashMap<(usize, i64), Vec<usize>> = HashMap::new();
    let mut vt: HashMap<(usize, i64), Vec<usize>> = HashMap::new();
    let mut diag: HashMap<usize, Vec<usize>> = HashMap::new();
    for (i, w) in ir.wires.iter().enumerate() {
        if w.a.1 == w.b.1 {
            hz.entry((w.sheet, w.a.1)).or_default().push(i);
        } else if w.a.0 == w.b.0 {
            vt.entry((w.sheet, w.a.0)).or_default().push(i);
        } else {
            diag.entry(w.sheet).or_default().push(i);
        }
    }
    let attach = |uf: &mut Uf, pid: usize, sheet: usize, p: Pt, pt_id: &HashMap<(usize, Pt), usize>| {
        let mut hits: Vec<usize> = Vec::new();
        if let Some(v) = hz.get(&(sheet, p.1)) {
            hits.extend(v.iter().copied().filter(|&i| on_segment(p, ir.wires[i].a, ir.wires[i].b)));
        }
        if let Some(v) = vt.get(&(sheet, p.0)) {
            hits.extend(v.iter().copied().filter(|&i| on_segment(p, ir.wires[i].a, ir.wires[i].b)));
        }
        if let Some(v) = diag.get(&sheet) {
            hits.extend(v.iter().copied().filter(|&i| on_segment(p, ir.wires[i].a, ir.wires[i].b)));
        }
        for i in hits {
            let a = pt_id[&(sheet, ir.wires[i].a)];
            uf.union(pid, a);
        }
    };
    // connection points that attach to wire interiors
    let mut cps: Vec<(usize, Pt)> = Vec::new();
    for w in &ir.wires {
        cps.push((w.sheet, w.a));
        cps.push((w.sheet, w.b));
    }
    for &(s, p) in &ir.junctions {
        cps.push((s, p));
    }
    for l in &ir.labels {
        cps.push((l.sheet, l.at));
    }
    for s in &ir.syms {
        for p in &s.pins {
            cps.push((s.sheet, p.at));
        }
    }
    for &(s, p) in &cps {
        id(&mut pt_id, &mut uf, (s, p));
    }
    for &(s, p) in &cps {
        let pid = pt_id[&(s, p)];
        attach(&mut uf, pid, s, p, &pt_id);
    }

    // name keys
    let mut keys: HashMap<String, usize> = HashMap::new();
    let mut key = |uf: &mut Uf, k: String| -> usize { *keys.entry(k).or_insert_with(|| uf.add()) };
    // which point ids carry which names (priority, display)
    let mut names: Vec<(usize, u8, String)> = Vec::new();
    for l in &ir.labels {
        let pid = pt_id[&(l.sheet, l.at)];
        match &l.kind {
            LabelKind::Local => {
                let k = key(&mut uf, format!("L|{}|{}", l.sheet, l.name));
                uf.union(pid, k);
                let disp = if ir.sheets[l.sheet].parent.is_none() { l.name.clone() } else { format!("{}{}", ir.sheets[l.sheet].path, l.name) };
                names.push((pid, 3, disp));
            }
            LabelKind::Global => {
                let k = key(&mut uf, format!("G|{}", l.name));
                uf.union(pid, k);
                names.push((pid, 1, l.name.clone()));
            }
            LabelKind::Hier => {
                let k = key(&mut uf, format!("H|{}|{}", l.sheet, l.name));
                uf.union(pid, k);
                let disp = format!("{}{}", ir.sheets[l.sheet].path, l.name);
                names.push((pid, 4, disp));
            }
            LabelKind::SheetPin { child } => {
                let k = key(&mut uf, format!("H|{}|{}", child, l.name));
                uf.union(pid, k);
                let disp = if ir.sheets[l.sheet].parent.is_none() { l.name.clone() } else { format!("{}{}", ir.sheets[l.sheet].path, l.name) };
                names.push((pid, 3, disp));
            }
        }
    }
    for s in &ir.syms {
        if let Some(pk) = &s.power {
            let nm = if !s.value.trim().is_empty() { s.value.clone() } else { s.pins.first().map(|p| p.name.clone()).unwrap_or_default() };
            for p in s.pins.iter().filter(|p| p.etype == "power_in") {
                let pid = pt_id[&(s.sheet, p.at)];
                let k = match pk {
                    PowerKind::Global => key(&mut uf, format!("G|{nm}")),
                    PowerKind::Local => key(&mut uf, format!("L|{}|{nm}", s.sheet)),
                };
                uf.union(pid, k);
                names.push((pid, 0, nm.clone()));
            }
        } else {
            for p in &s.pins {
                if p.hidden && p.etype == "power_in" && !p.name.trim().is_empty() && p.name != "~" {
                    let pid = pt_id[&(s.sheet, p.at)];
                    let k = key(&mut uf, format!("G|{}", p.name));
                    uf.union(pid, k);
                    names.push((pid, 2, p.name.clone()));
                }
            }
        }
    }
    // explicit wire nets (EasyEDA V3)
    for w in &ir.wires {
        if let Some(n) = &w.net {
            if !n.is_empty() {
                let pid = pt_id[&(w.sheet, w.a)];
                let k = key(&mut uf, format!("G|{n}"));
                uf.union(pid, k);
                names.push((pid, 1, n.clone()));
            }
        }
    }

    // assign net ids: every root that has a pin, a wire or a name
    let mut root_net: BTreeMap<usize, usize> = BTreeMap::new();
    let mut nl = Netlist::default();
    let mut new_net = |root: usize, nets: &mut Vec<Net>| -> usize {
        *root_net.entry(root).or_insert_with(|| {
            nets.push(Net::default());
            nets.len() - 1
        })
    };
    for (si, s) in ir.syms.iter().enumerate() {
        let mut v = Vec::new();
        for (pi, p) in s.pins.iter().enumerate() {
            let r = uf.find(pt_id[&(s.sheet, p.at)]);
            let n = new_net(r, &mut nl.nets);
            nl.nets[n].pins.push((si, pi));
            v.push(n);
        }
        nl.pin_net.push(v);
    }
    let all_pts: Vec<((usize, Pt), usize)> = pt_id.iter().map(|(k, v)| (*k, *v)).collect();
    for (k, pid) in all_pts {
        let r = uf.find(pid);
        let n = new_net(r, &mut nl.nets);
        nl.point_net.insert(k, n);
    }
    // names
    let rev: HashMap<usize, (usize, Pt)> = pt_id.iter().map(|(k, v)| (*v, *k)).collect();
    let mut best: HashMap<usize, (u8, String)> = HashMap::new();
    for (pid, prio, nm) in names {
        let n = nl.point_net[&rev[&pid]];
        nl.nets[n].aliases.push(nm.clone());
        let e = best.entry(n).or_insert((u8::MAX, String::new()));
        if prio < e.0 || (prio == e.0 && nm < e.1) {
            *e = (prio, nm);
        }
    }
    let mut used: HashMap<String, usize> = HashMap::new();
    for i in 0..nl.nets.len() {
        let (named, base) = match best.get(&i) {
            Some((_, n)) => (true, clean_name(n)),
            None => (false, String::new()),
        };
        let base = if base.is_empty() { format!("N{}", i + 1) } else { base };
        let mut nm = base.clone();
        let mut k = 2;
        while used.contains_key(&nm) {
            nm = format!("{base}_{k}");
            k += 1;
        }
        used.insert(nm.clone(), i);
        nl.nets[i].ground = nl.nets[i].aliases.iter().any(|a| is_ground_name(a));
        nl.nets[i].name = nm;
        nl.nets[i].named = named;
        nl.nets[i].aliases.sort();
        nl.nets[i].aliases.dedup();
    }
    nl
}
