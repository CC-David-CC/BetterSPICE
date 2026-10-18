#![allow(unused_imports)]
use super::{depletion, exp_c, Diode, DiodeModel, E, ROOT2};
use crate::circuit::Part;
use crate::device::{Cap2, Device, G2};
use crate::diag::Diag;
use crate::engine::{LoadCtx, Setup, States};
use crate::num::{fetlim, limvds, pnjlim, VT};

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
