//! `relay` (DEVICES_EXT A1) and `relay_latch` (A2).
//!
//! Coil: `rcoil` in series with `L(a) = lcoil + (lcoil_closed - lcoil) a`
//! as a branch current (exact R + L, flux state L(a) i). Pick and drop are
//! judged on the coil current with hysteresis (ipick = vpick/rcoil,
//! idrop = vdrop/rcoil); crossings are located as events. The armature `a`
//! (common::Armature) travels from 0 to 1 in t_up while picked and from 1 to 0
//! in t_dn when dropped. A contact makes at the end of the travel that closes
//! it (NO at a = 1, NC at a = 0) and breaks early in the travel that opens it
//! (NC above a = 0.4, NO below a = 0.95), so a form-C pole breaks before it
//! makes. A relay with one contact form (A or B) switches it at the travel
//! ends both ways. A pulse shorter than the travel reverses the armature before
//! the contact makes. Every closing bounces when `bounce` > 0.
//!
//! `t_op` and `t_rel` are the datasheet operate and release times (Omron,
//! Panasonic, TE): from rated voltage applied to the coil, or coil power removed
//! with nothing across the coil, until the last contact has switched, bounce not
//! included. The coil current first rises to ipick, which takes
//! t_rise = lcoil/rcoil ln(vcoil/(vcoil - vpick)) at rated voltage and datasheet
//! rcoil, so t_up = t_op - t_rise (at least 0.1 t_op). A disconnected coil drops
//! at once, so t_dn = t_rel. Latching relays: t_up = t_dn = t_op - t_rise (set and
//! reset time). Another drive voltage, a hot coil, a suppression diode or a
//! source that keeps the coil shorted change the current rise or decay, and the
//! contact times follow from the circuit.
//!
//! Latching: a coil current >= ipick drives the armature (single coil:
//! sign selects set / reset; dual coil: set or reset coil, wrong polarity
//! does nothing). When the drive stops mid-travel the magnet finishes the
//! move to the nearer end (a >= 0.5 -> 1). Both coils at once: no movement
//! and W_LATCH_BOTH. A switch on a pulse shorter than `pulse_min` gives
//! W_LATCH_MARGIN. With no coil current the state holds indefinitely; a
//! `state` edit (click) toggles it like the test lever.

use super::common::*;
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::{Device, DigitalValue};
use crate::diag::{eng, Diag};
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};
use crate::math::CrMath as _;

pub const RELAY_VARIANTS: &[&str] = &["spdt", "spst_no", "spst_nc", "dpst_no", "dpdt", "4pdt", "reed"];
pub const LATCH_VARIANTS: &[&str] = &["single_coil", "single_coil_2p", "dual_coil", "dual_coil_2p"];

const P_SPST_NO: &[&str] = &["coil+", "coil-", "com", "no"];
const P_SPST_NC: &[&str] = &["coil+", "coil-", "com", "nc"];
const P_SPDT: &[&str] = &["coil+", "coil-", "com", "no", "nc"];
const P_DPST_NO: &[&str] = &["coil+", "coil-", "com1", "no1", "com2", "no2"];
const P_DPDT: &[&str] = &["coil+", "coil-", "com1", "no1", "nc1", "com2", "no2", "nc2"];
const P_4PDT: &[&str] = &[
    "coil+", "coil-", "com1", "no1", "nc1", "com2", "no2", "nc2", "com3", "no3", "nc3", "com4", "no4", "nc4",
];
const P_DUAL: &[&str] = &["set+", "set-", "reset+", "reset-", "com", "no", "nc"];
const P_DUAL_2P: &[&str] = &["set+", "set-", "reset+", "reset-", "com1", "no1", "nc1", "com2", "no2", "nc2"];

/// Contact form after the coil pins.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Form {
    No,
    Nc,
    Co,
}

/// (form, poles, coils)
fn layout(kind: &str, variant: Option<&str>) -> (Form, usize, usize) {
    if kind == "relay_latch" {
        return match variant {
            Some("single_coil_2p") => (Form::Co, 2, 1),
            Some("dual_coil") => (Form::Co, 1, 2),
            Some("dual_coil_2p") => (Form::Co, 2, 2),
            _ => (Form::Co, 1, 1),
        };
    }
    match variant {
        Some("spst_no") | Some("reed") => (Form::No, 1, 1),
        Some("spst_nc") => (Form::Nc, 1, 1),
        Some("dpst_no") => (Form::No, 2, 1),
        Some("dpdt") => (Form::Co, 2, 1),
        Some("4pdt") => (Form::Co, 4, 1),
        _ => (Form::Co, 1, 1),
    }
}

pub fn pin_names(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    Some(match kind {
        "relay" => match variant {
            Some("spst_no") | Some("reed") => P_SPST_NO,
            Some("spst_nc") => P_SPST_NC,
            Some("dpst_no") => P_DPST_NO,
            Some("dpdt") => P_DPDT,
            Some("4pdt") => P_4PDT,
            _ => P_SPDT,
        },
        "relay_latch" => match variant {
            Some("single_coil_2p") => P_DPDT,
            Some("dual_coil") => P_DUAL,
            Some("dual_coil_2p") => P_DUAL_2P,
            _ => P_SPDT,
        },
        _ => return None,
    })
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    Some(match pin_names(kind, variant)?.len() {
        4 => &[4],
        5 => &[5],
        6 => &[6],
        7 => &[7],
        8 => &[8],
        10 => &[10],
        _ => &[14],
    })
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    let mut v = vec![
        gt0("vcoil"),
        gt0("rcoil"),
        gt0("ron"),
        ge0("t_op"),
        gt0("vpick"),
        ge0("lcoil"),
        gt0("roff"),
        ge0("bounce"),
        gt0("imax"),
        range("state", 0.0, 1.0),
    ];
    match kind {
        "relay" => v.extend([ge0("t_rel"), ge0("vdrop"), ge0("lcoil_closed"), range("diode", 0.0, 1.0), range("polar", 0.0, 1.0), gt0("vmax")]),
        "relay_latch" => v.push(ge0("pulse_min")),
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
    let vcoil = p.num("vcoil", d.vcoil);
    if p.kind == "relay" {
        let vpick = p.num("vpick", 0.75 * vcoil);
        let vdrop = p.num("vdrop", 0.1 * vcoil);
        if vpick > 0.0 && vdrop >= 0.0 {
            order_check(p, "vdrop", vdrop, "vpick", vpick, out);
        }
    }
    let ron = p.num("ron", d.ron);
    let roff = p.num("roff", 1e9);
    if ron > 0.0 && roff > 0.0 {
        order_check(p, "ron", ron, "roff", roff, out);
    }
}

pub fn dc_info(p: &Part) -> DcInfo {
    let n = p.pins.len();
    let (form, poles, coils) = layout(&p.kind, p.variant.as_deref());
    let mut groups = vec![vec![0, 1]];
    if coils == 2 {
        groups.push(vec![2, 3]);
    }
    let per = if form == Form::Co { 3 } else { 2 };
    for k in 0..poles {
        let s = 2 * coils + per * k;
        if s + per <= n {
            groups.push((s..s + per).collect());
        }
    }
    DcInfo { groups, vbranches: vec![], ibranches: vec![], optional: vec![] }
}

/// Variant defaults.
struct Defaults {
    vcoil: f64,
    rcoil: f64,
    lcoil: f64,
    ron: f64,
    t_op: f64,
    t_rel: f64,
    imax: f64,
}

impl Defaults {
    fn of(p: &Part) -> Defaults {
        if p.kind == "relay_latch" {
            Defaults { vcoil: 5.0, rcoil: 125.0, lcoil: 0.03, ron: 0.05, t_op: 3e-3, t_rel: 3e-3, imax: 2.0 }
        } else if p.variant.as_deref() == Some("reed") {
            Defaults { vcoil: 5.0, rcoil: 500.0, lcoil: 5e-3, ron: 0.15, t_op: 0.5e-3, t_rel: 0.1e-3, imax: 0.5 }
        } else {
            Defaults { vcoil: 5.0, rcoil: 70.0, lcoil: 0.05, ron: 0.05, t_op: 5e-3, t_rel: 3e-3, imax: 10.0 }
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Mono,
    Latch1,
    Latch2,
}

struct Pole {
    c: Contact,
    is_no: bool,
    com: usize,
    other: usize,
}

pub struct Relay {
    id: String,
    kind: Kind,
    coils: Vec<Coil>,
    lc_extra: f64,
    diode: Option<Led>,
    poles: Vec<Pole>,
    arm: Armature,
    /// One contact form (A or B): it switches at the travel ends both ways.
    single: bool,
    vcoil: f64,
    ipick: f64,
    idrop: f64,
    /// Only positive coil current operates (polar or diode).
    signed: bool,
    bounce: f64,
    pulse_min: f64,
    imax: f64,
    vmax: f64,
    /// Per coil: 0 = not driving, +1 / -1 = current above pick with that sign.
    energized: [i8; 2],
    /// Start of the present drive pulse and the stable end it started from.
    pulse_t0: f64,
    pulse_t1: f64,
    pulse_from: bool,
    /// Manual toggle requested through `state` (latching relays).
    want_toggle: Option<bool>,
    warned: [bool; 4],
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
        let (form, npoles, ncoils) = layout(&p.kind, p.variant.as_deref());
        let kind = match (latch, ncoils) {
            (false, _) => Kind::Mono,
            (true, 2) => Kind::Latch2,
            _ => Kind::Latch1,
        };
        let d = Defaults::of(p);
        let vcoil = p.num("vcoil", d.vcoil);
        let rcoil = p.num("rcoil", d.rcoil);
        // the coil is copper: its resistance at the coil temperature (the datasheet value holds at tnom); the pick-up and drop-out currents stay those of the datasheet voltages at the datasheet resistance
        let rcoil_hot = if p.has("tc_coil") { rcoil * (1.0 + p.num("tc_coil", 0.0) * (p.num("temp", 25.0) - p.num("tnom", 25.0))) } else { rcoil };
        let lcoil = p.num("lcoil", d.lcoil);
        let lcc = if latch { lcoil } else { p.num("lcoil_closed", 1.5 * lcoil) };
        let vpick = p.num("vpick", 0.75 * vcoil);
        let vdrop = if latch { 0.0 } else { p.num("vdrop", 0.1 * vcoil) };
        let ron = p.num("ron", d.ron);
        let roff = p.num("roff", 1e9);
        let t_op = p.num("t_op", d.t_op);
        let t_rel = if latch { t_op } else { p.num("t_rel", d.t_rel) };
        // datasheet operate time = coil current rise to ipick at rated voltage (datasheet rcoil, open-armature lcoil) +
        // armature travel to the last operate event; release time = travel to the last release event (the current of a
        // disconnected coil drops at once). Latching set / reset times: the same.
        let t_rise = if lcoil <= 0.0 {
            0.0
        } else if vpick < vcoil {
            lcoil / rcoil * (vcoil / (vcoil - vpick)).cr_ln()
        } else {
            f64::INFINITY
        };
        // the last contact of each direction switches at the end of the travel (sync_contacts)
        let t_up = (t_op - t_rise).max(0.1 * t_op);
        let t_dn = if latch { t_up } else { t_rel };
        let state0 = p.num("state", 0.0) >= 0.5;
        let a0 = if state0 { 1.0 } else { 0.0 };
        let mut coils = vec![Coil::new(p.nets[0], p.nets[1], rcoil_hot, lcoil)];
        if ncoils == 2 {
            coils.push(Coil::new(p.nets[2], p.nets[3], rcoil_hot, lcoil));
        }
        let with_diode = !latch && p.num("diode", 0.0) >= 0.5;
        // suppression diode: anode coil-, cathode coil+ (is 1e-12, n 1.8)
        let diode = with_diode.then(|| Led::with_is(p.nets[1], p.nets[0], 1e-12, 1.8));
        let per = if form == Form::Co { 3 } else { 2 };
        let mut poles = Vec::new();
        for k in 0..npoles {
            let com = 2 * ncoils + per * k;
            let mk = |o: usize, is_no: bool| Pole {
                c: Contact::new(p.nets[com], p.nets[o], ron, roff, T_EDGE, if is_no { a0 > NO_LEVEL } else { a0 < NC_LEVEL }),
                is_no,
                com,
                other: o,
            };
            match form {
                Form::No => poles.push(mk(com + 1, true)),
                Form::Nc => poles.push(mk(com + 1, false)),
                Form::Co => {
                    poles.push(mk(com + 1, true));
                    poles.push(mk(com + 2, false));
                }
            }
        }
        Ok(Box::new(Relay {
            id: p.id.clone(),
            kind,
            coils,
            lc_extra: lcc - lcoil,
            diode,
            poles,
            arm: Armature::new(a0, t_up, t_dn),
            single: form != Form::Co,
            vcoil,
            ipick: vpick / rcoil,
            idrop: vdrop / rcoil,
            signed: kind == Kind::Latch2 || with_diode || (!latch && p.num("polar", 0.0) >= 0.5),
            bounce: p.num("bounce", 0.0),
            pulse_min: p.num("pulse_min", 10e-3),
            imax: p.num("imax", d.imax),
            vmax: p.num("vmax", 250.0),
            energized: [0; 2],
            pulse_t0: 0.0,
            pulse_t1: 0.0,
            pulse_from: state0,
            want_toggle: None,
            warned: [false; 4],
            diags: Vec::new(),
        }))
    }

    /// Hysteretic coil classification at current `i` given the previous class.
    fn class(&self, i: f64, prev: i8) -> i8 {
        let i = if self.signed { i.max(0.0) } else { i };
        let a = i.abs();
        let s = if i >= 0.0 { 1 } else { -1 };
        if a >= self.ipick {
            s
        } else if a <= self.idrop || (self.kind != Kind::Mono) {
            0
        } else if prev != 0 && s != prev {
            0
        } else {
            prev
        }
    }

    /// Armature drive direction from the coil classes.
    fn drive_dir(&self, a_now: f64) -> i8 {
        match self.kind {
            Kind::Mono => {
                if self.energized[0] != 0 {
                    1
                } else {
                    -1
                }
            }
            Kind::Latch1 => match self.energized[0] {
                0 => {
                    if a_now >= 0.5 {
                        1
                    } else {
                        -1
                    }
                }
                s => s,
            },
            Kind::Latch2 => match (self.energized[0] != 0, self.energized[1] != 0) {
                (true, true) => 0,
                (true, false) => 1,
                (false, true) => -1,
                (false, false) => {
                    if a_now >= 0.5 {
                        1
                    } else {
                        -1
                    }
                }
            },
        }
    }

    fn driven(&self) -> bool {
        self.energized.iter().any(|&e| e != 0)
    }

    /// Contacts follow the armature at time t (instantly when `now`).
    fn sync_contacts(&mut self, t: f64, now: bool) -> bool {
        let a = self.arm.value(t);
        let mut ch = false;
        // a contact makes at the end of the travel that closes it (NO at a = 1, t_op after the rated-voltage step; NC at
        // a = 0, t_rel after the coil is disconnected: the datasheet operate and release times, DEVICES_EXT A1) and
        // breaks early in the travel that opens it (NO below NO_LEVEL, NC above NC_LEVEL, so form C breaks before it
        // makes); a relay with one contact form switches it at the travel ends both ways
        let (no_break, nc_break) = if self.single { (0.0, 1.0) } else { (NO_LEVEL, NC_LEVEL) };
        for p in self.poles.iter_mut() {
            let want = match (p.is_no, p.c.closed()) {
                (true, true) => a > if no_break > 0.0 { no_break - 1e-9 } else { 1e-9 },
                (true, false) => a > 1.0 - 1e-9,
                (false, true) => a < nc_break - 1e-9,
                (false, false) => a < 1e-9,
            };
            if now {
                if want != p.c.closed() {
                    ch = true;
                }
                p.c.set_now(want);
            } else if want != p.c.closed() {
                p.c.go(t, want, if want { self.bounce } else { 0.0 });
                ch = true;
            }
        }
        ch
    }

    fn check_ratings(&mut self, a: &AcceptCtx) {
        if !self.warned[0] {
            for c in &self.coils {
                let v = (a.x[c.a] - a.x[c.b]).abs();
                if v > 1.5 * self.vcoil {
                    self.warned[0] = true;
                    self.diags.push(
                        Diag::warning(
                            wcodes::W_RATING,
                            format!("{} coil voltage {} exceeds 1.5 x vcoil = {}.", self.id, eng(v, "V"), eng(1.5 * self.vcoil, "V")),
                            format!("Drive {} with about {} or pick a coil rated for the supply.", self.id, eng(self.vcoil, "V")),
                        )
                        .with_parts([self.id.clone()])
                        .at_time(a.t),
                    );
                    break;
                }
            }
        }
        if !self.warned[1] {
            if let Some(i) = self.poles.iter().map(|p| p.c.current_at(a.x, a.t).abs()).find(|&i| i > self.imax) {
                self.warned[1] = true;
                self.diags.push(rating(&self.id, "contact current", i, "A", "imax", self.imax, a.t));
            }
        }
        if !self.warned[2] && self.kind == Kind::Mono {
            if let Some(v) = self.poles.iter().filter(|p| !p.c.closed()).map(|p| (a.x[p.c.a] - a.x[p.c.b]).abs()).find(|&v| v > self.vmax) {
                self.warned[2] = true;
                self.diags.push(rating(&self.id, "contact voltage", v, "V", "vmax", self.vmax, a.t));
            }
        }
    }
}

impl Device for Relay {
    fn setup(&mut self, s: &mut Setup) {
        let nc = self.coils.len();
        for (k, c) in self.coils.iter_mut().enumerate() {
            c.setup(s, if nc == 1 { "coil" } else if k == 0 { "set coil" } else { "reset coil" });
        }
        if let Some(d) = self.diode.as_mut() {
            d.setup(s);
        }
        for p in self.poles.iter_mut() {
            p.c.setup(s);
        }
    }

    fn load(&mut self, cx: &mut LoadCtx) {
        let extra = if self.lc_extra != 0.0 { self.lc_extra * self.arm.value(cx.t) } else { 0.0 };
        for c in &self.coils {
            c.load_l(cx, c.l + extra);
        }
        if let Some(d) = self.diode.as_mut() {
            d.load(cx);
        }
        for p in &self.poles {
            p.c.load(cx);
        }
    }

    fn converged(&self, x: &[f64]) -> bool {
        self.diode.as_ref().is_none_or(|d| d.converged(x))
    }

    fn event(&self, a: &AcceptCtx) -> bool {
        if a.dc {
            return false;
        }
        self.coils.iter().enumerate().any(|(k, c)| self.class(c.i(a.x), self.energized[k]) != self.energized[k])
    }

    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        // ratings at the solution just accepted (before any contact moves)
        self.check_ratings(a);
        let mut changed = false;
        let was_driven = self.driven();
        for k in 0..self.coils.len() {
            let cl = self.class(self.coils[k].i(a.x), self.energized[k]);
            if cl != self.energized[k] {
                self.energized[k] = cl;
                changed = true;
            }
        }
        if let Some(st) = self.want_toggle.take() {
            // test lever: move at once
            self.arm.set_now(if st { 1.0 } else { 0.0 });
            self.pulse_from = st;
            changed = true;
        }
        if changed {
            let both = self.kind == Kind::Latch2 && self.energized[0] != 0 && self.energized[1] != 0;
            if both && !self.warned[3] {
                self.warned[3] = true;
                self.diags.push(
                    Diag::warning(
                        wcodes::W_LATCH_BOTH,
                        format!("Both coils of {} are energised at t = {}. The armature does not move.", self.id, eng_s(t)),
                        format!("Drive only one coil of {} at a time.", self.id),
                    )
                    .with_parts([self.id.clone()])
                    .at_time(t),
                );
            } else if !both {
                self.warned[3] = false;
            }
            let dir = self.drive_dir(self.arm.value(t));
            if a.dc {
                // DC: the armature has had infinite time to travel
                let a_end = match dir {
                    1 => 1.0,
                    -1 => 0.0,
                    _ => self.arm.value(t),
                };
                self.arm.set_now(a_end);
                self.pulse_from = a_end >= 0.5;
            } else {
                if !was_driven && self.driven() {
                    self.pulse_t0 = t;
                    if !self.arm.moving(t) {
                        self.pulse_from = self.arm.value(t) >= 0.5;
                    }
                }
                if was_driven && !self.driven() {
                    self.pulse_t1 = t;
                }
                self.arm.drive(t, dir);
            }
        }
        if self.kind != Kind::Mono && !a.dc && !self.driven() && !self.arm.moving(t) {
            let st = self.arm.value(t) >= 0.5;
            if st != self.pulse_from {
                self.pulse_from = st;
                let w = self.pulse_t1 - self.pulse_t0;
                if w < self.pulse_min {
                    let what = if st { "set" } else { "reset" };
                    self.diags.push(
                        Diag::warning(
                            wcodes::W_LATCH_MARGIN,
                            format!("{} {} on a {} pulse. Datasheet minimum is {}.", self.id, what, eng(w, "s"), eng(self.pulse_min, "s")),
                            format!("Make the {} pulse of {} at least {} long.", what, self.id, eng(self.pulse_min, "s")),
                        )
                        .with_parts([self.id.clone()])
                        .at_time(t),
                    );
                }
            }
        }
        changed |= self.sync_contacts(t, a.dc);
        for p in self.poles.iter_mut() {
            changed |= p.c.accept(t);
        }
        changed
    }

    fn has_breakpoints(&self) -> bool {
        true
    }

    fn next_breakpoint(&self, t: f64) -> f64 {
        let mut b = self.arm.next_breakpoint(t);
        for p in &self.poles {
            b = b.min(p.c.next_breakpoint(t));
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
        if let Some(d) = &self.diode {
            let i = d.current(x);
            out[1] += i;
            out[0] -= i;
        }
        for p in &self.poles {
            let i = p.c.current(x);
            out[p.com] += i;
            out[p.other] -= i;
        }
    }

    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        let _ = x;
        out.push(("state", self.ui_state(x)));
        out.push(("a", self.arm.value(self.poles.first().map_or(0.0, |p| p.c.t_acc()))));
        out.push(("i_coil", self.coils[0].i(x)));
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.poles.iter().find(|p| p.is_no).map(|p| p.c.closed()).unwrap_or_else(|| !self.poles[0].c.closed()) as u8 as f64
    }

    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("coil", self.driven()));
        out.push(DigitalValue::bit("state", self.ui_state(&[]) > 0.5));
    }

    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }

    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        if self.kind == Kind::Mono {
            return Ok(false);
        }
        let st = p.num("state", 0.0) >= 0.5;
        // compare with where the armature ends up
        if st != (self.arm.value(self.arm.t0 + 1e6) >= 0.5) {
            self.want_toggle = Some(st);
        }
        Ok(true)
    }

    fn save(&self) -> Vec<f64> {
        let mut s = vec![self.arm.a0, self.arm.t0, self.arm.dir as f64, self.energized[0] as f64, self.energized[1] as f64];
        // the contacts too: with make at the travel end and break early in it, a contact's state is not a function of the
        // armature position alone (beta hunt HK1)
        // (closed + 2 for a NO contact, so a restore into another contact layout is noticed)
        s.extend(self.poles.iter().map(|p| (p.c.closed() as u8 + 2 * p.is_no as u8) as f64));
        s
    }

    fn restore(&mut self, s: &[f64]) {
        if s.len() >= 5 {
            self.arm.a0 = s[0];
            self.arm.t0 = s[1];
            self.arm.dir = s[2] as i8;
            self.energized = [s[3] as i8, s[4] as i8];
            if s.len() == 5 + self.poles.len() && self.poles.iter().zip(&s[5..]).all(|(p, &c)| (c >= 2.0) == p.is_no) {
                // the contacts as they were: the next accept moves them on from there. Syncing them to the armature at
                // `t0` (the start of its present motion) opened a closed NO contact of an energised relay at every live
                // edit, and it closed again with its bounce
                for (p, &c) in self.poles.iter_mut().zip(&s[5..]) {
                    p.c.set_now(c % 2.0 > 0.5);
                }
            } else {
                let t = self.arm.t0;
                self.sync_contacts(t, true);
            }
        }
    }
}
