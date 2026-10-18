//! Semiconductor models: diode (level 1), LED, BJT (Gummel-Poon subset),
//! MOSFET (level 1, Shichman-Hodges), JFET, IGBT (behavioural).
//!
//! The diode, BJT, MOSFET and JFET equations, default values, limiting
//! and convergence tests are adapted from ngspice (BSD-3-Clause,
//! src/spicelib/devices/{dio,bjt,mos1,jfet}; Copyright 1990 Regents of the
//! University of California, authors T. Quarles et al.) so results match
//! ngspice for the "exact" device class.

use crate::circuit::Part;
use crate::device::{Cap2, Device, G2};
use crate::diag::Diag;
use crate::engine::{LoadCtx, Setup, States};
use crate::num::{fetlim, limvds, pnjlim, VT};

const E: f64 = std::f64::consts::E;
const ROOT2: f64 = std::f64::consts::SQRT_2;
const MAX_EXP_ARG: f64 = 709.0;

#[inline]
fn exp_c(x: f64) -> f64 {
    x.min(MAX_EXP_ARG).exp()
}

/// Depletion charge and capacitance (SPICE form with linear extension above fc*vj).
#[inline]
fn depletion(v: f64, cz: f64, vj: f64, m: f64, fc: f64) -> (f64, f64) {
    if cz == 0.0 {
        return (0.0, 0.0);
    }
    let fcv = fc * vj;
    if v < fcv {
        let arg = 1.0 - v / vj;
        let sarg = (-m * arg.ln()).exp();
        (vj * cz * (1.0 - arg * sarg) / (1.0 - m), cz * sarg)
    } else {
        let xfc = (1.0 - fc).ln();
        let f1 = vj * (1.0 - ((1.0 - m) * xfc).exp()) / (1.0 - m);
        let f2 = ((1.0 + m) * xfc).exp();
        let f3 = 1.0 - fc * (1.0 + m);
        let czf2 = cz / f2;
        (cz * f1 + czf2 * (f3 * (v - fcv) + (m / (vj + vj)) * (v * v - fcv * fcv)), czf2 * (f3 + m * v / vj))
    }
}

// ---------------------------------------------------------------- diode

#[derive(Clone, Debug)]
pub struct DiodeModel {
    pub is: f64,
    pub n: f64,
    pub rs: f64,
    pub bv: Option<f64>,
    pub ibv: f64,
    pub cj0: f64,
    pub vj: f64,
    pub m: f64,
    pub fc: f64,
    pub tt: f64,
}

impl DiodeModel {
    pub fn from_part(p: &Part, led: bool) -> DiodeModel {
        let (is, n, rs) = if led {
            // defaults by colour (about 1.9 / 2.0 / 2.2 / 3.2 V at 20 mA)
            match p.str("color").unwrap_or("red").to_ascii_lowercase().as_str() {
                "orange" | "yellow" | "amber" => (1e-19, 1.9, 2.0),
                "green" => (1e-20, 2.0, 2.0),
                "blue" | "white" | "uv" | "violet" | "pink" => (1e-22, 2.6, 2.0),
                "ir" | "infrared" => (1e-16, 1.6, 1.0),
                _ => (1e-18, 1.9, 2.0),
            }
        } else {
            (1e-14, 1.0, 0.0)
        };
        let bv = if p.has("bv") && p.num("bv", f64::INFINITY).is_finite() { Some(p.num("bv", 0.0)) } else { None };
        DiodeModel {
            is: p.num("is", is),
            n: p.num("n", n),
            rs: p.num("rs", rs),
            bv,
            ibv: p.num("ibv", 1e-3),
            cj0: p.num("cj0", 0.0),
            vj: p.num("vj", 1.0),
            m: p.num("m", 0.5),
            fc: p.num("fc", 0.5),
            tt: p.num("tt", 0.0),
        }
    }
    fn vte(&self) -> f64 {
        self.n * VT
    }
    fn vcrit(&self) -> f64 {
        let vte = self.vte();
        vte * (vte / (ROOT2 * self.is)).ln()
    }
    /// Breakdown voltage matched to ibv (ngspice DIOtemp).
    fn tbv(&self) -> Option<f64> {
        let bv = self.bv?;
        let vt = VT;
        let nbv = self.n;
        let cbv = self.ibv;
        let is = self.is;
        if cbv < is * bv / vt {
            return Some(bv);
        }
        let tol = 1e-3 * cbv;
        let mut xbv = bv - nbv * vt * (1.0 + cbv / is).ln();
        for _ in 0..25 {
            xbv = bv - nbv * vt * (cbv / is + 1.0 - xbv / vt).ln();
            let xcbv = is * (((bv - xbv) / (nbv * vt)).exp() - 1.0 + xbv / vt);
            if (xcbv - cbv).abs() <= tol {
                break;
            }
        }
        Some(xbv)
    }
}

/// Junction current and conductance (without gmin), ngspice DIOload.
#[inline]
fn dio_iv(vd: f64, is: f64, vte: f64, tbv: Option<f64>) -> (f64, f64) {
    if vd >= -3.0 * vte {
        let evd = exp_c(vd / vte);
        (is * (evd - 1.0), is * evd / vte)
    } else if tbv.is_none() || vd >= -tbv.unwrap() {
        let arg = 3.0 * vte / (vd * E);
        let arg = arg * arg * arg;
        (-is * (1.0 + arg), is * 3.0 * arg / vd)
    } else {
        let bv = tbv.unwrap();
        let evrev = exp_c(-(bv + vd) / vte);
        (-is * evrev, is * evrev / vte)
    }
}

pub struct Diode {
    a: usize,
    k: usize,
    ap: usize,
    pub md: DiodeModel,
    tbv: Option<f64>,
    vcrit: f64,
    gj: G2,
    gs: G2,
    st: usize,
    // last load
    vd: f64,
    cd: f64,
    gd: f64,
    led: bool,
}

impl Diode {
    pub fn new(p: &Part, led: bool) -> Diode {
        let md = DiodeModel::from_part(p, led);
        Diode::with_model(p.nets[0], p.nets[1], md, led)
    }
    pub fn with_model(a: usize, k: usize, md: DiodeModel, led: bool) -> Diode {
        let tbv = md.tbv();
        let vcrit = md.vcrit();
        Diode { a, k, ap: a, md, tbv, vcrit, gj: G2::default(), gs: G2::default(), st: 0, vd: 0.0, cd: 0.0, gd: 0.0, led }
    }
    fn current(&self, x: &[f64]) -> f64 {
        let vd = x[self.ap] - x[self.k];
        let (c, _) = dio_iv(vd, self.md.is, self.md.vte(), self.tbv);
        c + 1e-12 * vd
    }
}

impl Device for Diode {
    fn setup(&mut self, s: &mut Setup) {
        if self.md.rs > 0.0 {
            self.ap = s.internal("anode'");
            self.gs = G2::new(s, self.a, self.ap);
        } else {
            self.ap = self.a;
        }
        self.gj = G2::new(s, self.ap, self.k);
        self.st = s.state_charge();
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let vte = self.md.vte();
        let mut vd = cx.x[self.ap] - cx.x[self.k];
        if cx.pred {
            // first iteration of a time point: limit against the accepted point (ngspice MODEINITPRED)
            self.vd = vd;
        }
        if cx.init {
            vd = self.vcrit;
        } else if let Some(bv) = self.tbv.filter(|&bv| vd < (0.0f64).min(-bv + 10.0 * vte)) {
            let (vt2, lim) = pnjlim(-(vd + bv), -(self.vd + bv), vte, self.vcrit);
            vd = -(vt2 + bv);
            cx.noncon |= lim;
        } else {
            let (v2, lim) = pnjlim(vd, self.vd, vte, self.vcrit);
            vd = v2;
            cx.noncon |= lim;
        }
        let (cdb, gdb) = dio_iv(vd, self.md.is, vte, self.tbv);
        let mut cd = cdb + cx.gmin * vd;
        let mut gd = gdb + cx.gmin;
        // charge
        if self.md.cj0 != 0.0 || self.md.tt != 0.0 {
            let (qdep, cdep) = depletion(vd, self.md.cj0, self.md.vj, self.md.m, self.md.fc);
            let q = self.md.tt * cd + qdep;
            let c = self.md.tt * gd + cdep;
            let (cq, ag0) = cx.integrate(self.st, q);
            gd += ag0 * c;
            cd += cq;
        } else {
            cx.integrate(self.st, 0.0);
        }
        self.vd = vd;
        self.cd = cd;
        self.gd = gd;
        if self.md.rs > 0.0 {
            self.gs.conductance(cx, 1.0 / self.md.rs);
        }
        self.gj.conductance(cx, gd);
        self.gj.current(cx, cd - gd * vd);
    }
    fn converged(&self, x: &[f64]) -> bool {
        let vd = x[self.ap] - x[self.k];
        let cdhat = self.cd + self.gd * (vd - self.vd);
        let tol = { let (rt, at) = crate::num::conv_tol(); rt * cdhat.abs().max(self.cd.abs()) + at };
        (cdhat - self.cd).abs() <= tol
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        let i = self.current(x) + st.cq(self.st);
        out[0] = i;
        out[1] = -i;
    }
    fn ui_state(&self, x: &[f64]) -> f64 {
        if self.led {
            (self.current(x) / 0.02).clamp(0.0, 1.0)
        } else {
            0.0
        }
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let md = DiodeModel::from_part(p, self.led);
        if (md.rs > 0.0) != (self.md.rs > 0.0) {
            return Ok(false);
        }
        self.tbv = md.tbv();
        self.vcrit = md.vcrit();
        self.md = md;
        Ok(true)
    }
}

// ---------------------------------------------------------------- BJT

pub struct Bjt {
    n: [usize; 3], // c, b, e
    bp: usize,
    ty: f64,
    is: f64,
    bf: f64,
    br: f64,
    inv_vaf: f64,
    inv_var: f64,
    rb: f64,
    cje: f64,
    cjc: f64,
    vje: f64,
    mje: f64,
    vjc: f64,
    mjc: f64,
    fc: f64,
    vcrit: f64,
    h: [usize; 9],
    grb: G2,
    sbe: usize,
    sbc: usize,
    /// substrate node (ground side of ngspice's substrate junction) and its diagonal handle
    sub: usize,
    hsub: usize,
    // last load
    vbe: f64,
    vbc: f64,
    cc: f64,
    cb: f64,
    gpi: f64,
    gmu: f64,
    gm: f64,
    go: f64,
}

impl Bjt {
    pub fn new(p: &Part) -> Bjt {
        let ty = if p.kind == "pnp" { -1.0 } else { 1.0 };
        let is = p.num("is", 1e-14);
        let vaf = p.num("vaf", f64::INFINITY);
        let var = p.num("var", f64::INFINITY);
        let vt = VT;
        Bjt {
            n: [p.nets[0], p.nets[1], p.nets[2]],
            bp: p.nets[1],
            ty,
            is,
            bf: p.num("bf", 100.0),
            br: p.num("br", 1.0),
            inv_vaf: if vaf.is_finite() && vaf > 0.0 { 1.0 / vaf } else { 0.0 },
            inv_var: if var.is_finite() && var > 0.0 { 1.0 / var } else { 0.0 },
            rb: p.num("rb", 0.0),
            cje: p.num("cje", 0.0),
            cjc: p.num("cjc", 0.0),
            vje: p.num("vje", 0.75),
            mje: p.num("mje", 0.33),
            vjc: p.num("vjc", 0.75),
            mjc: p.num("mjc", 0.33),
            fc: p.num("fc", 0.5),
            vcrit: vt * (vt / (ROOT2 * is)).ln(),
            h: [0; 9],
            grb: G2::default(),
            sbe: 0,
            sbc: 0,
            sub: 0,
            hsub: 0,
            vbe: 0.0,
            vbc: 0.0,
            cc: 0.0,
            cb: 0.0,
            gpi: 0.0,
            gmu: 0.0,
            gm: 0.0,
            go: 0.0,
        }
    }

    /// (cc, cb, gpi, gmu, gm, go) without charges, ngspice BJTload.
    fn dc(&self, vbe: f64, vbc: f64, gmin: f64) -> (f64, f64, f64, f64, f64, f64) {
        let vt = VT;
        let (cbe, gbe) = if vbe >= -3.0 * vt {
            let e = exp_c(vbe / vt);
            (self.is * (e - 1.0), self.is * e / vt)
        } else {
            let arg = 3.0 * vt / (vbe * E);
            let arg = arg * arg * arg;
            (-self.is * (1.0 + arg), self.is * 3.0 * arg / vbe)
        };
        let gben = gmin;
        let cben = gmin * vbe;
        let (cbc, gbc) = if vbc >= -3.0 * vt {
            let e = exp_c(vbc / vt);
            (self.is * (e - 1.0), self.is * e / vt)
        } else {
            let arg = 3.0 * vt / (vbc * E);
            let arg = arg * arg * arg;
            (-self.is * (1.0 + arg), self.is * 3.0 * arg / vbc)
        };
        let gbcn = gmin;
        let cbcn = gmin * vbc;
        let q1 = 1.0 / (1.0 - self.inv_vaf * vbc - self.inv_var * vbe);
        let qb = q1;
        let dqbdve = q1 * qb * self.inv_var;
        let dqbdvc = q1 * qb * self.inv_vaf;
        let cex = cbe;
        let gex = gbe;
        let cc = (cex - cbc) / qb - cbc / self.br - cbcn;
        let cb = cbe / self.bf + cben + cbc / self.br + cbcn;
        let gpi = gbe / self.bf + gben;
        let gmu = gbc / self.br + gbcn;
        let go = (gbc + (cex - cbc) * dqbdvc / qb) / qb;
        let gm = (gex - (cex - cbc) * dqbdve / qb) / qb - go;
        (cc, cb, gpi, gmu, gm, go)
    }
}

impl Device for Bjt {
    fn setup(&mut self, s: &mut Setup) {
        let [c, b, e] = self.n;
        if self.rb > 0.0 {
            self.bp = s.internal("base'");
            self.grb = G2::new(s, b, self.bp);
        } else {
            self.bp = b;
        }
        let bp = self.bp;
        self.h = [
            s.entry(c, c),
            s.entry(bp, bp),
            s.entry(e, e),
            s.entry(c, bp),
            s.entry(c, e),
            s.entry(bp, c),
            s.entry(bp, e),
            s.entry(e, c),
            s.entry(e, bp),
        ];
        self.sbe = s.state_charge();
        self.sbc = s.state_charge();
        self.sub = if self.ty > 0.0 { c } else { bp };
        self.hsub = s.entry(self.sub, self.sub);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        let [c, _b, e] = self.n;
        let bp = self.bp;
        let t = self.ty;
        let x = cx.x;
        let (mut vbe, mut vbc);
        if cx.init {
            vbe = self.vcrit;
            vbc = 0.0;
        } else {
            vbe = t * (x[bp] - x[e]);
            vbc = t * (x[bp] - x[c]);
            if cx.pred {
                self.vbe = vbe;
                self.vbc = vbc;
            }
            let (v1, l1) = pnjlim(vbe, self.vbe, VT, self.vcrit);
            let (v2, l2) = pnjlim(vbc, self.vbc, VT, self.vcrit);
            vbe = v1;
            vbc = v2;
            cx.noncon |= l1 || l2;
        }
        let (mut cc, mut cb, mut gpi, mut gmu, gm, go) = self.dc(vbe, vbc, cx.gmin);
        // junction charges (tf = tr = 0)
        let (qbe, capbe) = depletion(vbe, self.cje, self.vje, self.mje, self.fc);
        let (qbc, capbc) = depletion(vbc, self.cjc, self.vjc, self.mjc, self.fc);
        let (cqbe, ag0) = cx.integrate(self.sbe, qbe);
        let (cqbc, _) = cx.integrate(self.sbc, qbc);
        if ag0 != 0.0 {
            gpi += ag0 * capbe;
            gmu += ag0 * capbc;
            cb += cqbe + cqbc;
            cc -= cqbc;
        }
        self.vbe = vbe;
        self.vbc = vbc;
        self.cc = cc;
        self.cb = cb;
        self.gpi = gpi;
        self.gmu = gmu;
        self.gm = gm;
        self.go = go;
        let geqcb = 0.0;
        let ceqbe = t * (cc + cb - vbe * (gm + go + gpi) + vbc * (go - geqcb));
        let ceqbc = t * (-cc + vbe * (gm + go) - vbc * (gmu + go));
        cx.rhs[c] += ceqbc;
        cx.rhs[bp] += -ceqbe - ceqbc;
        cx.rhs[e] += ceqbe;
        let h = self.h;
        let m = &mut *cx.m;
        m[h[0]] += gmu + go;
        m[h[1]] += gpi + gmu + geqcb;
        m[h[2]] += gpi + gm + go;
        m[h[3]] += -gmu + gm;
        m[h[4]] += -gm - go;
        m[h[5]] += -gmu - geqcb;
        m[h[6]] += -gpi;
        m[h[7]] += -go + geqcb;
        m[h[8]] += -gpi - gm - geqcb;
        if self.rb > 0.0 {
            self.grb.conductance(cx, 1.0 / self.rb);
        }
        // substrate junction with ISS = 0: only gmin to ground (bjtload.c)
        if self.sub != 0 {
            cx.m[self.hsub] += cx.gmin;
        }
    }
    fn converged(&self, x: &[f64]) -> bool {
        let [c, _, e] = self.n;
        let t = self.ty;
        let vbe = t * (x[self.bp] - x[e]);
        let vbc = t * (x[self.bp] - x[c]);
        let dvbe = vbe - self.vbe;
        let dvbc = vbc - self.vbc;
        let cchat = self.cc + (self.gm + self.go) * dvbe - (self.go + self.gmu) * dvbc;
        let cbhat = self.cb + self.gpi * dvbe + self.gmu * dvbc;
        let tol = { let (rt, at) = crate::num::conv_tol(); rt * cchat.abs().max(self.cc.abs()) + at };
        if (cchat - self.cc).abs() > tol {
            return false;
        }
        let tol = { let (rt, at) = crate::num::conv_tol(); rt * cbhat.abs().max(self.cb.abs()) + at };
        (cbhat - self.cb).abs() <= tol
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        let [c, _, e] = self.n;
        let t = self.ty;
        let vbe = t * (x[self.bp] - x[e]);
        let vbc = t * (x[self.bp] - x[c]);
        let (cc, cb, ..) = self.dc(vbe, vbc, 1e-12);
        let qbe = st.cq(self.sbe);
        let qbc = st.cq(self.sbc);
        let ic = t * (cc - qbc);
        let ib = t * (cb + qbe + qbc);
        out[0] = ic;
        out[1] = ib;
        out[2] = -(ic + ib);
        // substrate gmin current (to ground, reported on the pin it sits on)
        let isub = 1e-12 * x[self.sub];
        if self.ty > 0.0 {
            out[0] += isub;
        } else if self.rb == 0.0 {
            out[1] += isub;
        }
    }
    fn update(&mut self, p: &Part) -> Result<bool, Diag> {
        let nb = Bjt::new(p);
        if (nb.rb > 0.0) != (self.rb > 0.0) {
            return Ok(false);
        }
        *self = Bjt { bp: self.bp, h: self.h, grb: self.grb, sbe: self.sbe, sbc: self.sbc, sub: self.sub, hsub: self.hsub, vbe: self.vbe, vbc: self.vbc, ..nb };
        Ok(true)
    }
}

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
            let md = DiodeModel { is: 1e-12, n: 1.0, rs: 0.0, bv: None, ibv: 1e-3, cj0: 0.0, vj: 1.0, m: 0.5, fc: 0.5, tt: 0.0 };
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

// ---------------------------------------------------------------- IGBT (behavioural)

/// IGBT: an n-MOSFET (vth, kp) in series with a collector diode that sets
/// the saturation knee (about vce_sat at rated current).
pub struct Igbt {
    mos: Mos,
    dio: Diode,
    mid: usize,
    n: [usize; 3],
}

impl Igbt {
    pub fn new(p: &Part) -> Igbt {
        let mut q = p.clone();
        q.kind = "nmos".into();
        q.variant = None;
        q.p.insert("vto".into(), serde_json::json!(p.num("vth", 5.0)));
        q.p.insert("kp".into(), serde_json::json!(p.num("kp", 1.0)));
        q.p.insert("lambda".into(), serde_json::json!(0.001));
        let mos = Mos::new(&q);
        let vce = p.num("vce_sat", 1.5).max(0.3);
        // diode drops ~0.7 V at 1 A with n chosen from vce_sat
        let n = (vce * 0.6 / (VT * (1.0f64 / 1e-12).ln())).max(0.5);
        let md = DiodeModel { is: 1e-12, n, rs: 0.0, bv: None, ibv: 1e-3, cj0: 0.0, vj: 1.0, m: 0.5, fc: 0.5, tt: 0.0 };
        let dio = Diode::with_model(p.nets[0], p.nets[0], md, false);
        Igbt { mos, dio, mid: 0, n: [p.nets[0], p.nets[1], p.nets[2]] }
    }
}

impl Device for Igbt {
    fn setup(&mut self, s: &mut Setup) {
        self.mid = s.internal("collector'");
        self.dio.a = self.n[0];
        self.dio.k = self.mid;
        self.dio.setup(s);
        self.mos.n = [self.mid, self.n[1], self.n[2], self.n[2]];
        self.mos.setup(s);
    }
    fn load(&mut self, cx: &mut LoadCtx) {
        self.dio.load(cx);
        self.mos.load(cx);
    }
    fn converged(&self, x: &[f64]) -> bool {
        self.dio.converged(x) && self.mos.converged(x)
    }
    fn pin_currents(&self, x: &[f64], st: &States, out: &mut [f64]) {
        let mut o = [0.0; 3];
        self.mos.pin_currents(x, st, &mut o);
        let mut od = [0.0; 2];
        self.dio.pin_currents(x, st, &mut od);
        out[0] = od[0];
        out[1] = o[1];
        out[2] = o[2];
    }
}
