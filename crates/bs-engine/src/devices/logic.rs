//! Behavioural logic: not/and/or/nand/nor/xor, dff, counter4, and the sequential parts jkff, tff, dlatch, srlatch.
//!
//! Sequential parts (DEVICES.md): `jkff` (j, clk, k, set, rst, q, qn) and `tff` (t, clk, set, rst, q, qn) change on the
//! rising clock edge (JK: 00 hold, 10 set, 01 reset, 11 toggle; T: toggle while t is high); `set` / `rst` are
//! asynchronous and active high (open pins read low), both active drive q and qn high (74xx behaviour) and keep the
//! stored bit. `dlatch` (d, en, q, qn) is transparent while en is high. `srlatch` (s, r, q, qn) is a NOR pair: s sets,
//! r resets, s = r = 1 drives both outputs low; the input released last wins, a release of both in the same instant
//! leaves the latch reset (a real pair settles to either side).
//!
//! Inputs are read against vdd/2 at accepted time points (threshold
//! crossings are located as events); outputs are ground-referenced sources
//! behind `rout` with a smooth edge that starts tpd/2 after the input change
//! and lasts tpd, so Newton never sees a step.

use crate::circuit::Part;
use crate::device::{Cap2, Device, DigitalValue, Edge, G2};
use crate::diag::Diag;
use crate::engine::{AcceptCtx, LoadCtx, Setup, States};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kind {
    Not,
    And,
    Or,
    Nand,
    Nor,
    Xor,
    Dff,
    Counter4,
    Jkff,
    Tff,
    Dlatch,
    Srlatch,
}

pub struct Logic {
    kind: Kind,
    ins: Vec<usize>,
    outs: Vec<usize>,
    vdd: f64,
    tpd: f64,
    rout: f64,
    state: Vec<bool>,
    edges: Vec<Edge>,
    g: Vec<G2>,
    clk: bool,
    count: u8,
    t: f64,
    /// stored bit of jkff / tff / dlatch / srlatch (their outputs can differ from it: set and reset both active)
    mem: bool,
    /// datasheet extras, all off until set: input thresholds (vil, vih; a bit between them keeps its last value), output
    /// levels (vol, voh; None: 0 and vdd), the low-to-high and high-to-low delays, the input capacitance
    th: Option<(f64, f64)>,
    inb: Vec<bool>,
    lv: Option<(f64, f64)>,
    tplh: f64,
    tphl: f64,
    cin: f64,
    capi: Vec<Cap2>,
}

impl Logic {
    pub fn new(p: &Part) -> Logic {
        let kind = match p.kind.as_str() {
            "not" => Kind::Not,
            "and" => Kind::And,
            "or" => Kind::Or,
            "nand" => Kind::Nand,
            "nor" => Kind::Nor,
            "xor" => Kind::Xor,
            "dff" => Kind::Dff,
            "jkff" => Kind::Jkff,
            "tff" => Kind::Tff,
            "dlatch" => Kind::Dlatch,
            "srlatch" => Kind::Srlatch,
            _ => Kind::Counter4,
        };
        let (ni, no) = match kind {
            Kind::Not => (1, 1),
            Kind::Dff | Kind::Dlatch | Kind::Srlatch => (2, 2),
            Kind::Jkff => (5, 2),
            Kind::Tff => (4, 2),
            Kind::Counter4 => (1, 4),
            _ => (2, 1),
        };
        let tpd = p.num("tpd", 1e-8).max(1e-11);
        let vdd = p.num("vdd", 5.0);
        let th = (p.has("vil") || p.has("vih")).then(|| {
            let (il, ih) = (p.num("vil", 0.5 * vdd), p.num("vih", 0.5 * vdd));
            (il.min(ih), ih.max(il))
        });
        let lv = (p.has("voh") || p.has("vol")).then(|| (p.num("vol", 0.0), p.num("voh", vdd)));
        Logic {
            kind,
            ins: p.nets[..ni].to_vec(),
            outs: p.nets[ni..ni + no].to_vec(),
            vdd: p.num("vdd", 5.0),
            tpd,
            rout: p.num("rout", 50.0).max(1e-3),
            state: vec![false; no],
            edges: vec![Edge::new(0.0, tpd); no],
            g: vec![G2::default(); no],
            clk: false,
            count: 0,
            t: 0.0,
            mem: false,
            th,
            inb: vec![false; ni],
            lv,
            tplh: p.num("tplh", tpd).max(1e-11),
            tphl: p.num("tphl", tpd).max(1e-11),
            cin: p.num("cin", 0.0).max(0.0),
            capi: Vec::new(),
        }
    }

    fn bit(&self, x: &[f64], k: usize) -> bool {
        match self.th {
            None => x[self.ins[k]] > 0.5 * self.vdd,
            Some((il, ih)) => {
                let v = x[self.ins[k]];
                if v > ih {
                    true
                } else if v < il {
                    false
                } else {
                    self.inb[k]
                }
            }
        }
    }

    /// the voltage the input crossing is located at
    fn vmid(&self) -> f64 {
        match self.th {
            None => 0.5 * self.vdd,
            Some((il, ih)) => 0.5 * (il + ih),
        }
    }

    /// output pin source voltage for an edge value 0..1
    fn level(&self, e: f64) -> f64 {
        match self.lv {
            None => self.vdd * e,
            Some((lo, hi)) => lo + (hi - lo) * e,
        }
    }

    /// Desired outputs at solution x (clocked parts: given a rising edge flag).
    fn want(&self, x: &[f64], rising: bool) -> [bool; 4] {
        self.want_mem(x, rising).0
    }

    /// Desired outputs and the stored bit (jkff, tff, dlatch, srlatch) at solution x.
    fn want_mem(&self, x: &[f64], rising: bool) -> ([bool; 4], bool) {
        let m = self.mem;
        let pair = |q: bool, qn: bool| [q, qn, false, false];
        let out = match self.kind {
            Kind::Jkff | Kind::Tff => {
                let (ks, kr) = if self.kind == Kind::Jkff { (3, 4) } else { (2, 3) };
                let (s, r) = (self.bit(x, ks), self.bit(x, kr));
                let m = if s && !r {
                    true
                } else if r && !s {
                    false
                } else if s && r || !rising {
                    m
                } else if self.kind == Kind::Tff {
                    m ^ self.bit(x, 0)
                } else {
                    match (self.bit(x, 0), self.bit(x, 2)) {
                        (false, false) => m,
                        (true, false) => true,
                        (false, true) => false,
                        (true, true) => !m,
                    }
                };
                return (if s && r { pair(true, true) } else { pair(m, !m) }, m);
            }
            Kind::Dlatch => {
                let m = if self.bit(x, 1) { self.bit(x, 0) } else { m };
                return (pair(m, !m), m);
            }
            Kind::Srlatch => {
                let (s, r) = (self.bit(x, 0), self.bit(x, 1));
                if s && r {
                    return (pair(false, false), false);
                }
                let m = if s { true } else if r { false } else { m };
                return (pair(m, !m), m);
            }
            _ => self.want_comb(x, rising),
        };
        (out, m)
    }

    fn want_comb(&self, x: &[f64], rising: bool) -> [bool; 4] {
        match self.kind {
            Kind::Not => [!self.bit(x, 0), false, false, false],
            Kind::And => [self.bit(x, 0) && self.bit(x, 1), false, false, false],
            Kind::Or => [self.bit(x, 0) || self.bit(x, 1), false, false, false],
            Kind::Nand => [!(self.bit(x, 0) && self.bit(x, 1)), false, false, false],
            Kind::Nor => [!(self.bit(x, 0) || self.bit(x, 1)), false, false, false],
            Kind::Xor => [self.bit(x, 0) ^ self.bit(x, 1), false, false, false],
            Kind::Dff => {
                let q = if rising { self.bit(x, 0) } else { self.state[0] };
                [q, !q, false, false]
            }
            Kind::Counter4 => {
                let c = if rising { self.count.wrapping_add(1) & 15 } else { self.count };
                [c & 1 == 1, c >> 1 & 1 == 1, c >> 2 & 1 == 1, c >> 3 & 1 == 1]
            }
            Kind::Jkff | Kind::Tff | Kind::Dlatch | Kind::Srlatch => unreachable!(),
        }
    }

    fn clocked(&self) -> bool {
        matches!(self.kind, Kind::Dff | Kind::Counter4 | Kind::Jkff | Kind::Tff)
    }

    /// Time of the input crossing that changed the outputs in the step `a.t_prev`..`a.t`, linear between the two
    /// points: the clock's on a rising edge, else the last input that crossed vdd/2 (`a.t` when none did).
    fn crossing(&self, a: &AcceptCtx, rising: bool) -> f64 {
        let vth = self.vmid();
        let at = |k: usize| -> Option<f64> {
            let n = self.ins[k];
            let (p, q) = (a.x_prev.get(n).copied()?, a.x[n]);
            if (p > vth) == (q > vth) || q == p {
                return None;
            }
            Some(a.t_prev + (a.t - a.t_prev) * ((vth - p) / (q - p)).clamp(0.0, 1.0))
        };
        let t = if rising {
            at(if matches!(self.kind, Kind::Dff | Kind::Jkff | Kind::Tff) { 1 } else { 0 })
        } else {
            (0..self.ins.len()).filter_map(at).reduce(f64::max)
        };
        t.unwrap_or(a.t).min(a.t)
    }

    fn clk_now(&self, x: &[f64]) -> bool {
        let k = if matches!(self.kind, Kind::Dff | Kind::Jkff | Kind::Tff) { 1 } else { 0 };
        self.bit(x, k)
    }
}

impl Device for Logic {
    fn setup(&mut self, s: &mut Setup) {
        for (k, &o) in self.outs.iter().enumerate() {
            self.g[k] = G2::new(s, o, 0);
        }
        if self.cin > 0.0 {
            self.capi = self.ins.iter().map(|&n| Cap2::new(s, n, 0)).collect();
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let g = 1.0 / self.rout;
        for k in 0..self.outs.len() {
            let v = self.level(self.edges[k].value(cx.t));
            self.g[k].conductance(cx, g);
            self.g[k].current(cx, -g * v);
        }
        for c in &self.capi {
            c.load(cx, self.cin);
        }
    }
    fn event(&self, a: &AcceptCtx) -> bool {
        if matches!(self.kind, Kind::Jkff | Kind::Tff) {
            // the clock edge, or an asynchronous set / reset that changes the outputs
            (!self.clk && self.clk_now(a.x)) || self.want(a.x, false)[..2] != self.state[..]
        } else if self.clocked() {
            !self.clk && self.clk_now(a.x)
        } else {
            self.want(a.x, false)[..self.state.len()] != self.state[..]
        }
    }
    fn accept(&mut self, a: &AcceptCtx) -> bool {
        self.t = a.t;
        let rising = self.clocked() && !self.clk && self.clk_now(a.x) && !a.dc;
        let (w, m) = self.want_mem(a.x, rising);
        self.mem = m;
        if self.clocked() {
            self.clk = self.clk_now(a.x);
            if rising && self.kind == Kind::Counter4 {
                self.count = self.count.wrapping_add(1) & 15;
            }
        }
        let mut changed = false;
        // the edge starts tpd/2 after the input crossing, not after the accepted point that follows it (up to a step,
        // 1 ns at an event, later); never before the accepted point, whose solution used the old output
        let mut cross = None;
        for k in 0..self.state.len() {
            if a.dc {
                changed |= self.state[k] != w[k];
                self.state[k] = w[k];
                self.edges[k] = Edge::new(w[k] as u8 as f64, if w[k] { self.tplh } else { self.tphl });
            } else if w[k] != self.state[k] {
                self.state[k] = w[k];
                let tdir = if w[k] { self.tplh } else { self.tphl };
                let c = *cross.get_or_insert_with(|| self.crossing(a, rising));
                let d = (c + 0.5 * tdir - a.t).max(0.0);
                self.edges[k].go_delayed(a.t, d, w[k] as u8 as f64);
                self.edges[k].tr = tdir;
                changed = true;
            }
        }
        if self.th.is_some() {
            for k in 0..self.inb.len() {
                self.inb[k] = self.bit(a.x, k);
            }
        }
        changed
    }
    fn has_breakpoints(&self) -> bool {
        true
    }
    fn next_breakpoint(&self, t: f64) -> f64 {
        self.edges.iter().map(|e| e.next_breakpoint(t)).fold(f64::INFINITY, f64::min)
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        let ni = self.ins.len();
        for o in out.iter_mut() {
            *o = 0.0;
        }
        for (k, c) in self.capi.iter().enumerate() {
            out[k] = c.current(st);
        }
        for k in 0..self.outs.len() {
            let v = self.level(self.edges[k].value(self.t));
            out[ni + k] = (x[self.outs[k]] - v) / self.rout;
        }
    }
    fn digital(&self, out: &mut Vec<DigitalValue>) {
        match self.kind {
            Kind::Counter4 => out.push(DigitalValue::bus("q", 4, self.count as u64)),
            Kind::Dff | Kind::Jkff | Kind::Tff | Kind::Dlatch | Kind::Srlatch => out.push(DigitalValue::bit("q", self.state[0])),
            _ => out.push(DigitalValue::bit("out", self.state[0])),
        }
    }
    fn ui_state(&self, _x: &[f64]) -> f64 {
        if self.kind == Kind::Counter4 {
            self.count as f64
        } else {
            self.state[0] as u8 as f64
        }
    }
    fn save(&self) -> Vec<f64> {
        let mut v: Vec<f64> = self.state.iter().map(|&b| b as u8 as f64).collect();
        v.push(self.count as f64);
        v.push(self.clk as u8 as f64);
        v.push(self.mem as u8 as f64);
        v
    }
    fn restore(&mut self, s: &[f64]) {
        // (snapshots from before the stored bit have one value less)
        if s.len() == self.state.len() + 2 || s.len() == self.state.len() + 3 {
            for k in 0..self.state.len() {
                self.state[k] = s[k] != 0.0;
                self.edges[k] = Edge::new(s[k], self.tpd);
            }
            self.count = s[self.state.len()] as u8;
            self.clk = s[self.state.len() + 1] != 0.0;
            self.mem = s.get(self.state.len() + 2).is_some_and(|&b| b != 0.0);
        }
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let n = Logic::new(p);
        // a capacitor appearing or going needs a new setup
        if (n.cin > 0.0) != (self.cin > 0.0) {
            return Ok(false);
        }
        self.vdd = n.vdd;
        self.tpd = n.tpd;
        self.tplh = n.tplh;
        self.tphl = n.tphl;
        self.th = n.th;
        self.lv = n.lv;
        self.cin = n.cin;
        // the output edges last tpd: a changed tpd must reach the edges already built
        for (k, e) in self.edges.iter_mut().enumerate() {
            e.tr = if self.state[k] { self.tplh } else { self.tphl };
        }
        self.rout = n.rout;
        Ok(true)
    }
}
