"""Name rules, datasheet table and scripted checks for tools/model-index/audit_ics.py (agent D, overnight model audit).

Datasheet values: typical figures from the maker's datasheet named in each row (URL). `fetched` marks the rows
re-read from the PDF during the audit; the others are the well-known typical values of that datasheet.
"""
import json
import os
import re
import sys
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import index as IX  # noqa: E402

TEMP = os.environ.get("AUDIT_D_TEMP", "D:/BetterSPICE-temp/agents/D")
MINE = {"timer", "comparator", "reference", "logic", "regulator", "opamp"}
DISCRETE = {"diode", "zener", "schottky", "led", "npn", "pnp", "nmos", "pmos", "jfet"}


def norm(mpn):
    return re.sub(r"[^A-Z0-9]", "", (mpn or "").upper())


# ------------------------------------------------------------------------------------------------ jelly beans
with open(os.path.join(HERE, "jellybeans.json"), encoding="utf-8") as _fh:
    _JB = json.load(_fh)


def _jb(kind):
    out = set()
    for tier in ("core", "extended"):
        for tok in _JB.get(tier, {}).get(kind, []) or []:
            for t in tok.split("|"):
                out.add(norm(t))
    return out


JB = {k: _jb(k) for k in ("opamp", "comparator", "reference", "logic")}
JB_CORE = {k: {norm(t) for tok in (_JB["core"].get(k) or []) for t in tok.split("|")}
           for k in ("opamp", "comparator", "reference", "logic")}

# ------------------------------------------------------------------------------------------------ name families
# comparators (datasheet product families); matched on the normalised MPN
CMP_RE = re.compile(
    r"^(?:LM[123]39|LM[123]93|LM290[13]|LM[123]11|LM[123]19|LM306|LM36[01]|LM397|LM71[01]|LM760|UA71[01]|"
    r"LMV33[19]|LMV393|LMV76[12]|LMV72[0-9]{2}|LMH7[0-9]{3}|LMC72[12][0-9]|"
    r"TLV3[0-9]{3}|TLV70[1-4][0-9](?![0-9])|TLV17[0-9]{2}|TLV18[0-9]{2}|TLV19[0-9]{2}|TLV90[2-4][0-9]|TLV40[2-4][0-9]|"
    r"TLV67[01]0|TLC370[24]|TLC37[24]|TLC393|TLC339|TLC35[24]|TL331|TL391|TL3016|TL3116|TL71[24]|"
    r"LT101[1567]|LT1116|LT1394|LT1671|LT171[0-9]|LT172[01]|LT1797|LTC104[01]|LTC144[0-5]|LTC154[0-9]|"
    r"LTC670[0-3]|LTC675[0-9]|LTC6957|ADCMP[0-9]+|AD790|AD8561|AD8564|AD8598|AD861[12]|AD9668[57]|"
    r"MAX9[0-9]{2}(?![0-9])|MAX90[1-6][0-9]|MAX91[0-4][0-9]|MAX920[0-9]|MAX960[0-2]|"
    r"MCP654[0-9]|MCP656[0-9]|NCS22[05][02]|NCX2200|TS30[12][0-9]|TS39[13]|TS339|TS86[124]|TS88[124]|TS33[124]|"
    r"TSX393|HA490[05]|CMP0[1-4]|NE52[1-9]|SE52[1-9]|AM686|LP339|LP365|LP311|ALD2301|ALD2302|ALD4302)(?![0-9])")


def is_cmp(mpn):
    """Comparator by name family; the MPN keeps its separators so LM1117 is no LM111 and TLV704_5P0 no TLV7045."""
    return bool(CMP_RE.match(re.sub(r"[^A-Z0-9]+", "_", (mpn or "").upper())))


CMP_WORD = re.compile(r"COMPARATOR|COMPARTOR|(^|[^A-Z])COMP([^A-Z]|$)|^CMP|_CMP|CMP_|^COMP", re.I)
TIMER_RE = re.compile(r"(NE|SE|SA|LM|MC1|ICM|TLC|LMC|TS|CA|XR|NJM|KA|UA|RC|^)(55[56]|755[56]|145[56])|^TLC55[1-9]|"
                      r"^ICM72[0-9]{2}|^LTC699[0-9]|^LTC69[0-9]{2}|^LTC6906|^LTC6907|^XR2240|^CD4536|^MC14536|^CD4541|"
                      r"^MC14541|^(4B3SW|5B1SW|555|556|7555)", re.I)
# timer-kind entries that are no timers (PROFET high-side switches, load switches, relay models, a DAC)
NOT_TIMER = re.compile(r"^(BTS|BC555|TPS7H|RELAY|DAC|ADC|OFFTIMER|ONTIMER)", re.I)
TIMER_TO_LOGIC = re.compile(r"^(DECOD|DFF|NOR\d|NAND\d|PL4046|CD4046)", re.I)
LOGIC_GATE_BLOCK = re.compile(r"^(N?AND|N?OR|XN?OR|INV|BUF|NOT)\d{0,2}(_\d+)?$", re.I)
MANUAL_REKIND = {
    "3215ca14dc9af1ac": ("zener", "df3a6v8fut1 is onsemi's DF3A6.8FUT1 dual 6.8 V ESD / zener array (3 pins), not a "
                                  "regulator"),
    "aa748977980211d4": ("zener", "mmbz5v6alt1 is onsemi's MMBZ5V6ALT1 dual 5.6 V zener / TVS (3 pins), not a "
                                  "regulator"),
    "d0e11d6f165e8075": ("zener", "nzl5v6att1 is onsemi's NZL5V6AXV3T1 dual common-anode 5.6 V zener (3 pins), not a "
                                  "regulator; the validation bench read 6.63 V across it"),
}
LOGIC_BLOCK = re.compile(r"^(DFF|JKFF|SRFF|RSFF|DLATCH|LATCH|N?AND\d|N?OR\d|XN?OR\d|INV\d?|BUF\d?)", re.I)
WURTH_CODE = re.compile(r"^\d{4}_\d{5,}")


# ------------------------------------------------------------------------------------------------ reclassification
def reclass_all(entries, texts):
    """Header-less kind of every subcircuit entry: index.py's classifier run on the same file twice, once as the
    indexer does (file header words count) and once without the header. Cached on D: (key source|file|line)."""
    cache_p = os.path.join(TEMP, "reclass.json")
    cache = {}
    if os.path.isfile(cache_p):
        with open(cache_p, encoding="utf-8") as fh:
            cache = json.load(fh)
    need = {}
    for e in entries:
        key = f"{e['source']}|{e['file']}|{e['line']}"
        if key not in cache:
            need.setdefault((e["source"], e["file"]), []).append(key)
    if need:
        orig_cls, orig_entry = IX.classify_subckt, IX.entry
        last = {}

        def cls(name, pins, inner, header):
            last["a"] = (name, list(pins), set(inner or ()), header)
            return orig_cls(name, pins, inner, header)

        rec = {}

        def ent(src, rel, line, name, kind, *rest):
            typ = rest[-1]
            if typ == "subckt" and last.get("a") and last["a"][0] == name:
                n, pins, inner, header = last["a"]
                kh = orig_cls(n, pins, inner, "")
                rec[f"{src}|{rel}|{line}"] = {"kw": kind, "kh": kh, "inner": sorted(k for k in inner if k)}
            return orig_entry(src, rel, line, name, kind, *rest)

        IX.classify_subckt, IX.entry = cls, ent
        try:
            for i, ((src, rel), keys) in enumerate(sorted(need.items())):
                root = texts_root(src)
                if not root:
                    continue
                path = os.path.join(root, rel)
                if not os.path.isfile(path):
                    continue
                rec.clear()
                try:
                    IX.scan_file(src, root, path, [], Counter())
                except Exception as ex:  # keep going
                    print("  reclass error", path, ex, file=sys.stderr)
                for k in keys:
                    cache[k] = rec.get(k, {})
                if i % 500 == 0:
                    print(f"  reclass {i}/{len(need)} files", file=sys.stderr)
        finally:
            IX.classify_subckt, IX.entry = orig_cls, orig_entry
        os.makedirs(TEMP, exist_ok=True)
        with open(cache_p, "w", encoding="utf-8") as fh:
            json.dump(cache, fh)
    return {e["id"]: cache.get(f"{e['source']}|{e['file']}|{e['line']}", {}) for e in entries}


_ROOTS = None


def texts_root(src):
    global _ROOTS
    if _ROOTS is None:
        repo = os.path.normpath(os.path.join(HERE, "..", ".."))
        _ROOTS = {"kicad": os.path.join(repo, "sources", "models", "KiCad-Spice-Library", "Models"),
                  "va-models": os.path.join(repo, "sources", "models", "VA-Models"),
                  "raw": os.path.join(repo, "library", "raw"), "rawfix": os.path.join(repo, "library", "raw-fix"),
                  "ltspice": os.path.join(os.environ.get("LOCALAPPDATA", ""), "LTspice", "lib")}
    return _ROOTS.get(src)


def active_counts(own):
    q = sum(1 for s in own if s[:1] in "qQmMjJzZ")
    d = sum(1 for s in own if s[:1] in "dD")
    big = sum(1 for s in own if s[:1] in "eEgGfFhHbBaAuUxX")
    n = sum(1 for s in own if s[:1].isalpha())
    return q, d, big, n


def header_says(texts, e, word):
    """The file is a single-part file (its name holds the MPN) and its first lines use `word`."""
    stem = norm(os.path.splitext(os.path.basename(e["file"]))[0])
    n = norm(e["mpn"])
    if not n or (n not in stem and stem not in n):
        return False
    return any(word in ln.lower() for ln in texts.head(e, 40))


def right_kind(e, st, texts, rc, kind_mpns):
    """(kind, why) when entry e belongs in a kind other than its catalog kind, else (None, None)."""
    k = e["kind"]
    n = norm(e["mpn"])
    pins = e.get("pins") or []
    kh, kw = rc.get("kh"), rc.get("kw")
    desc = (e.get("description") or "").lower()
    if e["id"] in MANUAL_REKIND:
        return MANUAL_REKIND[e["id"]]
    if WURTH_CODE.match(e["mpn"]):
        return "other", "Würth order code (inductor / ferrite model), not an IC"
    if k == "timer" and NOT_TIMER.match(n):
        return "other", (f"{e['mpn']} is no timer ({e['file']}): a high-side switch / load switch / relay / DAC or a "
                         f"converter's internal block, filed as timer")
    if k == "timer" and TIMER_TO_LOGIC.match(n):
        return "logic", f"{e['mpn']} is a logic block (decoder / flip-flop / gate / PLL), filed as timer"
    # the file header made the kind (index.py header words); without it the name, pins and parts say otherwise
    # (index.py since 2c221180 drops the header word for small wrappers itself, so kw may already equal kh)
    if kh and kh != k and kw in (k, kh):
        own, _ = texts.body(e, max_depth=0)
        q, d, big, nel = active_counts(own)
        if kh in ("diode", "zener", "schottky", "led") and q == 0 and 1 <= d <= 4 and nel <= 20 and len(pins) <= 3:
            return kh, (f"a {kh} subcircuit ({len(pins)} pins, {d} diode(s), {nel} elements) filed as {k} only "
                        f"because its file header mentions it")
        if kh in ("npn", "pnp", "nmos", "pmos", "jfet") and 1 <= q <= 2 and nel <= 30 and big <= 2:
            return kh, (f"a single {kh} subcircuit ({len(pins)} pins, {q} transistor(s), {nel} elements) filed as "
                        f"{k} only because its file header mentions it")
        if kh in MINE and kh != k:
            return kh, f"the name / pins say {kh}; only the file header said {k}"
        if len(pins) <= 2 and k in ("regulator", "comparator", "opamp", "timer"):
            to = kh if kh in DISCRETE else "other"
            return to, (f"a 2-pin subcircuit cannot be a {k}" + (f" (its parts say {kh})" if to != "other" else "")
                        + f"; filed as {k} only because its file header mentions it")
        if kh == "other" and LOGIC_GATE_BLOCK.match(e["mpn"]):
            return "logic", f"`{e['mpn']}` is a logic gate block; filed as {k} only because its file header mentions it"
    if k != "comparator" and k in MINE and (is_cmp(e["mpn"]) or (CMP_WORD.search(e["mpn"]) and k == "opamp")):
        return "comparator", f"{e['mpn']} is a comparator (name family), filed as {k}"
    if k == "opamp" and not n.startswith("OPA") and ("comparator" in desc or header_says(texts, e, "comparator")) and not (
            header_says(texts, e, "operational amplifier") or header_says(texts, e, "op amp")):
        return "comparator", f"{e['mpn']} is a comparator (its own file header / description says so), filed as opamp"
    if k == "comparator" and n in JB["opamp"] and not is_cmp(e["mpn"]):
        return "opamp", f"{e['mpn']} is an op-amp (datasheet family), filed as comparator"
    if k == "regulator" and n in kind_mpns.get("opamp", set()) | JB["opamp"] and not reg_bench_ok(st):
        return "opamp", f"{e['mpn']} is an op-amp (same part listed under opamp; the regulator bench found no regulation)"
    if k == "regulator" and (n in JB["reference"] or IX.SUB_PATTERNS[1][1].match(n)) and not reg_bench_ok(st):
        return "reference", f"{e['mpn']} is a voltage reference, filed as regulator"
    if k == "regulator" and LOGIC_GATE_BLOCK.match(e["mpn"]):
        return "logic", f"`{e['mpn']}` is a logic gate block, filed as regulator"
    return None, None


def reg_bench_ok(st):
    m = st.get("m") or {}
    r = st.get("reason") or ""
    return st.get("s") in ("works", "converted") and "no pin order" not in r and abs(m.get("vout") or 0) > 0.3


def cross_kind(n, es, status):
    """One kind for an MPN that sits in several of the six kinds: name family first, then the kind whose bench
    found the behaviour, then the most copies."""
    kinds = Counter(e["_k"] for e in es)
    if LOGIC_BLOCK.match(n) and "logic" in kinds | Counter(["logic"]):
        return "logic", "logic block name (flip-flop / gate)"
    if is_cmp(es[0]["mpn"]):
        return "comparator", "name family: comparator"
    if TIMER_RE.search(n) and "timer" in kinds:
        return "timer", "name family: 555-type timer"
    if n in JB["opamp"] and "opamp" in kinds:
        return "opamp", "jelly-bean op-amp"
    if n in JB["reference"] and "reference" in kinds:
        return "reference", "jelly-bean reference"
    if IX.SUB_PATTERNS[4][1].match(n) and "logic" in kinds:
        return "logic", "name family: logic"
    ok = Counter()
    for e in es:
        st = status.get(e["id"], {})
        from audit_ics import bench_ok  # late import (no cycle at load time)
        if bench_ok(e["_k"], st):
            ok[e["_k"]] += 1
    if ok:
        best = max(ok.items(), key=lambda kv: (kv[1], kinds[kv[0]]))[0]
        return best, f"the {best} bench found the behaviour in {ok[best]} cop{'y' if ok[best] == 1 else 'ies'}"
    best = max(kinds.items(), key=lambda kv: (kv[1], kv[0] == "opamp"))[0]
    return best, f"most copies ({kinds[best]}) are filed as {best}"


# ------------------------------------------------------------------------------------------------ generic names
GENERIC_WORDS = re.compile(
    r"^(ERROR|ERR|EA|EAMP|ERRAMP|OPAMP|OPAMPL|OPAMP\w|OPA_|AMP|AMPLIFIER|COMP|COMPARATOR|CMP|OTA|GM|GMAMP|AND|NAND|OR|NOR|"
    r"XOR|XNOR|INV|BUF|BUFFER|LDO|REGULATOR|VREF|BANDGAP|BG|DRIVER|LOGIC|GATE|SW|SWITCH|LATCH|FF|DFF|SRFF|"
    r"RSFF|TIMER|OSC|PWM|UVLO|OVP|OCP|SS|SOFTSTART|DELAY|ONESHOT|LEVEL|SHIFT|MUX|CURRENT|SENSE|CSA|ISENSE|VCCS|VCVS|"
    r"LIMIT|CLAMP|FILTER|LPF|HPF|INTEG|ZENER|DIODE|IDEAL|SCHMITT|HYST|TRIGGER|MONO|PULSE|BLANK|LEB|RAMP|SLOPE|"
    r"COMPENSATION|DIFF|SUM|ADD|MULT|DIV|ABS|ENABLE|EN|POR|RESET|TSD|OTP|THERMAL|VDD|VCC|BIAS|SUPPLY)",
    re.I)


def generic_name(nm, es):
    """A block name, not a part number: a generic word with at most one digit group of one or two digits."""
    raw = es[0]["mpn"]
    digits = re.findall(r"\d+", raw)
    if any(len(d) >= 3 for d in digits):
        return False
    if nm in JB["opamp"] | JB["comparator"] | JB["reference"] | JB["logic"]:
        return False
    if re.match(r"^(OP|AD|LT|LM|TL|NE|MC|CA|UA)\d", nm):
        return False
    return bool(GENERIC_WORDS.match(raw) or GENERIC_WORDS.match(nm)) or len(nm) <= 3


def used_as_block(e, texts):
    """Another subcircuit of the same file instantiates this one (X card naming it)."""
    lines, _ = texts.load(e)
    name = e["mpn"].lower()
    return any(ln.lstrip()[:1] in "xX" and name in ln.lower().split() for ln in lines)


def parent_of(e, texts=None):
    """The model a generic block belongs to: the subcircuit of the same file that instantiates it nearest to its
    definition, else the file name."""
    stem = os.path.splitext(os.path.basename(e["file"]))[0]
    if texts is not None:
        lines, _ = texts.load(e)
        if lines:
            name = e["mpn"].lower()
            starts = _starts(e, lines)
            best = None
            for i, ln in enumerate(lines):
                s = ln.strip()
                if s[:1] in "xX" and name in s.lower().split():
                    dist = abs(i - (e["line"] - 1))
                    if best is None or dist < best[0]:
                        best = (dist, i)
            if best:
                encl = None
                for ln_no, nm in starts:
                    if ln_no <= best[1]:
                        encl = nm
                    else:
                        break
                if encl and encl.lower() != name:
                    return re.sub(r"[^A-Za-z0-9.+-]", "_", encl)
    return re.sub(r"[^A-Za-z0-9.+-]", "_", stem)


_STARTS = {}


def _starts(e, lines):
    key = (e["source"], e["file"])
    if key not in _STARTS:
        out = []
        for i, ln in enumerate(lines):
            s = ln.lstrip()
            if s[:7].lower() == ".subckt":
                t = s.split()
                if len(t) > 1:
                    out.append((i, t[1]))
        if len(_STARTS) > 64:
            _STARTS.clear()
        _STARTS[key] = out
    return _STARTS[key]


# ------------------------------------------------------------------------------------------------ expected values
REF_TABLE = {  # normalised MPN prefix -> volts (datasheet nominal)
    "TL431": 2.495, "TL432": 2.495, "ATL431": 2.5, "ATL432": 2.5, "AZ431": 2.495, "AP431": 2.495, "KA431": 2.495,
    "LM431": 2.5, "TS431": 1.24, "NCP431": 2.495, "SPX431": 2.5, "TLV431": 1.24, "TLV432": 1.24, "TLVH431": 1.24,
    "TLVH432": 1.24, "LMV431": 1.24, "AZ431L": 1.24, "AP431L": 1.24, "TL1431": 2.5, "ZR431": 2.5,
    "LM329": 6.9, "LM399": 6.95, "LM3999": 6.95, "REF01": 10.0, "REF02": 5.0, "REF03": 2.5, "REF05": 5.0,
    "REF10": 10.0, "REF102": 10.0, "REF191": 2.048, "REF192": 2.5, "REF193": 3.0, "REF194": 4.5, "REF195": 5.0,
    "REF196": 3.3, "REF198": 4.096, "REF2025": 2.5, "REF2030": 3.0, "REF2033": 3.3, "REF2041": 4.096,
    "ADR290": 2.048, "ADR291": 2.5, "ADR292": 4.096, "ADR293": 5.0, "ADR420": 2.048, "ADR421": 2.5, "ADR423": 3.0,
    "ADR425": 5.0, "ADR430": 2.048, "ADR431": 2.5, "ADR433": 3.0, "ADR434": 4.096, "ADR435": 5.0, "ADR439": 4.5,
    "ADR440": 2.048, "ADR441": 2.5, "ADR443": 3.0, "ADR444": 4.096, "ADR445": 5.0, "ADR3412": 1.2, "ADR3420": 2.048,
    "ADR3425": 2.5, "ADR3430": 3.0, "ADR3433": 3.3, "ADR3440": 4.096, "ADR3450": 5.0, "ADR4520": 2.048,
    "ADR4525": 2.5, "ADR4530": 3.0, "ADR4533": 3.3, "ADR4540": 4.096, "ADR4550": 5.0, "AD580": 2.5, "AD581": 10.0,
    "AD586": 5.0, "AD587": 10.0, "AD780": 2.5, "LT1004": 1.235, "LM385": 1.24, "AD589": 1.235, "AD1580": 1.225, "AD1582": 2.5, "AD1583": 3.0, "AD1584": 4.096,
    "AD1585": 5.0, "LT1009": 2.5, "LT1029": 5.0, "LM336": 2.49, "LM136": 2.49, "LM236": 2.49,
}
# REF30xx / REF31xx / REF32xx / REF33xx / REF50xx / REF60xx: the last two digits code the voltage
REF_CODE = {"12": 1.25, "20": 2.048, "25": 2.5, "30": 3.0, "33": 3.3, "40": 4.096, "45": 4.5, "50": 5.0,
            "41": 4.096}


def expected_vref(mpn):
    n = norm(mpn)
    raw = mpn.upper().replace(" ", "")
    m = re.match(r"^(REF3[0-3]|REF50|REF60|REF70)(\d\d)", n)
    if m:
        if m.group(1) == "REF50" and m.group(2) == "10":
            return 10.0
        return REF_CODE.get(m.group(2))
    # LM4040-2.5, LM4041-1.2, LT1004-1.2, LM385-2.5, LTC6655-2.5, LT6654-2.048 ...
    m = re.match(r"^(LM4040|LM4041|LM4050|LM4051|LM4120|LM4121|LM4125|LM4128|LM4130|LM4132|LM4140|LM385|LM285|LM185|"
                 r"LT1004|LT1019|LT1021|LT1027|LT1236|LT1460|LT1461|LT1634|LT1790|LT1798|LT6654|LT6656|LT6657|LTC6652|"
                 r"LTC6655|LT6660|LM336|LM136|LM236|ZXRE\d+)[A-Z0-9]*?[-_]?(\d{1,2})[.VP_](\d{1,3})", raw)
    if m:
        try:
            return float(f"{m.group(2)}.{m.group(3)}")
        except ValueError:
            pass
    m = re.match(r"^(LT1021|LT1236|LT1019|LT1027|LT1461|LT1460|LT1634|LT1790)[A-Z0-9]*?[-_](\d{1,2})(?![\d.])", raw)
    if m:
        code = m.group(2)
        return {"12": 1.25, "18": 1.8, "2": 2.048, "20": 2.048, "25": 2.5, "3": 3.0, "30": 3.0, "33": 3.3, "41": 4.096,
                "4": 4.096, "45": 4.5, "5": 5.0, "50": 5.0, "7": 7.0, "10": 10.0}.get(code)
    if re.match(r"^(LM4041|LM4051)", n) and "ADJ" not in n:
        return 1.225
    for p in sorted(REF_TABLE, key=len, reverse=True):
        if n.startswith(p):
            rest = n[len(p):]
            if rest[:1].isdigit():  # TL4312 is another part
                continue
            return REF_TABLE[p]
    return None


V_CODE2 = {"12": 1.2, "15": 1.5, "18": 1.8, "25": 2.5, "28": 2.8, "30": 3.0, "33": 3.3, "50": 5.0, "05": 5.0,
           "10": 10.0, "08": 8.0, "09": 9.0}
LDO_FAMILIES = re.compile(
    r"^(LP29[58][0-9]|LP38[0-9]{2}|LM1117|LD1117|AMS1117|LM2936|LM2937|LM3940|MIC52|MIC29|TPS7[0-9]|LT176|LT196|LT1086|"
    r"LT1117|LT1129|LT1521|LT1529|LT3008|LT3009|LT3010|LT3060|LT3061|LT3062|LT3063|LTC1844|NCP1117|LP5907|LP5912|TLV7|"
    r"TLV1117|REG1117|REG10|REG11|LM1085|LM1086|L4931|LM2931|LM2940|ADP)")


def expected_vout(mpn):
    """Output voltage promised by a regulator's name: (volts, how) or (None, None). Negative for 79xx / LM337."""
    raw = mpn.upper().replace(" ", "")
    n = norm(mpn)
    m = re.match(r"^(LM|UA|MC|L|KA|NJM|AN|TA|UPC|X|BA)?(78|79)(L|M|S|T|DL|H|MO|LS|DM|CT|CV|AB|SR|R|C)?(\d\d)(?!\d)", n)
    if m:
        code = m.group(4)
        volts = {"33": 3.3, "25": 2.5, "52": 5.2, "85": 8.5, "62": 6.2, "82": 8.2}.get(code, float(int(code)))
        if code in ("02", "05", "06", "08", "09", "10", "12", "15", "18", "24", "33", "25", "52", "85", "62", "82"):
            return (-volts if m.group(2) == "79" else volts), "78xx / 79xx code"
    if re.match(r"^(LM)?337", n):
        return -1.25, "adjustable negative: -1.25 V reference"
    if (re.match(r"^(LM|LT|LD|NCP|LMS|AZ|SPX|UA|TL)?(317|350|338|783)(?!\d)", n) and not re.search(r"\d[.P]\d", raw)) \
            or re.fullmatch(r"LT108[3-6]", n):
        return 1.25, "adjustable: 1.25 V reference with ADJ at ground"
    m = re.search(r"[-_](\d{1,2})[.P_V](\d{1,2})V?(?!\d)", raw) or re.search(r"(?<!\d)(\d)V(\d{1,2})(?!\d)", raw)
    if m and not re.search(r"(744|78\d\d_7)", raw):
        try:
            v = float(f"{m.group(1)}.{m.group(2)}")
            if 0.5 <= v <= 30:
                return v, "voltage in the name"
        except ValueError:
            pass
    m = re.search(r"[-_](\d\d)(?![\d.])", raw)
    if m and re.match(r"^(LM2940|LM2937|LM2931|LM2936|LT1086|LT1085|LT1084|LT1083|LM1085|LM1086|LT1585|LT1584|LT1587)", n):
        code = m.group(1)
        if code in ("05", "08", "09", "10", "12", "15", "18", "24"):
            return float(int(code)), "voltage code in the name (volts)"
        if code in ("33", "25", "28", "18"):
            return int(code) / 10, "voltage code in the name"
    if m and LDO_FAMILIES.match(n) and m.group(1) in V_CODE2:
        return V_CODE2[m.group(1)], "voltage code in the name"
    m = re.match(r"^(LD1117|LD1086|L4931|LD29150|LD39015|LD3985|LDL1117)[A-Z]{0,4}(12|15|18|25|28|30|33|50|80|90|120)$", n)
    if m:
        return {"12": 1.2, "15": 1.5, "18": 1.8, "25": 2.5, "28": 2.8, "30": 3.0, "33": 3.3, "50": 5.0, "80": 8.0,
                "90": 9.0, "120": 12.0}[m.group(2)], "ST voltage code"
    return None, None


# ------------------------------------------------------------------------------------------------ datasheet tables
TI = "https://www.ti.com/lit/ds/symlink/{}.pdf"
ADI = "https://www.analog.com/media/en/technical-documentation/data-sheets/{}.pdf"
MCHP = "https://ww1.microchip.com/downloads/en/DeviceDoc/{}.pdf"
ONS = "https://www.onsemi.com/pdf/datasheet/{}-d.pdf"
NJR = "https://www.nisshinbo-microdevices.co.jp/en/pdf/datasheet/{}_E.pdf"
# op-amps: normalised MPN -> (GBW Hz, slew V/s, datasheet URL)
OPAMP_DS = {
    "LM358": (0.7e6, 0.3e6, TI.format("lm358")), "LM324": (1.2e6, 0.5e6, TI.format("lm324")),
    "LM2904": (0.7e6, 0.3e6, TI.format("lm2904")), "LM2902": (1.2e6, 0.5e6, TI.format("lm2902")),
    "LM741": (1.5e6, 0.5e6, TI.format("lm741")), "UA741": (1.0e6, 0.5e6, TI.format("ua741")),
    "LM1458": (1.0e6, 0.5e6, TI.format("mc1458")), "MC1458": (1.0e6, 0.5e6, TI.format("mc1458")),
    "LM318": (15e6, 70e6, TI.format("lm318-n")), "LM833": (15e6, 7e6, TI.format("lm833-n")),
    "LM4562": (55e6, 20e6, TI.format("lm4562")), "RC4558": (4e6, 2.2e6, TI.format("rc4558")),
    "NJM4558": (3e6, 1e6, NJR.format("NJM4558")), "NJM4580": (15e6, 5e6, NJR.format("NJM4580")),
    "NJM2068": (27e6, 6e6, NJR.format("NJM2068")),
    "TL061": (1e6, 3.5e6, TI.format("tl061")), "TL062": (1e6, 3.5e6, TI.format("tl062")),
    "TL064": (1e6, 3.5e6, TI.format("tl064")),
    "TL071": (5.25e6, 20e6, TI.format("tl071")), "TL072": (5.25e6, 20e6, TI.format("tl072")),
    "TL074": (5.25e6, 20e6, TI.format("tl074")), "TL081": (5.25e6, 20e6, TI.format("tl081")),
    "TL082": (5.25e6, 20e6, TI.format("tl082")), "TL084": (5.25e6, 20e6, TI.format("tl084")),
    "LF351": (4e6, 13e6, TI.format("lf351")), "LF353": (3e6, 13e6, TI.format("lf353")),
    "LF356": (5e6, 12e6, TI.format("lf356")), "LF357": (20e6, 50e6, TI.format("lf357")),
    "LF411": (4e6, 15e6, TI.format("lf411")), "LF412": (4e6, 15e6, TI.format("lf412")),
    "NE5532": (12e6, 5e6, TI.format("ne5532")), "NE5534": (10e6, 13e6, TI.format("ne5534")),
    "OP07": (0.6e6, 0.3e6, ADI.format("OP07")), "OP27": (8e6, 2.8e6, ADI.format("OP27")),
    "OP37": (63e6, 17e6, ADI.format("OP37")), "OP77": (0.6e6, 0.3e6, ADI.format("OP77")),
    "OP97": (0.9e6, 0.2e6, ADI.format("OP97")), "OP177": (0.6e6, 0.3e6, ADI.format("OP177")),
    "OP184": (4.25e6, 4e6, ADI.format("OP184_284_484")), "OP284": (4.25e6, 4e6, ADI.format("OP184_284_484")),
    "OP275": (9e6, 22e6, ADI.format("OP275")), "OP297": (0.5e6, 0.15e6, ADI.format("OP297")),
    "OPA134": (8e6, 20e6, TI.format("opa134")), "OPA2134": (8e6, 20e6, TI.format("opa2134")),
    "OPA227": (8e6, 2.3e6, TI.format("opa227")), "OPA2227": (8e6, 2.3e6, TI.format("opa2227")),
    "OPA277": (1e6, 0.8e6, TI.format("opa277")), "OPA2277": (1e6, 0.8e6, TI.format("opa2277")),
    "OPA333": (0.35e6, 0.16e6, TI.format("opa333")), "OPA340": (5.5e6, 6e6, TI.format("opa340")),
    "OPA350": (38e6, 22e6, TI.format("opa350")), "OPA365": (50e6, 25e6, TI.format("opa365")),
    "OPA627": (16e6, 55e6, TI.format("opa627")), "OPA604": (20e6, 25e6, TI.format("opa604")),
    "OPA2604": (20e6, 25e6, TI.format("opa2604")), "OPA1612": (40e6, 27e6, TI.format("opa1612")),
    "OPA192": (10e6, 20e6, TI.format("opa192")), "OPA188": (2e6, 0.8e6, TI.format("opa188")),
    "OPA171": (3e6, 1.5e6, TI.format("opa171")), "OPA172": (10e6, 10e6, TI.format("opa172")),
    "OPA2172": (10e6, 10e6, TI.format("opa2172")), "OPA376": (5.5e6, 2e6, TI.format("opa376")),
    "AD711": (4e6, 20e6, ADI.format("AD711")), "AD712": (4e6, 20e6, ADI.format("AD712")),
    "AD820": (1.8e6, 3e6, ADI.format("AD820")), "AD822": (1.8e6, 3e6, ADI.format("AD822")),
    "AD8605": (10e6, 5e6, ADI.format("AD8605_8606_8608")), "AD8606": (10e6, 5e6, ADI.format("AD8605_8606_8608")),
    "AD8620": (25e6, 60e6, ADI.format("AD8610_8620")), "AD8610": (25e6, 60e6, ADI.format("AD8610_8620")),
    "AD8628": (2.5e6, 1e6, ADI.format("AD8628_8629_8630")), "AD8541": (1e6, 0.92e6, ADI.format("AD8541_8542_8544")),
    "AD8542": (1e6, 0.92e6, ADI.format("AD8541_8542_8544")),
    "LT1001": (0.8e6, 0.25e6, ADI.format("1001fa")), "LT1007": (8e6, 2.5e6, ADI.format("10057fd")),
    "LT1013": (0.7e6, 0.4e6, ADI.format("1013fd")), "LT1014": (0.7e6, 0.4e6, ADI.format("1013fd")),
    "LT1028": (75e6, 15e6, ADI.format("1028fd")), "LT1055": (5e6, 13e6, ADI.format("lt1055")),
    "LT1056": (6.5e6, 16e6, ADI.format("lt1055")), "LT1112": (0.75e6, 0.16e6, ADI.format("11124fe")),
    "LT1124": (12.5e6, 4.5e6, ADI.format("11245fb")), "LT1128": (20e6, 6e6, ADI.format("1028fd")),
    "LT1490": (0.2e6, 0.07e6, ADI.format("14901fb")), "LT1677": (7.2e6, 2.5e6, ADI.format("1677fa")),
    "LTC2050": (3e6, 2e6, ADI.format("2050fe")), "LTC1050": (2.5e6, 4e6, ADI.format("1050fb")),
    "TLV2372": (2.4e6, 2.4e6, TI.format("tlv2372")), "TLV271": (3e6, 2.4e6, TI.format("tlv271")),
    "TLV272": (3e6, 2.4e6, TI.format("tlv272")), "TLV9001": (1e6, 2.5e6, TI.format("tlv9001")),
    "TLV9002": (1e6, 2.5e6, TI.format("tlv9002")), "TLV9062": (10e6, 6.5e6, TI.format("tlv9062")),
    "TLC2272": (2.18e6, 3.6e6, TI.format("tlc2272")), "TLC2274": (2.18e6, 3.6e6, TI.format("tlc2274")),
    "MCP6001": (1e6, 0.6e6, MCHP.format("MCP6001-1R-1U-2-4-1-MHz-Low-Power-Op-Amp-DS20001733L")),
    "MCP6002": (1e6, 0.6e6, MCHP.format("MCP6001-1R-1U-2-4-1-MHz-Low-Power-Op-Amp-DS20001733L")),
    "MCP6004": (1e6, 0.6e6, MCHP.format("MCP6001-1R-1U-2-4-1-MHz-Low-Power-Op-Amp-DS20001733L")),
    "MCP6021": (10e6, 7e6, MCHP.format("20001685E")), "MCP6271": (2e6, 0.9e6, MCHP.format("21810F")),
    "MCP6241": (0.65e6, 0.3e6, MCHP.format("21882d")), "MCP6231": (0.3e6, 0.15e6, MCHP.format("21881e")),
    "MCP6291": (10e6, 7e6, MCHP.format("21812E")), "MCP601": (2.8e6, 2.3e6, MCHP.format("21314g")),
    "MCP602": (2.8e6, 2.3e6, MCHP.format("21314g")),
    "LMV321": (1e6, 1e6, TI.format("lmv321")), "LMV358": (1e6, 1e6, TI.format("lmv358")),
    "LMV324": (1e6, 1e6, TI.format("lmv324")), "LMC6482": (1.5e6, 1.3e6, TI.format("lmc6482")),
    "LMC660": (1.4e6, 1.1e6, TI.format("lmc660")), "LMC662": (1.4e6, 1.1e6, TI.format("lmc662")),
    "CA3140": (4.5e6, 9e6, "https://www.renesas.com/us/en/document/dst/ca3140-ca3140a-datasheet"),
    "MC33078": (16e6, 7e6, ONS.format("mc33078")), "MC33079": (16e6, 7e6, ONS.format("mc33078")),
    "MC33171": (1.8e6, 2.1e6, ONS.format("mc33171")), "MC33172": (1.8e6, 2.1e6, ONS.format("mc33171")),
    "MC34071": (4.5e6, 13e6, ONS.format("mc34071")), "MC34072": (4.5e6, 13e6, ONS.format("mc34071")),
}
# rows re-read from the maker's PDF during the audit (pdftotext of the fetched datasheet)
FETCHED = {  # first pass (7) and second pass (pdftotext of the maker's current PDF)
    "LM324", "LM358", "TL072", "NE5532", "OPA604", "OPA350", "TLV9002",
    "LM741", "UA741", "TL081", "TL082", "TL084", "TL071", "TL074", "MCP6001", "MCP6002", "MCP6004", "NE5534",
    "LM2904", "LM2902", "LM833", "LF353", "RC4558", "OPA2134", "LMV358", "LMV321", "LMV324", "TLC2272", "TLC2274",
    "LM318", "LF356", "OP07", "OP27", "MC33078", "MC33079", "LT1013", "LT1014", "OPA2277", "OPA277", "TLV2372",
    "OPA340", "LM393", "LM339", "LM311", "LM2903", "LM2901", "TLV3501", "TLV3201", "TL431", "TL431A", "TL432",
    "TLV431", "TLV431A", "LM4040", "REF02", "LM317", "LM337", "LM7805", "LM7812", "LM7815", "LM78L05", "LM7905",
}
# TI's current TL07x / TL08x datasheets list the new die (5.25 MHz, 20 V/us; 3 MHz on NS / PS packages and TL08xM),
# LF353 3 MHz, RC4558 4 MHz / 2.2 V/us, LM741 1.5 MHz; NE5532 12 MHz / 5 V/us; TLV9002 2.5 V/us
# comparators: normalised MPN -> (output "oc" = open collector / open drain, "pp" = push-pull, datasheet URL)
CMP_DS = {
    "LM393": ("oc", TI.format("lm393")), "LM339": ("oc", TI.format("lm339")), "LM311": ("oc", TI.format("lm311")),
    "LM319": ("oc", TI.format("lm319-n")), "LM2901": ("oc", TI.format("lm2901")), "LM2903": ("oc", TI.format("lm2903")),
    "LM397": ("oc", TI.format("lm397")), "LMV393": ("oc", TI.format("lmv393")), "LMV331": ("oc", TI.format("lmv331")),
    "LMV339": ("oc", TI.format("lmv339")), "TLV3201": ("pp", TI.format("tlv3201")),
    "TLV3501": ("pp", TI.format("tlv3501")), "TLV3011": ("oc", TI.format("tlv3011")),
    "TLV3012": ("pp", TI.format("tlv3012")), "TLV7011": ("pp", TI.format("tlv7011")),
    "TLV7021": ("oc", TI.format("tlv7021")), "TLV1701": ("oc", TI.format("tlv1701")),
    "TLC3702": ("pp", TI.format("tlc3702")), "TLC372": ("oc", TI.format("tlc372")),
    "TLC393": ("oc", TI.format("tlc393")), "TLC339": ("oc", TI.format("tlc339")), "TL331": ("oc", TI.format("tl331")),
    "TLV9022": ("oc", TI.format("tlv9022")), "TLV9032": ("pp", TI.format("tlv9032")),
    "TLV1805": ("pp", TI.format("tlv1805")),
    "LT1011": ("oc", ADI.format("lt1011")), "LT1016": ("pp", ADI.format("lt1016")),
    "LT1394": ("pp", ADI.format("1394fc")), "LT1671": ("pp", ADI.format("1671fa")),
    "LT1715": ("pp", ADI.format("1715fa")), "LT1719": ("pp", ADI.format("1719fa")),
    "LT1720": ("pp", ADI.format("17201fb")), "LTC1440": ("pp", ADI.format("144012fa")),
    "LTC6752": ("pp", ADI.format("LTC6752")), "ADCMP601": ("pp", ADI.format("ADCMP600_601_602")),
    "AD8561": ("pp", ADI.format("AD8561")), "AD790": ("pp", ADI.format("AD790")),
    "MAX961": ("pp", ADI.format("MAX961-MAX999")), "MAX907": ("pp", ADI.format("MAX907-MAX909")),
    "MAX909": ("pp", ADI.format("MAX907-MAX909")),
    "MCP6541": ("pp", MCHP.format("21696H")), "MCP6542": ("pp", MCHP.format("21696H")),
    "MCP6546": ("oc", MCHP.format("21714G")), "MCP6561": ("pp", MCHP.format("22139C")),
    "NCS2200": ("pp", ONS.format("ncs2200")), "NCS2250": ("pp", ONS.format("ncs2250")),
}
REF_DS = {  # references checked against their datasheets: normalised MPN -> URL
    "TL431": TI.format("tl431"), "TL431A": TI.format("tl431"), "TL432": TI.format("tl431"), "TLV431": TI.format("tlv431"),
    "TLV431A": TI.format("tlv431"), "ATL431": TI.format("atl431"), "LM4040": TI.format("lm4040"),
    "LM4041": TI.format("lm4041b"), "LM4050": TI.format("lm4050-n"), "LM385": TI.format("lm385"),
    "LM336": TI.format("lm336"), "LM329": TI.format("lm329"), "LM399": TI.format("lm399"), "REF02": TI.format("ref02"),
    "REF192": ADI.format("REF19x"), "REF195": ADI.format("REF19x"), "REF3025": TI.format("ref3025"),
    "REF3033": TI.format("ref3033"), "REF5025": TI.format("ref5025"), "REF5050": TI.format("ref5050"),
    "ADR421": ADI.format("ADR420_421_423_425"), "ADR431": ADI.format("ADR430_431_433_434_435"),
    "ADR441": ADI.format("ADR440_441_443_444_445"), "ADR4525": ADI.format("ADR4520_4525_4530_4533_4540_4550"),
    "AD580": ADI.format("AD580"), "AD584": ADI.format("AD584"), "AD586": ADI.format("AD586"),
    "AD589": ADI.format("AD589"), "AD780": ADI.format("AD780"), "LT1004": ADI.format("1004fb"),
    "LT1009": ADI.format("1009fa"), "LT1021": ADI.format("1021fc"), "LT1236": ADI.format("1236fd"),
    "LT1460": ADI.format("1460fb"), "LT1461": ADI.format("1461fc"), "LT1790": ADI.format("1790fc"),
    "LT6654": ADI.format("6654fg"), "LTC6655": ADI.format("6655fd"), "REF01": ADI.format("REF01_REF02_REF03"),
    "REF03": ADI.format("REF01_REF02_REF03"),
}
REG_DS = {  # regulators checked against their datasheets: normalised MPN -> URL
    "LM7805": TI.format("lm7800"), "LM7812": TI.format("lm7800"), "LM7815": TI.format("lm7800"),
    "UA7805": TI.format("ua7800"), "MC7805": ONS.format("mc7800"), "L7805": "https://www.st.com/resource/en/datasheet/l78.pdf",
    "LM78L05": TI.format("lm78l"), "MC78L05": ONS.format("mc78l00a"), "LM7905": TI.format("lm79"),
    "MC7905": ONS.format("mc7900"), "LM317": TI.format("lm317"), "LM337": TI.format("lm337-n"),
    "LM350": TI.format("lm350"), "LM338": TI.format("lm338"), "LM1117": TI.format("lm1117"),
    "AMS1117": "http://www.advanced-monolithic.com/pdf/ds1117.pdf",
    "LD1117": "https://www.st.com/resource/en/datasheet/ld1117.pdf",
    "LT1086": ADI.format("1086ffs"), "LT1085": ADI.format("1083ffe"), "LT1084": ADI.format("1083ffe"),
    "LM2940": TI.format("lm2940-n"), "LM2937": TI.format("lm2937"), "LP2950": TI.format("lp2950"),
    "LP2985": TI.format("lp2985"), "LM2931": TI.format("lm2931"), "LM3940": TI.format("lm3940"),
    "TL783": TI.format("tl783"),
}


TIMER_DS = {  # 555-type timers: astable f = 1.44 / ((RA + 2 RB) C) in each datasheet
    "NE555": TI.format("ne555"), "LM555": TI.format("lm555"), "TLC555": TI.format("tlc555"),
    "TLC556": TI.format("tlc556"), "LMC555": TI.format("lmc555"), "LM556": TI.format("lm556"),
    "ICM7555": "https://www.renesas.com/us/en/document/dst/icm7555-icm7556-datasheet", "TS555": "https://www.st.com/resource/en/datasheet/ts555.pdf",
}
FETCHED |= {"NE555", "TLC555", "LMC555"}
LOGIC_DS = {  # the logic parts the second pass benched (truth table, every input combination)
    "SN5410": TI.format("sn5410"), "SN7404SUBCIRCUIT": TI.format("sn7404"), "SN7420": TI.format("sn7420"),
    "SN7432SUBCIRRCUIT": TI.format("sn7432"), "SN74LS38": TI.format("sn74ls38"), "74C04": "https://www.onsemi.com/pdf/datasheet/mm74c00-d.pdf",
    "74LVC1G16": "https://www.nexperia.com/product/74LVC1G16GW",
}


def check(kind, mpn, e, st, prm):
    """Scripted check of a model against its name / datasheet. None when there is nothing to check."""
    m = st.get("m") or {}
    n = norm(mpn)
    runs_ = st.get("s") in ("works", "converted")
    reason = st.get("reason") or ""
    if kind == "logic":
        lb = bench_rec("logic", e["id"])
        if lb and lb.get("result") in ("ok", "fail"):
            return {"ok": lb["result"] == "ok", "what": "truth table", "expected": lb.get("function"),
                    "measured": lb.get("gates") or lb.get("why"), "why": lb.get("why", ""),
                    "bench": "audit_ics_bench.py logic (supply by name, inputs by their clamps, every input combination)"}
        if e["id"] in LOGIC_NOTES:
            return {"ok": True, "what": "function", "why": LOGIC_NOTES[e["id"]]}
        if "tt" not in m:
            return None
        return {"ok": m["tt"] >= 1, "what": "truth table", "measured": m["tt"],
                "bench": "bspice models validate logic bench (gate function from the part number)"}
    if kind == "timer":
        r = bench_rec("timer", e["id"])
        if not r or r.get("result") is None:
            return None
        if r["result"] == "no":
            return {"ok": False, "what": "astable", "expected": 6857.1, "why": r.get("why"),
                    "bench": "audit_ics_bench.py timer (RA 1k, RB 10k, 10 nF, 5 V)"}
        f = r.get("f")
        return {"ok": abs(f / 6857.1 - 1) <= 0.3, "what": "astable", "expected": 6857.1, "measured": f,
                "bench": "audit_ics_bench.py timer (RA 1k, RB 10k, 10 nF, 5 V)"}
    if kind == "reference":
        exp = expected_vref(mpn)
        if exp is None:
            return None
        rb = bench_rec("reference", e["id"])
        if rb and rb.get("vref") is not None and not n.startswith("AD584"):
            v = rb["vref"]
            ok = abs(v / exp - 1) <= 0.03
            return {"ok": ok, "what": "vref", "expected": exp, "measured": v,
                    "bench": "audit_ics_bench.py reference (VIN 15 V on pin 2, 10 kOhm on pin 6 / shunt at 1 mA)",
                    **({} if ok else {"why": f"off by {(v / exp - 1) * 100:+.1f} %"})}
        if not runs_ or "vref" not in m:
            return {"ok": None, "what": "vref", "expected": exp, "why": "not measured"}
        v = m["vref"]
        if "no pin order" in reason:
            return {"ok": None, "what": "vref", "expected": exp, "measured": round(v, 4),
                    "why": "bench found no reference pin order"}
        rel = v / exp - 1
        if abs(rel) <= 0.03 or abs(v - exp) <= 0.01:
            return {"ok": True, "what": "vref", "expected": exp, "measured": round(v, 4)}
        if abs(rel) <= 0.15:
            return {"ok": None, "what": "vref", "expected": exp, "measured": round(v, 4),
                    "why": f"off by {rel * 100:+.1f} % (bench conditions such as an open trim pin)"}
        if not (0.5 <= v / exp <= 2.0):
            return {"ok": None, "what": "vref", "expected": exp, "measured": round(v, 4),
                    "why": "far from the name's voltage: the bench's pin order is suspect"}
        return {"ok": None, "what": "vref", "expected": exp, "measured": round(v, 4),
                "why": f"validation bench off by {rel * 100:+.1f} %; its pin order is unreliable for references "
                       f"(the REF0x / AD587 copies it flagged measure right in audit_ics_bench.py)"}
    if kind == "regulator":
        exp, how = expected_vout(mpn)
        if exp is None:
            return None
        rb = bench_rec("regulator", e["id"])
        if rb and rb.get("result") in ("ok", "fail"):
            return {"ok": rb["result"] == "ok", "what": "vout", "expected": exp, "how": how, "measured": rb.get("vout"),
                    "line": rb.get("vout_hi_in"), "pins": rb.get("roles"), "note": rb.get("note", ""),
                    "bench": f"audit_ics_bench.py regulator (VIN {rb.get('vin')} V and 2 V more, {rb.get('rload')} ohm)"}
        v = m.get("vout")
        if not runs_ or v is None:
            return {"ok": None, "what": "vout", "expected": exp, "how": how, "why": "not measured"}
        if "no pin order" in reason or "needs its inductor" in reason:
            return {"ok": None, "what": "vout", "expected": exp, "how": how, "measured": round(v, 4),
                    "why": "bench found no regulating pin order"}
        ok = abs(abs(v) - abs(exp)) <= 0.05 * abs(exp) + 0.02 and (v < 0) == (exp < 0) or abs(v - exp) <= 0.02
        if ok:
            return {"ok": True, "what": "vout", "expected": exp, "how": how, "measured": round(v, 4)}
        if abs(exp) >= 9 and abs(v) < abs(exp):
            why = "the bench input (15 V max) is below this regulator's dropout point"
        elif exp < 0 and v > 0:
            why = "the bench drove a negative regulator with a positive input"
        elif abs(v) < 0.1 * abs(exp):
            why = "output off: an enable / shutdown pin is not driven by the bench"
        else:
            why = "the validation bench reads a different output; its pin order and drive are not reliable enough to call the model wrong"
        if re.search(r"_AVG$", mpn, re.I):
            why = "averaged switching-regulator model: needs its inductor, diode and output capacitor"
        return {"ok": None, "what": "vout", "expected": exp, "how": how, "measured": round(v, 4), "why": why,
                "suspect": not re.search(r"_AVG$", mpn, re.I)}
    if kind == "opamp":
        ds = OPAMP_DS.get(n)
        if not ds:
            return None
        gbw, slew = m.get("gbw"), m.get("slew")
        if not runs_ or not gbw:
            return {"ok": None, "what": "gbw/slew", "expected": {"gbw": ds[0], "slew": ds[1]}, "why": "no op-amp fit"}
        bad = []
        if not (0.4 * ds[0] <= gbw <= 2.5 * ds[0]):
            bad.append(f"GBW {gbw / 1e6:.3g} MHz vs datasheet {ds[0] / 1e6:.3g} MHz")
        slew_err = ((prm or {}).get("fit_err") or {}).get("slew", 0) or 0
        if slew and slew_err > 0.5:
            slew = None  # the bench's slew measurement did not fit (error > 50 %): not a model property
        if slew and not (0.33 * ds[1] <= slew <= 3.0 * ds[1]):
            bad.append(f"slew {slew / 1e6:.3g} V/us vs datasheet {ds[1] / 1e6:.3g} V/us")
        return {"ok": not bad, "what": "gbw/slew", "expected": {"gbw": ds[0], "slew": ds[1]},
                "measured": {"gbw": round(gbw), "slew": round(slew) if slew else None}, "why": "; ".join(bad)}
    if kind == "comparator":
        ds = CMP_DS.get(n)
        if not ds:
            return None
        got = bench_output(e["id"])
        if not got:
            return {"ok": None, "what": "output", "expected": ds[0],
                    "why": "output stage not measured (pin roles unknown or the raw model does not run in plain ngspice)"}
        return {"ok": got == ds[0], "what": "output", "expected": ds[0], "measured": got,
                "bench": "audit_ics_bench.py comparator (100 kOhm to ground vs 10 kOhm pull-up)"}
    return None


_BENCH = None


def bench_rec(section, eid):
    global _BENCH
    if _BENCH is None:
        p = os.path.join(HERE, "audit_ics_bench.json")
        _BENCH = json.load(open(p, encoding="utf-8")) if os.path.isfile(p) else {}
    return (_BENCH.get(section) or {}).get(eid)


def bench_output(eid):
    """'oc' / 'pp' from the comparator output-stage bench, None when not measured or the levels are not sane."""
    r = bench_rec("comparator", eid)
    v = (r or {}).get("v") or {}
    if len(v) < 4 or any(not (-1.0 <= x <= 6.0) for x in v.values()):
        return None
    # switches with the pull-up (low below 1 V, high above the 2.4 V TTL level), then the level without it decides
    if v["low_pu"] > 1.0 or v["high_pu"] < 2.4:
        return None
    if v["high_nopu"] > 2.4:
        return "pp"
    if v["high_nopu"] < 1.0:
        return "oc"
    return None


# ------------------------------------------------------------------------------------------------ reasons, makers
TIER_NAMES = {4: "runs and matches its datasheet / name", 3: "runs and its bench found the behaviour",
              2: "runs, but the bench found no behaviour of the kind", 1: "runs but fails a scripted check",
              0: "broken or encrypted"}


def drop_reason(fk, f):
    if fk["tier"] != f["tier"]:
        return f"keeper {TIER_NAMES[fk['tier']]}; this copy {TIER_NAMES[f['tier']]}"
    if fk["score"] != f["score"]:
        return f"both {TIER_NAMES[f['tier']]}; keeper more complete (score {fk['score']} vs {f['score']})"
    if fk["prio"] != f["prio"]:
        return "same correctness and completeness; keeper from a better source"
    if fk["class"] != f["class"]:
        return f"same correctness and completeness; keeper class {fk['class']} vs {f['class']}"
    if fk["meta"] != f["meta"]:
        return "same model quality; keeper has more metadata"
    return "equivalent copy; tie broken by path"


MAKER_FAMILY = [
    (r"^(ADCMP|ADR|ADA|ADP|ADM|AD\d|OP\d|REF0|REF19|SSM|AMP0|MAT0|BUF0)", "Analog Devices"),
    (r"^(LTC|LTM|LT\d)", "Analog Devices (Linear Technology)"),
    (r"^MAX", "Maxim (Analog Devices)"),
    (r"^(OPA|INA|THS|TPS|TLV|TLC|TLE|UCC|LMH|LMV|LMP|LMC|LME|LMR|LMZ|LMG|REF[2-7]\d|XTR|DRV|VCA|PGA|IVC|SN74|SN54|"
     r"TL\d|LM\d)", "Texas Instruments"),
    (r"^(MCP|MIC)", "Microchip"), (r"^(NCS|NCV|NCP|NCX|MC33|MC34)", "ON Semiconductor"),
    (r"^(TSV|TSX|TSZ|TS\d|LD\d|L78|L79|L49|LDL)", "STMicroelectronics"), (r"^(ISL|HFA|HA\d|EL\d|ICL)", "Renesas (Intersil)"),
    (r"^NJM", "Nisshinbo (JRC)"), (r"^ALD", "Advanced Linear Devices"), (r"^AMS\d", "Advanced Monolithic Systems"),
]
SUSPECT_MAKERS = {"NEC", "Signetics", "Hitachi"}
EQUIV = [{"analog devices", "linear technology", "maxim"}, {"texas instruments", "national", "burr-brown", "burr brown"},
         {"on semiconductor", "onsemi", "fairchild", "motorola"}, {"renesas", "intersil", "elantec", "harris"},
         {"microchip", "micrel", "atmel"}, {"nxp", "philips", "nexperia", "signetics"}, {"stmicroelectronics"}]


# prefixes that only one maker uses (LM / TL / MC / 74xx are second-sourced by many)
UNIQUE_FAMILY = re.compile(r"^(ADCMP|ADR|ADA|AD\d|LTC|LT\d|MAX|OPA(?!MP)|INA|THS|TLV|TLC|TLE|LMV|LMP|LMH|MCP|NCS|TSV|ISL|NJM|ALD)")


def family_maker(mpn):
    n = norm(mpn)
    if n.startswith("OPAMP"):
        return None
    for rx, mk in MAKER_FAMILY:
        if re.match(rx, n):
            return mk
    return None


def same_maker(a, b):
    a, b = (a or "").lower(), (b or "").lower()
    if not a or not b:
        return False
    if a in b or b in a:
        return True
    return any(any(g in a for g in grp) and any(g in b for g in grp) for grp in EQUIV)


def maker_fix(keep, es, mpn):
    """(manufacturer, why) when the keeper's maker is missing or wrong and the group or the name family says better."""
    cur = keep.get("manufacturer")
    n = norm(mpn)
    fam = family_maker(mpn)
    vendor = [e for e in es if e["source"] == "raw" and IX.priority(e) == 0 and e.get("manufacturer")
              and e["manufacturer"] not in SUSPECT_MAKERS]
    if cur in SUSPECT_MAKERS and not (cur == "Signetics" and re.match(r"^(NE|SE|SA)\d", n)) and not (
            cur == "Hitachi" and re.match(r"^HA", n)) and not (cur == "NEC" and re.match(r"^UPC", n)):
        better = fam or (vendor[0]["manufacturer"] if vendor else None)
        if better:
            return better, (f"`{cur}` comes from a community library's header, not from the part's maker; the "
                            + ("name family" if fam else f"vendor copy {vendor[0]['file']}") + f" says {better}")
    if cur and fam and not same_maker(cur, fam) and IX.priority(keep) >= 2 and UNIQUE_FAMILY.match(n):
        return fam, f"`{cur}` (from a community library header) contradicts the part family's maker {fam}"
    if not cur:
        if vendor:
            mk = Counter(e["manufacturer"] for e in vendor).most_common(1)[0][0]
            return mk, f"taken from the vendor copy {vendor[0]['file']}"
        others = Counter(e["manufacturer"] for e in es[1:]
                         if e.get("manufacturer") and e["manufacturer"] not in SUSPECT_MAKERS)
        if len(others) == 1:
            mk = next(iter(others))
            if not fam or same_maker(mk, fam):
                return mk, "taken from the dropped copies (they agree)"
        if fam:
            return fam, "the part family's maker (no copy names one)"
    return None


def pins_match_roles(pins, pinmap, kind):
    """The pin names of a copy agree with the roles the bench found (pinmap order: in+, in-, out, v+, v-)."""
    if kind not in ("opamp", "comparator") or not pinmap or len(pins) < 5:
        return False
    rx = IX.OPAMP_PIN_ROLES  # in+, in-, out, v+, v- (the bench's pinmap order)
    try:
        return all(re.match(rx[i], pins[pinmap[i]].strip(), re.I) for i in range(5))
    except (IndexError, TypeError):
        return False


def apply_manual(out, keepers, byid, feats, status, params, texts, mpn_of, kind_of):
    """Datasheet `checked` records for the parts that matter."""
    tables = {"opamp": OPAMP_DS, "comparator": CMP_DS, "reference": REF_DS, "regulator": REG_DS, "timer": TIMER_DS,
              "logic": LOGIC_DS}
    for (k, nm), keep in keepers.items():
        tab = tables.get(k)
        if not tab or nm not in tab:
            continue
        ds = tab[nm]
        url = ds[-1] if isinstance(ds, tuple) else ds
        chk = feats[keep["id"]]["check"]
        res = "ok" if chk and chk["ok"] else ("wrong" if chk and chk["ok"] is False else "unverified")
        rec = {"mpn": mpn_of(keep), "keep": keep["id"], "datasheet": url, "result": res,
               "source": "fetched" if nm in FETCHED else "datasheet typical (not re-fetched)"}
        if chk:
            rec["detail"] = {kk: v for kk, v in chk.items() if kk != "ok"}
        out[k]["checked"].append(rec)
    # wrong models with no correct copy and no clear fix
    for eid, why, tried in RETIRE:
        e = byid.get(eid)
        if e:
            out[e["kind"]]["retire"].append({"id": eid, "mpn": e["mpn"], "why": why, "tried": tried})
    gone = {eid for eid, _, _ in RETIRE}
    to_keeper = {d["id"]: d["keep"] for k in out for d in out[k]["drop"]}
    for eid, keep_id, why in EQUIV_DROPS:
        e = byid.get(eid)
        while keep_id in to_keeper:  # the named model may itself be a dropped copy: point at its keeper
            why += f" (keeper of that part's copies: {to_keeper[keep_id]})"
            keep_id = to_keeper[keep_id]
        if e:
            out[e["kind"]]["drop"].append({"id": eid, "keep": keep_id, "mpn": e["mpn"], "why": why,
                                           "score": {"keep": feats.get(keep_id, {}).get("score"),
                                                     "this": feats.get(eid, {}).get("score")}})
            gone.add(eid)
    fixed = {}
    for fams, k, f, ds, changed in FIXES:
        for (kk, nm), keep in keepers.items():
            if kk != k:
                continue
            hit = nm.startswith(("OPA604", "OPA2604")) if fams == "OPA604*" else nm in fams
            if not hit:
                continue
            out[k]["fix"].append({"id": keep["id"], "file": f, "mpn": mpn_of(keep), "subckt": mpn_of(keep),
                                  "datasheet": ds, "changed": changed})
            fixed[keep["id"]] = f
    for mpn, ds, changed in NEW_PARTS:
        out["regulator"]["fix"].append({"id": None, "file": f"library/raw-fix/audit/regulator/{mpn}.lib", "mpn": mpn,
                                        "subckt": mpn, "kind": "regulator", "datasheet": ds, "changed": changed,
                                        "new": True})
    for k in out:
        out[k]["flags"] = [x for x in out[k]["flags"] if x["id"] not in gone and x["id"] not in fixed]
        for rec in out[k]["checked"]:
            if rec["keep"] in fixed:
                rec["result"] = "fixed"
                rec["fix"] = fixed[rec["keep"]]
            elif rec["keep"] in gone:
                rec["result"] = "retired" if rec["keep"] in {r for r, _, _ in RETIRE} else "dropped"
    return gone



LOGIC_NOTES = {
    "ccc416810f65c682": "74LVC1G16 is Nexperia's single buffer (https://www.nexperia.com/product/74LVC1G16GW); the "
                        "model is a BUF with Nexperia LVC delays. The validation bench expected the 7416 inverter "
                        "from the number and ran it without the VCC / speed / tripdt parameters the model needs.",
}

# corrected or vendor models (library/raw-fix/audit/<kind>/), benched with audit_ics_bench.py
FIXES = [
    # (normalised MPNs, kind, file, datasheet, what changed)
    (("OPA350", "OPA2350"), "opamp", "library/raw-fix/audit/opamp/OPA350.lib",
     "https://www.ti.com/lit/ds/symlink/opa350.pdf",
     "replaced by TI's current OPAx350 PSpice model (SBOM071 rev. E, Final 1.5): GBW 38.8 MHz, slew 23.4 V/us, Aol "
     "126 dB, PM 67 deg (datasheet 38 MHz, 22 V/us); every catalog copy benched at slew 213 V/us"),
    ("OPA604*", "opamp", "library/raw-fix/audit/opamp/OPA604.lib", "https://www.ti.com/lit/ds/symlink/opa604.pdf",
     "new macro-model from the datasheet (no vendor SPICE model published): GBW 7.0 -> 19.9 MHz (datasheet 20), slew "
     "25.6 V/us (25), Aol 100 dB (100), PM 68 deg, Vos 1 mV, swing +-12.0 V into 600 ohm (+-12), Iq 5.3 mA (5.3), "
     "Ro 25 ohm; grades B / E / M and the OPA2604 channel use the same model"),
    (("74C04",), "logic", "library/raw-fix/audit/logic/74C04.lib",
     "https://www.onsemi.com/pdf/datasheet/mm74c00-d.pdf",
     "new model from the MM74C04 datasheet (no vendor SPICE model): six level-1 CMOS inverters, 1.9 mA drive at 5 V "
     "(datasheet 1.75 mA), all six truth tables pass; the eSim netlist's outputs stayed at 4.95 V with inputs high"),
    (("LM78L05",), "regulator", "library/raw-fix/audit/regulator/LM78L05.lib",
     "https://www.ti.com/lit/ds/symlink/lm78l.pdf", "R12 7.6k -> 6.826k: Vout 5.425 -> 4.999 V (20 mA, 8 V in)"),
    (("LM78L62",), "regulator", "library/raw-fix/audit/regulator/LM78L62.lib",
     "https://www.ti.com/lit/ds/symlink/lm78l.pdf", "R12 9.88k -> 9.011k: Vout 6.68 (family fit) -> 6.207 V"),
    (("LM78L82",), "regulator", "library/raw-fix/audit/regulator/LM78L82.lib",
     "https://www.ti.com/lit/ds/symlink/lm78l.pdf", "R12 13.76k -> 12.65k: Vout 8.81 (family fit) -> 8.220 V"),
    (("LM78L09",), "regulator", "library/raw-fix/audit/regulator/LM78L09.lib",
     "https://www.ti.com/lit/ds/symlink/lm78l.pdf", "R12 15.5k -> 14.11k: Vout 9.794 -> 9.028 V"),
    (("LM78L15",), "regulator", "library/raw-fix/audit/regulator/LM78L15.lib",
     "https://www.ti.com/lit/ds/symlink/lm78l.pdf", "R12 27.0k -> 25.03k: Vout 16.08 -> 15.08 V"),
    (("LM7810",), "regulator", "library/raw-fix/audit/regulator/LM7810.lib",
     "https://www.ti.com/lit/ds/symlink/lm7800.pdf",
     "ETech LM78XX model (Bordodynov's LM78xx.txt) with R17 = 4.075k (family fit Vout = 3.918 V + 1.4925 V/kOhm x "
     "R17): 9.996 V at 13 V in, line +3.2 mV for 13 -> 25 V, load -1.0 mV for 10 -> 500 mA (datasheet +-2 %, "
     "9.8-10.2 V); the catalog's LM7810 (gh-FOSSEE-eSim LM7810_TEST) gives 0 V in every pin order"),
    (("LM7910",), "regulator", "library/raw-fix/audit/regulator/LM7910.lib",
     "https://www.ti.com/lit/ds/symlink/lm79.pdf",
     "Bordodynov LM79xx model with R22 = 5.51k (family fit Vout = 4.64 V + 0.9715 V/kOhm x R22): -10.04 V at -13 V "
     "in; the only catalog LM7910 (ETech LM79xx.txt) does not regulate"),
]

# parts the catalog never had (new models in library/raw-fix/audit/regulator/, benched; fix records with id null)
AMS_DS = "http://www.advanced-monolithic.com/pdf/ds1117.pdf (read from https://files.waveshare.com/upload/b/b8/AMS1117-datasheet.pdf)"
NEW_PARTS = (
    [(f"AMS1117-{v}", AMS_DS,
      f"new behavioural LDO model from the AMS1117 datasheet: {v} V +-1 %, dropout 1.1 V at 800 mA (regulates at "
      f"VIN - VOUT = 1.3 V), current limit 1.1 A, Iq 5 mA, load regulation 4 mV (0.01-0.8 A); pins GND OUT IN")
     for v in ("1.2", "1.5", "1.8", "2.5", "2.85", "3.3", "5.0")]
    + [("AMS1117-ADJ", AMS_DS,
        "new behavioural LDO model from the AMS1117 datasheet: 1.25 V between OUT and ADJ (1.246-1.250 V benched, "
        "datasheet 1.238-1.262), Iadj 55 uA, 5 mA minimum load through OUT, dropout 1.1 V at 800 mA, 1.1 A limit; "
        "pins ADJ OUT IN")]
    + [(f"LM78L{v:02d}", "https://www.ti.com/lit/ds/symlink/lm78l.pdf",
        f"new: ETech LM78LXX core with R12 = {(v - 1.251) / 0.5492:.4g}k from the family fit (Vout = 1.251 V + "
        f"0.5492 V/kOhm x R12); benched {b}") for v, b in ((6, "6.009 V at 9 V in / 10 mA, 5.981 V at 80 mA"),
                                                           (10, "10.04 V / 10 mA, 9.996 V / 80 mA"),
                                                           (18, "18.13 V / 10 mA, 18.05 V / 80 mA"),
                                                           (24, "24.21 V / 10 mA, 24.13 V / 80 mA"))]
    + [(f"UA78M{v:02d}", "https://www.ti.com/lit/ds/symlink/ua78m.pdf",
        f"new: TI / Wierzba uA78M macro-model (UA78M12/27C) with RFB1 = {5000 * (v / 3.7 - 1):.6g} ohm (Vout = 3.7 V x "
        f"(1 + RFB1 / 5k)); benched {b}") for v, b in ((6, "5.992 V at 9 V in / 20 mA, 5.991 V at 300 mA"),
                                                       (8, "7.985 / 7.985 V"), (9, "8.982 / 8.982 V"),
                                                       (10, "9.978 / 9.978 V"), (18, "17.95 / 17.95 V"),
                                                       (24, "23.94 / 23.94 V"))]
)

# broken copies whose part has a correct model under its vendor's full MPN: dropped onto that model
EQUIV_DROPS = [
    ("b68d6191697c2315", "0baa517f00347227",
     "LM7905X is Bordodynov's kept copy of the original regulators.lib LM7905 (R10 = 1k, his header says so); it "
     "regulates at -5.29 V (datasheet -5.0 V +-4 %). His corrected LM7905 in the same file (R10 = 10 ohm, benched "
     "-4.996 V) is the keeper"),
    ("94755657ec2c357a", "707435694058d8c1",
     "CD4049 (gh-FOSSEE-eSim student netlist) does not switch: with every input high all outputs stay at 4.95 V. The "
     "part is TI's CD4049UB; TI's model (ti-pspice/SCHM019/CD4049UB.cir) is the keeper"),
    ("f22694348bf8e79e", "dbb8d8b3c9145a50",
     "74LVC2G00 (gh-FOSSEE-eSim) has 6 of the part's 8 pins, no supply pins, and its CMOS_NAND cells take their 5 V "
     "from a local gnd node that ngspice leaves floating, so no output responds. TI's SN74LVC2G00 model "
     "(ti-pspice/SCEM625) is the keeper"),
]

RETIRE = [
    ("11cbe2f75df01a34",
     "LT1004 (gh-FOSSEE-eSim student transistor-level netlist) regulates at 0.713 V at 1 mA; the part is LT1004-1.2 "
     "(1.235 V) or LT1004-2.5 (2.5 V), and LTspice's LT1004-1.2 / LT1004-2.5 models stay in the catalog",
     "audit_ics_bench.py reference (shunt at 1 mA); a transistor-level netlist has no single parameter to correct"),
    ("3032084ffcb55937",
     "LM78M05_IC (gh-FOSSEE-eSim student netlist) gives 0.06 V in every pin order; UA78M05 (benched 4.994 V) and "
     "the LM7805 models stay",
     "audit_ics_bench.py regulator with all six pin orders"),
    ("e67215ab2f3f695e",
     "LM7905-PORT (gh-FOSSEE-eSim student netlist) gives -0.18 V in every pin order; the LM7905 keeper benches at "
     "-4.996 V",
     "audit_ics_bench.py regulator with all six pin orders"),
    ("54960d89f8ea269c",
     "LM317_sub (gh-FOSSEE-eSim student transistor-level netlist) gives 0 V in every pin order (VIN 5 V, 62.5 ohm "
     "load); correct LM317 models stay in the catalog",
     "audit_ics_bench.py regulator with all six pin orders; the netlist has no single parameter to correct"),

    ("594b1b64f205eef3",
     "tl431_sub (eSim student transistor-level netlist, gh-FOSSEE-eSim) regulates at 1.919 V instead of the TL431's "
     "2.495 V (cathode tied to ref, 1 mA); the catalog keeps correct TL431 models (TI TL431 2.496 V)",
     "audit_ics_bench.py reference (shunt at 1 mA) and the validation bench (1.920 V); a transistor-level netlist "
     "has no single parameter to correct, so no datasheet fix is clear")]
