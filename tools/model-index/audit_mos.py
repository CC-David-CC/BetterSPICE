"""Overnight model audit 2026-10-31, agent C: MOSFETs (kinds pmos, nmos).

One model per part: every normalised MPN of a kind keeps exactly one catalog entry, the most correct and then the
most complete copy (project notes, "The shared contract"). Reads the catalog shards, model-status,
model-params and the model text each entry points at; writes only tools/model-index/audit/<kind>.json.

Ranking of the copies of one part (lower wins):
  1. correct: runs (st works / converted / PSpice pass, no check issue), the channel of the card matches the kind,
     and the bench threshold / on-resistance agree with the datasheet (tools/model-index/audit_mos_datasheets.json)
     or, without a datasheet record, with the other copies (a minority outlier loses);
  2. complete: share of the MOSFET key features the definition sets (score, rounded to 0.05);
  3. source priority (index.py priority()); 4. class exact > approx > accurate-only;
  5. metadata (pins, manufacturer, description); 6. shorter path, then file and line.

Generic names (PMOS, CMOSP, PFET, MBREAKP, MOSIS run names T49F_P ...) are not part numbers: their copies are
clustered by the numbers of their cards; identical clusters collapse to one entry and distinct clusters keep one entry
each under a distinct name (`rename`, `<name>_<file stem>`).

Usage:
    python -I tools/model-index/audit_mos.py --kind pmos [--catalog ui/public/catalog] [--out tools/model-index/audit]
"""
import argparse
import datetime
import glob
import hashlib
import json
import math
import os
import re
import statistics
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
MAIN = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # the repo
sys.path.insert(0, HERE)
import index as IX  # noqa: E402  (decode, logical_lines, priority, strip_inline_comment, mos_model_token)

ROOTS = {
    "raw": os.path.join(MAIN, "library", "raw"),
    "rawfix": os.path.join(MAIN, "library", "raw-fix"),
    "kicad": os.path.join(MAIN, "sources", "models", "KiCad-Spice-Library", "Models"),
    "va-models": os.path.join(MAIN, "sources", "models", "VA-Models"),
    "ltspice": os.path.join(os.environ.get("LOCALAPPDATA", ""), "LTspice", "lib"),
}
CLASS_RANK = {"exact": 0, "approx": 1, "accurate-only": 2}
RUNS = {"w", "c", "p"}


def norm_mpn(m):
    return re.sub(r"[^A-Z0-9]", "", (m or "").upper())


def part_key(m):
    """The contract's normalised MPN, after dropping what replace.py also ignores: a vendor tag after `/`
    (`BSS84/ZTX`), the Diodes Inc `DI_` prefix, TI's `_TRANS` suffix and KSKelvin's `-ltspice` / `-ltwiki` / `-volval`. Groups on this key are unions of
    contract-normalised groups, so the result also has one entry per contract-normalised MPN."""
    s = (m or "").strip()
    if "/" in s and s.split("/", 1)[0]:
        s = s.split("/", 1)[0]
    s = re.sub(r"^DII?_", "", s, flags=re.I)
    s = re.sub(r"_TRANS$", "", s, flags=re.I)
    # KSKelvin's Qspice library re-publishes LTspice / LTwiki / ValVol cards as `<part>-ltspice` (901 MOSFETs)
    s = re.sub(r"[-_](ltspice|ltwiki|volval)$", "", s, flags=re.I)
    return norm_mpn(s)


# ---------------------------------------------------------------- catalog
def load_kind(cat, kind):
    ents = []
    for f in sorted(glob.glob(os.path.join(cat, f"models-{kind}.json")) + glob.glob(os.path.join(cat, f"models-{kind}-*.json"))):
        with open(f, encoding="utf-8") as fh:
            ents.extend(json.load(fh))
    return ents


def load_records(cat, sub, kind):
    out = {}
    for f in sorted(glob.glob(os.path.join(cat, sub, f"{kind}.json")) + glob.glob(os.path.join(cat, sub, f"{kind}-*.json"))):
        with open(f, encoding="utf-8") as fh:
            out.update(json.load(fh)["models"])
    return out


# ---------------------------------------------------------------- model text
_files = {}


def file_lines(e):
    root = ROOTS.get(e["source"])
    if not root:
        return None
    p = os.path.join(root, e["file"].replace("/", os.sep))
    if p in _files:
        return _files[p]
    try:
        with open(p, "rb") as fh:
            raw = fh.read()
    except OSError:
        _files[p] = None
        return None
    text, _ = IX.decode(raw)
    if text is None:
        _files[p] = None
        return None
    ll = list(IX.logical_lines(text))
    models = {}
    depth = 0
    for _, t in ll:
        s = t.strip()
        low = s.lower()
        if low.startswith(".subckt"):
            depth += 1
        elif low.startswith(".ends"):
            depth = max(0, depth - 1)
        elif low.startswith(".model") and depth == 0:
            toks = s.split()
            if len(toks) > 1:
                models.setdefault(toks[1].lower(), s)
    rec = (ll, {n: i for i, (n, _) in enumerate(ll)}, models)
    if len(_files) > 400:  # keep memory moderate
        _files.clear()
    _files[p] = rec
    return rec


def definition(e):
    """(lines of the definition, file-level .model cards) or (None, None)."""
    rec = file_lines(e)
    if not rec:
        return None, None
    ll, at, models = rec
    i = at.get(e["line"])
    if i is None:  # line inside a joined logical line
        cands = [k for n, k in at.items() if n <= e["line"]]
        if not cands:
            return None, None
        i = max(cands)
    first = ll[i][1].strip()
    if not e["type"].startswith("subckt"):
        return [first], models
    out = [first]
    depth = 1
    for _, t in ll[i + 1:]:
        s = t.strip()
        low = s.lower()
        if low.startswith(".subckt"):
            depth += 1
        elif low.startswith(".ends"):
            depth -= 1
            if depth == 0:
                break
        out.append(s)
        if len(out) > 4000:
            break
    return out, models


SUFFIX = {"t": 1e12, "g": 1e9, "meg": 1e6, "k": 1e3, "mil": 25.4e-6, "m": 1e-3, "u": 1e-6, "µ": 1e-6, "n": 1e-9,
          "p": 1e-12, "f": 1e-15, "a": 1e-18}


def num(v):
    if v is None:
        return None
    m = re.match(r"^([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)(meg|mil|[tgkmunpfaµ])?", v.strip().lower())
    if not m:
        return None
    x = float(m.group(1))
    if m.group(2):
        x *= SUFFIX[m.group(2)]
    return x


def parse_model(card):
    """`.model NAME TYPE(k=v ...)` -> (name, type, {K: value string}, {FLAGS})."""
    c = IX.strip_inline_comment(card)
    m = re.match(r"\s*\.model\s+(\S+)\s+([A-Za-z_][\w]*)\s*(.*)$", c, re.I | re.S)
    if not m:
        return None, None, {}, set()
    name, typ, rest = m.group(1), m.group(2).upper(), m.group(3)
    rest = rest.replace("(", " ").replace(")", " ").replace(",", " ")
    params = {}
    for k, v in re.findall(r"([A-Za-z_]\w*)\s*=\s*(\{[^}]*\}|'[^']*'|\S+)", rest):
        params[k.upper()] = v
    bare = re.sub(r"([A-Za-z_]\w*)\s*=\s*(\{[^}]*\}|'[^']*'|\S+)", " ", rest)
    flags = {t.upper() for t in re.findall(r"[A-Za-z_]\w*", bare)}
    return name, typ, params, flags


def analyse(e):
    """Features of one definition: the models it uses (own and file-level), its elements, channel, fingerprint."""
    lines, fmodels = definition(e)
    if lines is None:
        return None
    local = {}
    elems = Counter()
    mrefs, drefs = [], []
    first_m = None
    for s in lines[1:] if e["type"].startswith("subckt") else []:
        if not s or s[0] in "*;$":
            continue
        low = s.lower()
        if low.startswith(".model"):
            toks = s.split()
            if len(toks) > 1:
                local.setdefault(toks[1].lower(), s)
            continue
        if s[0] == ".":
            continue
        c = s[0].upper()
        elems[c] += 1
        if c == "M":
            t = IX.mos_model_token(s)
            if t:
                mrefs.append(t)
                first_m = first_m or t
        elif c == "D":
            toks = IX.strip_inline_comment(s).split()
            if len(toks) >= 4:
                drefs.append(toks[3].lower())
        elif c == "X":
            t = IX.x_target(s)
            if t:
                mrefs.append(t)
    cards = []
    if e["type"].startswith("model"):
        cards.append(lines[0])
    else:
        for n in dict.fromkeys(mrefs + drefs):
            card = local.get(n) or (fmodels or {}).get(n)
            if card:
                cards.append(card)
        for n, card in local.items():
            if card not in cards:
                cards.append(card)
    mos, dio = [], []
    for card in cards:
        name, typ, params, flags = parse_model(card)
        if typ in ("NMOS", "PMOS", "VDMOS"):
            mos.append((name.lower(), typ, params, flags))
        elif typ == "D":
            dio.append((name.lower(), typ, params, flags))
    chan = None
    main = None
    if mos:
        main = next((x for x in mos if x[0] == first_m), mos[0]) if first_m else mos[0]
        n, typ, params, flags = main
        if typ == "VDMOS":
            chan = "pmos" if "PCHAN" in flags else "nmos"
        else:
            chan = typ.lower()
    pins = e.get("pins") or []
    return {"lines": lines, "mos": mos, "dio": dio, "elems": elems, "chan": chan, "main": main, "npins": len(pins),
            "pins": pins}


def has(params, *keys):
    for k in keys:
        if k in params:
            v = num(params[k])
            if v is None or v != 0:  # an expression counts as set; an explicit 0 is the default for most
                return True
    return False


FEATURES = ["vto", "kp", "lambda", "rd", "rs", "rg", "cgs", "cgd", "cjo", "is", "rb", "body_diode", "breakdown",
            "charge_tt", "tempco", "package", "thermal", "gate_charge"]


def features(a):
    """Which of the MOSFET key features the definition sets (PLAN: VTO KP / VDMOS set, RD RS RG CGDMAX CGDMIN CGS CJO
    IS RB LAMBDA, body diode, caps / charge, breakdown, tempco, package parasitics, thermal nodes)."""
    f = dict.fromkeys(FEATURES, 0)
    if not a:
        return f
    P = {}
    for _, typ, params, _ in a["mos"]:
        for k, v in params.items():
            P.setdefault(k, v)
    D = {}
    for _, typ, params, _ in a["dio"]:
        for k, v in params.items():
            D.setdefault(k, v)
    el = a["elems"]
    vdmos = any(t == "VDMOS" for _, t, _, _ in a["mos"])
    f["vto"] = int(has(P, "VTO", "VTH0", "VT0", "VTH"))
    f["kp"] = int(has(P, "KP", "BETA") or (has(P, "UO", "U0") and has(P, "TOX")))
    f["lambda"] = int(has(P, "LAMBDA", "ETA", "KAPPA", "PCLM", "THETA"))
    f["rd"] = int(has(P, "RD", "RDS", "RSH", "RDSW") or el["R"] >= 1)
    f["rs"] = int(has(P, "RS", "RSH", "RDSW") or el["R"] >= 2)
    f["rg"] = int(has(P, "RG", "RGATE") or el["R"] >= 3)
    f["cgs"] = int(has(P, "CGS", "CGSO", "CGSMAX") or el["C"] >= 1)
    f["cgd"] = int(has(P, "CGDMAX", "CGDMIN", "CGDO") or el["C"] >= 2 or (el["C"] >= 1 and el["D"] >= 2))
    f["cjo"] = int(has(P, "CJO", "CBD", "CJ", "CBS") or has(D, "CJO", "CJ0"))
    f["is"] = int(has(P, "IS", "JS") or has(D, "IS"))
    f["rb"] = int(has(P, "RB") or has(D, "RS"))
    f["body_diode"] = int(vdmos or el["D"] >= 1)
    f["breakdown"] = int(has(P, "BV") or has(D, "BV"))
    f["charge_tt"] = int(has(P, "TT") or has(D, "TT"))
    f["tempco"] = int(has(P, "TCV", "BEX", "MTRIODE", "MSAT", "XTI", "EG", "TRD1", "TRS1", "UTE", "KT1", "TRB", "TRG")
                      or has(D, "XTI", "EG", "TRS1", "TBV1") or any(re.search(r"\btc1?\s*=", s, re.I) for s in a["lines"][1:]))
    f["package"] = int(el["L"] >= 1 or el["R"] >= 2)
    f["thermal"] = int(bool(a["npins"] > 3 and any(re.search(r"^(t|tj|tc|th|tcase|tjunc|temp)\w*$", p, re.I) for p in a["pins"])
                       or has(P, "RTHJC", "RTHJA", "CTHJ")))
    f["gate_charge"] = int((has(P, "CGDMAX") and has(P, "CGDMIN")) or el["E"] + el["G"] + el["B"] >= 1)
    return f


def score(f):
    return round(sum(f.values()) / len(FEATURES), 3)


def fingerprint(a):
    """Numbers of the definition's cards (rounded to 4 significant digits) and its element counts."""
    if not a:
        return None
    parts = []
    for _, typ, params, flags in sorted(a["mos"] + a["dio"], key=lambda x: x[1]):
        kv = []
        for k, v in sorted(params.items()):
            x = num(v)
            kv.append((k, float(f"{x:.4g}") if x is not None else v.lower()))
        parts.append((typ, tuple(sorted(flags & {"PCHAN", "NCHAN"})), tuple(kv)))
    return (tuple(parts), tuple(sorted(a["elems"].items())))


# ---------------------------------------------------------------- names
GENERIC_RE = re.compile(
    r"^(?:.*(?:PMOS|NMOS|CMOS|MOSFET|PFET|NFET|MBREAK|IDEAL|DMOS|FETMOD|MOSMOD).*"
    r"|MOS[NP]?\d*|MOST\d*|[NPQMXJT]\d{0,2}[A-Z]?|[NP][CM]\w{0,3}|M[NP][A-Z0-9]{0,6}|MX\d*|PPP\d*|NNN\d*|P\d+N|N\d+P"
    r"|T\d[0-9A-Z]{2}[NP]|TSMC\d+[NP]|MHC\w+|XHC\w+|MOD\w*|MODEL\w*|SW\w{0,3}|TEST\w*|DUT\w*|FET\d*|DEFAULT\w*"
    r"|NCH\w*|PCH\w*|NFE\w*|PFE\w*|NE\d|PE\d|.{0,2})$")


def generic(mpn):
    n = norm_mpn(mpn)
    if len(n) <= 2:
        return True
    if re.search(r"\d{3,}", n) and not re.search(r"(PMOS|NMOS|CMOS|MOSFET|PFET|NFET|MBREAK|IDEAL)", n):
        return False
    return bool(GENERIC_RE.match(n))


# ---------------------------------------------------------------- makers by part-number prefix (unambiguous only)
MAKER_PREFIX = [
    (r"^(IRF|IRL|IRFP|IRFB|IRFZ|IRLML|IRLZ|IRFR|IRFU|IRFS|IRLR|IRLU|IRFH|IRLH|IRF7|AUIRF|AUIRL)", "International Rectifier"),
    (r"^(AO[DNIUTL]?\d|AON|AOD|AOI|AOT|AOB|AOW|AOK|AONR|AOSP|AOZ)", "Alpha & Omega Semiconductor"),
    (r"^(SI\d|SIR\d|SIS\d|SIA\d|SIB\d|SIZ\d|SUD\d|SUP\d|SUM\d|SQ[A-Z]?\d|SIHP|SIHF|SIHB|SIHG|SIHD|SIHU|SIHW|SIHA)", "Vishay"),
    (r"^(FD[A-Z]{0,2}\d|FQ[A-Z]{1,2}\d|FCP|FCH|FCB|FCD|FCA|NDS\d|NDT\d|NDP\d|NDB\d|NDF\d|HUF\d|RFP\d|RFD\d)", "Fairchild"),
    (r"^(NT[A-Z]{1,4}\d|NV[A-Z]{1,4}\d|MTD\d|MTP\d|MTB\d|NTMFS|NVMFS)", "onsemi"),
    (r"^(ZVN|ZVP|ZXM|ZXMN|ZXMP|DMN\d|DMP\d|DMG\d|DMC\d|DMT\d|DMTH|DMJ|DMPH|DMNH)", "Diodes Incorporated"),
    (r"^(PSMN|BUK\d|PMV\d|PMN\d|PMZ|PMPB|PMXB|PMCM|PMDPB|PMGD|NX\d{4}|PHB\d|PHP\d|PHD\d|PHK\d)", "Nexperia"),
    (r"^(IP[ABDPWLTZSCN]\d|BSC\d|BSZ\d|BSO\d|BSD\d|BSF\d|BSL\d|BSN\d|BSR\d|SPP\d|SPB\d|SPD\d|SPW\d|SPA\d|SPI\d|IPU\d|IAUC|IAUT|IMW\d|IMZ\d|IMBG|IGO|IGT|IGLD)", "Infineon"),
    (r"^(STP\d|STB\d|STD\d|STF\d|STW\d|STL\d|STN\d|STS\d|STU\d|STH\d|STI\d|STY\d|SCT\d|SCTW|STQ\d|STR\d|STT\d)", "STMicroelectronics"),
    (r"^(RJK\d|RJP\d|RQJ|UPA\d|NP\d{2,}[A-Z])", "Renesas"),
    (r"^(RSQ|RSR|RSS|RSD|RSF|RSH|RSJ|RSL|RSM|RQ[0-9AKL]|RTR|RTF|RTQ|RUQ|RUE|RUF|RUL|RUM|RZ[EFLMQR]|RV[0-9]|RW[0-9]|QS[0-9]|SP8|US6|EM6|UM6|EMH|R6\d{3}|R60|SCT2|SCT3)", "Rohm"),
    (r"^(TPC[A-Z]\d|TPH\d|TPN\d|TPW\d|TK\d|SSM\d|TJ\d|TW\d)", "Toshiba"),
    (r"^(LND1|DN25|DN35|DN34|DN24)", "Microchip"),
    (r"^(C2M|C3M|CMF|C3D)", "Wolfspeed"),
    (r"^(EPC\d)", "EPC"),
    (r"^(GS\d{5}|GS-0)", "GaN Systems"),
    (r"^(CSD\d)", "Texas Instruments"),
    (r"^(PJ[A-Z]\d|PJ\d)", "Panjit"),
]
LT_MAKERS = {"Analog Devices", "Linear Technology"}


def lt_label(m):
    """The LTspice install / LT-derived mirrors label every model with ADI / LT: not the maker of a discrete."""
    return bool(m) and bool(re.search(r"analog devices|linear tech", m, re.I))


def prefix_maker(mpn):
    n = norm_mpn(mpn)
    for rx, mk in MAKER_PREFIX:
        if re.match(rx, n):
            return mk
    return None


def same_maker(a, b):
    if not a or not b:
        return False
    al, bl = a.lower(), b.lower()
    eq = [{"international rectifier", "infineon"}, {"fairchild", "onsemi", "on semiconductor"},
          {"nexperia", "nxp", "philips"}, {"vishay", "siliconix", "vishay siliconix", "vishih"},
          {"fairchild", "harris", "intersil", "national"}, {"onsemi", "motorola"}, {"diodes", "dioinc"},
          {"diodes incorporated", "diodes inc", "zetex"}, {"microchip", "supertex"}, {"wolfspeed", "cree"},
          {"analog devices", "linear technology"}, {"renesas", "nec", "intersil"}]
    if al == bl or al in bl or bl in al:
        return True
    for g in eq:
        if any(x in al for x in g) and any(x in bl for x in g):
            return True
    return False


# ---------------------------------------------------------------- the audit
def bench(st_rec):
    m = (st_rec or {}).get("m") or {}
    vth = m.get("vth_250u", m.get("vth_10u"))
    key = "250u" if "vth_250u" in m else ("10u" if "vth_10u" in m else None)
    return vth, m.get("rds_on"), key


def run_ok(e, st_rec):
    if e.get("issue"):
        return False
    if e.get("st") in RUNS:
        return True
    return (st_rec or {}).get("s") in ("works", "converted")


def ds_verdict(ds, vth, rds, key):
    """Datasheet record vs bench numbers: (ok, why)."""
    why = []
    ok = True
    if ds.get("vth") and vth is None:
        ok = False
        why.append("bench found no threshold (leaks 250 uA / 10 uA at Vgs = 0 or never reaches it)")
    if ds.get("rds") and rds is None:
        ok = False
        why.append("bench found no on-resistance")
    if vth is not None and ds.get("vth"):
        lo, hi = ds["vth"]
        # bench: Vds = 5-10 V through 10 ohm, not Vds = Vgs; the 10 uA point sits a little below the 250 uA one
        slack = 0.3 if key == "10u" else 0.15
        if not (lo - slack - 0.1 * lo <= vth <= hi + 0.25 + 0.1 * hi):
            ok = False
            why.append(f"Vth {vth:.2f} V outside {lo}-{hi} V")
    if rds is not None and ds.get("rds"):
        r, vgs = ds["rds"]
        # bench: 10 V gate on VDMOS cards and subcircuits, 5 V on MOS level 1-3 cards
        bench_vgs = 5.0 if key == "10u" else 10.0
        # above: a 25 C model sits at or below the maximum (some slack for the bench's 10 ohm / Vds = 0.1 V point);
        # below: half the typical when the record gives one, else 0.35x the maximum (0.2x for small-signal parts, whose
        # typical / maximum ratio goes down to 0.25: 2N7000 1.2 / 5 ohm); 0.6x that when the bench drives the gate harder
        lim_hi = r * (1.5 if bench_vgs >= vgs else 6.0)
        typ = ds.get("rds_typ")
        lim_lo = (0.5 * typ if typ else (0.2 if ds.get("small") else 0.35) * r) * (0.6 if bench_vgs > vgs else 1.0)
        if not (lim_lo <= rds <= lim_hi):
            ok = False
            why.append(f"Rds(on) {rds:.4g} ohm vs datasheet max {r} ohm at {vgs} V (bench Vgs {bench_vgs:g} V)")
    return ok, "; ".join(why)


def audit(kind, cat, out_dir, ds_path):
    other = "nmos" if kind == "pmos" else "pmos"
    ents = load_kind(cat, kind)
    o_ents = load_kind(cat, other)
    own = {e["id"]: kind for e in ents}
    own.update({e["id"]: other for e in o_ents})
    st = load_records(cat, "model-status", other)
    st.update(load_records(cat, "model-status", kind))
    pr = load_records(cat, "model-params", other)
    pr.update(load_records(cat, "model-params", kind))
    dsheets = {}
    if os.path.exists(ds_path):
        with open(ds_path, encoding="utf-8") as fh:
            for r in json.load(fh)["parts"]:
                if r.get("kind") in ("nmos", "pmos"):
                    dsheets[part_key(r["mpn"])] = r

    dec = {"kind": kind, "generated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
           "agent": "C", "drop": [], "meta": [], "rename": [], "fix": [], "retire": [], "rekind": [], "maker": [],
           "checked": [], "flags": []}
    info = {}

    def info_of(e):
        if e["id"] in info:
            return info[e["id"]]
        a = analyse(e)
        f = features(a)
        s = st.get(e["id"])
        vth, rds, key = bench(s)
        cls = (pr.get(e["id"]) or {}).get("class") or (s or {}).get("class")
        ptype = (pr.get(e["id"]) or {}).get("type")
        # the fit type is the electrical truth (validation tries both polarities); else the main card's channel
        chan = ptype if ptype in ("nmos", "pmos") else (a["chan"] if a else None)
        runs = run_ok(e, s)
        # a running copy whose bench never turns on below 8 V is a card the simulator does not understand
        # (SiMetrix MOSFET.LB LEVEL=7 cards all measure Vth 8.52 V / 6.7 kohm, whatever the part)
        sane = not (runs and vth is not None and vth > 8.0)
        # SiMetrix's own LEVEL=7 power-MOS card (MOSFET.LB): ngspice has no such level and benches it as a default
        # device (every one measures Vth 5.06 V / 2.5 kohm (N) or 8.52 V / 6.7 kohm (P), whatever the part)
        if a and a["main"] and num(a["main"][2].get("LEVEL", "")) == 7 and "CGDMAX" in a["main"][2]:
            sane = False
        info[e["id"]] = r = {"a": a, "f": f, "score": score(f), "vth": vth, "rds": rds, "key": key, "class": cls,
                             "runs": runs, "sane": sane, "chan": chan, "fp": fingerprint(a)}
        return r

    # one group per part across both channels: union of the contract key (norm_mpn) and part_key, so `IRFU9110/HA`,
    # `IRFU9110_HA` and `IRFU9110` meet, and a part filed under both nmos and pmos is decided once
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    every = ents + o_ents
    for e in every:
        a_, b_ = find("n:" + norm_mpn(e["mpn"])), find("n:" + part_key(e["mpn"]))
        if a_ != b_:
            parent[max(a_, b_)] = min(a_, b_)
    allg = defaultdict(list)
    for e in every:
        allg[find("n:" + part_key(e["mpn"]))[2:]].append(e)

    # home kind of every entry: the part's channel (datasheet record, else the majority of the running copies' fits /
    # cards; a tie leaves each copy with its own channel). A copy whose channel is not the part's is a wrong model.
    home, wrong_all, cross = {}, set(), []
    for key_, G in allg.items():
        for e in G:
            info_of(e)
        if generic(G[0]["mpn"]):
            for e in G:
                r = info[e["id"]]
                home[e["id"]] = r["chan"] if r["chan"] and r["runs"] else own[e["id"]]
            continue
        ds = next((dsheets[part_key(e["mpn"])] for e in G if part_key(e["mpn"]) in dsheets), None)
        if ds:
            T = ds["kind"]
        else:
            c = Counter(info[e["id"]]["chan"] for e in G if info[e["id"]]["runs"] and info[e["id"]]["chan"])
            T = "pmos" if c["pmos"] > c["nmos"] else ("nmos" if c["nmos"] > c["pmos"] else None)
            if T is None and len({own[e["id"]] for e in G}) > 1:
                cross.append(key_)
        for e in G:
            r = info[e["id"]]
            home[e["id"]] = T or (r["chan"] if r["chan"] and r["runs"] else own[e["id"]])
            if T and r["chan"] and r["chan"] != T and r["runs"]:
                wrong_all.add(e["id"])
    # manual decisions (audit_mos_datasheets.json "manual"): retire entries whose name misleads and whose part has
    # correct models elsewhere
    manual = {}
    if os.path.exists(ds_path):
        with open(ds_path, encoding="utf-8") as fh:
            manual = {m["id"]: m for m in json.load(fh).get("manual", [])}
    for e in every:
        m = manual.get(e["id"])
        if m and m["action"] == "retire" and home.get(e["id"]) == kind:
            dec["retire"].append({"id": e["id"], "mpn": e["mpn"], "why": m["why"], "tried": m["tried"]})
    members = [e for e in every if home.get(e["id"]) == kind and e["id"] not in manual]
    groups = defaultdict(list)
    for e in members:
        groups[find("n:" + part_key(e["mpn"]))[2:]].append(e)
    for key_ in cross:
        if key_ in groups:
            dec["flags"].append({"id": groups[key_][0]["id"], "mpn": groups[key_][0]["mpn"],
                                 "why": "part number filed under both nmos and pmos with one fitted copy each (no majority, no datasheet record): left in both"})

    def meta_n(e):
        return int(bool(e.get("pins"))) + int(bool(e.get("manufacturer"))) + int(bool(e.get("description")))

    def rank(e, correct):
        r = info_of(e)
        return (0 if correct.get(e["id"], r["runs"]) else 1, -round(r["score"] / 0.05), IX.priority(e),
                CLASS_RANK.get(r["class"], 3), -meta_n(e), len(e["file"]), e["file"], e["line"])

    def keeper_rekind(k):
        if own[k["id"]] != kind:
            r = info[k["id"]]
            dec["rekind"].append({"id": k["id"], "mpn": k["mpn"], "to": kind,
                                  "why": f"filed under {own[k['id']]}, but its bench fit / card is {(r['chan'] or '?').upper()} and the part is {kind.upper()}"})

    # a manufacturer label that a file header put on every entry of the file: within one file the same label sits on
    # parts whose part-number prefixes name two or more other makers (Bordodynov's Sborka.lib says NEC for Fairchild,
    # onsemi, Vishay and Microchip parts)
    conflicts = defaultdict(set)
    for e in every:
        mk, pm = e.get("manufacturer"), prefix_maker(e["mpn"])
        if mk and pm and not same_maker(mk, pm):
            conflicts[(e["file"], mk)].add(pm)
    artifact = {k for k, v in conflicts.items() if len(v) >= 2}

    def bad_label(e):
        mk = e.get("manufacturer")
        if not mk:
            return False
        if lt_label(mk) and e["source"] != "ltspice":
            return True
        if lt_label(mk) and prefix_maker(e["mpn"]):
            return True
        return (e["file"], mk) in artifact

    used_names = {part_key(e["mpn"]) for e in every} | {norm_mpn(e["mpn"]) for e in every}
    stats = Counter()
    # generic names that are also used by the other channel: the P-channel copies take a `_P` suffix (no MPN in both)
    other_keys = {find("n:" + part_key(e["mpn"]))[2:] for e in every if home.get(e["id"]) == other}
    for nm, grp in sorted(groups.items()):
        wrong = {e["id"] for e in grp if e["id"] in wrong_all}
        if not nm:
            # no letter or digit in the name (`???`): no part behind it
            for e in grp:
                dec["retire"].append({"id": e["id"], "mpn": e["mpn"], "why": "junk name with no part number (no letter or digit)",
                                      "tried": "looked for a part name in the file and its comment: none (anonymous card in a collection file)"})
                if own[e["id"]] != kind:
                    keeper_rekind(e)
            continue
        ds = dsheets.get(nm) or next((dsheets[part_key(e['mpn'])] for e in grp if part_key(e['mpn']) in dsheets), None)
        correct = {}
        for e in grp:
            r = info[e["id"]]
            ok = r["runs"] and r["sane"] and e["id"] not in wrong
            if ok and ds:
                ok, _ = ds_verdict(ds, r["vth"], r["rds"], r["key"])
            correct[e["id"]] = ok
        if not ds and len(grp) >= 3 and not generic(grp[0]["mpn"]):
            # without a datasheet record the copies vote: a minority outlier in threshold or on-resistance loses
            for key in ("250u", "10u"):
                rs, seen = [], set()
                for e in grp:  # one vote per distinct card (mirrors of one standard.mos line vote once)
                    r = info[e["id"]]
                    if correct[e["id"]] and r["key"] == key and r["vth"] is not None:
                        fp = (round(r["vth"], 2), round(r["rds"] or 0, 4))
                        if fp not in seen:
                            seen.add(fp)
                            rs.append(e)
                if len(rs) < 3:
                    continue
                med_v = statistics.median(info[e["id"]]["vth"] for e in rs)
                rds_l = [info[e["id"]]["rds"] for e in rs if info[e["id"]]["rds"]]
                med_r = statistics.median(rds_l) if rds_l else None
                out = []
                for e in rs:
                    r = info[e["id"]]
                    bad = abs(r["vth"] - med_v) > max(0.6, 0.35 * abs(med_v))
                    if med_r and r["rds"] and not (med_r / 3 <= r["rds"] <= med_r * 3):
                        bad = True
                    if bad:
                        out.append(e)
                if out and len(out) * 2 < len(rs):
                    bad_fp = {(round(info[e["id"]]["vth"], 2), round(info[e["id"]]["rds"] or 0, 4)) for e in out}
                    for e in grp:
                        r = info[e["id"]]
                        if r["key"] == key and r["vth"] is not None and (round(r["vth"], 2), round(r["rds"] or 0, 4)) in bad_fp:
                            correct[e["id"]] = False
                    for e in out:
                        dec["flags"].append({"id": e["id"], "mpn": e["mpn"], "why": f"outlier among {len(rs)} distinct cards: Vth {info[e['id']]['vth']:.3g} V (median {med_v:.3g}), Rds(on) {info[e['id']]['rds']} (median {med_r})"})
        if generic(grp[0]["mpn"]) and not ds:
            # clusters of identical numbers; distinct clusters are distinct devices
            clusters = defaultdict(list)
            for e in grp:
                clusters[info[e["id"]]["fp"] or ("id", e["id"])].append(e)
            keepers = []
            for fp, cl in clusters.items():
                cl.sort(key=lambda e: rank(e, correct))
                k = cl[0]
                keepers.append(k)
                keeper_rekind(k)
                for e in cl[1:]:
                    dec["drop"].append({"id": e["id"], "keep": k["id"], "mpn": e["mpn"],
                                        "why": f"generic name, same card numbers as {k['file']}:{k['line']}",
                                        "score": {"keep": info[k['id']]["score"], "this": info[e["id"]]["score"]}})
                    stats["dropped"] += 1
            both = kind == "pmos" and nm in other_keys
            if len(keepers) > 1 or both:
                keepers.sort(key=lambda e: rank(e, correct))
                for j, k in enumerate(keepers):
                    base = f"{k['mpn']}_P" if both else k["mpn"]
                    if j == 0:
                        if not both:
                            continue
                        new = base
                    else:
                        stem = re.sub(r"[^A-Za-z0-9]+", "_", os.path.splitext(os.path.basename(k["file"]))[0]).strip("_")[:24]
                        new = f"{base}_{stem}"
                    i = 2
                    root = new
                    while part_key(new) in used_names:
                        new = f"{root}_{i}"
                        i += 1
                    used_names.add(part_key(new))
                    why = f"generic name '{k['mpn']}'"
                    if len(keepers) > 1:
                        why += f" shared by {len(keepers)} different devices (distinct card numbers)"
                    if both:
                        why += "; an N-channel model of the same name exists, the P-channel one takes _P"
                    if j:
                        why += f"; named after its file {k['file']}"
                    dec["rename"].append({"id": k["id"], "mpn": new, "why": why})
                    stats["renamed"] += 1
            continue
        if len(grp) == 1 and not ds:
            k = grp[0]
        else:
            grp.sort(key=lambda e: rank(e, correct))
            k = grp[0]
            for e in grp[1:]:
                why = "duplicate of " + f"{k['source']}:{k['file']}:{k['line']}"
                if not info[e["id"]]["runs"]:
                    why += " (this copy does not run)"
                elif e["id"] in wrong:
                    why += f" (this copy is a {info[e['id']]['chan'].upper()} model of a {kind.upper()} part)"
                elif not info[e["id"]]["sane"]:
                    why += f" (this copy's card is not understood by the simulator: bench Vth {info[e['id']]['vth']:.3g} V)"
                elif not correct[e["id"]] and ds and info[e["id"]]["vth"] is None and info[e["id"]]["rds"] is None:
                    why += " (this copy has no bench measurements to check against the datasheet)"
                elif not correct[e["id"]]:
                    why += " (this copy fails the datasheet / copy check)"
                dec["drop"].append({"id": e["id"], "keep": k["id"], "mpn": e["mpn"], "why": why,
                                    "score": {"keep": info[k["id"]]["score"], "this": info[e["id"]]["score"]}})
                stats["dropped"] += 1
        keeper_rekind(k)
        r = info[k["id"]]
        if k["id"] in wrong:
            dec["flags"].append({"id": k["id"], "mpn": k["mpn"], "why": f"only model of this {kind.upper()} part is {(r['chan'] or '?').upper()}"})
        elif r["runs"] and not r["sane"] and info[k["id"]]["a"] and info[k["id"]]["a"]["npins"] <= 3:
            dec["flags"].append({"id": k["id"], "mpn": k["mpn"], "why": f"only model runs but its card is not understood (bench Vth {r['vth']:.3g} V, Rds(on) {r['rds']})", "simetrix": "SiMetrix" in k["file"]})
        # metadata into the keeper
        if len(grp) > 1:
            mk_dropped = [e.get("manufacturer") for e in grp[1:] if e.get("manufacturer") and not bad_label(e) and not lt_label(e["manufacturer"])
                          and not re.search(r"IH\d{4}", e["manufacturer"], re.I)]
            pm = prefix_maker(k["mpn"])
            cur = k.get("manufacturer")
            if mk_dropped and (not cur or (bad_label(k) and not (pm and same_maker(cur, pm)))):
                c = Counter(mk_dropped).most_common()
                best = c[0][0]
                if (not pm or same_maker(pm, best)) and not cur == best:
                    dec["maker"].append({"id": k["id"], "manufacturer": best, "why": f"from the dropped copies ({c[0][1]} of {len(grp) - 1}); keeper had {cur!r}"})
            if not k.get("description"):
                descs = [e["description"] for e in grp[1:] if e.get("description") and len(e["description"]) > 6
                         and not re.match(r"^(by |created|copyright|\$|rev|version|date)", e["description"], re.I)]
                if descs:
                    d = Counter(descs).most_common(1)[0][0]
                    m = {"id": k["id"], "description": d, "why": "taken from a dropped copy"}
                    dec["meta"].append(m)
            if k["type"].startswith("subckt") and not k.get("pins"):
                ps = [e["pins"] for e in grp[1:] if e.get("pins") and e["type"] == k["type"] and len(e["pins"]) == info[k["id"]]["a"]["npins"]]
                if ps:
                    dec["meta"].append({"id": k["id"], "pins": ps[0], "why": "pin list taken from a dropped copy"})
        # maker by part-number prefix (also for identical-text groups already merged by index.py: copies > 1)
        cur = k.get("manufacturer")
        pm = prefix_maker(k["mpn"])
        if pm and not any(x["id"] == k["id"] for x in dec["maker"]):
            if cur and not same_maker(cur, pm) and bad_label(k):
                dec["maker"].append({"id": k["id"], "manufacturer": pm, "why": f"part-number prefix says {pm}; keeper said {cur!r}, a label its file puts on parts of several makers"})
            elif not cur:
                dec["maker"].append({"id": k["id"], "manufacturer": pm, "why": "part-number prefix (unambiguous maker)"})
        if ds and (ds.get("vth") or ds.get("rds")):
            r = info[k["id"]]
            ok, why = ds_verdict(ds, r["vth"], r["rds"], r["key"]) if r["runs"] else (False, "does not run")
            res = ds.get("result")
            if res == "fixed" and ds.get("fix"):
                res = "fixed"
            else:
                res = "ok" if ok else "wrong"
            rec = {"mpn": ds["mpn"], "keep": k["id"], "datasheet": ds["url"], "result": res,
                   "bench": {"vth": r["vth"], "rds_on": r["rds"], "at": r["key"]},
                   "spec": {"vth": ds.get("vth"), "rds": ds.get("rds"), "rds_typ": ds.get("rds_typ")}, "read": ds.get("read")}
            if why:
                rec["note"] = why
            dec["checked"].append(rec)
        # scripted checks on every keeper
        r = info[k["id"]]
        if r["runs"] and r["vth"] is not None and r["key"] and not generic(k["mpn"]) and (not r["a"] or r["a"]["npins"] <= 3):
            v = r["vth"]
            if v <= 0.05 or v > 8:
                dec["flags"].append({"id": k["id"], "mpn": k["mpn"], "why": f"bench threshold {v:.3g} V implausible for an enhancement MOSFET"})
    # fixes: corrected models replace every copy of the part
    for nmn, ds in dsheets.items():
        fx = ds.get("fix")
        if not fx or ds["kind"] != kind:
            continue
        rel = fx["file"].replace("\\", "/")
        name = fx["name"]
        line = None
        with open(os.path.join(MAIN, rel.replace("/", os.sep)), encoding="utf-8") as fh:
            for i, t in enumerate(fh, 1):
                tt = t.split()
                if len(tt) > 1 and tt[0].lower() in (".model", ".subckt") and tt[1].split("(")[0] == name:
                    line = i
                    break
        assert line, f"{name} not defined in {rel}"
        sub = rel.split("library/raw-fix/", 1)[1]
        new_id = hashlib.sha1(f"rawfix/{sub}#{name}@{line}".encode("utf-8", "replace")).hexdigest()[:16]
        oldk = next((c["keep"] for c in dec["checked"] if part_key(c["mpn"]) == nmn), None)
        dec["fix"].append({"id": oldk, "new_id": new_id, "file": rel, "mpn": ds["mpn"], "datasheet": ds["url"], "changed": fx["changed"]})
        for c in dec["checked"]:
            if part_key(c["mpn"]) == nmn:
                c["result"] = "fixed"
                c["bench_fixed"] = fx.get("measured")
                c["keep"] = new_id
        # every existing copy now maps to the corrected model
        for d in dec["drop"]:
            if d["keep"] == oldk:
                d["keep"] = new_id
        if oldk:
            dec["drop"].append({"id": oldk, "keep": new_id, "mpn": ds["mpn"], "why": f"replaced by the corrected model {rel} ({fx['changed']})",
                                "score": {"keep": None, "this": info.get(oldk, {}).get("score")}})
        stats["fixed"] += 1
    stats["entries"] = len(ents)
    stats["mpns"] = len({norm_mpn(e["mpn"]) for e in ents})
    stats["members_from_" + other] = sum(1 for e in members if own[e["id"]] == other)
    stats["members_to_" + other] = sum(1 for e in ents if home.get(e["id"]) == other)
    stats["rekind_in"] = len(dec["rekind"])
    gone = {d["id"] for d in dec["drop"]} | {r["id"] for r in dec["retire"]}
    names = {r["id"]: r["mpn"] for r in dec["rename"]}
    after = [e for e in members if e["id"] not in gone]
    stats["entries_after"] = len(after) + sum(1 for f in dec["fix"] if not f["id"] or f["id"] in gone)
    keys = Counter(norm_mpn(names.get(e["id"], e["mpn"])) for e in after)
    for f in dec["fix"]:
        keys[norm_mpn(f["mpn"])] += 1
    stats["mpns_after"] = len(keys)
    stats["dup_mpns_after"] = sum(1 for v in keys.values() if v > 1)
    dec["summary"] = dict(stats)
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, f"{kind}.json"), "w", encoding="utf-8") as fh:
        json.dump(dec, fh, indent=1, ensure_ascii=False)
    return dec, info


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kind", required=True, choices=["pmos", "nmos"])
    ap.add_argument("--catalog", default=os.path.join(REPO, "ui", "public", "catalog"))
    ap.add_argument("--out", default=os.path.join(HERE, "audit"))
    ap.add_argument("--datasheets", default=os.path.join(HERE, "audit_mos_datasheets.json"))
    a = ap.parse_args()
    dec, _ = audit(a.kind, a.catalog, a.out, a.datasheets)
    print(json.dumps(dec["summary"]))
    for k in ("drop", "meta", "rename", "fix", "retire", "rekind", "maker", "checked", "flags"):
        print(f"{k}: {len(dec[k])}")


if __name__ == "__main__":
    main()
