//! Actuators and knobs with explicit mechanics: `solenoid` (A21), `servo`
//! (A19) and `encoder` (A5).
//!
//! The mechanics move slowly against the circuit time step, so they are
//! integrated between accepted points (semi-implicit Euler, exact end
//! stops) while the electrical side stays implicit: the solenoid flux is
//! L(x(t)) i with x extrapolated linearly inside a step, so the motional
//! EMF i L' dx/dt (the current dip at pull-in) comes out of the flux
//! derivative. Encoder contacts follow the shaft angle with exact
//! breakpoints at every quadrature edge.

use crate::num::ClampF;
use super::common::*;
use crate::checks::DcInfo;
use crate::circuit::Part;
use crate::device::{Device, DigitalValue, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

pub const SOL_VARIANTS: &[&str] = &["pull", "push", "valve", "lock"];
pub const SERVO_VARIANTS: &[&str] = &["analog", "digital", "continuous"];
pub const ENC_VARIANTS: &[&str] = &["3pin", "5pin"];

const P_PM: &[&str] = &["+", "-"];
const P_SERVO: &[&str] = &["sig", "vcc", "gnd"];
const P_ENC3: &[&str] = &["A", "C", "B"];
const P_ENC5: &[&str] = &["A", "C", "B", "S1", "S2"];

pub fn pin_names(kind: &str, variant: Option<&str>) -> Option<&'static [&'static str]> {
    Some(match (kind, variant) {
        ("solenoid", _) => P_PM,
        ("servo", _) => P_SERVO,
        ("encoder", Some("5pin")) => P_ENC5,
        ("encoder", _) => P_ENC3,
        _ => return None,
    })
}

pub fn pin_counts(kind: &str, variant: Option<&str>) -> Option<&'static [usize]> {
    Some(match pin_names(kind, variant)?.len() {
        2 => &[2],
        3 => &[3],
        _ => &[5],
    })
}

pub fn specs(kind: &str) -> Option<Vec<Spec>> {
    Some(match kind {
        "solenoid" => vec![gt0("v_rated"), gt0("r"), gt0("stroke"), gt0("l_out"), gt0("l_in"), gt0("t_move"), gt0("i_pull"), ge0("i_release")],
        "servo" => vec![
            gt0("range"),
            gt0("speed"),
            gt0("pw_min"),
            gt0("pw_max"),
            ge0("v_min"),
            ge0("i_idle"),
            ge0("i_stall"),
            any("angle"),
            gt0("vth"),
            ge0("deadband"),
        ],
        "encoder" => vec![range("ppr", 1.0, 1000.0), any("pos"), range("detents", 1.0, 1000.0), range("rpm", -1e5, 1e5), gt0("ron"), gt0("roff"), ge0("bounce"), range("push", 0.0, 1.0)],
        _ => return None,
    })
}

pub fn check_part(p: &Part, out: &mut Vec<Diag>) {
    let allowed = match p.kind.as_str() {
        "solenoid" => SOL_VARIANTS,
        "servo" => SERVO_VARIANTS,
        _ => ENC_VARIANTS,
    };
    if let Some(v) = p.variant.as_deref() {
        if !allowed.contains(&v) {
            out.push(variant_err(p, allowed));
            return;
        }
    }
    if p.kind == "solenoid" {
        let (v, r) = (p.num("v_rated", 12.0), p.num("r", 24.0));
        order_check(p, "i_release", p.num("i_release", 0.3 * v / r), "i_pull", p.num("i_pull", 0.7 * v / r), out);
        let ip = p.num("i_pull", 0.7 * v / r);
        if ip >= v / r {
            out.push(param_err(
                p,
                "i_pull",
                format!("{} (solenoid) parameter i_pull = {} must be below v_rated / r = {}.", p.id, fmt(ip), fmt(v / r)),
                format!("Set {} i_pull below {} A so it pulls in at v_rated.", p.id, fmt(v / r)),
            ));
        }
        order_check(p, "l_out", p.num("l_out", 20e-3), "l_in", p.num("l_in", 60e-3), out);
    }
    if p.kind == "servo" {
        order_check(p, "pw_min", p.num("pw_min", 1e-3), "pw_max", p.num("pw_max", 2e-3), out);
    }
}

pub fn dc_info(p: &Part) -> Option<DcInfo> {
    let d = match p.kind.as_str() {
        "solenoid" => DcInfo { groups: vec![vec![0, 1]], vbranches: vec![], ibranches: vec![], optional: vec![] },
        "servo" => DcInfo { groups: vec![vec![0, 1, 2]], vbranches: vec![], ibranches: vec![], optional: vec![] },
        "encoder" => DcInfo { groups: vec![(0..p.pins.len()).collect()], vbranches: vec![], ibranches: vec![], optional: vec![] },
        _ => return None,
    };
    Some(d)
}

// ---------------------------------------------------------------- solenoid

/// Plunger travel time (s) at rated voltage `vr` for mass `m`: from the moment the coil current reaches i_pull (the pull
/// equals the preload, the plunger starts) to full stroke. The coil is the flux linkage of the model, lambda = L(x) i
/// with L(x) = l_out + dl x, so the current dips while the plunger moves (v = r i + d lambda / dt); force
/// 1/2 i^2 dl - (f0 + k x). Classic RK4 at 4000 steps of the constant-force estimate; the end is interpolated in the last
/// step. Only + - * / and sqrt: the JS engine (j6/mech.ts) gets the same number to the bit. NaN when it never arrives.
pub fn solenoid_travel(vr: f64, r: f64, stroke: f64, l_out: f64, dl: f64, ip: f64, f0: f64, k: f64, m: f64, t_hint: f64) -> f64 {
    let h = t_hint / 4000.0;
    let f = |s: [f64; 3]| -> [f64; 3] {
        let (lam, x, v) = (s[0], s[1], s[2]);
        let i = lam / (l_out + dl * x);
        [vr - r * i, v, (0.5 * i * i * dl - (f0 + k * x)) / m]
    };
    let mut s = [l_out * ip, 0.0, 0.0];
    let mut t = 0.0;
    for _ in 0..400_000 {
        let k1 = f(s);
        let a = |d: [f64; 3], c: f64| [s[0] + c * d[0], s[1] + c * d[1], s[2] + c * d[2]];
        let k2 = f(a(k1, 0.5 * h));
        let k3 = f(a(k2, 0.5 * h));
        let k4 = f(a(k3, h));
        let n = [0, 1, 2].map(|j| s[j] + h / 6.0 * (k1[j] + 2.0 * k2[j] + 2.0 * k3[j] + k4[j]));
        if n[1] >= stroke {
            return t + h * (stroke - s[1]) / (n[1] - s[1]);
        }
        if n[1] < 0.0 {
            return f64::NAN;
        }
        s = n;
        t += h;
    }
    f64::NAN
}

/// The plunger mass that makes the travel at rated voltage (`solenoid_travel`) take `t_move`, from the constant-force
/// estimate `m0`: the travel time goes as the square root of the mass, so m <- m (t_move / T)^2 until T is t_move to
/// 1e-9 (a few rounds). `m0` when the plunger never arrives (a coil too weak to pull it in: check_part says so).
pub fn solenoid_mass(vr: f64, r: f64, stroke: f64, l_out: f64, dl: f64, ip: f64, f0: f64, k: f64, t_move: f64, m0: f64) -> f64 {
    let mut m = m0;
    for _ in 0..40 {
        let t = solenoid_travel(vr, r, stroke, l_out, dl, ip, f0, k, m, t_move);
        if !(t.is_finite() && t > 0.0) {
            return m0;
        }
        let q = t_move / t;
        m *= q * q;
        if (q - 1.0).abs() < 1e-9 {
            break;
        }
    }
    m
}

pub struct Solenoid {
    coil: Coil,
    stroke: f64,
    l_out: f64,
    dl: f64,
    f0: f64,
    k: f64,
    m: f64,
    x: f64,
    v: f64,
    t_acc: f64,
    t_move: f64,
}

impl Solenoid {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        if p.variant.as_deref().is_some_and(|v| !SOL_VARIANTS.contains(&v)) {
            return Err(variant_err(p, SOL_VARIANTS));
        }
        let vr = p.num("v_rated", 12.0);
        let r = p.num("r", 24.0);
        let stroke = p.num("stroke", 5e-3);
        let (l_out, l_in) = (p.num("l_out", 20e-3), p.num("l_in", 60e-3));
        let dl = (l_in - l_out) / stroke;
        let ip = p.num("i_pull", 0.7 * vr / r);
        let ir = p.num("i_release", 0.3 * vr / r);
        let f0 = 0.5 * ip * ip * dl;
        let k = (0.5 * ir * ir * dl - f0) / stroke;
        let i_r = vr / r;
        let fnet = (0.5 * i_r * i_r * dl - f0).max(1e-9);
        let t_move = p.num("t_move", 10e-3);
        let m = solenoid_mass(vr, r, stroke, l_out, dl, ip, f0, k, t_move, fnet * t_move * t_move / (2.0 * stroke));
        Ok(Box::new(Solenoid { coil: Coil::new(p.nets[0], p.nets[1], r, l_out), stroke, l_out, dl, f0, k, m, x: 0.0, v: 0.0, t_acc: 0.0, t_move }))
    }
    fn x_at(&self, t: f64) -> f64 {
        (self.x + self.v * (t - self.t_acc).max(0.0)).clampf(0.0, self.stroke)
    }
    fn force(&self, i: f64, x: f64) -> f64 {
        0.5 * i * i * self.dl - (self.f0 + self.k * x)
    }
}

impl Device for Solenoid {
    fn setup(&mut self, s: &mut Setup) {
        self.coil.setup(s, "coil");
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let l = self.l_out + self.dl * self.x_at(cx.t);
        self.coil.load_l(cx, l);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        // a stroke starts inside the step: land on its start (the step is not limited at rest)
        if a.dc || self.v != 0.0 {
            return false;
        }
        let i = self.coil.i(a.x);
        (self.x <= 0.0 && self.force(i, 0.0) > 0.0) || (self.x >= self.stroke && self.force(i, self.stroke) < 0.0)
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let i = self.coil.i(a.x);
        let h = a.t - a.t_prev;
        if a.dc {
            // steady state: in when the magnet beats the spring at either end
            let f_out = self.force(i, 0.0);
            let f_in = self.force(i, self.stroke);
            self.x = if f_out > 0.0 || (self.x >= self.stroke && f_in > 0.0) { self.stroke } else { 0.0 };
            self.v = 0.0;
        } else if h > 0.0 {
            // the step that starts a stroke can be long (the limit below holds only while moving):
            // integrate the armature in sub-steps of t_move / 100 (at most 200)
            let n = (h / (self.t_move / 100.0)).ceil().clamp(1.0, 200.0) as usize;
            let dt = h / n as f64;
            let (mut x, mut v) = (self.x, self.v);
            for _ in 0..n {
                let f = self.force(i, x);
                v += f / self.m * dt;
                x += v * dt;
                if x <= 0.0 {
                    x = 0.0;
                    v = v.max(0.0);
                    if f <= 0.0 {
                        v = 0.0;
                    }
                }
                if x >= self.stroke {
                    x = self.stroke;
                    if v > 0.0 {
                        v = 0.0;
                    }
                }
            }
            self.x = x;
            self.v = v;
        }
        self.t_acc = a.t;
        false
    }
    fn has_step_limit(&self) -> bool {
        true
    }
    fn step_limit(&self, _t: f64) -> f64 {
        // resolve the stroke while the armature moves; at an end stop the circuit sets the step
        // (a fixed t_move / 100 made a 1 ns solenoid run the whole circuit at 10 ps)
        if self.v != 0.0 || (self.x > 0.0 && self.x < self.stroke) {
            self.t_move / 100.0
        } else {
            f64::INFINITY
        }
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let i = self.coil.i(x);
        out[0] = i;
        out[1] = -i;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("x", self.ui_state(x)));
        out.push(("state", (self.x > 0.5 * self.stroke) as u8 as f64));
        // the coil's pull on the plunger, 1/2 i^2 dL/dx (N), and the plunger's speed (m/s, positive pulling in)
        let i = self.coil.i(x);
        out.push(("force", 0.5 * i * i * self.dl));
        out.push(("speed", self.v));
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.x * 1e3
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("in", self.x > 0.5 * self.stroke));
    }
    fn save(&self) -> Vec<f64> {
        vec![self.x, self.v, self.t_acc]
    }
    fn restore(&mut self, s: &[f64]) {
        if let [x, v, t, ..] = *s {
            self.x = x;
            self.v = v;
            // `load` extrapolates the armature from the last accepted point
            self.t_acc = t;
        }
    }
}

// ------------------------------------------------------------------- servo

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum ServoKind {
    Analog,
    Digital,
    Continuous,
}

pub struct Servo {
    id: String,
    kind: ServoKind,
    n: [usize; 3],
    sig: G2,
    sup: G2,
    range: f64,
    speed: f64,
    pw_min: f64,
    pw_max: f64,
    v_min: f64,
    i_idle: f64,
    i_stall: f64,
    vth: f64,
    deadband: f64,
    angle: f64,
    target: f64,
    /// Continuous rotation rate (deg/s).
    rate: f64,
    high: bool,
    t_rise: f64,
    last_pulse: f64,
    holding: bool,
    i_now: f64,
    /// Supply current at the last step reported as a discrete change (`accept`).
    i_ev: f64,
    t_acc: f64,
    warned: bool,
    diags: Vec<Diag>,
}

impl Servo {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let kind = match p.variant.as_deref() {
            None | Some("analog") => ServoKind::Analog,
            Some("digital") => ServoKind::Digital,
            Some("continuous") => ServoKind::Continuous,
            Some(_) => return Err(variant_err(p, SERVO_VARIANTS)),
        };
        let angle = p.num("angle", 90.0);
        Ok(Box::new(Servo {
            id: p.id.clone(),
            kind,
            n: [p.nets[0], p.nets[1], p.nets[2]],
            sig: G2::default(),
            sup: G2::default(),
            range: p.num("range", 180.0),
            speed: p.num("speed", 600.0),
            pw_min: p.num("pw_min", 1e-3),
            pw_max: p.num("pw_max", 2e-3),
            v_min: p.num("v_min", 4.0),
            i_idle: p.num("i_idle", 6e-3),
            i_stall: p.num("i_stall", 0.8),
            vth: p.num("vth", 1.5),
            deadband: p.num("deadband", 4e-6),
            angle,
            target: angle,
            rate: 0.0,
            high: false,
            t_rise: 0.0,
            last_pulse: -1.0,
            holding: false,
            i_now: p.num("i_idle", 6e-3),
            i_ev: p.num("i_idle", 6e-3),
            t_acc: 0.0,
            warned: false,
            diags: Vec::new(),
        }))
    }
    fn vcc(&self, x: &[f64]) -> f64 {
        x[self.n[1]] - x[self.n[2]]
    }
    fn sig_high(&self, x: &[f64]) -> bool {
        x[self.n[0]] - x[self.n[2]] > self.vth
    }
}

impl Device for Servo {
    fn setup(&mut self, s: &mut Setup) {
        self.sig = G2::new(s, self.n[0], self.n[2]);
        self.sup = G2::new(s, self.n[1], self.n[2]);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.sig.conductance(cx, 1e-4);
        let v = self.sup.v(cx.x);
        let th = (v / 0.2).tanh();
        let g = self.i_now * (1.0 - th * th) / 0.2;
        self.sup.conductance(cx, g);
        self.sup.current(cx, self.i_now * th - g * v);
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        !a.dc && self.sig_high(a.x) != self.high
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let t = a.t;
        let h = (t - a.t_prev).max(0.0);
        self.t_acc = t;
        let vcc = self.vcc(a.x);
        let powered = vcc >= self.v_min;
        if !powered && vcc > 0.5 && !self.warned {
            self.warned = true;
            self.diags.push(supply_warn(&self.id, vcc, self.v_min, f64::INFINITY, t));
        }
        // pulse measurement
        let hi = self.sig_high(a.x);
        if hi != self.high {
            self.high = hi;
            if hi {
                self.t_rise = t;
            } else if !a.dc {
                let pw = t - self.t_rise;
                if pw > 0.3 * self.pw_min && pw < 2.0 * self.pw_max {
                    self.last_pulse = t;
                    self.holding = true;
                    match self.kind {
                        ServoKind::Continuous => {
                            let d = pw - 0.5 * (self.pw_min + self.pw_max);
                            self.rate = if d.abs() <= self.deadband { 0.0 } else { self.speed * (d / (0.5 * (self.pw_max - self.pw_min))).clamp(-1.0, 1.0) };
                        }
                        _ => {
                            let tg = (pw - self.pw_min) / (self.pw_max - self.pw_min) * self.range;
                            if (tg - self.target).abs() > self.deadband / (self.pw_max - self.pw_min) * self.range {
                                self.target = tg.clampf(-0.1 * self.range, 1.1 * self.range);
                            }
                        }
                    }
                }
            }
        }
        // analog servos relax 25 ms after the last pulse
        if self.kind != ServoKind::Digital && self.last_pulse >= 0.0 && t - self.last_pulse > 25e-3 {
            self.holding = false;
            self.rate = 0.0;
        }
        let vmax = self.speed * (vcc / 5.0).max(0.0);
        let mut err = 0.0;
        if powered && self.holding {
            if self.kind == ServoKind::Continuous {
                self.angle += self.rate * (vcc / 5.0) * h;
                err = if self.rate != 0.0 { 10.0 } else { 0.0 };
            } else {
                let e = self.target - self.angle;
                let step = (vmax * (e.abs() / 10.0).min(1.0) * h).min(e.abs());
                self.angle += step * e.signum();
                err = (self.target - self.angle).abs();
            }
        }
        self.i_now = if !powered {
            0.2 * self.i_idle
        } else if self.holding {
            let base = if self.kind == ServoKind::Digital { 0.1 * self.i_stall } else { 0.0 };
            self.i_idle + base + self.i_stall * (err / 10.0).min(1.0)
        } else {
            self.i_idle
        };
        // Only a jump (a new pulse width, holding or power on / off) restarts the integration. The current eases
        // off continuously as the horn closes in on its target; reporting every step of that as a change pinned
        // the step at the 1 ns event size for the whole approach (servo-pwm-sweep ran at 1/8 of real time live).
        let jump = (self.i_now - self.i_ev).abs() > 0.05 * self.i_stall.max(self.i_idle);
        if jump {
            self.i_ev = self.i_now;
        }
        jump
    }
    fn max_step(&self) -> f64 {
        5e-4
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let is = self.sig.v(x) * 1e-4;
        let id = self.i_now * (self.sup.v(x) / 0.2).tanh();
        out[0] = is;
        out[1] = id;
        out[2] = -is - id;
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("angle", self.ui_state(x)));
        out.push(("target", self.target));
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.angle
    }
    fn take_diags(&mut self) -> Vec<Diag> {
        std::mem::take(&mut self.diags)
    }
    fn save(&self) -> Vec<f64> {
        vec![self.angle, self.target]
    }
    fn restore(&mut self, s: &[f64]) {
        if s.len() >= 2 {
            self.angle = s[0];
            self.target = s[1];
        }
    }
}

// ----------------------------------------------------------------- encoder

pub struct Encoder {
    a: Contact,
    b: Contact,
    push: Option<Contact>,
    /// Shaft position in electrical cycles: e(t) = e0 + rate (t - t0), moving towards e1 (if finite).
    e0: f64,
    t0: f64,
    rate: f64,
    e1: f64,
    cyc_per_detent: f64,
    ppr: f64,
    bounce: f64,
    pos: f64,
    want: Option<f64>,
    want_push: Option<bool>,
    t_acc: f64,
}

/// One detent click takes 20 ms.
const T_CLICK: f64 = 20e-3;

impl Encoder {
    pub fn build(p: &Part) -> Result<Box<dyn Device>, Diag> {
        let var = p.variant.as_deref();
        if var.is_some_and(|v| !ENC_VARIANTS.contains(&v)) {
            return Err(variant_err(p, ENC_VARIANTS));
        }
        let n = &p.nets;
        let (ron, roff) = (p.num("ron", 2.0), p.num("roff", 1e9));
        let cpd = p.num("ppr", 20.0) / p.num("detents", 20.0);
        let pos = p.num("pos", 0.0);
        let e = pos * cpd;
        let rpm = p.num("rpm", 0.0);
        let rate = rpm / 60.0 * p.num("ppr", 20.0);
        let (ca, cb) = Self::closed(e);
        let push = (var == Some("5pin")).then(|| Contact::new(n[3], n[4], ron, roff, T_EDGE, p.num("push", 0.0) >= 0.5));
        Ok(Box::new(Encoder {
            a: Contact::new(n[0], n[1], ron, roff, T_EDGE, ca),
            b: Contact::new(n[2], n[1], ron, roff, T_EDGE, cb),
            push,
            e0: e,
            t0: 0.0,
            rate,
            e1: if rate != 0.0 { f64::INFINITY } else { e },
            cyc_per_detent: cpd,
            ppr: p.num("ppr", 20.0),
            bounce: p.num("bounce", 0.0),
            pos,
            want: None,
            want_push: None,
            t_acc: 0.0,
        }))
    }
    /// (A-C closed, B-C closed) at electrical position e (cycles).
    fn closed(e: f64) -> (bool, bool) {
        let ph = e - e.floor();
        let fa = (0.25..0.75).contains(&ph);
        let pb = (ph - 0.25) - (ph - 0.25).floor();
        let fb = (0.25..0.75).contains(&pb);
        (fa, fb)
    }
    fn e_at(&self, t: f64) -> f64 {
        let e = self.e0 + self.rate * (t - self.t0).max(0.0);
        if self.e1.is_finite() {
            if self.rate > 0.0 {
                e.min(self.e1)
            } else if self.rate < 0.0 {
                e.max(self.e1)
            } else {
                self.e1
            }
        } else {
            e
        }
    }
}

impl Device for Encoder {
    fn setup(&mut self, s: &mut Setup) {
        self.a.setup(s);
        self.b.setup(s);
        if let Some(c) = self.push.as_mut() {
            c.setup(s);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.a.load(cx);
        self.b.load(cx);
        if let Some(c) = &self.push {
            c.load(cx);
        }
    }
    fn accept(&mut self, ac: &AcceptCtx) -> bool {
        let t = ac.t;
        self.t_acc = t;
        let mut ch = false;
        if let Some(p) = self.want.take() {
            let e = self.e_at(t);
            let target = p * self.cyc_per_detent;
            self.e0 = e;
            self.t0 = t;
            self.e1 = target;
            let clicks = ((target - e) / self.cyc_per_detent).abs().max(1e-9);
            self.rate = (target - e) / (clicks * T_CLICK);
            ch = true;
        }
        if let (Some(v), Some(c)) = (self.want_push.take(), self.push.as_mut()) {
            c.go(t, v, if v { self.bounce } else { 0.0 });
            ch = true;
        }
        // e slightly ahead so a contact flips on the breakpoint that reaches its edge
        let e = self.e_at(t + 1e-12);
        let (fa, fb) = Self::closed(e);
        for (c, f) in [(&mut self.a, fa), (&mut self.b, fb)] {
            if c.closed() != f {
                if ac.dc {
                    c.set_now(f);
                } else {
                    c.go(t, f, if f { self.bounce } else { 0.0 });
                }
                ch = true;
            }
        }
        ch |= self.a.accept(t);
        ch |= self.b.accept(t);
        if let Some(c) = self.push.as_mut() {
            ch |= c.accept(t);
        }
        ch
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        let mut b = self.a.next_breakpoint(t).min(self.b.next_breakpoint(t));
        if let Some(c) = &self.push {
            b = b.min(c.next_breakpoint(t));
        }
        if self.rate != 0.0 {
            let e = self.e_at(t);
            let moving = !self.e1.is_finite() || (self.e1 - e).abs() > 1e-12;
            if moving {
                // next quarter-cycle boundary in the direction of motion
                let q = 4.0 * e;
                let nb = if self.rate > 0.0 { (q + 1e-9).floor() + 1.0 } else { (q - 1e-9).ceil() - 1.0 } / 4.0;
                let nb = if self.e1.is_finite() { if self.rate > 0.0 { nb.min(self.e1) } else { nb.max(self.e1) } } else { nb };
                let tb = self.t0 + (nb - self.e0) / self.rate;
                if tb > t {
                    b = b.min(tb);
                }
            }
        }
        b
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        for v in out.iter_mut() {
            *v = 0.0;
        }
        let (ia, ib) = (self.a.current(x), self.b.current(x));
        out[0] = ia;
        out[2] = ib;
        out[1] = -ia - ib;
        if let Some(c) = &self.push {
            let i = c.current(x);
            out[3] = i;
            out[4] = -i;
        }
    }
    fn readouts(&self, x: &[f64], out: &mut Vec<(&'static str, f64)>) {
        out.push(("pos", self.pos));
        out.push(("angle", self.ui_state(x)));
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        // shaft angle in degrees (one electrical cycle = 1 / ppr turn)
        self.e_at(self.t_acc) * 360.0 / self.ppr
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("A", self.a.closed()));
        out.push(DigitalValue::bit("B", self.b.closed()));
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let pos = p.num("pos", 0.0);
        if pos != self.pos {
            self.pos = pos;
            self.want = Some(pos);
        }
        let rpm = p.num("rpm", 0.0);
        let rate = rpm / 60.0 * self.ppr;
        let spinning = !self.e1.is_finite();
        if rpm != 0.0 && (!spinning || (rate - self.rate).abs() > 1e-12) {
            let e = self.e_at(self.t_acc);
            self.e0 = e;
            self.t0 = self.t_acc;
            self.rate = rate;
            self.e1 = f64::INFINITY;
        } else if rpm == 0.0 && spinning {
            let e = self.e_at(self.t_acc);
            self.e0 = e;
            self.e1 = e;
            self.rate = 0.0;
        }
        self.bounce = p.num("bounce", 0.0);
        if self.push.is_some() {
            self.want_push = Some(p.num("push", 0.0) >= 0.5);
        }
        Ok(true)
    }
}
