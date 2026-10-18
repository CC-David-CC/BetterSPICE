//! `sw`: manual switches. spst, spdt, dpst, dpdt, momentary push buttons
//! (push_no, push_nc), toggle and slide (2 pins = spst, 3 pins = spdt), DIP
//! banks (dip4, dip8) and rotary switches (com + 2..12 positions).
//!
//! `state` is the lever position (spst/dpst: 1 = closed; spdt/dpdt/toggle/
//! slide: 0 = com-a, 1 = com-b; dip: bit k = switch k+1 on; rotary: position
//! index from 0). Push buttons read `pressed` (falls back to `state`): the
//! UI holds it at 1 while the mouse is down. A change set through
//! `Live::set_param` is applied at the next accepted time point; contacts
//! that open start at once, contacts that close start `tsw` later (break
//! before make) and bounce for `bounce` seconds.

use super::common::*;
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::{Device, DigitalValue};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

pub const VARIANTS: &[&str] = &["spst", "spdt", "dpst", "dpdt", "push_no", "push_nc", "toggle", "slide", "dip4", "dip8", "rotary"];

const P_SPST: &[&str] = &["com", "a"];
const P_SPDT: &[&str] = &["com", "a", "b"];
const P_DPST: &[&str] = &["com1", "a1", "com2", "a2"];
const P_DPDT: &[&str] = &["com1", "a1", "b1", "com2", "a2", "b2"];
const P_DIP: &[&str] = &[
    "com1", "a1", "com2", "a2", "com3", "a3", "com4", "a4", "com5", "a5", "com6", "a6", "com7", "a7", "com8", "a8",
];
const P_ROT: &[&str] = &["com", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10", "p11", "p12"];

pub fn pin_names(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    if kind != "sw" {
        return None;
    }
    Some(match variant {
        Some("spdt") | Some("toggle") | Some("slide") => P_SPDT,
        Some("dpst") => P_DPST,
        Some("dpdt") => P_DPDT,
        Some("dip4") => &P_DIP[..8],
        Some("dip8") => P_DIP,
        Some("rotary") => P_ROT,
        _ => P_SPST,
    })
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    if kind != "sw" {
        return None;
    }
    Some(match variant {
        Some("spdt") => &[3],
        Some("toggle") | Some("slide") => &[2, 3],
        Some("dpst") => &[4],
        Some("dpdt") => &[6],
        Some("dip4") => &[8],
        Some("dip8") => &[16],
        Some("rotary") => &[3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
        _ => &[2],
    })
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    if kind != "sw" {
        return None;
    }
    Some(vec![gt0("ron"), gt0("roff"), range("state", 0.0, 255.0), range("pressed", 0.0, 1.0), ge0("bounce"), gt0("tsw")])
}

/// Number of lever states for a variant with `n` pins.
fn positions(variant: Option<&str>, n: usize) -> u32 {
    match variant {
        Some("dip4") => 16,
        Some("dip8") => 256,
        Some("rotary") => (n.max(2) - 1) as u32,
        _ => 2,
    }
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    if let Some(v) = p.variant.as_deref() {
        if !VARIANTS.contains(&v) {
            out.push(variant_err(p, VARIANTS));
            return;
        }
    }
    let s = p.num("state", 0.0);
    let np = positions(p.variant.as_deref(), p.pins.len());
    if (0.0..=255.0).contains(&s) && (s.fract() != 0.0 || s >= np as f64) {
        out.push(param_err(
            p,
            "state",
            format!("{} (sw {}) parameter state = {} is out of range; allowed 0 to {} (whole numbers).", p.id, p.variant.as_deref().unwrap_or("spst"), fmt(s), np - 1),
            format!("Set {} state to a whole number from 0 to {}.", p.id, np - 1),
        ));
    }
    let (ron, roff) = (p.num("ron", 0.02), p.num("roff", 1e9));
    if ron > 0.0 && roff > 0.0 {
        order_check(p, "ron", ron, "roff", roff, out);
    }
}

pub fn dc_info(p: &Part) -> DcInfo {
    let n = p.pins.len();
    let groups: Vec<Vec<usize>> = match p.variant.as_deref() {
        Some("dpst") | Some("dip4") | Some("dip8") => (0..n / 2).map(|k| vec![2 * k, 2 * k + 1]).collect(),
        Some("dpdt") => vec![vec![0, 1, 2], vec![3, 4, 5]],
        _ => vec![(0..n).collect()],
    };
    DcInfo { groups, vbranches: vec![], ibranches: vec![], optional: vec![] }
}

#[derive(Clone, Copy, Debug)]
enum Rule {
    /// Closed when bit k of the state is set.
    Bit(u32),
    /// Closed when the state equals the value.
    Eq(u32),
}

impl Rule {
    fn closed(self, s: u32) -> bool {
        match self {
            Rule::Bit(k) => (s >> k) & 1 == 1,
            Rule::Eq(v) => s == v,
        }
    }
}

pub struct Sw {
    contacts: Vec<(Contact, Rule, usize, usize)>,
    push: bool,
    state: u32,
    want: u32,
    tsw: f64,
    bounce: f64,
    width: u8,
}

fn read_state(p: &Part, push: bool) -> u32 {
    let s = if push { p.num("pressed", p.num("state", 0.0)) } else { p.num("state", 0.0) };
    s.max(0.0).round() as u32
}

impl Sw {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let var = p.variant.as_deref();
        if let Some(v) = var {
            if !VARIANTS.contains(&v) {
                return Err(variant_err(p, VARIANTS));
            }
        }
        let n = p.nets.len();
        let push = matches!(var, Some("push_no") | Some("push_nc"));
        let state = read_state(p, push);
        let (ron, roff, tsw) = (p.num("ron", 0.02), p.num("roff", 1e9), p.num("tsw", 1e-5));
        // (com, other, rule)
        let mut list: Vec<(usize, usize, Rule)> = Vec::new();
        match var {
            Some("spdt") => list.extend([(0, 1, Rule::Eq(0)), (0, 2, Rule::Eq(1))]),
            Some("toggle") | Some("slide") if n == 3 => list.extend([(0, 1, Rule::Eq(0)), (0, 2, Rule::Eq(1))]),
            Some("dpst") => list.extend([(0, 1, Rule::Bit(0)), (2, 3, Rule::Bit(0))]),
            Some("dpdt") => list.extend([(0, 1, Rule::Eq(0)), (0, 2, Rule::Eq(1)), (3, 4, Rule::Eq(0)), (3, 5, Rule::Eq(1))]),
            Some("push_nc") => list.push((0, 1, Rule::Eq(0))),
            Some("dip4") | Some("dip8") => {
                for k in 0..n / 2 {
                    list.push((2 * k, 2 * k + 1, Rule::Bit(k as u32)));
                }
            }
            Some("rotary") => {
                for k in 1..n {
                    list.push((0, k, Rule::Eq(k as u32 - 1)));
                }
            }
            _ => list.push((0, 1, Rule::Bit(0))),
        }
        let contacts = list
            .into_iter()
            .map(|(a, b, r)| (Contact::new(p.nets[a], p.nets[b], ron, roff, tsw, r.closed(state)), r, a, b))
            .collect();
        let width = match var {
            Some("dip4") => 4,
            Some("dip8") => 8,
            Some("rotary") => 4,
            _ => 1,
        };
        Ok(Box::new(Sw { contacts, push, state, want: state, tsw, bounce: p.num("bounce", 0.0), width }))
    }
}

impl Device for Sw {
    fn setup(&mut self, s: &mut Setup) {
        for (c, _, _, _) in self.contacts.iter_mut() {
            c.setup(s);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        for (c, _, _, _) in &self.contacts {
            c.load(cx);
        }
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        let mut ch = false;
        if self.want != self.state {
            self.state = self.want;
            let s = self.state;
            for (c, r, _, _) in self.contacts.iter_mut() {
                let want = r.closed(s);
                if a.dc {
                    c.set_now(want);
                } else if want != c.closed() {
                    if want {
                        c.go(t + self.tsw, true, self.bounce);
                    } else {
                        c.go(t, false, 0.0);
                    }
                }
            }
            ch = true;
        }
        for (c, _, _, _) in self.contacts.iter_mut() {
            ch |= c.accept(t);
        }
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.contacts.iter().map(|c| c.0.next_breakpoint(t)).fold(f64::INFINITY, f64::min)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        for (c, _, a, b) in &self.contacts {
            let i = c.current(x);
            out[*a] += i;
            out[*b] -= i;
        }
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.state as f64
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        if self.width == 1 {
            out.push(DigitalValue::bit("state", self.state != 0));
        } else {
            out.push(DigitalValue::bus("state", self.width, self.state as u64));
        }
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.want = read_state(p, self.push);
        self.bounce = p.num("bounce", 0.0);
        self.tsw = p.num("tsw", 1e-5);
        let (ron, roff) = (p.num("ron", 0.02), p.num("roff", 1e9));
        for (c, _, _, _) in self.contacts.iter_mut() {
            c.set_r(ron, roff);
        }
        Ok(true)
    }
}
