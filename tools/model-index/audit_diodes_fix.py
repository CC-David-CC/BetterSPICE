#!/usr/bin/env python3
"""Corrected models for the agent-A diode audit (2026-10-31).

Reads the parts whose best copy runs but contradicts its datasheet (D:/BetterSPICE-temp/agents/A/wrong.json, written
by audit_diodes.py), tries the mechanical fixes below on the copies in rank order, checks every candidate in
`bspice ngspice` (audit_diodes_bench.run) against the datasheet value, and writes the ones that pass to
library/raw-fix/audit/<kind>/<MPN>.lib with a header (datasheet, values checked, what changed), a line in SOURCES.txt
and an entry in fixes.json (read back by audit_diodes.py, which then emits the `fix` decisions).

Fixes, in order:
  ron      LTspice ideal-diode card with Ron= and no Roff=: ngspice takes the off state as Ron, so the junction
           conducts both ways (Diotec TVS: DIObl D(Ron=.1m)); add Roff=1e12 (LTspice's default, 1/Gmin)
  area     PSpice area in parentheses `D1 A K DMOD (0.0709)`: ngspice misreads it (8TQ100: 2.2 V at 1 mA); drop
           the parentheses
  bv       breakdown off the datasheet: scale BV of the junction model until V(IZT) = Vz (zeners), V(1 mA) = VBR
           (TVS), V(1 mA) = 1.1 x VRRM (rectifiers / schottkys); adds BV / IBV when a zener card has none
  split    zener card whose series resistance (zener impedance) ruins the forward drop: forward junction and
           breakdown branch split into a 2-pin subcircuit (forward RS limited to 0.5 ohm)
  fwd      schottky with a datasheet forward table (BAS70, BAT54): IS / N / RS refitted to two datasheet points

    python tools/model-index/audit_diodes_fix.py
"""
import json
import math
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import audit_diodes as ad  # noqa: E402
import audit_diodes_bench as bench  # noqa: E402
import audit_diodes_specs as specs  # noqa: E402

REPO = ad.REPO
FIXROOT = os.path.join(REPO, "library", "raw-fix", "audit")
WRONG = os.path.join(ad.CACHE, "wrong.json")
VT = 0.025852

# datasheet forward points (A, V typ) for refits; URL checked during the audit
FWD_TABLE = {
    "10BQ100": {"pts": [(1.0, 0.78), (2.0, 0.89)], "n": 1.5,
                "datasheet": "https://manualmachine.com/vishay/10bq100/16935003-data-sheet",
                "spec": "VRRM 100 V; VF max 0.78 V at 1 A, 0.89 V at 2 A (25 C) (Vishay 10BQ100 data sheet, re-read)"},
    "PMEG3010EP": {"pts": [(1.0, 0.32)], "n": None,
                   "datasheet": "https://datasheetspdf.com/pdf/1393684/nexperia/PMEG3010EP/1",
                   "spec": "VF 320 mV typ / 360 mV max at 1 A, 25 C (Nexperia PMEG3010EP, 2017)"},
    "PMEG045V100EPD": {"pts": [(10.0, 0.47)], "n": 1.05,
                       "datasheet": "https://www.nexperia.com/product/PMEG045V100EPD",
                       "spec": "45 V 10 A trench schottky, VF ~0.47 V at 10 A (Nexperia product summary)"},
    "SDM20N40": {"pts": [(0.2, 0.55)], "n": 1.05,
                 "datasheet": "https://www.diodes.com/part/view/SDM20N40A",
                 "spec": "40 V 200 mA dual schottky, VF 550 mV at 200 mA (Diodes DS30542 / distributor parametrics)"},
    "BAS70": {"pts": [(1e-3, 0.38), (15e-3, 0.90)], "n": 1.05,
              "datasheet": "https://www.diodes.com/assets/Datasheets/ds11007.pdf",
              "spec": "VF <= 0.41 V at 1 mA, <= 1.0 V at 15 mA (Diodes DS11007; Mouser / dtsheet copies of the table)"},
    "BAT54": {"pts": [(1e-3, 0.29), (30e-3, 0.45)], "n": 1.0,
              "datasheet": "https://www.onsemi.com/pdf/datasheet/bat54t1-d.pdf",
              "spec": "VF <= 0.24 V at 0.1 mA, <= 0.32 V at 1 mA, <= 0.40 V at 10 mA, <= 0.50 V at 30 mA"},
}


def fmt(x):
    return f"{x:.6g}"


def set_param(card, name, value):
    """Set (or add) a parameter in a .model card, keeping the rest of the text."""
    rx = re.compile(r"(?<![A-Za-z0-9_])" + name + r"\s*=\s*[^\s,()]+", re.I)
    if rx.search(card):
        return rx.sub(f"{name}={value}", card, count=1)
    if ")" in card:
        i = card.rindex(")")
        return card[:i].rstrip() + f" {name}={value})" + card[i + 1:]
    return card.rstrip() + f" {name}={value}"


def get_param(card, name):
    m = re.search(r"(?<![A-Za-z0-9_])" + name + r"\s*=\s*([^\s,()]+)", card, re.I)
    return ad.num(m.group(1)) if m else None


def main_model(body):
    """Index of the junction .model card (the one with BV, else the first D card) in a deck body."""
    cands = [i for i, ll in enumerate(body) if ll.lower().startswith(".model") and
             re.match(r"\.model\s+\S+\s+d\b", ll, re.I)]
    if not cands:
        return None
    for i in cands:
        if get_param(body[i], "bv"):
            return i
    return cands[0]


def localise(body, is_model):
    """Subcircuit with the referenced top-level models moved inside (.ends last), so the fix file holds one entry."""
    if is_model:
        return body
    sub = [ll for ll in body]
    ends = [i for i, ll in enumerate(sub) if re.match(r"\.ends\b", ll, re.I)]
    if not ends:
        return sub
    first_end = ends[0]
    head, rest = sub[:first_end], sub[first_end + 1:]
    if any(ll.lower().startswith(".subckt") for ll in rest):
        return sub  # nested subcircuits follow: leave the order alone
    return head + rest + [sub[first_end]]


def target(kind, mpn):
    """(what, value, test current) the fixed model has to meet, or None."""
    t = specs.tvs(mpn)
    if kind == "zener" and t:
        v0, how, fam = t
        return ("V(IT)", v0 * 1.17 if how == "vrwm" else v0, specs.tvs_it(v0, how))
    z = specs.zener_vz(mpn)
    if kind == "zener" and z:
        return ("V(IZT)", z[0], specs.izt(mpn, z[0], z[1]))
    r = specs.vrrm(mpn)
    if kind in ("diode", "schottky") and r:
        return ("V(1mA)", 1.1 * r[1], 1e-3)
    return None


def measure(body, is_model, i_test):
    r = bench.run(None, i_test, body=body, model=is_model)
    return r


def forward(body, is_model, i):
    """Forward drop at current i (A)."""
    body, name = bench.safe_name(body)
    if is_model:
        dut = [f"If 0 f DC {i:.6g}", f"Df f 0 {name}"]
    else:  # both pin orders; the forward one is the lower voltage
        dut = [f"If 0 f DC {i:.6g}", f"Xf f 0 {name}", f"Ig 0 g DC {i:.6g}", f"Xg 0 g {name}"]
    v, err = bench.run_deck("* fwd\n" + "\n".join(body) + "\n" + "\n".join(dut) + "\n.end\n")
    if v is None:
        return None
    vals = [x for x in (v.get("V(F)"), v.get("V(G)")) if x is not None]
    return min(vals) if vals else None


def check_fixed(kind, e, body, is_model):
    """(ok, text) of a candidate against the datasheet target and the forward plausibility."""
    tg = target(kind, e["mpn"])
    notes = []
    ok = True
    if tg:
        what, val, it = tg
        r = measure(body, is_model, it)
        if "vz" not in r:
            return False, f"does not run: {r.get('err')}"
        tol = 0.08 if what == "V(IZT)" else (0.15 if kind == "zener" else 0.5)
        t_ = specs.tvs(e["mpn"])
        if t_ and t_[1] == "vrwm":
            lo_t, hi_t = t_[0], max(1.45 * t_[0] + 0.5, t_[0] + 5)  # VBR between VRWM and the series' max
        lo, hi = val * (1 - tol) - 0.1, val * (1 + tol) + 0.1
        if kind in ("diode", "schottky"):
            lo, hi = 0.85 * val / 1.1, 2.5 * val / 1.1 + 30
        if t_ and t_[1] == "vrwm":
            lo, hi = lo_t, hi_t
        good = lo <= r["vz"] <= hi
        notes.append(f"{what} at {it * 1e3:.3g} mA = {r['vz']:.3g} V (target {val:.3g} V, {lo:.3g}-{hi:.3g})")
        ok &= good
    vf = forward(body, is_model, 10e-3)
    if vf is None:
        return False, "forward run failed"
    if specs.bidirectional(e) and kind == "zener":
        notes.append(f"V(10 mA) other direction = {vf:.3g} V (bidirectional)")
        return ok and tg is not None and vf > 0.8 * tg[1], "; ".join(notes)
    notes.append(f"Vf(10 mA) = {vf:.3f} V")
    if kind == "led":
        ok &= 0.95 <= vf <= 4.6
    elif kind == "schottky" and not specs.SIC_RE.match(e["mpn"].upper()):
        v1 = forward(body, is_model, 1e-3)
        notes.append(f"Vf(1 mA) = {v1:.3f} V")
        ok &= v1 is not None and 0.02 <= vf and v1 <= 0.65
    else:
        lo_f = 0.12 if specs.tvs(e["mpn"]) else 0.3  # big TVS dice: low drop at 10 mA
        ok &= lo_f <= vf <= 1.6
    return ok, "; ".join(notes)


def fix_func_brace(body):
    """Panjit TVS macros: `.func rbv(i) (1.148e+1*min(i,0)}` (opening brace typed as a parenthesis)."""
    out, n = [], 0
    for ll in body:
        m = re.match(r"^(\.func\s+\w+\([^)]*\)\s*)\((.*)\}\s*$", ll, re.I)
        if m:
            ll = m.group(1) + "{" + m.group(2) + "}"
            n += 1
        out.append(ll)
    return (out, f"vendor typo in {n} .func line(s): opening brace typed as '(' (the netlist did not parse)") if n else None


ATTO = re.compile(r"(\b(?:IS|IBV|ISR|IKF)\s*=\s*[-+\d.]+(?:E[-+]?\d+)?)A\b", re.I)


def fix_atto(body):
    """PSpice ignores the unit letter in `IS=1.9E-04A`; ngspice reads the A as atto (1e-18)."""
    out, n = [], 0
    for ll in body:
        if ll.lower().startswith(".model") and ATTO.search(ll):
            ll, k = ATTO.subn(r"\1", ll)
            n += k
        out.append(ll)
    return (out, f"unit letter A dropped from {n} current parameter(s) (IS=..E-04A: ngspice read A as atto)") if n else None


def fix_ron(body):
    out, n = [], 0
    for ll in body:
        if ll.lower().startswith(".model") and re.search(r"\bron\s*=", ll, re.I) and not re.search(r"\broff\s*=", ll,
                                                                                                    re.I):
            ll = set_param(ll, "Roff", "1e12")
            n += 1
        out.append(ll)
    return (out, f"Roff=1e12 added to {n} ideal-diode card(s) that set only Ron (ngspice took the off state as Ron, "
                 f"so the junction conducted both ways)") if n else None


AREA = re.compile(r"^(D\S*\s+\S+\s+\S+\s+\S+)\s*\(\s*([-+\d.eE]+)\s*\)", re.I)


def fix_area(body):
    out, n = [], 0
    for ll in body:
        m = AREA.match(ll)
        if m:
            ll = m.group(1) + " " + m.group(2) + ll[m.end():]
            n += 1
        out.append(ll)
    return (out, f"PSpice area in parentheses written plainly on {n} diode line(s) (ngspice misread it)") if n else None


RESMODEL = re.compile(r"^(R\S*\s+\S+\s+\S+)\s+([A-Za-z_]\w*)\s+([-+\d.eE]+)\s*$", re.I)


def fix_resmodel(kind, e, body, is_model):
    """Vishay/IR macro `R1 2 CAT TRES 1E-6` with `.MODEL TRES RES(R=1, TC1=..)`: the leakage source GP1 reads R1 back
    as V(2,CAT)*1E6/I(VX), which is 1 at the model's TNOM; under ngspice the TC1 term moves it off 1 and the
    exponential leakage term swamps the junction (80CPQ020: 1.25 V at 1 mA). R1 written as a plain 1E-6 resistor,
    so the macro behaves as at its 27 C reference (temperature drift of the leakage term dropped)."""
    if is_model:
        return None
    models = {ll.split()[1].lower() for ll in body if ll.lower().startswith(".model") and re.search(r"\bRES\b", ll, re.I)}
    out, n = [], 0
    for ll in body:
        m = RESMODEL.match(ll)
        if m and m.group(2).lower() in models:
            ll = f"{m.group(1)} {m.group(3)}"
            n += 1
        out.append(ll)
    return (out, f"{n} resistor(s) with a RES temperature model written as plain resistors (GP1 leakage term "
                 f"back at its reference value)") if n else None


def tune(kind, e, body, is_model, line_rx, idx, label):
    """Scale the numeric token `idx` of the first line matching line_rx until the datasheet target is met."""
    tg = target(kind, e["mpn"])
    if not tg or is_model:
        return None
    li = next((k for k, ll in enumerate(body) if re.match(line_rx, ll, re.I)), None)
    if li is None:
        return None
    tok = body[li].split()
    try:
        x0 = ad.num(tok[idx])
    except IndexError:
        return None
    if x0 is None:
        return None
    what, val, it = tg

    def with_x(x):
        t2 = list(tok)
        t2[idx] = fmt(x)
        b = list(body)
        b[li] = " ".join(t2)
        return b

    x = x0
    b = with_x(x)
    prev = None
    for _ in range(8):
        r = measure(b, is_model, it)
        if "vz" not in r or not (0 < r["vz"] < 1e6):
            return None
        if abs(r["vz"] - val) <= 0.005 * val:
            break
        if prev is None:
            x_new = x * 1.05 if x != 0 else 0.01
        else:
            px, pv = prev
            slope = (r["vz"] - pv) / (x - px) if x != px else 0
            if slope == 0:
                return None
            x_new = x + (val - r["vz"]) / slope
        prev = (x, r["vz"])
        x = x_new
        b = with_x(x)
    return b, f"{label}: {fmt(x0)} -> {fmt(x)} so that {what} = {val:.3g} V at {it * 1e3:.3g} mA"


def fix_poly(kind, e, body, is_model):
    """Vishay microcap zener macro: breakdown = POLY(1) offset of EB + V(d) + DBRE (BZX55C2V7: 3.34 V at 5 mA)."""
    return tune(kind, e, body, is_model, r"^E\S*\s+\S+\s+\S+\s+POLY\(1\)", 6, "EB POLY(1) offset (zener voltage)")


def fix_isrc(kind, e, body, is_model):
    """SiMetrix zener macro: breakdown set by I1 into R1 (BZD23-3V6: 3.14 V at 5 mA)."""
    if not re.search(r"(^|\s)R1\s", " ".join(body)):
        return None
    return tune(kind, e, body, is_model, r"^I1\s+\S+\s+\S+\s+[-+\d.]", 3, "I1 (breakdown reference current)")


def fix_rbvc(kind, e, body, is_model):
    """Vishay TVS macro: VBR set by IBVC x RBVC (p4ke30ca: RBVC 15050 gives 15 V, half the 30 V part)."""
    return tune(kind, e, body, is_model, r"^RBVC\s", 4, "RBVC (breakdown reference resistor)")


def fix_bv(kind, e, body, is_model):
    tg = target(kind, e["mpn"])
    i = main_model(body)
    if not tg or i is None:
        return None
    what, val, it = tg
    card = body[i]
    if re.search(r"\bbv\s*=\s*\{", card, re.I):
        return None  # expression BV (Diotec): fix_diotec handles it
    bv = get_param(card, "bv")
    added = ""
    if not bv:
        if kind != "zener" or not is_model:
            return None
        card = set_param(set_param(card, "BV", fmt(val)), "IBV", fmt(it))
        bv = val
        added = f"BV={fmt(val)} IBV={fmt(it)} added (no breakdown in the card)"
    b = list(body)
    b[i] = card
    bv0 = bv
    for _ in range(5):
        r = measure(b, is_model, it)
        if "vz" not in r or r["vz"] <= 0 or r["vz"] > 1e6:
            return None
        if abs(r["vz"] - val) <= 0.01 * val:
            break
        bv = bv * val / r["vz"] if r["vz"] > 0.3 * val else bv + (val - r["vz"])
        b[i] = set_param(b[i], "BV", fmt(bv))
    return b, added or f"BV {fmt(bv0)} -> {fmt(bv)} so that {what} = {val:.3g} V"


def fix_diotec(kind, e, body, is_model):
    """Diotec zener macro: Bv={Vznom*(1+(temp-25)*0.001)} with Rs={Rzj} puts V(Iztest) at Vznom + Iztest*Rzj
    (MM3Z3V3: 3.73 V instead of 3.3 V at 5 mA). Breakdown moved down by Iztest*Rzj so V(Iztest) = Vznom."""
    if is_model or not re.search(r"params:.*\bVznom\s*=", body[0], re.I):
        return None
    out, n = [], 0
    for ll in body:
        if ll.lower().startswith(".model") and re.search(r"Bv=\{Vznom\*", ll, re.I) and re.search(r"Rs=\{Rzj\}", ll, re.I):
            ll = re.sub(r"Bv=\{Vznom\*", "Bv={(Vznom-Iztest*Rzj)*", ll, flags=re.I)
            n += 1
        out.append(ll)
    return (out, "breakdown Bv={Vznom*..} -> Bv={(Vznom-Iztest*Rzj)*..}: the series Rzj was added on top of Vznom, "
                 "so V(Iztest) came out Iztest*Rzj above the datasheet Vz") if n else None


def fix_split(kind, e, body, is_model):
    if not is_model or kind != "zener":
        return None
    card = body[0]
    t, p = ad.card_params(card)
    if not p.get("bv"):
        return None
    name = card.split()[1]
    rs = ad.num(p.get("rs")) or 0
    vf_low = (forward(body, True, 10e-3) or 1) < 0.3
    if rs <= 0.5 and not vf_low:
        return None
    fwd = re.sub(r"(?<![A-Za-z0-9_])(bv|ibv|nbv|ibvl|nbvl|tbv1|tbv2)\s*=\s*[^\s,()]+", "", card, flags=re.I)
    fwd = set_param(fwd.replace(name, name + "_F", 1), "RS", "0.5")
    if vf_low:  # the card's IS / ISR give no silicon forward drop: generic small-signal silicon junction
        fwd = f".model {name}_F D(IS=1e-14 N=1 RS=0.5" + (f" CJO={p['cjo']}" if "cjo" in p else "") + ")"
    rev = f".model {name}_Z D(IS=1e-30 N=1 BV={p['bv']} IBV={p.get('ibv', '1m')} RS={p['rs']}" + \
        (f" NBV={p['nbv']}" if "nbv" in p else "") + (f" TBV1={p['tbv1']}" if "tbv1" in p else "") + ")"
    sub = [f".subckt {name} A K", f"D1 A K {name}_F", f"D2 A K {name}_Z", fwd.strip(), rev, f".ends {name}"]
    return sub, (f"single card split into a forward junction (the card without breakdown, RS {fmt(rs)} -> 0.5) and a "
                 f"breakdown junction (BV, IBV, RS {fmt(rs)} kept, IS 1e-30): the series resistance set the zener "
                 f"impedance and also gave a forward drop far above the datasheet's"), False


def fix_fwd(kind, e, body, is_model):
    key = specs.canon(e["mpn"])
    fam = next((f for f in FWD_TABLE if key.startswith(f)), None)
    i = main_model(body)
    if not fam or i is None:
        return None
    t = FWD_TABLE[fam]
    b = list(body)
    old = {k: get_param(b[i], k) for k in ("is", "n", "rs")}
    if len(t["pts"]) == 2:
        (i1, v1), (i2, v2) = t["pts"]
        n = t["n"]
        rs = max(0.0, (v2 - v1 - n * VT * math.log(i2 / i1)) / (i2 - i1))
        is_ = i1 / math.exp((v1 - i1 * rs) / (n * VT))
    else:  # one datasheet point: the card's N / RS kept (or a schottky N), IS solved
        (i1, v1), = t["pts"]
        n = t["n"] or old["n"] or 1.0
        rs = old["rs"] or 0.0
        is_ = i1 / math.exp((v1 - i1 * rs) / (n * VT))
    b[i] = set_param(set_param(set_param(b[i], "IS", fmt(is_)), "N", fmt(n)), "RS", fmt(rs))
    r = specs.vrrm(e["mpn"])
    if r and not get_param(b[i], "bv"):
        b[i] = set_param(set_param(b[i], "BV", fmt(1.1 * r[1])), "IBV", "1e-5")
    return b, (f"IS {fmt(old['is'] or 0)} -> {fmt(is_)}, N {fmt(old['n'] or 1)} -> {fmt(n)}, RS {fmt(old['rs'] or 0)} -> "
               f"{fmt(rs)}: refitted to the datasheet points " + ", ".join(f"{v} V at {a * 1e3:g} mA" for a, v in t["pts"]))


def safe(mpn):
    return re.sub(r"[^A-Za-z0-9._-]", "_", mpn)


def main():
    wrong = json.load(open(WRONG, encoding="utf-8"))
    specs.load_ds(REPO)
    ds = {}
    p = os.path.join(HERE, "audit_diodes_ds.json")
    if os.path.exists(p):
        ds = json.load(open(p, encoding="utf-8"))
    entries = {}
    for k in ad.KINDS:
        for e in json.load(open(os.path.join(ad.CAT, f"models-{k}.json"), encoding="utf-8")):
            entries[e["id"]] = e
    os.makedirs(bench.WORK, exist_ok=True)
    with open(os.path.join(bench.WORK, ".spiceinit"), "w") as f:
        f.write("set ngbehavior=ltpsa\n")
    fixes = {k: [] for k in ad.KINDS}
    for k in ad.KINDS:  # earlier fixes stay (their parts are no longer in wrong.json); same part -> replaced
        fp = os.path.join(FIXROOT, k, "fixes.json")
        if os.path.exists(fp) and "--fresh" not in sys.argv:
            fixes[k] = [x for x in json.load(open(fp, encoding="utf-8")) if os.path.exists(os.path.join(REPO, x["file"]))]
    failed = []
    for w in wrong:
        kind = w["kind"]
        if specs.retire_wrong(kind, {"mpn": w["rows"][0]["mpn"]}, {"why": ""}):
            continue  # helper stand-ins / names that are no part: retired, not fixed
        done = None
        tried = []
        for row in w["rows"][:4]:
            e = entries[row["id"]]
            body0 = bench.deck_body(e)
            if not body0:
                continue
            is_model = e["type"].startswith("model")
            body0 = [ll for ll in body0]
            steps = []
            body = body0
            for fx in (fix_ron, fix_area, fix_func_brace, fix_atto):
                r = fx(body)
                if r:
                    body, what = r
                    steps.append(what)
            ok, txt = check_fixed(kind, e, body, is_model)
            if not ok:
                for fx in (fix_resmodel, fix_diotec, fix_fwd, fix_bv, fix_poly, fix_isrc, fix_rbvc, fix_split):
                    r = fx(kind, e, body, is_model)
                    if not r:
                        continue
                    nb, what = r[0], r[1]
                    nm = r[2] if len(r) > 2 else is_model
                    ok2, txt2 = check_fixed(kind, e, nb, nm)
                    tried.append(f"{fx.__name__}: {txt2}")
                    if ok2 or fx is fix_split:
                        body, is_model = nb, nm
                        steps.append(what)
                        ok, txt = ok2, txt2
                        if ok:
                            break
            if ok and steps:
                done = (e, body, is_model, steps, txt)
                break
            tried.append(f"{e['id']} ({e['source']}:{e['file']}): {'; '.join(steps) or 'no fix applies'} -> {txt}")
        if not done:
            failed.append({"key": w["key"], "kind": kind, "why": w["why"], "tried": tried[-3:]})
            continue
        e, body, is_model, steps, txt = done
        mpn = e["mpn"]
        d = specs.fix_datasheet(kind, mpn)
        url = d.get("datasheet")
        fam = next((f for f in FWD_TABLE if specs.canon(mpn).startswith(f)), None)
        if fam and any("refitted" in s for s in steps):
            url, spec = FWD_TABLE[fam]["datasheet"], FWD_TABLE[fam]["spec"]
        else:
            spec = d.get("spec", "") if d else ""
        tg = target(kind, mpn)
        if not url:
            url = specs.family_url(kind, mpn)
        read = "re-read" if fam and any("refitted" in s_ for s_ in steps) else d.get("read", "")
        rel = f"library/raw-fix/audit/{kind}/{safe(mpn)}.lib"
        hdr = [f"* {mpn}: corrected model (BetterSPICE model audit 2026-10-31, agent A)",
               f"* Original: {e['source']}:{e['file']} line {e['line']} (catalog id {e['id']}); the vendor file is "
               f"not changed",
               f"* Datasheet: {url} ({read})",
               f"* Datasheet values: {spec or (f'{tg[0]} = {tg[1]:.3g} V at {tg[2] * 1e3:.3g} mA' if tg else '-')}",
               f"* Was: {w['why']}"]
        for s in steps:
            hdr.append(f"* Changed: {s}")
        hdr.append(f"* Checked in ngspice (bspice ngspice): {txt}")
        text = "\n".join(hdr) + "\n" + "\n".join(localise(body, is_model)) + "\n"
        os.makedirs(os.path.join(FIXROOT, kind), exist_ok=True)
        with open(os.path.join(REPO, rel), "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        fixes[kind] = [x for x in fixes[kind] if specs.canon(x["mpn"]) != specs.canon(mpn)]
        fixes[kind].append({"mpn": mpn, "file": rel, "datasheet": url, "read": read, "from": e["id"],
                            "changed": "; ".join(steps) + f" (checked: {txt})"})
        print("fixed", kind, mpn, "|", "; ".join(steps)[:100])
    for k, lst in fixes.items():
        if not lst:
            continue
        with open(os.path.join(FIXROOT, k, "fixes.json"), "w", encoding="utf-8") as f:
            json.dump(lst, f, indent=1)
        with open(os.path.join(FIXROOT, k, "SOURCES.txt"), "w", encoding="utf-8", newline="\n") as f:
            f.write(f"# Corrected {k} models, BetterSPICE model audit 2026-10-31 (agent A, tools/model-index/"
                    f"audit_diodes_fix.py). One line per part: file | MPN | datasheet | original catalog id | change\n")
            for x in lst:
                f.write(f"{os.path.basename(x['file'])} | {x['mpn']} | {x['datasheet']} | {x['from']} | "
                        f"{x['changed'][:300]}\n")
    with open(os.path.join(ad.CACHE, "fix_failed.json"), "w", encoding="utf-8") as f:
        json.dump(failed, f, indent=1)
    print("fixed", sum(len(v) for v in fixes.values()), "failed", len(failed))


if __name__ == "__main__":
    main()
