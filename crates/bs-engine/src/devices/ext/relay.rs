//! `relay` (monostable, all contact forms, reed) and `relay_latch`
//! (bistable, single or dual coil).
//!
//! Coil: R + L as a branch current. The armature follows the coil current
//! with hysteresis: it is energized when |i| >= ipick = vpick / rcoil and
//! released when |i| <= idrop = vdrop / rcoil. Crossings are located as
//! events (to `EVENT_TOL`); the contacts move `t_op` after pick-up and
//! `t_rel` after drop-out (exact breakpoints). Changeover contacts break
//! before make (the closing contact starts after the opening one is open,
//! `tsw` later) and a closing contact bounces for `bounce` seconds.
//!
//! Latching: a coil pulse must keep |i| above ipick for `pulse_min`; then the
//! armature flips (single coil: positive current sets, negative resets;
//! dual: the set coil sets, the reset coil resets) and keeps its state with
//! the coil unpowered. Shorter pulses change nothing.

use super::common::*;
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::{Device, DigitalValue};
use crate::diag::{codes, eng, Diag};
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

pub const RELAY_VARIANTS: &[&str] = &["spst_no", "spst_nc", "spdt", "dpdt", "4pdt", "reed"];
pub const LATCH_VARIANTS: &[&str] = &["single_coil", "dual_coil"];

const P_SPST_NO: &[&str] = &["coil+", "coil-", "com", "no"];
const P_SPST_NC: &[&str] = &["coil+", "coil-", "com", "nc"];
const P_SPDT: &[&str] = &["coil+", "coil-", "com", "no", "nc"];
const P_DPDT: &[&str] = &["coil+", "coil-", "com1", "no1", "nc1", "com2", "no2", "nc2"];
const P_4PDT: &[&str] = &[
    "coil+", "coil-", "com1", "no1", "nc1", "com2", "no2", "nc2", "com3", "no3", "nc3", "com4", "no4", "nc4",
];
const P_LATCH1: &[&str] = &[
    "coil+", "coil-", "com1", "no1", "nc1", "com2", "no2", "nc2", "com3", "no3", "nc3", "com4", "no4", "nc4",
];
const P_LATCH2: &[&str] = &[
    "set+", "set-", "reset+", "reset-", "com1", "no1", "nc1", "com2", "no2", "nc2", "com3", "no3", "nc3", "com4", "no4", "nc4",
];

/// Contact form after the coil pins.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Form {
    No,
    Nc,
    Co,
}

fn relay_layout(variant: Option<&str>) -> (Form, usize) {
    match variant {
        Some("spst_no") | Some("reed") => (Form::No, 1),
        Some("spst_nc") => (Form::Nc, 1),
        Some("dpdt") => (Form::Co, 2),
        Some("4pdt") => (Form::Co, 4),
        _ => (Form::Co, 1),
    }
}

pub fn pin_names(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    Some(match kind {
        "relay" => match variant {
            Some("spst_no") | Some("reed") => P_SPST_NO,
            Some("spst_nc") => P_SPST_NC,
            Some("dpdt") => P_DPDT,
            Some("4pdt") => P_4PDT,
            _ => P_SPDT,
        },
        "relay_latch" => {
            if variant == Some("dual_coil") {
                P_LATCH2
            } else {
                P_LATCH1
            }
        }
        _ => return None,
    })
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    Some(match kind {
        "relay" => match variant {
            Some("spst_no") | Some("reed") | Some("spst_nc") => &[4],
            Some("dpdt") => &[8],
            Some("4pdt") => &[14],
            _ => &[5],
        },
        "relay_latch" => {
            if variant == Some("dual_coil") {
                &[7, 10, 13, 16]
            } else {
                &[5, 8, 11, 14]
            }
        }
        _ => return None,
    })
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    let mut v = vec![
        gt0("vcoil"),
        gt0("rcoil"),
        ge0("lcoil"),
        gt0("vpick"),
        ge0("vdrop"),
        gt0("ron"),
        gt0("roff"),
        ge0("t_op"),
        ge0("t_rel"),
        ge0("bounce"),
        gt0("tsw"),
    ];
    match kind {
        "relay" => {}
        "relay_latch" => {
            v.push(ge0("pulse_min"));
            v.push(range("state", 0.0, 1.0));
        }
        _ => return None,
    }
    Some(v)
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    let allowed = if p.kind == "relay" { RELAY_VARIANTS } else { LATCH_VARIANTS };
    if let Some(v) = p.variant.as_deref() {
        if !allowed.contains(&v) {
            out.push(variant_err(p, allowed));
            return;
        }
    }
    let d = Defaults::of(p);
    let vpick = p.num("vpick", 0.75 * d.vcoil(p));
    let vdrop = p.num("vdrop", 0.1 * d.vcoil(p));
    if vpick > 0.0 {
        order_check(p, "vdrop", vdrop, "vpick", vpick, out);
    }
    let ron = p.num("ron", d.ron);
    let roff = p.num("roff", 1e9);
    if ron > 0.0 && roff > 0.0 {
        order_check(p, "ron", ron, "roff", roff, out);
    }
}

pub fn dc_info(p: &Part) -> DcInfo {
    let n = p.pins.len();
    let ncoil = if p.kind == "relay_latch" && p.variant.as_deref() == Some("dual_coil") { 2 } else { 1 };
    let mut groups = vec![vec![0, 1]];
    if ncoil == 2 {
        groups.push(vec![2, 3]);
    }
    let first = 2 * ncoil;
    let per = if p.kind == "relay" {
        match relay_layout(p.variant.as_deref()).0 {
            Form::Co => 3,
            _ => 2,
        }
    } else {
        3
    };
    let mut k = first;
    while k + per <= n {
        groups.push((k..k + per).collect());
        k += per;
    }
    DcInfo { groups, vbranches: vec![], ibranches: vec![], optional: vec![] }
}

/// Variant defaults (reed relays are small and fast).
struct Defaults {
    vcoil: f64,
    rcoil: f64,
    lcoil: f64,
    ron: f64,
    t_op: f64,
    t_rel: f64,
}

impl Defaults {
    fn of(p: &Part) -> Defaults {
        if p.kind == "relay" && p.variant.as_deref() == Some("reed") {
            Defaults { vcoil: 5.0, rcoil: 500.0, lcoil: 0.005, ron: 0.1, t_op: 0.5e-3, t_rel: 0.1e-3 }
        } else {
            Defaults { vcoil: 5.0, rcoil: 70.0, lcoil: 0.05, ron: 0.05, t_op: 5e-3, t_rel: 3e-3 }
        }
    }
    fn vcoil(&self, p: &Part) -> f64 {
        p.num("vcoil", self.vcoil)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Mono,
    Latch1,
    Latch2,
}

pub struct Relay {
    id: String,
    kind: Kind,
    coils: Vec<Coil>,
    /// (contact, is_no, com pin, other pin)
    contacts: Vec<(Contact, bool, usize, usize)>,
    vcoil: f64,
    ipick: f64,
    idrop: f64,
    t_op: f64,
    t_rel: f64,
    bounce: f64,
    tsw: f64,
    pulse_min: f64,
    /// Per coil: 0 = released, +1 / -1 = energized with that current sign.
    energized: [i8; 2],
    /// Time each coil became energized.
    since: [f64; 2],
    /// Armature state (true = operated / set: NO contacts closed).
    operated: bool,
    /// Pending latch check: (time, target).
    check: Option<(f64, bool)>,
    /// Pending armature move: (time, target).
    pend: Option<(f64, bool)>,
    warned: bool,
    diags: Vec<Diag>,
}

impl Relay {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let latch = p.kind == "relay_latch";
        let allowed = if latch { LATCH_VARIANTS } else { RELAY_VARIANTS };
        if let Some(v) = p.variant.as_deref() {
            if !allowed.contains(&v) {
                return Err(variant_err(p, allowed));
            }
        }
        let kind = match (latch, p.variant.as_deref()) {
            (false, _) => Kind::Mono,
            (true, Some("dual_coil")) => Kind::Latch2,
            (true, _) => Kind::Latch1,
        };
        let d = Defaults::of(p);
        let vcoil = d.vcoil(p);
        let rcoil = p.num("rcoil", d.rcoil);
        let lcoil = p.num("lcoil", d.lcoil);
        let vpick = p.num("vpick", 0.75 * vcoil);
        let vdrop = p.num("vdrop", 0.1 * vcoil);
        let ron = p.num("ron", d.ron);
        let roff = p.num("roff", 1e9);
        let tsw = p.num("tsw", 1e-5);
        let bounce = p.num("bounce", 0.0);
        let nc = if kind == Kind::Latch2 { 2 } else { 1 };
        let mut coils = vec![Coil::new(p.nets[0], p.nets[1], rcoil, lcoil)];
        if nc == 2 {
            coils.push(Coil::new(p.nets[2], p.nets[3], rcoil, lcoil));
        }
        let state0 = latch && p.num("state", 0.0) >= 0.5;
        let (form, _) = if latch { (Form::Co, 0) } else { relay_layout(p.variant.as_deref()) };
        let per = if form == Form::Co { 3 } else { 2 };
        let mut contacts = Vec::new();
        let mut k = 2 * nc;
        while k + per <= p.nets.len() {
            let com = k;
            match form {
                Form::No => contacts.push((Contact::new(p.nets[com], p.nets[com + 1], ron, roff, tsw, state0), true, com, com + 1)),
                Form::Nc => contacts.push((Contact::new(p.nets[com], p.nets[com + 1], ron, roff, tsw, !state0), false, com, com + 1)),
                Form::Co => {
                    contacts.push((Contact::new(p.nets[com], p.nets[com + 1], ron, roff, tsw, state0), true, com, com + 1));
                    contacts.push((Contact::new(p.nets[com], p.nets[com + 2], ron, roff, tsw, !state0), false, com, com + 2));
                }
            }
            k += per;
        }
        Ok(Box::new(Relay {
            id: p.id.clone(),
            kind,
            coils,
            contacts,
            vcoil,
            ipick: vpick / rcoil,
            idrop: vdrop / rcoil,
            t_op: p.num("t_op", d.t_op),
            t_rel: p.num("t_rel", d.t_rel),
            bounce,
            tsw,
            pulse_min: p.num("pulse_min", 10e-3),
            energized: [0; 2],
            since: [0.0; 2],
            operated: state0,
            check: None,
            pend: None,
            warned: false,
            diags: Vec::new(),
        }))
    }

    /// Hysteretic coil classification at current `i` given the previous class.
    fn class(&self, i: f64, prev: i8) -> i8 {
        let a = i.abs();
        let s = if i >= 0.0 { 1 } else { -1 };
        if a >= self.ipick {
            s
        } else if a <= self.idrop {
            0
        } else if prev != 0 && s != prev {
            // sign flipped while above drop level: treat as released
            0
        } else {
            prev
        }
    }

    fn move_contacts_now(&mut self) {
        let op = self.operated;
        for (c, is_no, _, _) in self.contacts.iter_mut() {
            c.set_now(*is_no == op);
        }
    }

    fn move_contacts(&mut self, t: f64) {
        let op = self.operated;
        let (tsw, bounce) = (self.tsw, self.bounce);
        for (c, is_no, _, _) in self.contacts.iter_mut() {
            let want = *is_no == op;
            if want {
                // break before make: start after the other side is open
                c.go(t + tsw, true, bounce);
            } else {
                c.go(t, false, 0.0);
            }
        }
    }

    fn target_for(&self, coil: usize, sign: i8) -> bool {
        match self.kind {
            Kind::Mono => true,
            Kind::Latch1 => sign > 0,
            Kind::Latch2 => coil == 0,
        }
    }
}

impl Device for Relay {
    fn setup(&mut self, s: &mut Setup) {
        let nc = self.coils.len();
        for (k, c) in self.coils.iter_mut().enumerate() {
            c.setup(s, if nc == 1 { "coil" } else if k == 0 { "set coil" } else { "reset coil" });
        }
        for (c, _, _, _) in self.contacts.iter_mut() {
            c.setup(s);
        }
    }

    fn load(&mut self, cx: &mut LoadCtx) {
        for c in &self.coils {
            c.load(cx);
        }
        for (c, _, _, _) in &self.contacts {
            c.load(cx);
        }
    }

    fn event(&self, a: &AcceptCtx) -> bool {
        if a.dc {
            return false;
        }
        self.coils.iter().enumerate().any(|(k, c)| self.class(c.i(a.x), self.energized[k]) != self.energized[k])
    }

    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        let mut changed = false;
        // overvoltage warning (once)
        if !self.warned {
            for c in &self.coils {
                let v = a.x[c.a] - a.x[c.b];
                if v.abs() > 1.5 * self.vcoil {
                    self.warned = true;
                    self.diags.push(
                        Diag::warning(
                            codes::E_PARAM,
                            format!(
                                "{} coil sees {}, more than 1.5 x its rated vcoil = {}.",
                                self.id,
                                eng(v.abs(), "V"),
                                eng(self.vcoil, "V")
                            ),
                            format!("Drive {} with about {} or pick a relay rated for the supply.", self.id, eng(self.vcoil, "V")),
                        )
                        .with_parts([self.id.clone()])
                        .at_time(t),
                    );
                    break;
                }
            }
        }
        for k in 0..self.coils.len() {
            let cl = self.class(self.coils[k].i(a.x), self.energized[k]);
            if cl == self.energized[k] {
                continue;
            }
            self.energized[k] = cl;
            self.since[k] = t;
            changed = true;
            if a.dc {
                match self.kind {
                    Kind::Mono => self.operated = cl != 0,
                    _ if cl != 0 => self.operated = self.target_for(k, cl),
                    _ => {}
                }
                continue;
            }
            match self.kind {
                Kind::Mono => {
                    let target = cl != 0;
                    let delay = if target { self.t_op } else { self.t_rel };
                    self.pend = if target == self.operated { None } else { Some((t + delay, target)) };
                }
                _ => {
                    if cl != 0 {
                        let target = self.target_for(k, cl);
                        self.check = Some((t + self.pulse_min, target));
                    } else {
                        // pulse ended: a pending check from this coil fails
                        let other = 1 - k.min(1);
                        let other_on = self.coils.len() == 2 && self.energized[other] != 0;
                        if !other_on {
                            self.check = None;
                        }
                    }
                }
            }
        }
        if a.dc {
            if changed {
                self.move_contacts_now();
                self.check = None;
                self.pend = None;
            }
            for (c, _, _, _) in self.contacts.iter_mut() {
                c.accept(t);
            }
            return changed;
        }
        let eps = 1e-15 + t.abs() * 1e-13;
        if let Some((tc, target)) = self.check {
            if t >= tc - eps {
                self.check = None;
                if target != self.operated {
                    // contacts move t_op after the pulse began, at the earliest now
                    let k = if self.kind == Kind::Latch2 && !target { 1 } else { 0 };
                    let tm = (self.since[k] + self.t_op).max(t);
                    self.pend = Some((tm, target));
                }
                changed = true;
            }
        }
        if let Some((tm, target)) = self.pend {
            if t >= tm - eps {
                self.pend = None;
                if target != self.operated {
                    self.operated = target;
                    self.move_contacts(t);
                }
                changed = true;
            }
        }
        for (c, _, _, _) in self.contacts.iter_mut() {
            changed |= c.accept(t);
        }
        changed
    }

    fn has_breakpoints(&self) -> bool {
        true
    }

    fn next_breakpoint(&self, t: f64) -> f64 {
        let mut b = f64::INFINITY;
        if let Some((tc, _)) = self.check {
            if tc > t {
                b = b.min(tc);
            }
        }
        if let Some((tm, _)) = self.pend {
            if tm > t {
                b = b.min(tm);
            }
        }
        for (c, _, _, _) in &self.contacts {
            b = b.min(c.next_breakpoint(t));
        }
        b
    }

    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        for (k, c) in self.coils.iter().enumerate() {
            let i = c.i(x);
            out[2 * k] += i;
            out[2 * k + 1] -= i;
        }
        for (c, _, com, other) in &self.contacts {
            let i = c.current(x);
            out[*com] += i;
            out[*other] -= i;
        }
    }

    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.operated as u8 as f64
    }

    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("coil", self.energized.iter().any(|&e| e != 0)));
        out.push(DigitalValue::bit("state", self.operated));
    }

    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }

    fn save(&self) -> Vec<f64> {
        vec![self.operated as u8 as f64, self.energized[0] as f64, self.energized[1] as f64]
    }

    fn restore(&mut self, s: &[f64]) {
        if let Some(&o) = s.first() {
            self.operated = o != 0.0;
            self.move_contacts_now();
        }
        if s.len() >= 3 {
            self.energized = [s[1] as i8, s[2] as i8];
        }
    }
}
