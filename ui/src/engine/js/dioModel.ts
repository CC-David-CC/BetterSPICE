// The junction diode of crates/bs-engine/src/devices/semi/diode.rs (ngspice level 1: diosetup.c defaults, diotemp.c
// DIOtempUpdate, dioload.c), line for line, for the JS fallback's `diode`: IS/JS, JSW/ISW + NS, N, RS (+TRS/TRS2),
// BV/IBV/NBV (+TCV, the knee matched to IBV), IKF, IKR, IKP, ISR/NR with the generation factor, JTUN/JTUNSW/NTUN/XTITUN/KEG,
// CJO/VJ/M/FC, CJP/PHP/MJSW/FCS, TT (+TTT1/TTT2), TM1/TM2, TLEV 0/1/2, TLEVC 0/1, EG/GAP1/GAP2/XTI, CTA/CTP/TPB/TPHP,
// AREA, PJ, the instance multiplier `mult`, TNOM, instance TEMP/DTEMP, VP soft reverse recovery (the node QP of ngspice 47). Before (MD1) the JS diode had IS, N, RS, BV, IBV,
// CJO, VJ, M (clamped to 0.9), FC and TT at 27 C only: a vendor card with TNOM, ISR, IKF, AREA or a multiplier ran another
// diode than the WASM engine's.

const E = Math.E, ROOT2 = Math.SQRT2;
const CHARGE = 1.6021766208e-19, BOLTZ = 1.38064852e-23, KOQ = BOLTZ / CHARGE, CTOK = 273.15, REFTEMP = 27 + CTOK, EPSMIN = 1e-28;
/** semi.rs MAX_EXP_ARG */
const MAX_EXP_ARG = 709;
const expC = (x: number) => Math.exp(Math.min(x, MAX_EXP_ARG));

type P = Record<string, unknown>;
/** semi.rs Pr: the first of `keys` that is given as a number */
function get(p: P, keys: string[]): number | undefined {
  for (const k of keys) {
    const v = p[k];
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) continue;
    const x = typeof v === 'number' ? v : Number(v);
    if (Number.isFinite(x)) return x;
  }
  return undefined;
}
const or = (p: P, keys: string[], d: number) => get(p, keys) ?? d;

/** diode.rs DioT: the temperature-adjusted instance values */
export interface DioT {
  vt: number; tsat: number; tsatsw: number; ttun: number; ttunsw: number; trec: number; tgrad: number;
  tjctcap: number; tjctpot: number; tjctswcap: number; tjctswpot: number; tf1: number; tdepcap: number; tf1sw: number; tdepswcap: number;
  tvcrit: number; tbv: number | null; ttt: number; gspr: number; tf2: number; tf3: number; tf2sw: number; tf3sw: number;
  ikf: number | null; ikr: number | null; ikp: number | null;
}

/** diode.rs DiodeModel (`null` = not given, as ngspice's given flags) */
export class DioModel {
  is = 1e-14; n = 1; rs = 0; bv: number | null = null; ibv = 1e-3; nbv: number | null = null;
  cj0 = 0; vj = 1; m = 0.5; fc = 0.5; tt = 0; jsw: number | null = null; ns: number | null = null;
  cjp = 0; php = 1; mjsw = 0.33; fcs = 0.5; ikf: number | null = null; ikr: number | null = null; ikp: number | null = null;
  isr: number | null = null; nr = 2; jtun: number | null = null; jtunsw: number | null = null; ntun = 30; xtitun = 3; keg = 1;
  area = 1; pj = 0; mult = 1; tlev = 0; tlevc = 0; eg = 1.11; gap1 = 7.02e-4; gap2 = 1108; xti = 3; cta = 0; ctp = 0; tpb = 0; tphp = 0;
  trs = 0; trs2 = 0; tm1 = 0; tm2 = 0; ttt1 = 0; ttt2 = 0; tcv = 0; vp = 0; tnom: number | null = null; temp: number | null = null; dtemp = 0;

  /** diode.rs from_pr: the part's parameters by ngspice name, with `is` (a datasheet Vf already solved by the caller) */
  static from(p: P, is0: number, n0: number, rs0: number): DioModel {
    const m = new DioModel();
    m.n = or(p, ['n'], n0);
    m.tlev = Math.trunc(or(p, ['tlev'], 0));
    const bv = get(p, ['bv', 'vb', 'vrb', 'var']);
    m.bv = bv !== undefined && Number.isFinite(bv) && bv < 1e30 ? bv : null;
    const knee = (k: string[]) => { const v = get(p, k); return v !== undefined && v >= EPSMIN ? v : null; };
    m.is = is0; m.rs = or(p, ['rs'], rs0);
    m.ibv = or(p, ['ibv', 'ib'], 1e-3); m.nbv = get(p, ['nbv', 'nz']) ?? null;
    m.cj0 = or(p, ['cjo', 'cj0', 'cj'], 0); m.vj = or(p, ['vj', 'pb'], 1); m.m = or(p, ['m', 'mj'], 0.5); if (m.m === 1) m.m = 1 - 1e-9; m.fc = or(p, ['fc'], 0.5); m.tt = or(p, ['tt'], 0);
    m.jsw = get(p, ['jsw', 'isw']) ?? null; m.ns = get(p, ['ns']) ?? null;
    m.cjp = or(p, ['cjp', 'cjsw'], 0); m.php = or(p, ['php', 'vjsw'], 1); m.mjsw = or(p, ['mjsw'], 0.33); m.fcs = or(p, ['fcs'], 0.5);
    m.ikf = knee(['ikf', 'ik']); m.ikr = knee(['ikr']); m.ikp = knee(['ikp']);
    m.isr = get(p, ['isr']) ?? null; m.nr = or(p, ['nr'], 2);
    m.jtun = get(p, ['jtun']) ?? null; m.jtunsw = get(p, ['jtunsw']) ?? null; m.ntun = or(p, ['ntun'], 30); m.xtitun = or(p, ['xtitun'], 3); m.keg = or(p, ['keg'], 1);
    m.area = or(p, ['area'], 1); m.pj = or(p, ['pj', 'perim'], 0); m.mult = or(p, ['mult'], 1);
    m.tlevc = Math.trunc(or(p, ['tlevc'], 0));
    m.eg = or(p, ['eg'], m.tlev === 2 ? 1.16 : 1.11); m.gap1 = or(p, ['gap1'], 7.02e-4); m.gap2 = or(p, ['gap2'], 1108); m.xti = or(p, ['xti'], 3);
    m.cta = or(p, ['cta', 'ctc'], 0); m.ctp = or(p, ['ctp'], 0); m.tpb = or(p, ['tpb', 'tvj'], 0); m.tphp = or(p, ['tphp'], 0);
    m.trs = or(p, ['trs', 'trs1'], 0); m.trs2 = or(p, ['trs2'], 0); m.tm1 = or(p, ['tm1'], 0); m.tm2 = or(p, ['tm2'], 0);
    m.ttt1 = or(p, ['ttt1'], 0); m.ttt2 = or(p, ['ttt2'], 0); m.tcv = or(p, ['tcv', 'tbv1'], 0); m.vp = or(p, ['vp'], 0);
    const tn = get(p, ['tnom', 'tref']); m.tnom = tn === undefined ? null : tn + CTOK;
    const tp = get(p, ['temp']); m.temp = tp === undefined ? null : tp + CTOK;
    m.dtemp = or(p, ['dtemp'], 0);
    return m;
  }
  tempK() { return this.temp ?? REFTEMP + this.dtemp; }
  hasCharge() { return this.cj0 !== 0 || this.tt !== 0 || this.cjp !== 0; }
  /** diode.rs revrec: soft reverse recovery on (VP non-zero, the temperature-adjusted TT non-zero) */
  revrec(t: DioT) { return this.vp !== 0 && t.ttt !== 0; }

  /** diode.rs temp_update (ngspice DIOtempUpdate) */
  tempUpdate(reltol: number): DioT {
    const temp = this.tempK(), tnom = this.tnom ?? REFTEMP;
    const areaM = this.area * this.mult, pjM = this.pj * this.mult;
    const is = Math.max(this.is, EPSMIN), ns = this.ns ?? 1, jsw = this.jsw ?? 0;
    const vt = KOQ * temp, vte = this.n * vt, vts = ns * vt, vtt = this.ntun * vt, vtr = this.nr * vt, vtnom = KOQ * tnom;
    const dt = temp - tnom, lnTr = Math.log(temp / tnom);
    const factor = 1 + this.tm1 * dt + this.tm2 * dt * dt, tgrad = this.m * factor, tgradsw = this.mjsw * factor;
    const [egfet, egfet1] = this.tlev === 0 || this.tlev === 1
      ? [1.16 - (7.02e-4 * temp * temp) / (temp + 1108), 1.16 - (7.02e-4 * tnom * tnom) / (tnom + 1108)]
      : [this.eg - (this.gap1 * temp * temp) / (temp + this.gap2), this.eg - (this.gap1 * tnom * tnom) / (tnom + this.gap2)];
    const fact2 = temp / REFTEMP;
    const arg = -egfet / (2 * BOLTZ * temp) + 1.1150877 / (BOLTZ * (REFTEMP + REFTEMP));
    const pbfact = -2 * vt * (1.5 * Math.log(fact2) + CHARGE * arg);
    const arg1 = -egfet1 / (BOLTZ * 2 * tnom) + 1.1150877 / (2 * BOLTZ * REFTEMP);
    const fact1 = tnom / REFTEMP;
    const pbfact1 = -2 * vtnom * (1.5 * Math.log(fact1) + CHARGE * arg1);
    const jcap = this.cj0 * areaM, jswcap = this.cjp * pjM;
    let tjctcap = 0, tjctpot = 0, tjctswcap = 0, tjctswpot = 0;
    if (this.tlevc === 0) {
      const pbo = (this.vj - pbfact1) / fact1, gmaold = (this.vj - pbo) / pbo;
      tjctcap = jcap / (1 + tgrad * (400e-6 * (tnom - REFTEMP) - gmaold));
      tjctpot = pbfact + fact2 * pbo;
      const gmanew = (tjctpot - pbo) / pbo;
      tjctcap *= 1 + tgrad * (400e-6 * (temp - REFTEMP) - gmanew);
      const pboSw = (this.php - pbfact1) / fact1, gmaswold = (this.php - pboSw) / pboSw;
      tjctswcap = jswcap / (1 + this.mjsw * (400e-6 * (tnom - REFTEMP) - gmaswold));
      tjctswpot = pbfact + fact2 * pboSw;
      const gmaswnew = (tjctswpot - pboSw) / pboSw;
      tjctswcap *= 1 + this.mjsw * (400e-6 * (temp - REFTEMP) - gmaswnew);
    } else if (this.tlevc === 1) {
      tjctpot = this.vj - this.tpb * (temp - REFTEMP); tjctcap = jcap * (1 + this.cta * (temp - REFTEMP));
      tjctswpot = this.php - this.tphp * (temp - REFTEMP); tjctswcap = jswcap * (1 + this.ctp * (temp - REFTEMP));
    }
    if (this.tlevc === 0 || this.tlevc === 1) { tjctpot = Math.max(tjctpot, 0.01); tjctswpot = Math.max(tjctswpot, 0.01); }
    const eg = this.eg;
    let tsat: number, tsatsw: number, ttun: number, ttunsw: number, trec: number;
    if (this.tlev === 0 || this.tlev === 1) {
      const tr1 = temp / tnom - 1;
      tsat = is * areaM * Math.exp(tr1 * eg / vte + this.xti / this.n * lnTr);
      tsatsw = jsw * pjM * Math.exp(tr1 * eg / vts + this.xti / ns * lnTr);
      const a = tr1 * this.keg * eg / vtt + this.xtitun / this.ntun * lnTr;
      ttun = (this.jtun ?? 0) * areaM * Math.exp(a); ttunsw = (this.jtunsw ?? 0) * pjM * Math.exp(a);
      trec = (this.isr ?? 1e-14) * areaM * Math.exp(tr1 * eg / vtr + this.xti / this.nr * lnTr);
    } else {
      tsat = is * areaM * Math.exp(egfet1 / (this.n * vtnom) - egfet / vte + this.xti / this.n * lnTr);
      tsatsw = jsw * pjM * Math.exp(egfet1 / (ns * vtnom) - egfet / vts + this.xti / ns * lnTr);
      const a = this.keg * egfet1 / (this.ntun * vtnom) - this.keg * egfet / vtt + this.xtitun / this.ntun * lnTr;
      ttun = (this.jtun ?? 0) * areaM * Math.exp(a); ttunsw = (this.jtunsw ?? 0) * pjM * Math.exp(a);
      trec = (this.isr ?? 1e-14) * areaM * Math.exp(egfet1 / (this.nr * vtnom) - egfet / vtr + this.xti / this.nr * lnTr);
    }
    const xfc = Math.log(1 - this.fc), xfcs = Math.log(1 - this.fcs);
    const tf1 = tjctpot * (1 - Math.exp((1 - tgrad) * xfc)) / (1 - tgrad), tdepcap = this.fc * tjctpot;
    const tf1sw = tjctswpot * (1 - Math.exp((1 - tgradsw) * xfcs)) / (1 - tgradsw), tdepswcap = this.fcs * tjctswpot;
    const total = tsat + tsatsw;
    const tvcrit = vte * Math.log(vte / (ROOT2 * total));
    let tbv: number | null = null;
    if (this.bv !== null) {
      const tbv0 = this.tlev === 0 ? this.bv - this.tcv * dt : this.bv * (1 - this.tcv * dt);
      const cbv = this.mult * this.ibv, nbv = this.nbv ?? this.n;
      if (cbv < total * tbv0 / vt) tbv = tbv0;
      else {
        const tol = reltol * cbv;
        let xbv = tbv0 - nbv * vt * Math.log(1 + cbv / total);
        for (let k = 0; k < 25; k++) {
          xbv = tbv0 - nbv * vt * Math.log(cbv / total + 1 - xbv / vt);
          const xcbv = total * (Math.exp((tbv0 - xbv) / (nbv * vt)) - 1 + xbv / vt);
          if (Math.abs(xcbv - cbv) <= tol) break;
        }
        tbv = xbv;
      }
    }
    let f = 1 + this.ttt1 * dt + this.ttt2 * dt * dt; if (f < 1e-3) f = 1e-3;
    const gspr = this.rs !== 0 ? (1 / this.rs) * areaM / (1 + this.trs * dt + this.trs2 * dt * dt) : 0;
    return {
      vt, tsat, tsatsw, ttun, ttunsw, trec, tgrad, tjctcap, tjctpot, tjctswcap, tjctswpot, tf1, tdepcap, tf1sw, tdepswcap, tvcrit, tbv,
      ttt: this.tt * f, gspr, tf2: Math.exp((1 + tgrad) * xfc), tf3: 1 - this.fc * (1 + tgrad), tf2sw: Math.exp((1 + this.mjsw) * xfcs), tf3sw: 1 - this.fcs * (1 + this.mjsw),
      ikf: this.ikf === null ? null : this.ikf * areaM, ikr: this.ikr === null ? null : this.ikr * areaM, ikp: this.ikp === null ? null : this.ikp * pjM,
    };
  }

  /** diode.rs dc: junction current and conductance including gmin (dioload.c "compute dc current") */
  dc(t: DioT, vd: number, gmin: number): [number, number] {
    const vt = t.vt, vte = this.n * vt, vtesw = (this.ns ?? 1) * vt, vtebrk = (this.nbv ?? this.n) * vt, vterec = this.nr * vt;
    const csat = t.tsat, csatsw = t.tsatsw;
    let cdsw = 0, gdsw = 0;
    if (this.jsw !== null && this.ns !== null) {
      if (vd >= -3 * vtesw) { const evd = expC(vd / vtesw); cdsw = csatsw * (evd - 1); gdsw = csatsw * evd / vtesw; }
      else if (t.tbv === null || vd >= -t.tbv) { let a = 3 * vtesw / (vd * E); a = a * a * a; cdsw = -csatsw * (1 + a); gdsw = csatsw * 3 * a / vd; }
      else { const evrev = expC(-(t.tbv + vd) / vtebrk); cdsw = -csatsw * evrev; gdsw = csatsw * evrev / vtebrk; }
    }
    const swCommon = this.jsw !== null && this.ns === null;
    const genRec = (v: number): [number, number] => {
      const t1 = (1 - v / t.tjctpot) ** 2 + 0.005;
      const p0 = Math.pow(t1, t.tgrad / 2), p1 = Math.pow(t1, t.tgrad / 2 - 1);
      return [p0, -t.tgrad * (1 - v / t.tjctpot) / t.tjctpot * p1];
    };
    let cdb: number, gdb: number;
    if (vd >= -3 * vte) {
      const evd = expC(vd / vte);
      cdb = csat * (evd - 1); gdb = csat * evd / vte;
      if (swCommon) { cdsw = csatsw * (evd - 1); gdsw = csatsw * evd / vte; }
      if (this.isr !== null) {
        const evdRec = expC(vd / vterec), c0 = t.trec * (evdRec - 1), g0 = t.trec * evdRec / vterec;
        const [gf, gfv] = genRec(vd);
        cdb += c0 * gf; gdb += g0 * gf + c0 * gfv;
      }
    } else if (t.tbv === null || vd >= -t.tbv) {
      let a = 3 * vte / (vd * E); a = a * a * a;
      cdb = -csat * (1 + a);
      if (this.isr !== null) { const evdRec = expC((-3 * vte) / vterec); cdb += genRec(-3 * vte)[0] * t.trec * (evdRec - 1); }
      gdb = csat * 3 * a / vd;
      if (swCommon) { cdsw = -csatsw * (1 + a); gdsw = csatsw * 3 * a / vd; }
    } else {
      const tbv = t.tbv, evrev = expC(-(tbv + vd) / vtebrk);
      cdb = -csat * evrev;
      if (this.isr !== null) { const evdRec = expC((-3 * vte) / vterec); cdb += genRec(-3 * vte)[0] * t.trec * (evdRec - 1); }
      gdb = csat * evrev / vtebrk;
      if (swCommon) { const e2 = expC(-tbv / vtebrk); cdsw = -csatsw * e2; gdsw = csatsw * e2 / vtebrk; }
    }
    if (this.jtunsw !== null || this.jtun !== null) {
      const vtetun = this.ntun * vt, evd = expC(-vd / vtetun);
      if (this.jtunsw !== null) { cdsw -= t.ttunsw * (evd - 1); gdsw += t.ttunsw * evd / vtetun; }
      if (this.jtun !== null) { cdb -= t.ttun * (evd - 1); gdb += t.ttun * evd / vtetun; }
    }
    const kneeF = (c: number, g: number, ik: number): [number, number] => { const s = Math.sqrt(c / ik); return [c / (1 + s), ((1 + s) * g - c * g / (2 * s * ik)) / (1 + 2 * s + c / ik)]; };
    const kneeR = (c: number, g: number, ik: number): [number, number] => { const s = Math.sqrt(c / -ik); return [c / (1 + s), ((1 + s) * g + c * g / (2 * s * ik)) / (1 + 2 * s - c / ik)]; };
    if (vd >= -3 * vte) { if (t.ikf !== null && cdb > 1e-18) [cdb, gdb] = kneeF(cdb, gdb, t.ikf); }
    else if (t.ikr !== null && cdb < -1e-18) [cdb, gdb] = kneeR(cdb, gdb, t.ikr);
    if (t.ikp !== null && cdsw > 1e-18) [cdsw, gdsw] = kneeF(cdsw, gdsw, t.ikp);
    return [cdb + cdsw + gmin * vd, gdb + gdsw + gmin];
  }

  /** diode.rs charge: diffusion (TT cd) + depletion + sidewall charge and capacitance */
  charge(t: DioT, vd: number, cd: number, gd: number): [number, number] {
    const czero = t.tjctcap;
    let qd: number, cdep: number;
    if (vd < t.tdepcap) {
      const arg = 1 - vd / t.tjctpot, sarg = Math.exp(-t.tgrad * Math.log(arg));
      qd = t.tjctpot * czero * (1 - arg * sarg) / (1 - t.tgrad); cdep = czero * sarg;
    } else {
      const czof2 = czero / t.tf2;
      qd = czero * t.tf1 + czof2 * (t.tf3 * (vd - t.tdepcap) + (t.tgrad / (t.tjctpot + t.tjctpot)) * (vd * vd - t.tdepcap * t.tdepcap));
      cdep = czof2 * (t.tf3 + t.tgrad * vd / t.tjctpot);
    }
    const czsw = t.tjctswcap;
    let qsw = 0, csw = 0;
    if (czsw !== 0) {
      if (vd < t.tdepswcap) {
        const arg = 1 - vd / t.tjctswpot, sarg = Math.exp(-this.mjsw * Math.log(arg));
        qsw = t.tjctswpot * czsw * (1 - arg * sarg) / (1 - this.mjsw); csw = czsw * sarg;
      } else {
        const czof2 = czsw / t.tf2sw;
        qsw = czsw * t.tf1sw + czof2 * (t.tf3sw * (vd - t.tdepswcap) + (this.mjsw / (t.tjctswpot + t.tjctswpot)) * (vd * vd - t.tdepswcap * t.tdepswcap));
        csw = czof2 * (t.tf3sw + this.mjsw * vd / t.tjctswpot);
      }
    }
    return [t.ttt * cd + qd + qsw, t.ttt * gd + cdep + csw];
  }
}
