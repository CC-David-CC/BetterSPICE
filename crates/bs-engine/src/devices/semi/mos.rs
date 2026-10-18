#![allow(unused_imports)]
use super::{depletion, exp_c, Diode, DiodeModel, E, ROOT2};
use crate::circuit::Part;
use crate::device::{Cap2, Device, G2};
use crate::diag::Diag;
use crate::engine::{LoadCtx, Setup, States};
use crate::num::{fetlim, limvds, pnjlim, VT};

// ---------------------------------------------------------------- MOSFET level 1

pub struct Mos {
    n: [usize; 4], // d, g, s, b
    ty: f64,
    vto: f64,
    beta: f64,
    lambda: f64,
    gamma: f64,
    phi: f64,
    is: f64,
    cgs: f64,
    cgd: f64,
    body: Option<Diode>,
    c_gs: Cap2,
    c_gd: Cap2,
    h: Vec<usize>,
    vcrit: f64,
    // last load
    vgs: f64,
    vds: f64,
    vbs: f64,
    von: f64,
    cd: f64,
    gm: f64,
    gds: f64,
    gmbs: f64,
    gbd: f64,
    gbs: f64,
    cbd: f64,
    cbs: f64,
    mode: f64,
}

impl Mos {
    pub fn new(p: &Part) -> Mos {
        let pm = p.kind == "pmos";
        let ty = if pm { -1.0 } else { 1.0 };
        let dep = p.variant.as_deref() == Some("dep");
        let mut vto = p.num("vto", if pm { -2.0 } else { 2.0 });
        if dep {
            vto = if pm { vto.abs() } else { -vto.abs() };
        }
        let mut kp = p.num("kp", 0.1);
        if !p.has("kp") && p.has("rds_on") {
            let r = p.num("rds_on", 0.1).max(1e-6);
            kp = 1.0 / (r * (10.0 - vto.abs()).max(1.0));
        }
        let power = p.variant.as_deref() == Some("power") || matches!(p.variant.as_deref(), Some("gan" | "sic"));
        let body_on = p.num("bodyDiode", if power { 1.0 } else { 0.0 }) != 0.0;
        let d = p.nets[0];
        let s = p.nets[2];
        let b = if p.nets.len() >= 4 { p.nets[3] } else { s };
        let body = if body_on {
            let md = DiodeModel::simple(1e-12, 1.0);
            // nmos: anode = source, cathode = drain; pmos reversed
            Some(if pm { Diode::with_model(d, s, md, false) } else { Diode::with_model(s, d, md, false) })
        } else {
            None
        };
        let is = 1e-14;
        let vt = VT;
        Mos {
            n: [d, p.nets[1], s, b],
            ty,
            vto,
            beta: kp,
            lambda: p.num("lambda", 0.01),
            gamma: p.num("gamma", 0.0),
            phi: p.num("phi", 0.6),
            is,
            cgs: p.num("cgs", 0.0),
            cgd: p.num("cgd", 0.0),
            body,
            c_gs: Cap2::default(),
            c_gd: Cap2::default(),
            h: vec![],
            vcrit: vt * (vt / (ROOT2 * is)).ln(),
            vgs: 0.0,
            vds: 0.0,
            vbs: 0.0,
            von: ty * vto,
            cd: 0.0,
            gm: 0.0,
            gds: 0.0,
            gmbs: 0.0,
            gbd: 0.0,
            gbs: 0.0,
            cbd: 0.0,
            cbs: 0.0,
            mode: 1.0,
        }
    }

    /// Drain current eval (ngspice MOS1 Shichman-Hodges). Returns (cdrain, gm, gds, gmbs, von).
    fn ids(&self, vgs: f64, vds: f64, vbs: f64, vbd: f64, vgd: f64, mode: f64) -> (f64, f64, f64, f64, f64) {
        let tphi = self.phi;
        // ngspice MOS1temp: tVbi = vto - type * gamma * sqrt(phi)
        let tvbi = self.vto - self.ty * self.gamma * tphi.sqrt();
        let vb = if mode > 0.0 { vbs } else { vbd };
        let sarg = if vb <= 0.0 {
            (tphi - vb).sqrt()
        } else {
            let s = tphi.sqrt();
            (s - vb / (s + s)).max(0.0)
        };
        let von = tvbi * self.ty + self.gamma * sarg;
        let vgst = (if mode > 0.0 { vgs } else { vgd }) - von;
        let arg = if sarg <= 0.0 { 0.0 } else { self.gamma / (sarg + sarg) };
        if vgst <= 0.0 {
            return (0.0, 0.0, 0.0, 0.0, von);
        }
        let vdsm = vds * mode;
        let betap = self.beta * (1.0 + self.lambda * vdsm);
        if vgst <= vdsm {
            let cdrain = betap * vgst * vgst * 0.5;
            let gm = betap * vgst;
            let gds = self.lambda * self.beta * vgst * vgst * 0.5;
            (cdrain, gm, gds, gm * arg, von)
        } else {
            let cdrain = betap * vdsm * (vgst - 0.5 * vdsm);
            let gm = betap * vdsm;
            let gds = betap * (vgst - vdsm) + self.lambda * self.beta * vdsm * (vgst - 0.5 * vdsm);
            (cdrain, gm, gds, gm * arg, von)
        }
    }

    fn junction(&self, v: f64, gmin: f64) -> (f64, f64) {
        let vt = VT;
        if v <= -3.0 * vt {
            (gmin * v - self.is, gmin)
        } else {
            let e = exp_c(v / vt);
            (self.is * (e - 1.0) + gmin * v, self.is * e / vt + gmin)
        }
    }

    /// Terminal voltages in n-type convention.
    fn volts(&self, x: &[f64]) -> (f64, f64, f64) {
        let [d, g, s, b] = self.n;
        let t = self.ty;
        (t * (x[g] - x[s]), t * (x[d] - x[s]), t * (x[b] - x[s]))
    }
}

impl Mos {
    pub(crate) fn set_nodes(&mut self, n: [usize; 4]) {
        self.n = n;
    }
}

impl Device for Mos {
    fn setup(&mut self, s: &mut Setup) {
        let [d, g, sn, b] = self.n;
        // order: dd gg ss bb, db? (as ngspice)
        let pairs = [(d, d), (g, g), (sn, sn), (b, b), (d, g), (d, sn), (d, b), (sn, g), (sn, d), (sn, b), (b, d), (b, sn)];
        self.h = pairs.iter().map(|&(r, c)| s.entry(r, c)).collect();
        if let Some(bd) = self.body.as_mut() {
            bd.setup(s);
        }
        if self.cgs > 0.0 {
            self.c_gs = Cap2::new(s, g, sn);
        }
        if self.cgd > 0.0 {
            self.c_gd = Cap2::new(s, g, d);
        }
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let t = self.ty;
        let (mut vgs, mut vds, mut vbs);
        if cx.init {
            vbs = -1.0;
            vgs = t * self.vto;
            vds = 0.0;
        } else {
            let (g0, d0, b0) = self.volts(cx.x);
            vgs = g0;
            vds = d0;
            vbs = b0;
            if cx.pred {
                self.vgs = vgs;
                self.vds = vds;
                self.vbs = vbs;
            }
            let mut vgd = vgs - vds;
            let vgdo = self.vgs - self.vds;
            let von = self.von;
            if self.vds >= 0.0 {
                vgs = fetlim(vgs, self.vgs, von);
                vds = vgs - vgd;
                vds = limvds(vds, self.vds);
                vgd = vgs - vds;
            } else {
                vgd = fetlim(vgd, vgdo, von);
                vds = vgs - vgd;
                vds = -limvds(-vds, -self.vds);
                vgs = vgd + vds;
            }
            let _ = vgd;
            if vds >= 0.0 {
                let (v, l) = pnjlim(vbs, self.vbs, VT, self.vcrit);
                vbs = v;
                cx.noncon |= l;
            } else {
                let vbd0 = self.vbs - self.vds;
                let (v, l) = pnjlim(vbs - vds, vbd0, VT, self.vcrit);
                vbs = v + vds;
                cx.noncon |= l;
            }
            let _ = (g0, d0);
        }
        let vbd = vbs - vds;
        let vgd = vgs - vds;
        let (cbs, gbs) = self.junction(vbs, cx.gmin);
        let (cbd, gbd) = self.junction(vbd, cx.gmin);
        let mode = if vds >= 0.0 { 1.0 } else { -1.0 };
        let (cdrain, gm, gds, gmbs, von) = self.ids(vgs, vds, vbs, vbd, vgd, mode);
        self.von = t * von;
        self.vgs = vgs;
        self.vds = vds;
        self.vbs = vbs;
        self.mode = mode;
        self.cd = mode * cdrain - cbd;
        self.gm = gm;
        self.gds = gds;
        self.gmbs = gmbs;
        self.gbd = gbd;
        self.gbs = gbs;
        self.cbd = cbd;
        self.cbs = cbs;
        let ceqbs = t * (cbs - gbs * vbs);
        let ceqbd = t * (cbd - gbd * vbd);
        let (xnrm, xrev, cdreq) = if mode >= 0.0 {
            (1.0, 0.0, t * (cdrain - gds * vds - gm * vgs - gmbs * vbs))
        } else {
            (0.0, 1.0, -t * (cdrain - gds * (-vds) - gm * vgd - gmbs * vbd))
        };
        let [d, _g, s, b] = self.n;
        cx.rhs[b] -= ceqbs + ceqbd;
        cx.rhs[d] += ceqbd - cdreq;
        cx.rhs[s] += cdreq + ceqbs;
        let h = &self.h;
        let m = &mut *cx.m;
        // dd gg ss bb dg ds db sg sd sb bd bs
        m[h[0]] += gds + gbd + xrev * (gm + gmbs);
        m[h[2]] += gds + gbs + xnrm * (gm + gmbs);
        m[h[3]] += gbd + gbs;
        m[h[4]] += (xnrm - xrev) * gm;
        m[h[6]] += -gbd + (xnrm - xrev) * gmbs;
        m[h[5]] += -gds - xnrm * (gm + gmbs);
        m[h[7]] += -(xnrm - xrev) * gm;
        m[h[9]] += -gbs - (xnrm - xrev) * gmbs;
        m[h[8]] += -gds - xrev * (gm + gmbs);
        m[h[10]] -= gbd;
        m[h[11]] -= gbs;
        if let Some(bd) = self.body.as_mut() {
            bd.load(cx);
        }
        if self.cgs > 0.0 {
            self.c_gs.load(cx, self.cgs);
        }
        if self.cgd > 0.0 {
            self.c_gd.load(cx, self.cgd);
        }
    }
    fn converged(&self, x: &[f64]) -> bool {
        // ngspice MOS1convTest
        let (vgs, vds, vbs) = self.volts(x);
        let vbd = vbs - vds;
        let vgd = vgs - vds;
        let vgdo = self.vgs - self.vds;
        let delvbs = vbs - self.vbs;
        let delvbd = vbd - (self.vbs - self.vds);
        let delvgs = vgs - self.vgs;
        let delvds = vds - self.vds;
        let delvgd = vgd - vgdo;
        let cdhat = if self.mode >= 0.0 {
            self.cd - self.gbd * delvbd + self.gmbs * delvbs + self.gm * delvgs + self.gds * delvds
        } else {
            self.cd - (self.gbd - self.gmbs) * delvbd - self.gm * delvgd + self.gds * delvds
        };
        let cbhat = self.cbs + self.cbd + self.gbd * delvbd + self.gbs * delvbs;
        let tol = { let (rt, at) = crate::num::conv_tol(); rt * cdhat.abs().max(self.cd.abs()) + at };
        if (cdhat - self.cd).abs() >= tol {
            return false;
        }
        let cb = self.cbs + self.cbd;
        let tol = { let (rt, at) = crate::num::conv_tol(); rt * cbhat.abs().max(cb.abs()) + at };
        if (cbhat - cb).abs() > tol {
            return false;
        }
        self.body.as_ref().is_none_or(|b| b.converged(x))
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        let t = self.ty;
        let (vgs, vds, vbs) = self.volts(x);
        let vbd = vbs - vds;
        let mode = if vds >= 0.0 { 1.0 } else { -1.0 };
        let (cdrain, ..) = self.ids(vgs, vds, vbs, vbd, vgs - vds, mode);
        let (cbs, _) = self.junction(vbs, 1e-12);
        let (cbd, _) = self.junction(vbd, 1e-12);
        let mut id = t * (mode * cdrain - cbd);
        let ib = t * (cbd + cbs);
        let mut is = -id - ib;
        let mut ig = 0.0;
        if self.cgs > 0.0 {
            let i = self.c_gs.current(st);
            ig += i;
            is -= i;
        }
        if self.cgd > 0.0 {
            let i = self.c_gd.current(st);
            ig += i;
            id -= i;
        }
        if let Some(bd) = &self.body {
            let mut o = [0.0; 2];
            bd.pin_currents(x, st, &mut o);
            if t > 0.0 {
                is += o[0];
                id += o[1];
            } else {
                id += o[0];
                is += o[1];
            }
        }
        out[0] = id;
        out[1] = ig;
        if out.len() >= 4 {
            out[2] = is;
            out[3] = ib;
        } else {
            out[2] = is + ib;
        }
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let nm = Mos::new(p);
        if nm.body.is_some() != self.body.is_some() || (nm.cgs > 0.0) != (self.cgs > 0.0) || (nm.cgd > 0.0) != (self.cgd > 0.0) {
            return Ok(false);
        }
        self.vto = nm.vto;
        self.beta = nm.beta;
        self.lambda = nm.lambda;
        self.gamma = nm.gamma;
        self.phi = nm.phi;
        self.cgs = nm.cgs;
        self.cgd = nm.cgd;
        Ok(true)
    }
}
