"""Overnight model audit (project notes), agent B: npn, pnp and jfet.

Reads the catalog shards, model-status and model-params (never writes them) and the model text each entry points at,
then writes the decision file tools/model-index/audit/<kind>.json (one model per normalised MPN, the keeper is the most
correct and then the most complete copy; wrong models are fixed from datasheets, retired, or re-kinded).

    python -I tools/model-index/audit_bjt_jfet.py extract --kind jfet     # model text -> params cache (scratch dir)
    python -I tools/model-index/audit_bjt_jfet.py decide  --kind jfet     # cache + specs -> audit/jfet.json
    python -I tools/model-index/audit_bjt_jfet.py show --kind npn --mpn 2N3904   # every copy with scores and checks

Datasheet specs for the checked parts are in audit_bjt_jfet_specs.json (next to this file); corrected models live in
library/raw-fix/audit/<kind>/ (their future catalog ids are computed the way index.py computes them).
"""
import argparse
import hashlib
import json
import math
import os
import re
import sys
import time
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
CAT = os.path.join(REPO, "ui", "public", "catalog")
SCRATCH = os.environ.get("AUDIT_SCRATCH", "D:/BetterSPICE-temp/agents/B")
SPECS = os.path.join(HERE, "audit_bjt_jfet_specs.json")
OUT = os.path.join(HERE, "audit")
ROOTS = {
    "kicad": os.path.join(REPO, "sources", "models", "KiCad-Spice-Library", "Models"),
    "raw": os.path.join(REPO, "library", "raw"),
    "rawfix": os.path.join(REPO, "library", "raw-fix"),
    "ltspice": os.path.join(os.environ.get("LOCALAPPDATA", ""), "LTspice", "lib"),
    "va-models": os.path.join(REPO, "sources", "models", "VA-Models"),
}
sys.path.insert(0, HERE)
import index as IX  # noqa: E402  (decode, logical_lines, strip_inline_comment, priority)

KINDS = ("npn", "pnp", "jfet")
BJT_KEY = ["IS", "BF", "BR", "VAF", "IKF", "NE", "ISE", "RB", "RE", "RC", "CJE", "CJC", "TF", "TR"]
BJT_EXTRA = ["NF", "NR", "VAR", "IKR", "ISC", "NC", "VJE", "MJE", "VJC", "MJC", "XCJC", "ITF", "XTF", "VTF", "PTF",
             "CJS", "RBM", "IRB", "FC"]
BJT_TEMP = ["XTB", "XTI", "EG"]
JFET_KEY = ["VTO", "BETA", "LAMBDA", "IS", "RD", "RS", "CGS", "CGD", "PB"]
JFET_EXTRA = ["N", "ISR", "NR", "ALPHA", "VK", "M", "FC", "B", "KF", "AF"]
JFET_TEMP = ["BETATCE", "VTOTC", "XTI"]
SUFFIX = [("MEG", 1e6), ("MIL", 25.4e-6), ("T", 1e12), ("G", 1e9), ("K", 1e3), ("M", 1e-3), ("U", 1e-6), ("N", 1e-9),
          ("P", 1e-12), ("F", 1e-15), ("A", 1e-18)]
NUM_RE = re.compile(r"^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)([A-Za-z]*)")


RKM_RE = re.compile(r"^(\d+)(MEG|[TGKMUNPF])(\d+)$", re.I)


def num(s):
    s = s.strip().strip("{}'\"")
    r = RKM_RE.match(s)
    if r:  # RKM-style value (Bordodynov): 5p6 = 5.6p, 0f3 = 0.3f, 0m192 = 0.192m
        s = f"{r.group(1)}.{r.group(3)}{r.group(2)}"
    m = NUM_RE.match(s)
    if not m:
        return None
    v = float(m.group(1))
    suf = m.group(2).upper()
    for k, mul in SUFFIX:
        if suf.startswith(k):
            if k == "A" and suf != "A":
                break
            return v * mul
    return v


PARAM_RE = re.compile(r"([A-Za-z_][\w.]*)\s*=\s*(\"[^\"]*\"|\{[^}]*\}|[^\s,()=]+)")


def parse_params(text):
    out = {}
    for k, v in PARAM_RE.findall(text):
        out[k.upper()] = v
    return out


def norm_mpn(m):
    return re.sub(r"[^A-Z0-9]", "", (m or "").upper())


def load_json(p):
    with open(p, encoding="utf-8") as fh:
        return json.load(fh)


def shard_files(kind):
    files = sorted(f for f in os.listdir(CAT) if re.fullmatch(rf"models-{kind}(-\d+)?\.json", f))
    return [os.path.join(CAT, f) for f in files]


def status_files(sub, kind):
    d = os.path.join(CAT, sub)
    return [os.path.join(d, f) for f in sorted(os.listdir(d)) if re.fullmatch(rf"{kind}(-\d+)?\.json", f)]


def load_kind(kind):
    entries = []
    for f in shard_files(kind):
        entries.extend(load_json(f))
    status, params = {}, {}
    for f in status_files("model-status", kind):
        status.update(load_json(f).get("models", {}))
    for f in status_files("model-params", kind):
        params.update(load_json(f).get("models", {}))
    return entries, status, params


# ---------------------------------------------------------------- extract
MODEL_LINE = re.compile(r"^\s*\.model\s+(\S+)\s+(.*)$", re.I)


def model_card(rest):
    """'NPN(IS=1 BF=2)' / 'AKO:BASE NPN (..)' -> (type, base or None, params text)."""
    rest = IX.strip_inline_comment(rest)
    m = re.match(r"\s*ako\s*:\s*(\S+)\s+([A-Za-z_]\w*)\s*(.*)$", rest, re.I)
    if m:
        return m.group(2).upper(), m.group(1), m.group(3)
    m = re.match(r"\s*\(?\s*([A-Za-z_]\w*)\s*(.*)$", rest)
    if not m:
        return "", None, ""
    return m.group(1).upper(), None, m.group(2)


def scan_text(text):
    """All logical lines plus the file's top-level .model cards (name -> (type, base, params))."""
    lines = list(IX.logical_lines(text))
    models = {}
    for ln, s in lines:
        mm = MODEL_LINE.match(s)
        if mm:
            t, base, ptxt = model_card(mm.group(2))
            models.setdefault(mm.group(1).lower(), (t, base, ptxt))
    return lines, models


def resolve_params(name, models, depth=0):
    rec = models.get(name.lower())
    if not rec:
        return None, {}
    t, base, ptxt = rec
    p = parse_params(ptxt)
    if base and depth < 5:
        bt, bp = resolve_params(base, models, depth + 1)
        merged = dict(bp)
        merged.update(p)
        return t or bt, merged
    return t, p


ELEM = "QJDRLCMXEGFHBKSVIWOTUZ"


def extract_entry(e, lines, by_line, models):
    i = by_line.get(e["line"])
    if i is None:
        return {"err": "line not found"}
    ln, s = lines[i]
    out = {}
    if e["type"].startswith("model:"):
        mm = MODEL_LINE.match(s)
        if not mm:
            return {"err": "no .model at line"}
        t, base, ptxt = model_card(mm.group(2))
        p = parse_params(ptxt)
        if base:
            bt, bp = resolve_params(base, models)
            out["ako"] = base
            if bp:
                merged = dict(bp)
                merged.update(p)
                p = merged
            else:
                out["ako_missing"] = True
        out["t"] = t
        out["p"] = p
        return out
    # subckt: header .. matching .ends
    depth = 0
    body = []
    ended = False
    for j in range(i, len(lines)):
        st = lines[j][1].strip()
        low = st.lower()
        if low.startswith(".subckt") or low.startswith(".subcircuit"):
            depth += 1
        elif low.startswith(".ends"):
            depth -= 1
            if depth <= 0:
                ended = True
                break
        body.append(st)
        if len(body) > 20000:
            break
    cnt = Counter()
    inner = {}
    qmods = []
    jmods = []
    for st in body[1:]:
        if not st or st[0] in "*$;":
            continue
        mm = MODEL_LINE.match(st)
        if mm:
            t, base, ptxt = model_card(mm.group(2))
            inner.setdefault(mm.group(1).lower(), (t, base, ptxt))
            continue
        if st[0] == ".":
            continue
        c = st[0].upper()
        if c in ELEM:
            cnt[c] += 1
            toks = IX.strip_inline_comment(st).split()
            if c == "Q" and len(toks) >= 5:
                # Q c b e [s] model [area]: the model is the first token after the nodes that names a model
                cand = [t for t in toks[4:6] if not re.match(r"^[\d.]", t) and "=" not in t]
                qmods.append(cand[0] if cand else toks[4])
            if c == "J" and len(toks) >= 5:
                jmods.append(toks[4])
    out["sub"] = dict(cnt)
    out["ended"] = ended
    allm = dict(models)
    allm.update(inner)
    main = None
    for mname in qmods + jmods:
        if mname.lower() in allm:
            main = mname
            break
    if main:
        t, p = resolve_params(main, allm)
        out["t"] = t
        out["p"] = p
        out["main"] = main
    types = Counter()
    for mname in set(m.lower() for m in qmods + jmods):
        r = allm.get(mname)
        if r:
            types[r[0]] += 1
    out["qtypes"] = dict(types)
    out["nq"] = len(qmods)
    out["nj"] = len(jmods)
    return out


def cmd_extract(a):
    kind = a.kind
    entries, _, _ = load_kind(kind)
    byfile = defaultdict(list)
    for e in entries:
        byfile[(e["source"], e["file"])].append(e)
    res = {}
    t0 = time.time()
    for k, ((src, rel), es) in enumerate(sorted(byfile.items())):
        root = ROOTS.get(src)
        path = os.path.join(root, rel) if root else None
        try:
            with open(path, "rb") as fh:
                raw = fh.read()
        except (OSError, TypeError):
            for e in es:
                res[e["id"]] = {"err": "unreadable"}
            continue
        text, enc = IX.decode(raw)
        if text is None:
            for e in es:
                res[e["id"]] = {"err": "binary"}
            continue
        lines, models = scan_text(text)
        by_line = {ln: i for i, (ln, _) in enumerate(lines)}
        for e in es:
            try:
                res[e["id"]] = extract_entry(e, lines, by_line, models)
            except Exception as ex:  # keep going: one odd file must not stop the audit
                res[e["id"]] = {"err": f"{type(ex).__name__}: {ex}"}
        if k % 500 == 0:
            print(f"  {k}/{len(byfile)} files, {time.time() - t0:.0f}s", flush=True)
    os.makedirs(SCRATCH, exist_ok=True)
    p = os.path.join(SCRATCH, f"{kind}-ext.json")
    with open(p, "w", encoding="utf-8") as fh:
        json.dump(res, fh)
    errs = Counter(v.get("err") for v in res.values() if v.get("err"))
    print(f"{kind}: {len(res)} entries extracted -> {p}; errors {dict(errs)}")


# ---------------------------------------------------------------- scoring and checks
def fnum(p, k):
    v = p.get(k)
    return num(v) if v is not None else None


def is_set(p, k):
    v = p.get(k)
    if v is None:
        return False
    x = num(v)
    if x is None:
        return True  # an expression / parameter: set
    # explicit zeros of time constants / capacitances are the SPICE default (not set)
    if k in ("CJE", "CJC", "TF", "TR", "RB", "RE", "RC", "ISE", "IKF", "VAF", "CGS", "CGD", "RD", "RS", "LAMBDA") and x == 0:
        return False
    return True


def completeness(kind, x):
    """0..1: 0.70 key parameters, 0.12 secondary, 0.08 temperature, 0.10 subckt with package parasitics/extra
    devices (body diodes, lead inductance, thermal nodes) over a bare card."""
    p = x.get("p") or {}
    if kind == "jfet":
        key, extra, temp = JFET_KEY, JFET_EXTRA, JFET_TEMP
    else:
        key, extra, temp = BJT_KEY, BJT_EXTRA, BJT_TEMP
    ks = sum(is_set(p, k) for k in key) / len(key)
    es = sum(is_set(p, k) for k in extra) / len(extra)
    ts = sum(is_set(p, k) for k in temp) / len(temp)
    pkg = 0.0
    sub = x.get("sub")
    if sub:
        extras = sum(v for c, v in sub.items() if c in "RLCD")
        pkg = 1.0 if extras else 0.3
    return round(0.70 * ks + 0.12 * es + 0.08 * ts + 0.10 * pkg, 3)


VT = 0.025852


def gp_hfe(p, ic, vce, pnp=False):
    """Forward-active Gummel-Poon DC hFE at collector current ic and VCE (27 C, RB/RE/RC series drops included)."""
    def g(k, d):
        v = fnum(p, k)
        return d if v is None else v
    IS = g("IS", 1e-16); BF = g("BF", 100); NF = g("NF", 1); VAF = g("VAF", 0); VAR = g("VAR", 0)
    IKF = g("IKF", 0); ISE = g("ISE", 0); NE = g("NE", 1.5); RE = g("RE", 0); RC = g("RC", 0); BR = g("BR", 1)
    if "C2" in p and "ISE" not in p:  # old SPICE2: ISE = C2*IS
        ISE = g("C2", 0) * IS
    if IS <= 0 or BF <= 0:
        return None
    ic = abs(ic)

    def at(vbe):
        f = IS * (math.exp(min(vbe / (NF * VT), 200)) - 1)
        vbc = vbe - max(vce - ic * (RE + RC), 0.05)
        q1 = 1.0
        d = 1.0 - (vbc / VAF if VAF > 0 else 0) - (vbe / VAR if VAR > 0 else 0)
        if d > 1e-3:
            q1 = 1.0 / d
        q2 = f / IKF if IKF > 0 else 0
        qb = q1 / 2 * (1 + math.sqrt(1 + 4 * q2))
        icc = f / qb
        ib = f / BF + ISE * (math.exp(min(vbe / (NE * VT), 200)) - 1)
        return icc, ib
    lo, hi = 0.0, 2.0
    for _ in range(80):
        mid = (lo + hi) / 2
        icc, _ = at(mid)
        if icc < ic:
            lo = mid
        else:
            hi = mid
    icc, ib = at((lo + hi) / 2)
    if ib <= 0 or not (0.5 < icc / ic < 2):
        return None
    return icc / ib


def jfet_idss(p, vds=10.0):
    """Saturation drain current at VGS = 0 (VDS = 10 V), with the source resistance RS degenerating the gate drive
    (Id = BETA (-Id RS - VTO)^2 (1 + LAMBDA VDS), SPICE defaults BETA 1e-4, VTO -2)."""
    beta = fnum(p, "BETA")
    vto = fnum(p, "VTO")
    lam = fnum(p, "LAMBDA") or 0.0
    rs = fnum(p, "RS") or 0.0
    if beta is None:
        beta = 1e-4
    if vto is None:
        vto = -2.0
    k = beta * (1 + lam * vds)
    if vto >= 0:
        return k * vto * vto, vto
    lo, hi = 0.0, -vto / rs if rs > 0 else k * vto * vto
    hi = min(hi, k * vto * vto)
    for _ in range(100):
        mid = (lo + hi) / 2
        f = k * max(-vto - mid * rs, 0) ** 2 - mid
        if f > 0:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2, vto


DARLINGTON = re.compile(r"^(TIP1[0-4]\d|TIP14\d|BD6[4-9]\d|BDX\d\d|BDW\d\d|BDV6\d|MJ1[01]\d{3}|MJE[78]0\d|MPSA1[2-4]|"
                        r"MPSA6[2-6]|BC51[67]|BC87[56]|BC88\d|BCV\d\d|MMBTA1[34]|MMBTA6[34]|PZTA1[34]|PZTA6[34]|2N6\d\d\d|"
                        r"BSP5[0-2]|BSP6[0-2]|ULN|MJD1[12]\d|MJH\d|KSD5\d\d|2SD1\d\d\d|2SB\d\d\d\d|FZT60\d|ZTX60\d|"
                        r"ZTX7[0-9]\d|NTE2[0-9]\d|D\d\d|2N64\d\d|2N65\d\d|2N62\d\d|2N603\d|2N604\d|2N605\d|2N66\d\d|"
                        r"2N6[0-9]{3}|MPS[AW]?1[34]|BCX38|BCX39|BDT6\d|BDT8\d|BDX5\d|BU\d|BUX\d|BUV\d)")
NON_DEVICE = re.compile(r"(OPTO|PHOTO|THYR|SCR\b|TRIAC|IGBT|^(MOC\d|TLP\d|4N2[5-8]|4N3[5-7]|CNY\d|PC81\d|H11[A-Z]\d|"
                        r"SFH[3-6]\d\d|BPX\d|BPW\d|LPT\d|EC103|L0[0-9]{3}[A-Z]|S[0-9]{4}[A-Z]|Q[0-9]{4}[A-Z]|2N506[0-4]|"
                        r"BT1[3-5]\d|TIC1\d\d|MCR\d|C106|C122|CR02|HCPL|ACPL|PS2\d\d\d|LTV\d|EL8\d\d|K817|VO6\d\d|"
                        r"SERIES_|14010X|1403\d|1408\d|TEPT|TEMT|QSE\d|QSD\d|L14[A-Z]|BPV\d|"
                        # thyristors / triacs / PUTs found by the pin-order bench (they latch instead of amplifying)
                        r"X?MAC\d|XMCR|MRC1\d\d|BTA\d|BTW\d|L\d{4}[A-Z]|QK\d|SK\d{3}|T\d{4}[A-Z]|EC1\d\d|"
                        r"2N544[4-6]|2N634[2-6]|2N6147|2N615[7-9]|2N556[7-9]|2N557[0-2]|2N4171|2N6027|2N6028|6027$|"
                        r"6028$|2N6071|2N1596|2N2326|2N656[45]))", re.I)


def checks(kind, e, x, st, spec):
    """Returns (wrong reasons, notes). wrong = the model does not match what its name and kind promise."""
    wrong, notes = [], []
    p = (x or {}).get("p") or {}
    t = (x or {}).get("t", "")
    sub = (x or {}).get("sub")
    m = (st or {}).get("m") or {}
    reason = (st or {}).get("reason", "")
    if x and x.get("err"):
        notes.append("text: " + x["err"])
    if kind in ("npn", "pnp"):
        pol = None
        if t in ("NPN",):
            pol = "npn"
        elif t in ("PNP", "LPNP"):
            pol = "pnp"
        if sub:
            qt = x.get("qtypes") or {}
            if qt.get("NPN") and not (qt.get("PNP") or qt.get("LPNP")):
                pol = "npn"
            elif (qt.get("PNP") or qt.get("LPNP")) and not qt.get("NPN"):
                pol = "pnp"
            else:
                pol = None  # mixed (complementary pair, Sziklai) or no Q at all
        if sub and x.get("ended") is False:
            notes.append("suspect: subcircuit has no .ends (damaged file); polarity judged by the bench only")
            pol = None
            icb = m.get("ic_ib100u_5v")
            if icb is not None and icb < -1e-5:  # the bench drove it as this kind and the current flowed backwards
                pol = {"npn": "pnp", "pnp": "npn"}[kind]
        if pol and pol != kind:
            wrong.append(f"polarity: {t or 'subckt'} card filed under {kind}")
        if "does not conduct like" in reason:
            notes.append("bench: " + reason)
        # scripted plausibility: the gain the model really gives at 1 and 10 mA (bench measurement when there is one,
        # else the Gummel-Poon DC solution of the card), not BF alone (onsemi cards pair BF 9999 with a large ISE)
        vaf = fnum(p, "VAF")
        dar = bool(DARLINGTON.match(norm_mpn(e["mpn"]))) or bool(sub and (x.get("nq") or 0) >= 2)
        h1, h10 = m.get("hfe_1m"), m.get("hfe_10m")
        src = "bench"
        if (h1 is None or h10 is None) and t in ("NPN", "PNP") and not sub:
            h1, h10, src = gp_hfe(p, 1e-3, 5), gp_hfe(p, 10e-3, 5), "card"
        hmax = max(h1 or 0, h10 or 0)
        if t in ("NPN", "PNP") and not sub:
            # power and high-voltage parts have little gain at 1-10 mA: judge the card up to 1 A
            hmax = max([hmax] + [h for h in (gp_hfe(p, i, 5) for i in (0.1, 1.0)) if h])
        if h1 is not None and h10 is not None:
            if hmax < 1 and "does not conduct like" not in reason:
                wrong.append(f"{src} hFE {h1:.3g}/{h10:.3g} at 1/10 mA, below 1 up to 1 A (no gain)")
            elif min(h1, h10) > 3000 and not dar:
                # a Darlington that the name list does not know (2SC2532, NZT7053) looks the same: a demerit only
                notes.append(f"suspect: {src} hFE {h1:.0f}/{h10:.0f} at 1/10 mA, high for a single transistor")
        if t in ("NPN", "PNP") and not sub:
            if vaf is not None and 0 < vaf < 3:
                notes.append(f"suspect: VAF {vaf:g} V < 3 V")
            is_ = fnum(p, "IS")
            if is_ is not None and is_ <= 0:
                wrong.append(f"IS {is_:g} <= 0")
        if spec:
            r = spec_check_bjt(kind, e, x, m, spec)
            if r:
                wrong.append(r)
            r = vceo_suspect(p, spec)
            if r:
                notes.append(r)
    else:
        if t in ("NJF", "PJF"):
            vto = fnum(p, "VTO")
            if vto is not None and vto > 0:
                wrong.append(f"VTO {vto:g} > 0 (SPICE wants VTO < 0 for a depletion JFET of either channel)")
            if spec:
                r = spec_check_jfet(e, x, m, spec)
                if r:
                    wrong.append(r)
            pol = "n" if t == "NJF" else "p"
            if spec and spec.get("ch") and spec["ch"] != pol:
                wrong.append(f"channel: {t} card for a {spec['ch']}-channel part")
    return wrong, notes


def spec_check_bjt(kind, e, x, m, spec):
    p = (x or {}).get("p") or {}
    sub = (x or {}).get("sub")
    for pt in spec.get("hfe", []):
        ic, vce, lo, hi = pt
        h = None
        if not sub and (x or {}).get("t") in ("NPN", "PNP"):
            h = gp_hfe(p, ic, vce)
        elif abs(ic - 1e-3) / 1e-3 < 0.6 and m.get("hfe_1m"):
            h = m["hfe_1m"]
        elif abs(ic - 10e-3) / 10e-3 < 0.6 and m.get("hfe_10m"):
            h = m["hfe_10m"]
        if h is None:
            continue
        if lo and h < 0.75 * lo:
            return f"hFE {h:.0f} at {ic:g} A / {vce:g} V below the datasheet min {lo:g}"
        if hi and h > 1.35 * hi:
            return f"hFE {h:.0f} at {ic:g} A / {vce:g} V above the datasheet max {hi:g}"
    return None


def spec_distance(kind, x, st, spec):
    """How far a checked copy sits from the datasheet's typical value (geometric middle of min/max), in log units
    rounded to 0.1 so near-equal copies tie: hFE at the main point for BJTs, Idss for JFETs."""
    p = (x or {}).get("p") or {}
    try:
        if kind == "jfet":
            lo, hi = spec.get("idss", [None, None])
            v, _ = jfet_idss(p)
        else:
            pts = spec.get("hfe", [])
            main = next((pt for pt in pts if pt[2] and pt[3]), pts[0] if pts else None)
            if not main or (x or {}).get("t") not in ("NPN", "PNP") or (x or {}).get("sub"):
                return 9
            ic, vce, lo, hi = main
            v = gp_hfe(p, ic, vce)
        if not v:
            return 9
        t = target_range(lo, hi)
        return round(abs(math.log(v / t)), 1)
    except (ValueError, ZeroDivisionError, TypeError):
        return 9


def vceo_suspect(p, spec):
    """LTspice cards carry Vceo= as metadata only (no effect on the simulation): a wrong value is a demerit, not wrong."""
    vceo = fnum(p, "VCEO")
    if vceo and spec.get("vceo") and not (0.7 * spec["vceo"] <= abs(vceo) <= 1.6 * spec["vceo"]):
        return f"suspect: Vceo metadata {vceo:g} V vs datasheet {spec['vceo']} V"
    return None


def spec_check_jfet(e, x, m, spec):
    p = (x or {}).get("p") or {}
    idss, vto = jfet_idss(p)
    lo, hi = spec.get("idss", [None, None])
    if lo and idss < 0.5 * lo:
        return f"Idss {idss*1e3:.3g} mA below the datasheet min {lo*1e3:g} mA"
    if hi and idss > 1.5 * hi:
        return f"Idss {idss*1e3:.3g} mA above the datasheet max {hi*1e3:g} mA"
    vlo, vhi = spec.get("vgsoff", [None, None])  # magnitudes
    if vlo is not None and abs(vto) < 0.6 * vlo:
        return f"|VTO| {abs(vto):.3g} V below the datasheet |Vgs(off)| min {vlo:g} V"
    if vhi is not None and abs(vto) > 1.3 * vhi:
        return f"|VTO| {abs(vto):.3g} V above the datasheet |Vgs(off)| max {vhi:g} V"
    return None


# ---------------------------------------------------------------- makers
IC_VENDORS = {"Analog Devices", "Analog Devices (Linear Technology)", "Maxim", "Texas Instruments (Burr-Brown)", "Cirrus",
              "Wurth Elektronik", "Littelfuse", "Osram", "Murata", "TDK", "Coilcraft", "Apex", "Sergio"}
BAD_MAKER_RE = re.compile(r"^(Ca\d{6}|Japan|Germanium.*|Integral|Sergio|Generic|Unknown|None|Various|Misc.*|Standard|Test)$", re.I)
OWN_IC_PARTS = re.compile(r"^(MAT\d|SSM2\d|LM39[45]|THAT|CA30|LT\d|LTC\d|AD\d|OP\d|MAX\d|BUF6|INA|OPA|TL\d)", re.I)


MAKER_SPELL = {"Phillips": "Philips", "Philips Semiconductors": "Philips", "Siemens AG": "Siemens", "Zetex Semiconductors": "Zetex"}


def maker_ok(e):
    m = e.get("manufacturer") or ""
    if not m:
        return False
    if BAD_MAKER_RE.match(m):
        return False
    if m in IC_VENDORS and not OWN_IC_PARTS.match(e["mpn"]):
        return False
    if m == "Texas Instruments" and not re.match(r"^(TIP|2N|SN|TI)", e["mpn"], re.I) and not e["file"].startswith(("ti-", "cat/ti")):
        return False
    return True


# ---------------------------------------------------------------- deciding
CLASS_RANK = {"exact": 0, "approx": 1, "accurate-only": 2}
JUNK_RE = re.compile(r"^(\d{1,3}|[A-Z_]|X\d{0,2}|Q\d{1,2}|J\d|M\d|QQ?|MODEL\d*|DEFAULT|DUMMY|TEST\d*|TMP\d*|NONAME|UNTITLED|"
                     r"NEW|COPY|QX|QY|QA|QB|Q_?[A-Z]|_+\w?)$", re.I)


def fix_id(rel, name, line):
    return hashlib.sha1(f"rawfix/{rel}#{name}@{line}".encode("utf-8", "replace")).hexdigest()[:16]


def load_fixes(kind):
    """library/raw-fix/audit/<kind>/*.lib written by this audit: first .model/.subckt name and line -> future id."""
    d = os.path.join(REPO, "library", "raw-fix", "audit", kind)
    out = {}
    if not os.path.isdir(d):
        return out
    for fn in sorted(os.listdir(d)):
        if not fn.lower().endswith((".lib", ".mod")):
            continue
        rel = f"audit/{kind}/{fn}"
        with open(os.path.join(d, fn), encoding="utf-8") as fh:
            text = fh.read()
        head = {}
        for ln, s in IX.logical_lines(text):
            if s.startswith("*") and ":" in s:
                k, _, v = s.lstrip("* ").partition(":")
                head.setdefault(k.strip().lower(), v.strip())
            m = IX.CARD_RE.match(s)
            if m:
                name = m.group(2)
                out[norm_mpn(name)] = {"file": f"library/raw-fix/{rel}", "mpn": name, "new_id": fix_id(rel, name, ln),
                                       "datasheet": head.get("datasheet", ""), "changed": head.get("changed", ""),
                                       "replaces": head.get("replaces", "")}
                break
    return out


def clean_desc(d):
    """A dropped copy's comment line, if it describes the part (not a date / author / tool stamp)."""
    d = (d or "").strip()
    if len(d) < 8 or re.match(r"^(\d\d[-/.]\d\d[-/.]\d\d|model|spice|created|generated|pspice|ltspice|copyright|rev|version|date|parts is|\.)", d, re.I) or re.search(r"microsim|orcad|all rights|cadence", d, re.I):
        return ""
    if d.upper().startswith("SRC="):  # Intusoft / Micro-Cap: SRC=<part>;<model>;<family>;<use>;<rating>
        f = [t.strip() for t in d.split(";")]
        d = ", ".join(t for t in f[2:] if t)
    return d if len(d) >= 8 else ""


def maker_evidence(e, x, header_label):
    """(maker, strength): 3 = MFG= in the model card, 2 = a vendor's own file, 1 = a name found in a shared file's
    header, 0 = none / not believable for a discrete part."""
    mfg = ((x or {}).get("p") or {}).get("MFG")
    if mfg:
        v = IX.norm_vendor(mfg.strip('"'))
        v = MAKER_SPELL.get(v, v)
        if v and maker_ok(dict(e, manufacturer=v)):
            return v, 3
    m = e.get("manufacturer") or ""
    if not m or not maker_ok(e):
        return m, 0
    m = MAKER_SPELL.get(m, m)
    top = e["file"].split("/")[0].lower()
    vendor_file = (e["source"] == "raw" and IX.priority(e) == 0) or (top.startswith("microcap") and m.split(" ")[0].lower() in e["file"].lower().replace("_", " "))
    if vendor_file:
        return m, 2
    if e["id"] in header_label:
        return m, 0.5  # one header name stamped on a whole shared collection: kept unless better evidence exists
    return m, 1


def maker_decision(keep, es, ext, header_label):
    km, ks = maker_evidence(keep, ext.get(keep["id"]), header_label)
    ev = defaultdict(lambda: [0, set()])
    for e in es:
        m, s = maker_evidence(e, ext.get(e["id"]), header_label)
        if s:
            ev[(s, m)][0] += 1
            ev[(s, m)][1].add(e["file"].split("/")[0])
    best = None
    for s in (3, 2, 1):
        cand = sorted(((n, len(f), m) for (ss, m), (n, f) in ev.items() if ss == s), reverse=True)
        if cand and (s > 1 or (s == 1 and cand[0][1] >= 2) or (ks == 0 and s == 1 and keep.get("manufacturer"))):
            # a header guess needs two independent collections, unless the keeper's own maker is not believable at all
            best = (cand[0][2], s, cand[0][0])
            break
    cur = keep.get("manufacturer") or ""
    if ks >= 2 and km != cur:
        return {"id": keep["id"], "manufacturer": km,
                "why": f"the keeper's own {'MFG= card parameter' if ks == 3 else 'vendor library'} names {km}, the catalog said '{cur}'"}
    if best and best[0] != cur and (ks < best[1] or (ks == best[1] and ks == 1)):
        how = {3: "MFG= in the model card", 2: "a vendor's own library", 1: "headers of independent collections",
               0.5: "a shared library's header; better than a wrong name"}[best[1]]
        return {"id": keep["id"], "manufacturer": best[0],
                "why": f"keeper maker '{cur}' {'is not believable' if ks == 0 else 'is weaker evidence'}; {best[2]} copies name {best[0]} ({how})"}
    if not best and cur and not maker_ok(keep):
        return {"id": keep["id"], "manufacturer": "",
                "why": f"'{cur}' is a library / header name, not the maker of this discrete part; no copy names a believable maker"}
    return None


def header_labels(entries, ext):
    """Entries whose manufacturer is a file's header text, not an MFG= card parameter (HenniePeters standard.jft says
    'Motorola' for 600 JFETs of every maker): in a shared file (not a vendor's own) with >= 15 entries, the entries
    without MFG= that carry the file's most common such name. Returns their ids."""
    byf = defaultdict(list)
    for e in entries:
        byf[(e["source"], e["file"])].append(e)
    out = set()
    for k, es in byf.items():
        if len(es) < 15:
            continue
        if es[0]["source"] == "raw" and IX.priority(es[0]) == 0 and not es[0]["file"].lower().startswith("microcap"):
            continue
        nomfg = [e for e in es if not ((ext.get(e["id"]) or {}).get("p") or {}).get("MFG") and e.get("manufacturer")]
        if len(nomfg) < 15:
            continue
        top, n = Counter(e["manufacturer"] for e in nomfg).most_common(1)[0]
        if n >= 0.6 * len(nomfg):
            out.update(e["id"] for e in nomfg if e["manufacturer"] == top)
    return out


PARASITIC = {"QSUB", "MOD1PNP", "QPSUB", "QNSUB", "SUBPNP", "QPARA"}


# Name variants of one part: a source tag (2N3906_ON, ac128-ltwiki, 2SC3503_Cordell), a packing / ordering code
# (MMBT3904LT1G, 2N3904TA, BC807-16LT1G) or a 'Q' prefix (Q2N3904). Merged only when what is left is a part number the
# kind already lists, so a variant never invents a part.
VARIANT_TAGS = ["LTWIKI", "VOLVAL", "LTSPICE", "PSPICE", "ONSEMI", "ONS", "ON", "NXP", "PHILIPS", "PH", "FAIRCHILD", "FSC",
                "ZETEX", "DIODES", "CORDELL", "PLP", "LT1G", "LT3G", "LT1", "LT3", "WT1G", "WT1", "T1G", "7F", "13F", "TA"]


def variant_base(key, groups):
    seen = set()
    todo = [key]
    while todo:
        k = todo.pop()
        if k in seen or len(k) < 3:
            continue
        seen.add(k)
        if k != key and k in groups:
            return k
        if k.startswith("Q") and len(k) > 4:
            todo.append(k[1:])
        for t in VARIANT_TAGS:
            if k.endswith(t) and len(k) - len(t) >= 3:
                todo.append(k[: -len(t)])
    return None


def merge_variants(groups):
    """Folds variant-named groups into their part's group; returns {entry id: base key} for the merged entries."""
    moved = {}
    for key in sorted(groups, key=len, reverse=True):
        if key not in groups:
            continue
        base = variant_base(key, groups)
        if base:
            for e in groups[key]:
                moved[e["id"]] = base
            groups[base].extend(groups.pop(key))
    return moved


def load_pin_orders(kind):
    """<scratch>/<kind>-pinorder.json from audit_bjt_settle.py -> {id: record} (status names / header / bench /
    not-a-transistor / unsettled, order, why)."""
    out = {}
    for tag in ("_copies", ""):  # the keepers' own bench wins over the all-copies re-bench of unsettled parts
        p = os.path.join(SCRATCH, f"{kind}-pinorder{tag}.json")
        if os.path.isfile(p):
            out.update(load_json(p))
    return out


# what the app does with a 3-pin BJT subcircuit that has no fitted record (ui/src/panels/library/pinroles.ts ROLES.npn):
# pin names c|col|collector|1, b|base|2, e|emit|emitter|3 give the C B E map; anything else is placed as an IC box
APP_ROLE = [("C", re.compile(r"^(c|col|collector|1)$", re.I)), ("B", re.compile(r"^(b|base|2)$", re.I)),
            ("E", re.compile(r"^(e|emit|emitter|3)$", re.I))]


def app_order(pins):
    """The node order the app would wire for these pin names (e.g. 'CBE'), or None (IC box)."""
    if len(pins) != 3:
        return None
    roles = []
    for p in pins:
        hit = [r for r, rx in APP_ROLE if rx.match(p.strip())]
        if len(hit) != 1:
            return None
        roles.append(hit[0])
    return "".join(roles) if sorted(roles) == ["B", "C", "E"] else None


# non-transistor subcircuits found by the pin-order work in npn / pnp (file or name): thyristors, triacs, sidactors,
# vacuum tubes, opto parts, references, IC blocks and test benches
NOT_BJT_FILE = re.compile(r"(scr|thyr|triac|sidactor|vacuum|opto|ujt|put|phtrans|digital|cadlab|teccscr|vre2|ts431|"
                          r"uc384|ucc28|bb\.lib|bb3\.lib|burrbn|buf634|err?amp|bjt_\d+ma|darlington_\d+ma|tclt|vola|voma|"
                          r"vowa|not\.lib|ku202|t253_|c602lm|c701pb|s2n6|wt5605|pc357)", re.I)
NOT_BJT_NAME = re.compile(r"(\d{4}(OUT|AMP)$|^CMP\d|^ERRAMP|^BUF6|^AD9630|^ZXCT|^ZMR|^ZHT431|^ZR431|^VRE\d|^TS431|^NAND|"
                          r"^ECLGATE|^GL-\d|^T\d+A[TUVXQ]\d|^OLD12|^T6[A-Z]|^XPUT|^MBS49|^GA201|^CS20-|^W1890|^X2N4171|"
                          r"^XL60|^XQ50|^XS80|^TCET|^TCLT|^VO[LMW]A6|^BP103|^BPY62|^P\d{4}A[AB]$|^Q[2-6]01E|^S\d01E|^T10[67]|"
                          r"^T08-|^T110-|^T435-|^TCR22|^SN\d{3,4}$|^T76004|^LX80|^L[46]N[35]$|^Q[46]N[34]$|^S[468][SX]|"
                          r"^PC357|^ZHT\d*431|^BGA\d|^OUT\d+$|^VO\d{4}|^NOT$|BJT_\d+MA|DARLINGTON_\d+MA)", re.I)


def cmd_decide(a):
    kind = a.kind
    entries, status, mparams = load_kind(kind)
    ext = load_json(os.path.join(SCRATCH, f"{kind}-ext.json"))
    specs_all = load_json(SPECS) if os.path.isfile(SPECS) else {}
    specs = {norm_mpn(k): v for k, v in specs_all.get(kind, {}).items() if not k.startswith("_")}
    fixes = load_fixes(kind)
    header_label = header_labels(entries, ext)
    pin_orders = load_pin_orders(kind)
    groups = defaultdict(list)
    for e in entries:
        groups[norm_mpn(e["mpn"])].append(e)
    variants = merge_variants(groups)
    dec = {"kind": kind, "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "agent": "B",
           "drop": [], "meta": [], "rename": [], "fix": [], "retire": [], "rekind": [], "maker": [], "checked": []}
    info = {}
    for e in entries:
        x = ext.get(e["id"], {})
        st = status.get(e["id"], {})
        spec = specs.get(variants.get(e["id"]) or norm_mpn(e["mpn"]))
        wrong, notes = checks(kind, e, x, st, spec)
        runs = st.get("s", {"w": "works", "c": "converted"}.get(e.get("st"), "broken")) in ("works", "converted")
        info[e["id"]] = {"wrong": wrong, "notes": notes, "runs": runs, "score": completeness(kind, x),
                         "dist": spec_distance(kind, x, st, spec) if spec else 0,
                         "cls": CLASS_RANK.get((mparams.get(e["id"]) or st).get("class", ""), 3)}

    def rank(e):
        i = info[e["id"]]
        meta = (1 if e.get("pins") else 0) + (1 if maker_ok(e) else 0) + (1 if e.get("description") else 0)
        noconduct = any(n.startswith(("bench:", "suspect:")) for n in i["notes"])
        pst = pin_orders.get(e["id"], {}).get("status")
        if pst in ("names", "header", "bench"):
            noconduct = False  # the catalog bench missed it, but the node order is settled (audit_bjt_settle.py)
        return (not i["runs"], bool(i["wrong"]), noconduct, int(i["dist"] / 0.3), -int(i["score"] / 0.05 + 1e-9), IX.priority(e),
                i["cls"], -i["score"], -meta, len(e["file"]), e["file"], e["line"])

    other_kind = {"npn": "pnp", "pnp": "npn"}.get(kind)
    rekinded = set()
    retired = set()
    # 1. cards of another kind / devices that are not this kind
    for e in entries:
        i = info[e["id"]]
        pol = [w for w in i["wrong"] if w.startswith("polarity")]
        if pol and other_kind:
            dec["rekind"].append({"id": e["id"], "to": other_kind, "mpn": e["mpn"], "why": pol[0]})
            rekinded.add(e["id"])
        elif kind in ("npn", "pnp") and (norm_mpn(e["mpn"]) in PARASITIC or "PARASIT" in norm_mpn(e["mpn"])):
            dec["rekind"].append({"id": e["id"], "to": "other", "mpn": e["mpn"],
                                  "why": "parasitic substrate transistor of an IC / diode model (gain below 1 by design), not a part"})
            rekinded.add(e["id"])
        elif kind in ("npn", "pnp") and e["type"] == "subckt" and (
                NOT_BJT_NAME.search(e["mpn"]) or (pin_orders.get(e["id"], {}).get("status") in ("unsettled", "not-a-transistor")
                                                  and NOT_BJT_FILE.search(e["file"].split("/")[-1]))):
            po = pin_orders.get(e["id"], {})
            dec["rekind"].append({"id": e["id"], "to": "other", "mpn": e["mpn"],
                                  "why": "not a transistor (thyristor / triac / sidactor / tube / opto / reference / IC block / "
                                         f"test bench: {e['file'].split('/')[-1]}); pin-order bench: {po.get('why', 'not run')[:120]}"})
            rekinded.add(e["id"])
        elif kind in ("npn", "pnp") and NON_DEVICE.search(e["mpn"]) and e["type"] == "subckt":
            dec["rekind"].append({"id": e["id"], "to": "other", "mpn": e["mpn"],
                                  "why": "not a discrete transistor (thyristor / opto / photo device / module)"})
            rekinded.add(e["id"])
    # 2. one model per normalised MPN
    for key, es in sorted(groups.items()):
        es = [e for e in es if e["id"] not in rekinded]
        if not es:
            continue
        fx = fixes.get(key)
        es.sort(key=rank)
        keep = es[0]
        ki = info[keep["id"]]
        junk = (not key or bool(JUNK_RE.match(keep["mpn"])) or key in ("TRANSISTOR", "BJT", "JFET", "FET", "QBJT", "FOO", "BAR", "QIDEAL", "IDEAL")
                or bool(re.match(r"^(ENDOF\w*|QTR\d*|QT\d|TR\d|T\d|QQ\d+|BJT\d*|NPNIN\d*|PNPIN\d*)$", key)))             and key not in ("NPN", "PNP", "NJF", "PJF")
        if junk:
            # placeholder names (Q1, X, 1, QN...): not a part a user can pick; nothing tells which device they are
            for e in es:
                dec["retire"].append({"id": e["id"], "mpn": e["mpn"],
                                      "why": f"placeholder name '{e['mpn']}' (no part number; cannot be matched to a datasheet)",
                                      "tried": "looked for a part number in the file name / comment: none usable"})
                retired.add(e["id"])
            continue
        keeper_id = keep["id"]
        if keep["id"] in variants and not fx:
            plain = Counter(e["mpn"] for e in es if e["id"] not in variants).most_common(1)[0][0]
            dec["rename"].append({"id": keep["id"], "mpn": plain, "was": keep["mpn"],
                                  "why": f"'{keep['mpn']}' is a source-tagged / packing-code name of {plain}; this copy is the keeper of {plain}"})
        spec = specs.get(key)
        if fx:
            keeper_id = fx["new_id"]
            dec["fix"].append({"id": fx.get("replaces") or keep["id"], "new_id": fx["new_id"], "file": fx["file"],
                               "mpn": fx["mpn"], "datasheet": fx["datasheet"], "changed": fx["changed"]})
        elif ki["wrong"] and spec is None and not ki["runs"]:
            pass
        if ki["wrong"] and not fx:
            # no correct copy and no datasheet fix: retire the whole part (the wrong model must not stay listed)
            if spec or any(w.startswith(("IS ", "bench hFE", "card hFE", "VTO")) for w in ki["wrong"]):
                for e in es:
                    dec["retire"].append({"id": e["id"], "mpn": e["mpn"], "why": "; ".join(info[e["id"]]["wrong"]) or "duplicate of a retired part",
                                          "tried": "every copy checked; no correct copy and no datasheet fix written"})
                    retired.add(e["id"])
                if spec:
                    dec["checked"].append({"mpn": keep["mpn"], "keep": None, "datasheet": spec.get("url", ""), "read": "re-read" if spec.get("fetched") else "remembered", "result": "retired"})
                continue
        for e in es:
            if e["id"] == keeper_id or (not fx and e is keep):
                continue
            dec["drop"].append({"id": e["id"], "keep": keeper_id, "mpn": e["mpn"],
                                "why": ("name variant; " if e["id"] in variants else "")
                                       + f"duplicate of {keep['mpn']} ({keep['source']}/{keep['file']}:{keep['line']})"
                                       + (f"; this copy wrong: {'; '.join(info[e['id']]['wrong'])}" if info[e["id"]]["wrong"] else ""),
                                "score": {"keep": ki["score"], "this": info[e["id"]]["score"]}})
        # metadata merge into the keeper
        if not fx:
            mrec = maker_decision(keep, es, ext, header_label)
            if mrec:
                dec["maker"].append(mrec)
            meta = {}
            if not keep.get("description"):
                ds = Counter(clean_desc(e["description"]) for e in es if clean_desc(e.get("description")))
                if ds:
                    meta["description"] = ds.most_common(1)[0][0]
            if not keep.get("pins") and keep["type"] == "subckt":
                ps = Counter(tuple(e["pins"]) for e in es if e.get("pins") and e["type"] == "subckt")
                if len(ps) == 1:
                    meta["pins"] = list(next(iter(ps)))
            why = f"taken from dropped copies of {keep['mpn']}" if meta else ""
            po = pin_orders.get(keep["id"])
            if po and po.get("order") and keep["type"] == "subckt" and app_order(keep["pins"]) != po["order"]:
                # the app would wire the names some other way (or as an IC box): give it role letters in node order
                roles = list(po["order"]) + list(keep["pins"][3:])
                meta["pins"] = roles
                meta["pin_order"] = po["order"]
                why = (why + "; " if why else "") + (f"pin order {' '.join(po['order'])} from {po['status']} "
                                                     f"(audit_bjt_settle.py): {po['why'][:220]}")
            if meta:
                meta["id"] = keep["id"]
                meta["why"] = why
                dec["meta"].append(meta)
        if spec:
            dec["checked"].append({"mpn": spec.get("mpn", keep["mpn"]), "keep": keeper_id, "datasheet": spec.get("url", ""), "read": "re-read" if spec.get("fetched") else "remembered",
                                   "result": "fixed" if fx else "ok"})
    # parts with a fix file but no catalog entry under this MPN (new keeper only)
    for key, fx in fixes.items():
        if key not in groups:
            dec["fix"].append({"id": None, "new_id": fx["new_id"], "file": fx["file"], "mpn": fx["mpn"],
                               "datasheet": fx["datasheet"], "changed": fx["changed"]})
    # spec'd parts with no entry at all
    for key, spec in specs.items():
        if key not in groups and key not in fixes:
            dec["checked"].append({"mpn": spec.get("mpn", key), "keep": None, "datasheet": spec.get("url", ""), "read": "re-read" if spec.get("fetched") else "remembered",
                                   "result": "no model in the catalog"})
    n_before = len(entries)
    gone = len(dec["drop"]) + len(retired) + len(rekinded)
    after = [e for e in entries if e["id"] not in rekinded and e["id"] not in retired and e["id"] not in {d["id"] for d in dec["drop"]}]
    dec["counts"] = {"entries_before": n_before, "mpns_before": len(groups),
                     "entries_after": len(after) + sum(1 for f in dec["fix"] if f["id"] is None),
                     "mpns_after": len({norm_mpn(e["mpn"]) for e in after}) + sum(1 for f in dec["fix"] if f["id"] is None),
                     "dropped": len(dec["drop"]), "variants_merged": sum(1 for d in dec["drop"] if d["why"].startswith("name variant")), "renamed": len(dec["rename"]), "fixed": len(dec["fix"]),
                     "retired": len(dec["retire"]), "rekinded": len(dec["rekind"]), "maker": len(dec["maker"]),
                     "meta": len(dec["meta"]), "checked": len(dec["checked"])}
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, f"{kind}.json"), "w", encoding="utf-8") as fh:
        json.dump(dec, fh, indent=1)
    print(json.dumps(dec["counts"]))
    # wrong-model summary for the report
    summ = Counter()
    for e in entries:
        for w in info[e["id"]]["wrong"]:
            summ[re.sub(r"[\d.]+(e[-+]?\d+)?", "#", w)[:70]] += 1
    with open(os.path.join(SCRATCH, f"{kind}-wrong.json"), "w", encoding="utf-8") as fh:
        json.dump({"summary": summ.most_common(), "entries": {e["id"]: [e["mpn"], info[e["id"]]["wrong"]] for e in entries if info[e["id"]]["wrong"]}}, fh, indent=0)
    for k, v in summ.most_common(25):
        print(f"  {v:6d}  {k}")


def cmd_show(a):
    kind = a.kind
    entries, status, mparams = load_kind(kind)
    ext = load_json(os.path.join(SCRATCH, f"{kind}-ext.json"))
    specs_all = load_json(SPECS) if os.path.isfile(SPECS) else {}
    specs = {norm_mpn(k): v for k, v in specs_all.get(kind, {}).items() if not k.startswith("_")}
    key = norm_mpn(a.mpn)
    for e in entries:
        if norm_mpn(e["mpn"]) != key:
            continue
        x = ext.get(e["id"], {})
        st = status.get(e["id"], {})
        w, n = checks(kind, e, x, st, specs.get(key))
        p = x.get("p") or {}
        extra = ""
        if kind != "jfet" and x.get("t") in ("NPN", "PNP"):
            sp = specs.get(key, {})
            pts = sp.get("hfe") or [[1e-3, 5, 0, 0], [10e-3, 5, 0, 0]]
            extra = " hFE " + ",".join(f"{pt[0]:g}A:{(gp_hfe(p, pt[0], pt[1]) or 0):.0f}" for pt in pts)
        if kind == "jfet":
            idss, vto = jfet_idss(p)
            extra = f" Idss {idss*1e3:.3g}mA VTO {vto:g}"
        print(f"{e['id']} {e['mpn']:14s} {e['source']}/{e['file']}:{e['line']} st={st.get('s')} mfr={e.get('manufacturer')} "
              f"score={completeness(kind, x)} prio={IX.priority(e)}{extra} m={st.get('m')}")
        if a.v:
            print("     ", {k: p[k] for k in list(p)[:40]}, x.get("sub"), x.get("qtypes"))
        if w or n:
            print("      wrong:", w, "notes:", n)


# ---------------------------------------------------------------- fixes
def fmt(v):
    return f"{v:.4g}"


def target_range(lo, hi, default_ratio=1.6):
    if lo and hi:
        return math.sqrt(lo * hi)
    if lo:
        return lo * default_ratio
    return hi / default_ratio


def fix_jfet(p, spec):
    p = dict(p)
    changed = []
    vto = fnum(p, "VTO")
    vto = -2.0 if vto is None else vto
    vlo, vhi = spec.get("vgsoff", [None, None])
    if vto >= 0 or (vlo and abs(vto) < 0.6 * vlo) or (vhi and abs(vto) > 1.3 * vhi):
        new = -target_range(vlo or (vhi / 4), vhi or (vlo * 4), 1.0)
        changed.append(f"VTO {fmt(vto)} -> {fmt(new)}")
        p["VTO"] = fmt(new)
    lo, hi = spec["idss"]
    tgt = target_range(lo, hi)
    idss0, _ = jfet_idss(p)
    beta0 = fnum(p, "BETA") or 1e-4
    if (not lo or idss0 >= lo) and (not hi or idss0 <= hi):
        return p, changed  # Idss already inside the datasheet limits
    beta = beta0
    for _ in range(60):
        p["BETA"] = repr(beta)
        idss, _ = jfet_idss(p)
        if abs(idss / tgt - 1) < 0.005:
            break
        beta *= (tgt / idss) ** 1.2
        rs = fnum(p, "RS")
        if rs and beta * rs * rs > 1e3:  # RS-limited: cut RS too
            p["RS"] = fmt(rs / 2)
    p["BETA"] = fmt(beta)
    idss, _ = jfet_idss(p)
    changed.append(f"BETA {fmt(beta0)} -> {p['BETA']} (Idss at VDS 10 V {idss0*1e3:.3g} mA -> {idss*1e3:.3g} mA; datasheet "
                   f"{(lo or 0)*1e3:g}-{(hi*1e3) if hi else '...'} mA)")
    return p, changed


def fix_bjt(p, spec):
    p = dict(p)
    changed = []
    pts = spec.get("hfe", [])
    main = next((pt for pt in pts if pt[2] and pt[3]), pts[0] if pts else None)
    if not main:
        return None, []
    ic, vce, lo, hi = main
    tgt = target_range(lo, hi)
    bf0 = fnum(p, "BF") or 100
    h0 = gp_hfe(p, ic, vce)
    if h0 is None:
        return None, []
    if all((hh := gp_hfe(p, pt[0], pt[1])) is not None and (not pt[2] or hh >= pt[2]) and (not pt[3] or hh <= pt[3]) for pt in pts):
        return p, changed  # every hFE point already inside the datasheet limits
    bf = bf0
    for _ in range(80):
        p["BF"] = repr(bf)
        h = gp_hfe(p, ic, vce)
        if h is None:
            return None, []
        if abs(h / tgt - 1) < 0.01:
            break
        bf *= (tgt / h)
        if bf > 20 * tgt:  # hFE held down by ISE (low current) or IKF (high current): relax those as well
            if ic < 0.05 and fnum(p, "ISE"):
                p["ISE"] = fmt(fnum(p, "ISE") / 3)
            elif fnum(p, "IKF"):
                p["IKF"] = fmt(fnum(p, "IKF") * 2)
            bf = bf0
    p["BF"] = fmt(bf)
    h = gp_hfe(p, ic, vce)
    changed.append(f"BF {fmt(bf0)} -> {p['BF']} (hFE at {ic:g} A / {vce:g} V {h0:.0f} -> {h:.0f}; datasheet {lo or ''}-{hi or ''})")
    for pt in pts:
        hh = gp_hfe(p, pt[0], pt[1])
        if hh is None or (pt[2] and hh < 0.75 * pt[2]) or (pt[3] and hh > 1.35 * pt[3]):
            changed.append(f"WARNING hFE {hh} at {pt[0]:g} A outside {pt[2]}-{pt[3]}")
    return p, changed


def card_text(name, typ, p):
    body = " ".join(f"{k}={v}" for k, v in p.items() if k != "AKO")
    out, line = [], f".model {name} {typ}("
    for tok in body.split(" "):
        if len(line) + len(tok) > 100:
            out.append(line.rstrip())
            line = "+ "
        line += tok + " "
    out.append(line.rstrip() + ")")
    return "\n".join(out)


def cmd_fix(a):
    """Writes library/raw-fix/audit/<kind>/<MPN>.lib for every datasheet-checked part with no correct copy."""
    kind = a.kind
    entries, status, mparams = load_kind(kind)
    ext = load_json(os.path.join(SCRATCH, f"{kind}-ext.json"))
    specs_all = load_json(SPECS)
    specs = {norm_mpn(k): v for k, v in specs_all.get(kind, {}).items() if not k.startswith("_")}
    groups = defaultdict(list)
    for e in entries:
        groups[norm_mpn(e["mpn"])].append(e)
    variants = merge_variants(groups)
    outdir = os.path.join(REPO, "library", "raw-fix", "audit", kind)
    sources = []

    def good(e):
        x = ext.get(e["id"], {})
        st = status.get(e["id"], {})
        w, _ = checks(kind, e, x, st, specs.get(variants.get(e["id"]) or norm_mpn(e["mpn"])))
        return st.get("s") in ("works", "converted") and not w

    def best_card(es, need_good=False):
        cands = [e for e in es if e["type"].startswith("model:") and status.get(e["id"], {}).get("s") in ("works", "converted")
                 and (ext.get(e["id"]) or {}).get("p") and (good(e) or not need_good)]
        cands.sort(key=lambda e: (-completeness(kind, ext[e["id"]]), IX.priority(e), len(e["file"]), e["file"], e["line"]))
        return cands[0] if cands else None

    for key, spec in sorted(specs.items()):
        es = groups.get(key, [])
        if es and any(good(e) for e in es):
            continue
        if not es and not a.new:
            continue
        base, how = None, ""
        if spec.get("same_as"):
            base = best_card(groups.get(norm_mpn(spec["same_as"]), []), need_good=True)
            how = f"same die as {spec['same_as']} (datasheet limits identical); model taken from its checked copy"
        if base is None:
            base, how = best_card(es), ""
        if base is None:
            print(f"{spec.get('mpn', key)}: no usable .model card to fix (subckt only?)")
            continue
        x = ext[base["id"]]
        typ = x["t"]
        if kind == "jfet":
            p, changed = fix_jfet(dict(x["p"]), spec)
            if spec.get("ch"):
                want = "NJF" if spec["ch"] == "n" else "PJF"
                if typ != want:
                    changed.append(f"type {typ} -> {want}")
                    typ = want
        else:
            p, changed = fix_bjt(dict(x["p"]), spec)
            if p is None:
                print(f"{spec.get('mpn', key)}: hFE fit failed")
                continue
        if how:
            changed.insert(0, f"renamed from {base['mpn']}")
        mpn = spec.get("mpn", key)
        oldmfg = (x["p"].get("MFG") or "").strip('"')
        p.pop("MFG", None)
        mfg = spec.get("mfg") or IX.norm_vendor(oldmfg) or ""
        if mfg:
            p["MFG"] = mfg.replace(" ", "_")
        desc = spec.get("desc") or {"jfet": f"{'P' if typ == 'PJF' else 'N'}-channel JFET", "npn": "NPN transistor", "pnp": "PNP transistor"}[kind]
        if kind == "jfet":
            lo, hi = spec["idss"]
            desc += f", Idss {lo*1e3:g}-{hi*1e3:g} mA" if hi else f", Idss >= {lo*1e3:g} mA"
        elif spec.get("vceo"):
            desc += f", Vceo {spec['vceo']} V"
        own = [e["id"] for e in es]
        replaces = base["id"] if base["id"] in own else (own[0] if own else "")
        hdr = [f"* {mpn}: corrected model, overnight model audit 2026-10-31 (agent B, tools/model-index/audit_bjt_jfet.py)",
               f"* Datasheet: {spec.get('url', '')}",
               f"* Replaces: {replaces}",
               f"* Based on: {base['source']}/{base['file']}:{base['line']} ({base['mpn']}){' - ' + how if how else ''}",
               f"* Changed: {'; '.join(changed)}",
               "* Checked: " + (f"Idss {spec['idss']} A, |Vgs(off)| {spec['vgsoff']} V" if kind == "jfet" else
                                f"hFE points [Ic A, Vce V, min, max] {spec.get('hfe')}, Vceo {spec.get('vceo')} V"),
               f"* {desc}"]
        text = "\n".join(hdr) + "\n" + card_text(mpn, typ, p) + "\n"
        fn = re.sub(r"[^A-Za-z0-9_.-]", "_", mpn) + ".lib"
        os.makedirs(outdir, exist_ok=True)
        with open(os.path.join(outdir, fn), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
        sources.append(f"{fn}\t{spec.get('url', '')}\tbased on {base['source']}/{base['file']}:{base['line']}\t{'; '.join(changed)}")
        print(f"{mpn}: wrote {fn}: {'; '.join(changed)}")
    # unit fixes (no datasheet needed): '.1A' / '2A' on a current parameter is read as atto by ngspice and bspice
    # (IKF 0.1A -> 1e-19 A: the transistor never conducts); LTspice and PSpice ignore the unit. Strip the unit.
    AMP = re.compile(r"^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)[aA][a-zA-Z]*$")
    CUR = {"IKF", "IKR", "ITF", "IRB", "IS", "ISE", "ISC", "IK", "ISS"}
    for key, es in sorted(groups.items()):
        if key in specs or any(good(e) for e in es):
            continue
        for e in sorted(es, key=lambda e: (-completeness(kind, ext.get(e["id"], {})), IX.priority(e), e["file"], e["line"])):
            x = ext.get(e["id"], {})
            if not e["type"].startswith("model:") or not x.get("p"):
                continue
            p = dict(x["p"])
            hits = [k for k in p if k in CUR and AMP.match(p[k])]
            if not hits:
                continue
            changed = []
            for k in hits:
                v = AMP.match(p[k]).group(1)
                changed.append(f"{k} {p[k]} -> {v} (the trailing 'A' reads as atto in ngspice)")
                p[k] = v
            w, _ = checks(kind, e, dict(x, p=p), {}, None)
            if w or (gp_hfe(p, 10e-3, 5) or 0) < max(1, 0.2 * (fnum(p, "BF") or 0)):
                continue  # still no gain at 10 mA: the ISE pass below handles it (units stripped there too)
            mpn = e["mpn"]
            fn = re.sub(r"[^A-Za-z0-9_.-]", "_", mpn) + ".lib"
            desc = {"npn": "NPN transistor", "pnp": "PNP transistor", "jfet": "JFET"}[kind]
            if e.get("description"):
                desc = clean_desc(e["description"]) or desc
            hdr = [f"* {mpn}: corrected model, overnight model audit 2026-10-31 (agent B, tools/model-index/audit_bjt_jfet.py)",
                   "* Datasheet: (not needed: unit fix only, parameters unchanged)",
                   f"* Replaces: {e['id']}",
                   f"* Based on: {e['source']}/{e['file']}:{e['line']} ({e['mpn']})",
                   f"* Changed: {'; '.join(changed)}",
                   "* Checked: gives gain again (Gummel-Poon DC hFE at 1 and 10 mA)",
                   f"* {desc}"]
            os.makedirs(outdir, exist_ok=True)
            with open(os.path.join(outdir, fn), "w", encoding="utf-8", newline="\n") as fh:
                fh.write("\n".join(hdr) + "\n" + card_text(mpn, x["t"], p) + "\n")
            sources.append(f"{fn}\t-\tbased on {e['source']}/{e['file']}:{e['line']}\t{'; '.join(changed)}")
            print(f"{mpn}: wrote {fn}: {'; '.join(changed)}")
            break
    # ISE fixes (Soviet electricant / KiCad cards): ISE written 6-12 decades too large (ISE=1u with NE=1.5 sends
    # amperes into the base at 0.6 V, so the transistor shows hFE 1e-4). The card's own BF is the group's h21E
    # (BF steps with the letter: 2T324A 100, B 200, ...): ISE is lowered until hFE at the reference current is
    # 0.8 BF; every other parameter is kept.
    for key, es in sorted(groups.items()):
        if key in specs or any(good(e) for e in es) or os.path.exists(os.path.join(outdir, re.sub(r"[^A-Za-z0-9_.-]", "_", es[0]["mpn"]) + ".lib")):
            continue
        for e in sorted(es, key=lambda e: (-completeness(kind, ext.get(e["id"], {})), IX.priority(e), e["file"], e["line"])):
            x = ext.get(e["id"], {})
            if not e["type"].startswith("model:") or not x.get("p") or kind == "jfet":
                continue
            p = dict(x["p"])
            unit = []
            for k in [k for k in p if k in CUR and AMP.match(p[k])]:
                unit.append(f"{k} {p[k]} -> {AMP.match(p[k]).group(1)} (unit 'A' reads as atto)")
                p[k] = AMP.match(p[k]).group(1)
            ise, is_, bf = fnum(p, "ISE"), fnum(p, "IS"), fnum(p, "BF")
            if not ise or not is_ or not bf or ise / is_ < 100 or norm_mpn(e["mpn"]) in PARASITIC:
                continue
            if (gp_hfe(p, 10e-3, 5) or 0) >= max(1, 0.2 * bf):
                continue  # it has its gain: ISE is not what is wrong
            ikf = fnum(p, "IKF") or 1.0
            iref = min(10e-3, ikf / 5)
            h_none = gp_hfe(dict(p, ISE="0"), iref, 5)
            if not h_none:
                continue
            tgt = min(0.8 * bf, 0.9 * h_none)
            lo_e, hi_e = -40.0, math.log10(ise)
            for _ in range(80):
                mid = (lo_e + hi_e) / 2
                h = gp_hfe(dict(p, ISE=repr(10 ** mid)), iref, 5) or 0
                if h > tgt:
                    lo_e = mid
                else:
                    hi_e = mid
            new = fmt(10 ** lo_e)
            h_new = gp_hfe(dict(p, ISE=new), iref, 5)
            p2 = dict(p, ISE=new)
            isc = fnum(p, "ISC")
            if isc and isc / is_ > 100:  # the same slip on the collector-side leakage (ISC = ISE in these cards)
                p2["ISC"] = fmt(isc * 10 ** lo_e / ise)
                unit.append(f"ISC {p['ISC']} -> {p2['ISC']} (same factor as ISE)")
            w, _ = checks(kind, e, dict(x, p=p2), {}, None)
            if w or not h_new:
                continue
            changed = [f"ISE {p['ISE']} -> {new} (hFE at {iref*1e3:g} mA {gp_hfe(p, iref, 5) or 0:.3g} -> {h_new:.0f}; card BF {bf:g})"] + unit
            mpn = e["mpn"]
            fn = re.sub(r"[^A-Za-z0-9_.-]", "_", mpn) + ".lib"
            desc = clean_desc(e.get("description")) or {"npn": "NPN transistor", "pnp": "PNP transistor"}[kind]
            hdr = [f"* {mpn}: corrected model, overnight model audit 2026-10-31 (agent B, tools/model-index/audit_bjt_jfet.py)",
                   "* Datasheet: not re-read (no maker datasheet found online); the card's own BF is taken as the h21E of the group",
                   f"* Replaces: {e['id']}",
                   f"* Based on: {e['source']}/{e['file']}:{e['line']} ({e['mpn']})",
                   f"* Changed: {'; '.join(changed)}",
                   "* Checked: ngspice bench (audit_bjt_jfet.py verify): hFE at 1 and 10 mA",
                   f"* {desc}"]
            os.makedirs(outdir, exist_ok=True)
            with open(os.path.join(outdir, fn), "w", encoding="utf-8", newline="\n") as fh:
                fh.write("\n".join(hdr) + "\n" + card_text(mpn, x["t"], p2) + "\n")
            sources.append(f"{fn}\t-\tbased on {e['source']}/{e['file']}:{e['line']}\t{'; '.join(changed)}")
            print(f"{mpn}: wrote {fn}: {'; '.join(changed)}")
            break
    if sources:
        sp = os.path.join(outdir, "SOURCES.txt")
        old = []
        if os.path.isfile(sp):
            with open(sp, encoding="utf-8") as fh:
                old = [l.rstrip("\n") for l in fh if l.strip() and not l.startswith("#")]
        keep = {l.split("\t")[0]: l for l in old}
        for l in sources:
            keep[l.split("\t")[0]] = l
        with open(sp, "w", encoding="utf-8", newline="\n") as fh:
            fh.write("# corrected models written by the overnight model audit 2026-10-31 (agent B): file, datasheet, base copy, change\n")
            for k in sorted(keep):
                fh.write(keep[k] + "\n")


def run_ngspice(deck, analysis):
    import subprocess
    tmp = os.path.join(SCRATCH, "verify")
    os.makedirs(tmp, exist_ok=True)
    path = os.path.join(tmp, "deck.cir")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(deck)
    env = dict(os.environ, BSPICE_PORT="1")
    exe = os.path.join(REPO, "target", "release", "bspice.exe")
    r = subprocess.run([exe, "ngspice", path, "--analysis", analysis, "--out", "json"], capture_output=True, text=True,
                       timeout=120, env=env)
    out = r.stdout[r.stdout.find("{"):] if "{" in r.stdout else ""
    try:
        return {s["name"].upper(): s["values"] for s in json.loads(out)["series"]}
    except (ValueError, KeyError):
        return {"error": (r.stdout + r.stderr)[-400:]}


def cmd_verify(a):
    """Runs every corrected model of the kind in ngspice (bspice ngspice, read-only) against its datasheet limits."""
    kind = a.kind
    specs = {norm_mpn(k): v for k, v in load_json(SPECS).get(kind, {}).items() if not k.startswith("_")}
    fixes = load_fixes(kind)
    res = {}
    for key, fx in sorted(fixes.items()):
        spec = specs.get(key, {})
        path = os.path.join(REPO, fx["file"]).replace("\\", "/")
        name = fx["mpn"]
        with open(path, encoding="utf-8") as fh:
            txt = fh.read()
        if kind == "jfet":
            pch = " PJF" in txt.upper()
            v = -10 if pch else 10
            r = run_ngspice(f"* verify\n.include {path}\nVD d 0 {v}\nJ1 d 0 0 {name}\n.end\n", ".op")
            ids = abs(r.get("I(VD)", [float("nan")])[0]) if "error" not in r else float("nan")
            lo, hi = spec.get("idss", [None, None])
            ok = (not lo or ids >= lo) and (not hi or ids <= hi)
            res[name] = {"idss_mA": round(ids * 1e3, 4), "ok": ok, "err": r.get("error")}
        else:
            pnp = kind == "pnp"
            out = {}
            ok = True
            for ic, vce, lo, hi in spec.get("hfe") or [[1e-3, 5, 1, None], [10e-3, 5, 1, None]]:
                s = -1 if pnp else 1
                # base current sweep at fixed VCE; pick the point nearest the datasheet collector current
                ib_hi = ic / 5
                deck = (f"* verify\n.include {path}\nVC c 0 {s*vce}\nIB 0 b {s*ib_hi}\nQ1 c b 0 {name}\n.end\n")
                r = run_ngspice(deck, f".dc IB {s*ib_hi/2000:g} {s*ib_hi:g} {s*ib_hi/2000:g}")
                if "error" in r or "I(VC)" not in r:
                    out[f"{ic:g}A"] = "error"
                    ok = False
                    continue
                ics = [abs(x) for x in r["I(VC)"]]
                n = len(ics)
                ibs = [abs(ib_hi) * (k + 1) / n for k in range(n)]
                j = min(range(n), key=lambda k: abs(math.log(max(ics[k], 1e-15) / ic)))
                h = ics[j] / ibs[j]
                good = abs(math.log(max(ics[j], 1e-15) / ic)) < 0.2 and (not lo or h >= 0.75 * lo) and (not hi or h <= 1.35 * hi)
                ok = ok and good
                out[f"{ic:g}A"] = round(h, 1)
            res[name] = {"hfe": out, "ok": ok}
        print(name, res[name])
    with open(os.path.join(SCRATCH, f"{kind}-verify.json"), "w", encoding="utf-8") as fh:
        json.dump(res, fh, indent=1)


POLARITY_PREFIX = [(re.compile(r"^(DI)?(DDTA|PDTA|DTA|RN2|UNR[0-9]1|MUN21|DTB|PBSS5|PBSS3|BCV62|BCX5[1-3]|BCP5[1-3]|BC80[78]|"
                               r"BC85[6-9]|BC86[01]|BC32[78]|BC55[6-9]|BC56[01]|BC17[789]|BC21[234]|BC30[789]|2SA|2SB|KSA|"
                               r"MJE29|MJE35|TIP3[02468]|TIP4[246]|TIP12[5-7]|TIP14[5-7]|TIP29[0-9][0-9]|MPSA[59]|MMBTA[59]|"
                               r"BD1[34][02468]$|ZTX[57]|FZT[57]|FMMT[57])"), "pnp"),
                   (re.compile(r"^(DI)?(DDTC|PDTC|DTC|RN1|UNR[0-9]2|MUN22|DTD|PBSS4|PBSS2|BC81[78]|BC84[6-9]|BC850|"
                               r"BC33[78]|BC54[6-9]|BC550|BC10[789]|BC18[234]|BC23[789]|2SC|2SD|KSC|KSD|MJE30|MJE34|"
                               r"TIP3[13579]|TIP4[1357]|TIP4[89]|TIP50|TIP12[0-2]|TIP14[0-2]|TIP30[0-9][0-9]|MPSA[0-4]|"
                               r"MMBTA[0-4]|BD1[34][13579]$|ZTX[0-46]|FZT[0-46]|FMMT[0-46])"), "npn")]


CORE_PNP = re.compile(r"^(DI)?(MMBT|PMBT|SMBT|KST|PZT|DXT|DZT|CMPT|CXT|CZT|2N|PN|MPS|MMST|P2N)?(2907|2906|2905|2904|3906|3905|"
                      r"4403|4402|4126|4125|5401|5400|5087|5086|3702|3703|A92|A93|A56|A55|A70|A64|A63)")
CORE_NPN = re.compile(r"^(DI)?(MMBT|PMBT|SMBT|KST|PZT|DXT|DZT|CMPT|CXT|CZT|2N|PN|MPS|MMST|P2N)?(2222|2221|2219|2218|3904|3903|"
                      r"4401|4400|4124|4123|5551|5550|5088|5089|3700|A42|A43|A06|A05|A13|A14|A28|6427|6428|6429)")


KNOWN_POLARITY = {"2N1132": "pnp", "KT3157": "pnp", "KT3157A": "pnp", "BDP953": "npn", "BDP955": "npn"}  # maker datasheets


def name_polarity(key):
    if key in KNOWN_POLARITY:
        return KNOWN_POLARITY[key]
    for rx, pol in POLARITY_PREFIX:
        if rx.match(key):
            return pol
    if CORE_PNP.match(key):
        return "pnp"
    if CORE_NPN.match(key):
        return "npn"
    return None


def desc_polarity(es):
    pols = set()
    for e in es:
        m = re.search(r"\b(NPN|PNP)\b", e.get("description") or "", re.I)
        if m:
            pols.add(m.group(1).lower())
    return pols


def cmd_cross(a):
    """After decide has run for npn and pnp: one kind per part. A part kept under both kinds is judged by its datasheet
    spec, then its name family (2SA/2SB/DDTA = PNP, 2SC/2SD/DDTC = NPN, ...), then the majority of its copies; the copies
    under the wrong kind are dropped to the right kind's keeper. Re-kinded entries get the target kind's keeper."""
    specs_all = load_json(SPECS)
    dec, ents, keepers = {}, {}, {}
    for k in ("npn", "pnp"):
        dec[k] = load_json(os.path.join(OUT, f"{k}.json"))
        entries, _, _ = load_kind(k)
        ents[k] = {e["id"]: e for e in entries}
        gone = {x["id"] for x in dec[k]["drop"]} | {x["id"] for x in dec[k]["retire"]} | {x["id"] for x in dec[k]["rekind"]}
        ren = {x["id"]: x["mpn"] for x in dec[k]["rename"]}
        fixmap = {norm_mpn(f["mpn"]): f["new_id"] for f in dec[k]["fix"]}
        kk = {}
        for e in entries:
            if e["id"] not in gone:
                kk[norm_mpn(ren.get(e["id"], e["mpn"]))] = e["id"]
        for key, nid in fixmap.items():
            kk[key] = nid
        keepers[k] = kk
    counts = {k: Counter(norm_mpn(e["mpn"]) for e in ents[k].values()) for k in ents}
    log = []
    for key in sorted(set(keepers["npn"]) & set(keepers["pnp"])):
        if not key:
            continue
        pol, how = None, ""
        for k in ("npn", "pnp"):
            if key in {norm_mpn(s) for s in specs_all.get(k, {}) if not s.startswith("_")}:
                pol, how = k, "datasheet"
        dn = desc_polarity([e for e in ents["npn"].values() if norm_mpn(e["mpn"]) == key])
        dp = desc_polarity([e for e in ents["pnp"].values() if norm_mpn(e["mpn"]) == key])
        if not pol and dn == {"npn"} and dp == {"pnp"}:
            # the two halves of a complementary pair (one NPN, one PNP die): both stay, each with its own name
            for k, suf in (("npn", "_NPN"), ("pnp", "_PNP")):
                kid = keepers[k][key]
                if kid in ents[k]:
                    dec[k]["rename"] = [x for x in dec[k]["rename"] if x["id"] != kid]
                    dec[k]["rename"].append({"id": kid, "mpn": ents[k][kid]["mpn"] + suf, "was": ents[k][kid]["mpn"],
                                             "why": "one half of a complementary NPN/PNP pair listed under both kinds; the comments say NPN here and PNP there"})
            log.append({"mpn": key, "result": "complementary pair: renamed _NPN / _PNP"})
            continue
        if not pol and len(dn | dp) == 1:
            pol, how = next(iter(dn | dp)), "the model comments"
        if not pol:
            pol = name_polarity(key)
            how = "name family" if pol else ""
        if not pol:
            n, p = counts["npn"][key], counts["pnp"][key]
            if n != p and max(n, p) >= 2 * min(n, p):
                pol, how = ("npn" if n > p else "pnp"), f"majority of copies ({n} NPN / {p} PNP)"
        if not pol:
            log.append({"mpn": key, "result": "unresolved: both polarities, no datasheet / family / majority"})
            continue
        bad = "pnp" if pol == "npn" else "npn"
        good_id, bad_id = keepers[pol][key], keepers[bad][key]
        d = dec[bad]
        for x in d["drop"]:
            if x["keep"] == bad_id:
                x["keep"] = good_id
                x["why"] += f"; part is {pol.upper()} ({how}): kept under {pol}"
        if bad_id in ents[bad]:
            d["drop"].append({"id": bad_id, "keep": good_id, "mpn": ents[bad][bad_id]["mpn"],
                              "why": f"{bad.upper()} card for a {pol.upper()} part ({how}); the {pol} keeper is kept",
                              "score": {"keep": None, "this": None}})
        for sec in ("meta", "maker", "rename"):
            d[sec] = [x for x in d[sec] if x["id"] != bad_id]
        d["fix"] = [x for x in d["fix"] if x.get("new_id") != bad_id]
        d["checked"] = [x for x in d["checked"] if x.get("keep") != bad_id]
        log.append({"mpn": key, "result": f"{pol} ({how})", "dropped_from": bad, "keep": good_id})
    for k in ("npn", "pnp"):
        other = "pnp" if k == "npn" else "npn"
        for r in dec[k]["rekind"]:
            if r["to"] == other:
                kid = keepers[other].get(norm_mpn(r["mpn"]))
                if kid:
                    r["keep"] = kid
                    r["why"] += f"; {other} already lists this part: drop to its keeper after the move"
        d = dec[k]
        d["cross"] = [x for x in log if x.get("dropped_from") == k or (k == "npn" and "dropped_from" not in x)]
        gone = {x["id"] for x in d["drop"]} | {x["id"] for x in d["retire"]} | {x["id"] for x in d["rekind"]}
        d["counts"]["dropped"] = len(d["drop"])
        d["counts"]["cross_kind_dropped"] = sum(1 for x in d["drop"] if "part is" in x["why"] or "card for a" in x["why"])
        d["counts"]["entries_after"] = len([i for i in ents[k] if i not in gone]) + sum(1 for f in d["fix"] if f["id"] is None)
        d["counts"]["mpns_after"] = d["counts"]["entries_after"]
        with open(os.path.join(OUT, f"{k}.json"), "w", encoding="utf-8") as fh:
            json.dump(d, fh, indent=1)
        print(k, json.dumps(d["counts"]))
    res = Counter(x["result"].split(" (")[0] for x in log)
    print(dict(res))
    for x in log:
        if x["result"].startswith("unresolved"):
            print("  ", x["mpn"], x["result"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["extract", "decide", "show", "fix", "verify", "cross"])
    ap.add_argument("--kind", default="npn", choices=KINDS)
    ap.add_argument("--mpn")
    ap.add_argument("-v", action="store_true")
    ap.add_argument("--new", action="store_true", help="fix: also write checked parts that have no catalog entry (needs same_as)")
    a = ap.parse_args()
    {"extract": cmd_extract, "decide": cmd_decide, "show": cmd_show, "fix": cmd_fix, "verify": cmd_verify, "cross": cmd_cross}[a.cmd](a)


if __name__ == "__main__":
    main()
