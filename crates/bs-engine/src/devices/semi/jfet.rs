#![allow(unused_imports)]
use super::{depletion, exp_c, Diode, DiodeModel, E, ROOT2};
use crate::circuit::Part;
use crate::device::{Cap2, Device, G2};
use crate::diag::Diag;
use crate::engine::{LoadCtx, Setup, States};
use crate::num::{fetlim, limvds, pnjlim, VT};

// ---------------------------------------------------------------- JFET

pub struct Jfet {
    n: [usize; 3], // d, g, s
    ty: f64,
    vto: f64,
    beta: f64,
    lambda: f64,
    is: f64,
    vcrit: f64,
    h: [usize; 9],
    vgs: f64,
    vgd: f64,
    cg: f64,
    cd: f64,
    cgd: f64,
    gm: f64,
    gds: f64,
    ggs: f64,
    ggd: f64,
}

impl Jfet {
    pub fn new(p: &Part) -> Jfet {
        let pj = p.kind == "pjf";
        let is = p.num("is", 1e-14);
        Jfet {
            n: [p.nets[0], p.nets[1], p.nets[2]],
            ty: if pj { -1.0 } else { 1.0 },
            vto: p.num("vto", if pj { 2.0 } else { -2.0 }),
            beta: p.num("beta", 1e-3),
            lambda: p.num("lambda", 0.0),
            is,
            vcrit: VT * (VT / (ROOT2 * is)).ln(),
            h: [0; 9],
            vgs: 0.0,
            vgd: 0.0,
            cg: 0.0,
            cd: 0.0,
            cgd: 0.0,
            gm: 0.0,
            gds: 0.0,
            ggs: 0.0,
            ggd: 0.0,
        }
    }
    fn gate(&self, v: f64, gmin: f64) -> (f64, f64) {
        let vt = VT;
        if v < -3.0 * vt {
            let arg = 3.0 * vt / (v * E);
            let arg = arg * arg * arg;
            (-self.is * (1.0 + arg) + gmin * v, self.is * 3.0 * arg / v + gmin)
        } else {
            let e = exp_c(v / vt);
            (self.is * (e - 1.0) + gmin * v, self.is * e / vt + gmin)
        }
    }
    /// ngspice JFET (B = 1): (cdrain, gm, gds)
    fn ids(&self, vgs: f64, vgd: f64) -> (f64, f64, f64) {
        let vds = vgs - vgd;
        let vto = self.ty * self.vto;
        let beta = self.beta;
        let l = self.lambda;
        if vds >= 0.0 {
            let vgst = vgs - vto;
            if vgst <= 0.0 {
                return (0.0, 0.0, 0.0);
            }
            let betap = beta * (1.0 + l * vds);
            let twob = betap + betap;
            if vgst <= vds {
                (betap * vgst * vgst, twob * vgst, l * beta * vgst * vgst)
            } else {
                (betap * vds * (vgst + vgst - vds), twob * vds, twob * (vgst - vds) + l * beta * vds * (vgst + vgst - vds))
            }
        } else {
            let vgdt = vgd - vto;
            if vgdt <= 0.0 {
                return (0.0, 0.0, 0.0);
            }
            let betap = beta * (1.0 - l * vds);
            let twob = betap + betap;
            if vgdt <= -vds {
                let gm = -twob * vgdt;
                (-betap * vgdt * vgdt, gm, l * beta * vgdt * vgdt - gm)
            } else {
                (betap * vds * (vgdt + vgdt + vds), twob * vds, twob * vgdt - l * beta * vds * (vgdt + vgdt + vds))
            }
        }
    }
}

impl Device for Jfet {
    fn setup(&mut self, s: &mut Setup) {
        let [d, g, sn] = self.n;
        self.h = [s.entry(d, d), s.entry(g, g), s.entry(sn, sn), s.entry(d, g), s.entry(d, sn), s.entry(g, d), s.entry(g, sn), s.entry(sn, d), s.entry(sn, g)];
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let [d, g, s] = self.n;
        let t = self.ty;
        let vto = t * self.vto;
        let (mut vgs, mut vgd);
        if cx.init {
            vgs = -1.0;
            vgd = -1.0;
        } else {
            vgs = t * (cx.x[g] - cx.x[s]);
            vgd = t * (cx.x[g] - cx.x[d]);
            if cx.pred {
                self.vgs = vgs;
                self.vgd = vgd;
            }
            let (a, l1) = pnjlim(vgs, self.vgs, VT, self.vcrit);
            let (b, l2) = pnjlim(vgd, self.vgd, VT, self.vcrit);
            cx.noncon |= l1 || l2;
            vgs = fetlim(a, self.vgs, vto);
            vgd = fetlim(b, self.vgd, vto);
        }
        let vds = vgs - vgd;
        let (cgs_, ggs) = self.gate(vgs, cx.gmin);
        let (cgd, ggd) = self.gate(vgd, cx.gmin);
        let cg = cgs_ + cgd;
        let (cdrain, gm, gds) = self.ids(vgs, vgd);
        let cd = cdrain - cgd;
        self.vgs = vgs;
        self.vgd = vgd;
        self.cg = cg;
        self.cd = cd;
        self.cgd = cgd;
        self.gm = gm;
        self.gds = gds;
        self.ggs = ggs;
        self.ggd = ggd;
        // ngspice JFET load
        let ceqgd = t * (cgd - ggd * vgd);
        let ceqgs = t * ((cg - cgd) - ggs * vgs);
        let cdreq = t * ((cd + cgd) - gds * vds - gm * vgs);
        cx.rhs[g] += -ceqgs - ceqgd;
        cx.rhs[d] += -cdreq + ceqgd;
        cx.rhs[s] += cdreq + ceqgs;
        let h = self.h;
        let m = &mut *cx.m;
        m[h[0]] += gds + ggd;
        m[h[1]] += ggd + ggs;
        m[h[2]] += gds + gm + ggs;
        m[h[3]] += gm - ggd;
        m[h[4]] += -gds - gm;
        m[h[5]] += -ggd;
        m[h[6]] += -ggs;
        m[h[7]] += -gds;
        m[h[8]] += -ggs - gm;
    }
    fn converged(&self, x: &[f64]) -> bool {
        let [d, g, s] = self.n;
        let t = self.ty;
        let vgs = t * (x[g] - x[s]);
        let vgd = t * (x[g] - x[d]);
        let delvgs = vgs - self.vgs;
        let delvgd = vgd - self.vgd;
        let delvds = delvgs - delvgd;
        let cghat = self.cg + self.ggd * delvgd + self.ggs * delvgs;
        let cdhat = self.cd + self.gm * delvgs + self.gds * delvds - self.ggd * delvgd;
        let (rt, at) = crate::num::conv_tol();
        let ok1 = (cghat - self.cg).abs() < rt * cghat.abs().max(self.cg.abs()) + at;
        let ok2 = (cdhat - self.cd).abs() < rt * cdhat.abs().max(self.cd.abs()) + at;
        ok1 && ok2
    }
    fn pin_currents(&self, x: &[f64], _st: &States, out: &mut [f64]) {
        let [d, g, s] = self.n;
        let t = self.ty;
        let vgs = t * (x[g] - x[s]);
        let vgd = t * (x[g] - x[d]);
        let (cgs, _) = self.gate(vgs, 1e-12);
        let (cgd, _) = self.gate(vgd, 1e-12);
        let (cdrain, ..) = self.ids(vgs, vgd);
        let id = t * (cdrain - cgd);
        let ig = t * (cgs + cgd);
        out[0] = id;
        out[1] = ig;
        out[2] = -id - ig;
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let n = Jfet::new(p);
        *self = Jfet { h: self.h, vgs: self.vgs, vgd: self.vgd, ..n };
        Ok(true)
    }
}
