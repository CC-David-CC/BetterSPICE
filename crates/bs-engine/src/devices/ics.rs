//! Analog IC macromodels (approximate class): opamp, comparator, vref,
//! reg power blocks and the 555 timer.

use crate::math::CrMath as _;
use crate::num::ClampF;
use crate::circuit::Part;
use crate::device::{Cap2, Device, DigitalValue, Edge, FdBlock, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};
use crate::num::{pos, powered, sclamp, sigmoid, smax, smin, softplus};

// ---------------------------------------------------------------- opamp

/// Op-amp macromodel: slew-limited transconductance into a dominant-pole
/// node (gain, gbw, slew), anti-windup clamp, output clamped smoothly to the
/// rails minus `rail`, output resistance `rout`, supply current `iq` plus the
/// load current drawn from the rail that sources it.
pub struct Opamp {
    pins: Vec<usize>,
    ni: usize,
    gain: f64,
    vos: f64,
    rail: f64,
    iq: f64,
    rout: f64,
    cpole: f64,
    ilim: f64,
    rails_internal: bool,
    sd: bool,
    fd: FdBlock,
    cap: Cap2,
}

impl Opamp {
    pub fn new(p: &Part) -> Opamp {
        let gain = p.num("gain", 1e5);
        let gbw = p.num("gbw", 1e6);
        let slew = p.num("slew", 1e6);
        let cpole = gain / (2.0 * std::f64::consts::PI * gbw);
        Opamp {
            pins: p.nets.clone(),
            ni: 0,
            gain,
            vos: p.num("vos", 0.0),
            rail: p.num("rail", 0.0),
            iq: p.num("iq", 1e-3),
            rout: p.num("rout", 50.0).max(1e-3),
            cpole,
            ilim: slew * cpole,
            rails_internal: p.nets.len() < 5,
            sd: p.variant.as_deref() == Some("sd") && p.nets.len() >= 6,
            fd: FdBlock::default(),
            cap: Cap2::default(),
        }
    }

    /// Currents into [in+, in-, out, v+, v-, (en), ni] for voltages v (same order).
    fn currents(&self, v: &[f64], i: &mut [f64]) {
        let (vp, vn, vo) = (v[0], v[1], v[2]);
        let (vpos, vneg) = if self.rails_internal { (15.0, -15.0) } else { (v[3], v[4]) };
        let k = v.len() - 1; // ni
        let vni = v[k];
        let vd = vp - vn + self.vos;
        // input stage: slew-limited gm into the pole node (R = 1 ohm)
        // (the stage's current limit is the pole node's swing limit too, as the node has 1 ohm: a low gain beside a small
        // slew/gbw (gain 10, gbw 1 MHz, slew 1 V/us: 1.6 V) kept the output far below the rails, so the limit is raised
        // to what reaches them; that part then slews faster than its slew spec)
        let ilim = self.ilim.max(1.05 * vpos.abs().max(vneg.abs()));
        let drive = ilim * (self.gain * vd / ilim).cr_tanh();
        let hi = vpos - self.rail;
        let lo = vneg + self.rail;
        // anti-windup: strong soft clamp a little beyond the output range (0.2 V out, 10 mV knee: its tail inside the
        // range is e^-20 of full drive; 0.1 V / 20 mV leaked ~0.5 mV of input error near the rails)
        let s = 0.01;
        let gcl = ilim / s;
        let over = s * softplus((vni - (hi + 0.2)) / s) - s * softplus(((lo - 0.2) - vni) / s);
        i[k] = vni - drive + gcl * over;
        // output stage
        // the output rounds into its swing limit over half the rail headroom (1 mV for a rail-to-rail part, at most
        // 2 % of the supply span): a fixed 2 % (100 mV on 5 V) kept a TLV906x buffer of 8 mV at 26 mV
        let w = (0.5 * self.rail).clampf(1e-3, 0.02 * (hi - lo).abs().max(0.1));
        let vt = sclamp(vni, lo, hi, w);
        let mut g = 1.0 / self.rout;
        if self.sd {
            let ven = v[5];
            g *= sigmoid((ven - (vneg + 0.8)) / 0.05);
            g += 1e-9;
            i[5] = 0.0;
        }
        let iout = g * (vo - vt); // into the out pin
        i[2] = iout;
        i[0] = 0.0;
        i[1] = 0.0;
        if !self.rails_internal {
            let isrc = -iout;
            let wq = 1e-6;
            // quiescent current only while the rails are up (none from a dead supply)
            let iq = self.iq * powered(vpos - vneg, 1.5, 1.0);
            let up = pos(isrc, wq);
            i[3] = iq + up;
            i[4] = -(iq + up - isrc);
        }
    }

    fn block_nodes(&self) -> Vec<usize> {
        let mut n: Vec<usize> = if self.rails_internal { self.pins[..3].to_vec() } else { self.pins[..5].to_vec() };
        if self.sd {
            n.push(self.pins[5]);
        }
        n.push(self.ni);
        n
    }
}

impl Device for Opamp {
    fn setup(&mut self, s: &mut Setup) {
        self.ni = s.internal("pole");
        let nodes = self.block_nodes();
        self.fd = FdBlock::new(s, &nodes);
        self.cap = Cap2::new(s, self.ni, 0);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let mut fd = std::mem::take(&mut self.fd);
        let me = &*self;
        fd.load(cx, |v, i| me.currents(v, i));
        self.fd = fd;
        // tiny input conductance keeps the inputs defined
        self.cap.load(cx, self.cpole);
    }
    fn noise(&self, _x: &[f64], out: &mut Vec<crate::noise::NoiseSrc>) {
        // the pole node's 1 ohm (the SPICE export's R..._pole): the model's only noisy element
        out.push(crate::noise::NoiseSrc::thermal("pole", self.ni, 0, 1.0, crate::noise::T_NOM));
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let nodes = self.block_nodes();
        let mut vb = [0.0; 8];
        for (k, &n) in nodes.iter().enumerate() {
            vb[k] = x[n];
        }
        let v = &vb[..nodes.len()];
        let mut ib = [0.0; 8];
        let i = &mut ib[..nodes.len()];
        self.currents(v, i);
        for o in out.iter_mut() {
            *o = 0.0;
        }
        let np = if self.rails_internal { 3 } else { 5 };
        out[..np].copy_from_slice(&i[..np]);
        if self.sd {
            out[5] = 0.0;
        }
        // 3-pin: the output current comes from the internal +-15 V rails;
        // Frame::internal_i reports it (pins do not sum to zero by design).
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let n = Opamp::new(p);
        if n.rails_internal != self.rails_internal || n.sd != self.sd {
            return Ok(false);
        }
        *self = Opamp { ni: self.ni, fd: std::mem::take(&mut self.fd), cap: self.cap, ..n };
        Ok(true)
    }
}

// ---------------------------------------------------------------- comparator

pub struct Comparator {
    n: [usize; 5],
    hyst: f64,
    tpd: f64,
    od: bool,
    high: bool,
    edge: Edge,
    /// last accepted time (the output edge is evaluated there for the pin currents)
    t: f64,
    fd: FdBlock,
}

impl Comparator {
    pub fn new(p: &Part) -> Comparator {
        let tpd = p.num("tpd", 1e-7).max(1e-10);
        Comparator {
            n: [p.nets[0], p.nets[1], p.nets[2], p.nets[3], p.nets[4]],
            hyst: p.num("hyst", 0.0),
            tpd,
            od: p.num("opendrain", 0.0) != 0.0,
            high: false,
            edge: Edge::new(0.0, tpd),
            t: 0.0,
            fd: FdBlock::default(),
        }
    }
    fn want(&self, x: &[f64]) -> bool {
        let vd = x[self.n[0]] - x[self.n[1]];
        if self.high {
            vd > -0.5 * self.hyst
        } else {
            vd > 0.5 * self.hyst
        }
    }
    fn currents(&self, s: f64, v: &[f64], i: &mut [f64]) {
        let (vo, vpos, vneg) = (v[2], v[3], v[4]);
        let rout = 10.0;
        let iout = if self.od {
            let g = (1.0 - s) / rout + 1e-9;
            g * (vo - vneg)
        } else {
            let vt = vneg + (vpos - vneg) * s;
            (vo - vt) / rout
        };
        i[0] = 0.0;
        i[1] = 0.0;
        i[2] = iout;
        let isrc = -iout;
        let iq = 1e-4 * powered(vpos - vneg, 1.5, 1.0);
        let up = pos(isrc, 1e-6);
        i[3] = iq + up;
        i[4] = -(iq + up - isrc);
    }
}

impl Device for Comparator {
    fn setup(&mut self, s: &mut Setup) {
        self.fd = FdBlock::new(s, &self.n);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let s = self.edge.value(cx.t);
        let mut fd = std::mem::take(&mut self.fd);
        let me = &*self;
        fd.load(cx, |v, i| me.currents(s, v, i));
        self.fd = fd;
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        self.want(a.x) != self.high
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let w = self.want(a.x);
        if w != self.high {
            self.high = w;
            if a.dc {
                self.edge = Edge::new(w as u8 as f64, self.tpd);
            } else {
                self.edge.go(a.t, w as u8 as f64);
            }
            return true;
        }
        false
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.edge.next_breakpoint(t)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let v = [x[self.n[0]], x[self.n[1]], x[self.n[2]], x[self.n[3]], x[self.n[4]]];
        self.currents(self.edge.value(self.t), &v, out);
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("out", self.high));
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.high as u8 as f64
    }
    fn save(&self) -> Vec<f64> {
        vec![self.high as u8 as f64]
    }
    fn restore(&mut self, s: &[f64]) {
        self.high = s.first().copied().unwrap_or(0.0) != 0.0;
        self.edge = Edge::new(self.high as u8 as f64, self.tpd);
    }
}

// ---------------------------------------------------------------- vref

pub struct Vref {
    n: Vec<usize>,
    v: f64,
    rout: f64,
    shunt: bool,
    g: G2,
    fd: FdBlock,
}

impl Vref {
    pub fn new(p: &Part) -> Vref {
        let shunt = p.variant.as_deref() == Some("shunt");
        Vref { n: p.nets.clone(), v: p.num("v", 2.5), rout: p.num("rout", 0.1).max(1e-6), shunt, g: G2::default(), fd: FdBlock::default() }
    }
    /// shunt (TL431 style): cathode, anode, ref. Current cathode -> anode.
    fn shunt_currents(&self, v: &[f64], i: &mut [f64]) {
        let (vk, va, vr) = (v[0], v[1], v[2]);
        let gm = 50.0;
        let x = gm * (vr - va - self.v);
        // needs ~2 V headroom; below that the device only leaks
        let head = sigmoid((vk - va - 1.0) / 0.1);
        let ika = pos(x, 1e-5) * head + 1e-9 * (vk - va);
        // reverse: anode above cathode conducts like a diode
        let rev = 1e-12 * (((va - vk) / 0.0259).min(80.0).cr_exp() - 1.0);
        i[0] = ika - rev;
        i[1] = -ika + rev;
        i[2] = 0.0;
    }
}

impl Device for Vref {
    fn setup(&mut self, s: &mut Setup) {
        if self.shunt {
            self.fd = FdBlock::new(s, &self.n);
        } else {
            self.g = G2::new(s, self.n[0], self.n[1]);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        if self.shunt {
            let mut fd = std::mem::take(&mut self.fd);
            let me = &*self;
            fd.load(cx, |v, i| me.shunt_currents(v, i));
            self.fd = fd;
        } else {
            let g = 1.0 / self.rout;
            self.g.conductance(cx, g);
            self.g.current(cx, -g * self.v * cx.srcfact);
        }
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        if self.shunt {
            let v = [x[self.n[0]], x[self.n[1]], x[self.n[2]]];
            self.shunt_currents(&v, out);
        } else {
            let i = (self.g.v(x) - self.v) / self.rout;
            out[0] = i;
            out[1] = -i;
        }
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        self.v = p.num("v", 2.5);
        self.rout = p.num("rout", 0.1).max(1e-6);
        Ok(true)
    }
    fn set_dc(&mut self, v: f64) -> bool {
        self.v = v;
        true
    }
}

// ---------------------------------------------------------------- reg

#[derive(Clone, Copy, Debug, PartialEq)]
enum RegKind {
    Ldo,
    Buck,
    Boost,
    BuckBoost,
    ChargePump,
    Iso,
    Ref,
}

/// Behavioural power block (fast averaged model with ripple).
pub struct Reg {
    n: [usize; 3],
    nt: usize,
    kind: RegKind,
    vset: f64,
    vdo: f64,
    rout: f64,
    iq: f64,
    ilim: f64,
    psrr: f64,
    eff: f64,
    fsw: f64,
    ripple: f64,
    tau: f64,
    mult: f64,
    /// Input voltage above which the block is fully on (below uvlo - 0.5 V: off, no current).
    uvlo: f64,
    vin_lp: f64,
    /// what the last solve used, for the pin currents: the input low-pass before `accept` moved it,
    /// the accepted time and the max step (ripple on/off)
    lp_solve: f64,
    t_acc: f64,
    ms_last: f64,
    /// OUT - GND step-limited: in current limit the output is flat (ilim, 1 nS beyond) and an
    /// unloaded output whose target moves by more than rout * ilim (ripple) jumped to -1 GV
    fd: crate::devices::ext::common::FdLim,
    cap: Cap2,
}

impl Reg {
    pub fn new(p: &Part) -> Reg {
        let kind = match p.str("kind").unwrap_or("ldo") {
            "buck" => RegKind::Buck,
            "boost" => RegKind::Boost,
            "buckboost" => RegKind::BuckBoost,
            "chargepump" | "inverter" | "doubler" => RegKind::ChargePump,
            "iso" => RegKind::Iso,
            "ref" => RegKind::Ref,
            _ => RegKind::Ldo,
        };
        let mult_default = if p.str("kind") == Some("doubler") { 2.0 } else { -1.0 };
        Reg {
            n: [p.nets[0], p.nets[1], p.nets[2]],
            nt: 0,
            kind,
            vset: p.num("vset", 5.0),
            vdo: p.num("vdo", 0.3),
            rout: p.num("rout", 0.05).max(1e-6),
            iq: p.num("iq", 1e-3),
            ilim: p.num("ilim", 1.0).max(1e-9),
            psrr: 10f64.cr_powf(-p.num("psrr_db", 60.0) / 20.0),
            eff: p.num("eff", 0.9).clamp(0.01, 1.0),
            fsw: p.num("fsw", 5e5).max(1.0),
            ripple: p.num("ripple", 0.02),
            tau: p.num("tau", 2e-5).max(1e-12),
            mult: p.num("mult", mult_default),
            uvlo: p.num("uvlo", 1.0).max(0.5),
            vin_lp: f64::NAN,
            lp_solve: f64::NAN,
            t_acc: 0.0,
            ms_last: f64::INFINITY,
            fd: Default::default(),
            cap: Cap2::default(),
        }
    }

    /// Supply factor 0..1 (exactly 0 below uvlo - 0.5 V).
    fn pw(&self, vin: f64) -> f64 {
        powered(vin, self.uvlo, 0.5)
    }

    /// Regulation target from the input voltage.
    fn target(&self, vin: f64) -> f64 {
        let w = 0.02;
        let on = self.pw(vin);
        match self.kind {
            RegKind::Ldo => smax(smin(self.vset, vin - self.vdo, w), 0.0, w) * on,
            RegKind::Buck => smax(smin(self.vset, 0.95 * vin, w), 0.0, w) * on,
            RegKind::Boost => smax(self.vset, vin - 0.4, w) * on + (vin - 0.4).max(0.0) * (1.0 - on),
            RegKind::BuckBoost | RegKind::Iso => self.vset * on,
            RegKind::ChargePump => self.mult * vin * on,
            RegKind::Ref => self.vset * on,
        }
    }

    fn switcher(&self) -> bool {
        matches!(self.kind, RegKind::Buck | RegKind::Boost | RegKind::BuckBoost | RegKind::Iso)
    }

    /// Currents into [in, out, gnd, nt]. The lag node current returns
    /// through the gnd pin (KCL holds at the part's own pins).
    fn currents(&self, t: f64, max_step: f64, lp: f64, v: &[f64], i: &mut [f64]) {
        let (vi, vo, vg, vt) = (v[0], v[1], v[2], v[3]);
        let vin = vi - vg;
        let vout = vo - vg;
        let on = self.pw(vin);
        // lag node (referenced to the gnd pin)
        i[3] = (vt - vg) - self.target(vin);
        let mut tgt = vt - vg;
        if self.switcher() && self.ripple > 0.0 && max_step <= 0.1 / self.fsw {
            let ph = (t * self.fsw).fract();
            let tri = 2.0 * (2.0 * ph - 1.0).abs() - 1.0;
            tgt += self.ripple * tri * on;
        }
        if self.kind == RegKind::Ldo && lp.is_finite() {
            tgt += self.psrr * (vin - lp) * on;
        }
        let x = (tgt - vout) / self.rout;
        let r = x / self.ilim;
        let xs = x / (1.0 + r * r * r * r).sqrt().sqrt();
        // an unpowered block cannot sink: the output goes high impedance
        let src = pos(xs, 1e-6);
        let xs = src + (xs - src) * on + 1e-9 * (tgt - vout);
        let iin = match self.kind {
            RegKind::Ldo | RegKind::Ref => pos(xs, 1e-6) + self.iq * on,
            _ => {
                let pout = vout * xs;
                pos(pout, 1e-6) / (self.eff * smax(vin.abs(), 0.5, 0.05)) * on + self.iq * on
            }
        };
        i[0] = iin;
        i[1] = -xs;
        i[2] = -iin + xs - i[3];
    }
}

impl Device for Reg {
    fn setup(&mut self, s: &mut Setup) {
        self.nt = s.internal("target");
        let nodes = [self.n[0], self.n[1], self.n[2], self.nt];
        self.fd = crate::devices::ext::common::FdLim::new(s, &nodes, &[(1, 2)], 1.0);
        self.cap = Cap2::new(s, self.nt, self.n[2]);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let (t, ms, lp) = (cx.t, cx.max_step, self.vin_lp);
        self.ms_last = ms;
        let mut fd = std::mem::take(&mut self.fd);
        let me = &*self;
        fd.load(cx, |v, i| me.currents(t, ms, lp, v, i));
        self.fd = fd;
        self.cap.load(cx, self.tau);
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        let vin = a.x[self.n[0]] - a.x[self.n[2]];
        self.lp_solve = self.vin_lp;
        self.t_acc = a.t;
        if a.dc || !self.vin_lp.is_finite() {
            self.vin_lp = vin;
        } else {
            let k = ((a.t - a.t_prev) / 1e-3).min(1.0);
            self.vin_lp += (vin - self.vin_lp) * k;
        }
        false
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let v = [x[self.n[0]], x[self.n[1]], x[self.n[2]], x[self.nt]];
        let mut i = [0.0; 4];
        self.currents(self.t_acc, self.ms_last, self.lp_solve, &v, &mut i);
        // the lag node (fd current + cap) nets to zero inside the part
        out[0] = i[0];
        out[1] = i[1];
        out[2] = -(i[0] + i[1]);
    }
    fn ui_state(&self, x: &[f64]) -> f64 {
        x[self.nt] - x[self.n[2]]
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let n = Reg::new(p);
        *self = Reg { nt: self.nt, fd: std::mem::take(&mut self.fd), cap: self.cap, vin_lp: self.vin_lp, lp_solve: self.lp_solve, t_acc: self.t_acc, ms_last: self.ms_last, ..n };
        Ok(true)
    }
}

// ---------------------------------------------------------------- 555

/// Behavioural 555: comparators at ctrl and ctrl/2, SR latch, discharge switch.
pub struct Timer555 {
    n: [usize; 8], // gnd, trig, out, reset, ctrl, thr, dis, vcc
    mid: usize,
    q: bool,
    edge: Edge,
    /// last accepted time (the output edge is evaluated there for the pin currents)
    t: f64,
    r1: G2,
    r2: G2,
    r3: G2,
    fd: FdBlock,
}

impl Timer555 {
    pub fn new(p: &Part) -> Timer555 {
        let mut n = [0; 8];
        n.copy_from_slice(&p.nets[..8]);
        Timer555 { n, mid: 0, q: false, edge: Edge::new(0.0, 1e-7), t: 0.0, r1: G2::default(), r2: G2::default(), r3: G2::default(), fd: FdBlock::default() }
    }
    fn want(&self, x: &[f64]) -> bool {
        let g = x[self.n[0]];
        let trig = x[self.n[1]] - g;
        let reset = x[self.n[3]] - g;
        let ctrl = x[self.n[4]] - g;
        let thr = x[self.n[5]] - g;
        if reset < 0.7 {
            return false;
        }
        if trig < 0.5 * ctrl {
            return true;
        }
        if thr > ctrl {
            return false;
        }
        self.q
    }
    /// currents into [gnd, out, dis, vcc]
    fn currents(&self, s: f64, v: &[f64], i: &mut [f64]) {
        let (vg, vo, vd, vcc) = (v[0], v[1], v[2], v[3]);
        let hi = vg + smax(vcc - vg - 1.7, 0.0, 0.05);
        let lo = vg + 0.1;
        let vt = lo + (hi - lo) * s;
        let iout = (vo - vt) / 10.0;
        let gdis = (1.0 - s) / 10.0 + 1e-9;
        let idis = gdis * (vd - vg);
        let iq = 3e-3 * powered(vcc - vg, 2.2, 1.0);
        let isrc = -iout;
        i[1] = iout;
        i[2] = idis;
        i[3] = iq + pos(isrc, 1e-6);
        i[0] = -(i[1] + i[2] + i[3]);
    }
    fn fd_nodes(&self) -> [usize; 4] {
        [self.n[0], self.n[2], self.n[6], self.n[7]]
    }
}

impl Device for Timer555 {
    fn setup(&mut self, s: &mut Setup) {
        self.mid = s.internal("divider");
        self.r1 = G2::new(s, self.n[7], self.n[4]);
        self.r2 = G2::new(s, self.n[4], self.mid);
        self.r3 = G2::new(s, self.mid, self.n[0]);
        let nodes = self.fd_nodes();
        self.fd = FdBlock::new(s, &nodes);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let g = 1.0 / 5000.0;
        self.r1.conductance(cx, g);
        self.r2.conductance(cx, g);
        self.r3.conductance(cx, g);
        let s = self.edge.value(cx.t);
        let mut fd = std::mem::take(&mut self.fd);
        let me = &*self;
        fd.load(cx, |v, i| me.currents(s, v, i));
        self.fd = fd;
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        self.want(a.x) != self.q
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let w = self.want(a.x);
        if w != self.q {
            self.q = w;
            if a.dc {
                self.edge = Edge::new(w as u8 as f64, 1e-7);
            } else {
                self.edge.go(a.t, w as u8 as f64);
            }
            return true;
        }
        false
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.edge.next_breakpoint(t)
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let nodes = self.fd_nodes();
        let v = [x[nodes[0]], x[nodes[1]], x[nodes[2]], x[nodes[3]]];
        let mut i = [0.0; 4];
        self.currents(self.edge.value(self.t), &v, &mut i);
        for o in out.iter_mut() {
            *o = 0.0;
        }
        let g = 1.0 / 5000.0;
        let i1 = self.r1.v(x) * g; // vcc -> ctrl
        let i3 = self.r3.v(x) * g; // mid -> gnd
        out[0] = i[0] - i3;
        out[2] = i[1];
        out[6] = i[2];
        out[7] = i[3] + i1;
        out[4] = -i1 + self.r2.v(x) * g;
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        out.push(DigitalValue::bit("q", self.q));
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        self.q as u8 as f64
    }
    fn save(&self) -> Vec<f64> {
        vec![self.q as u8 as f64]
    }
    fn restore(&mut self, s: &[f64]) {
        self.q = s.first().copied().unwrap_or(0.0) != 0.0;
        self.edge = Edge::new(self.q as u8 as f64, 1e-7);
    }
}
