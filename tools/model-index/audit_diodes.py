#!/usr/bin/env python3
"""Overnight model audit (2026-10-31), agent A: diode, zener, schottky, led.

Reads the catalog shards (models-<kind>.json, model-status/<kind>.json, model-params/<kind>.json) and the model files
they point to, and writes tools/model-index/audit/<kind>.json in the format of project notes:
one entry per normalised MPN (A-Z0-9, upper case), the keeper being the most correct and then the most complete copy.

It never writes into ui/public/catalog. Usage:

    python tools/model-index/audit_diodes.py <kind> [--fixes library/raw-fix/audit/<kind>/SOURCES.json]

Datasheet checks and fixes are listed in tools/model-index/audit_diodes_specs.py (spec tables, datasheet URLs).
"""
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
CAT = os.path.join(REPO, "ui", "public", "catalog")
ROOTS = {
    "kicad": os.path.join(REPO, "sources", "models", "KiCad-Spice-Library", "Models"),
    "raw": os.path.join(REPO, "library", "raw"),
    "rawfix": os.path.join(REPO, "library", "raw-fix"),
    "va-models": os.path.join(REPO, "sources", "models", "VA-Models"),
    "ltspice": os.path.join(os.environ.get("LOCALAPPDATA", ""), "LTspice", "lib"),
}
sys.path.insert(0, HERE)
import audit_diodes_specs as specs  # noqa: E402

KEY = ["is", "n", "rs", "cjo", "m", "vj", "tt", "bv", "ibv", "eg", "xti"]
ALIAS = {"cj0": "cjo", "cj": "cjo", "mj": "m", "pb": "vj", "vb": "bv", "ib": "ibv"}
EXTRA = {"ikf", "isr", "nr", "nbv", "ibvl", "nbvl", "tbv1", "trs1", "trs", "tbv", "fc", "kf", "af", "tikf", "tnom"}
COMMUNITY = {"community-reg", "ltspice-yahoo-group", "bordodynov", "kraus-spice-model-cd", "funet-spice",
             "cordell-audio", "duncanamps-tubes", "koren-tubes"}


def norm(mpn):
    return re.sub(r"[^A-Z0-9]", "", mpn.upper())


def priority(e):
    top = e["file"].split("/")[0].lower() if e["source"] == "raw" else ""
    if e["source"] == "ltspice":
        return 0
    if e["source"] == "kicad" or top.startswith("microcap"):
        return 1
    if top.startswith(("gh-", "gl-", "cb-")):
        return 3
    if top in COMMUNITY:
        return 2
    return 0


def path_of(e):
    return os.path.join(ROOTS.get(e["source"], REPO), *e["file"].split("/"))


_FILES = {}


def file_lines(p):
    if p not in _FILES:
        if len(_FILES) > 64:
            _FILES.clear()
        try:
            with open(p, "rb") as f:
                raw = f.read()
            for enc in ("utf-8", "utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8",):
                try:
                    t = raw.decode(enc)
                    break
                except UnicodeDecodeError:
                    t = None
            if t is None:
                t = raw.decode("latin-1")
            _FILES[p] = t.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        except OSError:
            _FILES[p] = None
    return _FILES[p]


def logical(lines, start):
    """Logical lines from 0-based index `start`: joins '+' continuations, drops comment lines."""
    cur = None
    for i in range(start, len(lines)):
        st = lines[i].strip()
        if not st or st.startswith("*"):
            continue
        if st.startswith("+"):
            if cur is not None:
                cur += " " + st[1:]
            continue
        if cur is not None:
            yield cur
        cur = st
    if cur is not None:
        yield cur


def strip_comment(s):
    for c in (";", "$"):
        k = s.find(c)
        if k > 0:
            s = s[:k]
    return s


PARAM_RE = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^\s=(),]+|\{[^}]*\})")


def card_params(card):
    """{param: value-string} of a .model card (lower-case names, aliases mapped)."""
    body = strip_comment(card)
    m = re.match(r"\s*\.model\s+\S+\s+(\w+)\s*\(?(.*)", body, re.I)
    if not m:
        return None, {}
    typ = m.group(1).upper()
    out = {}
    for k, v in PARAM_RE.findall(m.group(2)):
        k = k.lower()
        out[ALIAS.get(k, k)] = v
    return typ, out


def num(v):
    if v is None:
        return None
    v = v.strip().strip("{}")
    m = re.match(r"^([-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?)(meg|mil|[tgkmunpfa])?", v, re.I)
    if not m:
        return None
    x = float(m.group(1))
    s = (m.group(4) or "").lower()
    return x * {"": 1, "t": 1e12, "g": 1e9, "meg": 1e6, "k": 1e3, "m": 1e-3, "mil": 25.4e-6, "u": 1e-6, "n": 1e-9,
                "p": 1e-12, "f": 1e-15, "a": 1e-18}[s]


def model_text(e, limit=400):
    """Logical lines of the entry's definition (.model card or .subckt ... .ends)."""
    lines = file_lines(path_of(e))
    if not lines:
        return []
    out = []
    started = False
    for ll in logical(lines, max(0, e["line"] - 1)):
        if not started:
            started = True
            out.append(ll)
            if e["type"].startswith("model"):
                break
            continue
        out.append(ll)
        if re.match(r"\.ends\b", ll, re.I) or len(out) > limit:
            break
    return out


def file_models(e):
    """.model D cards anywhere in the entry's file, by lower-case name (for subckts that reference them)."""
    lines = file_lines(path_of(e)) or []
    out = {}
    for i, s in enumerate(lines):
        if s.lstrip()[:6].lower() == ".model":
            card = next(logical(lines, i), "")
            t, p = card_params(card)
            nm = card.split()[1].lower() if len(card.split()) > 1 else ""
            if t:
                out.setdefault(nm, (t, p))
    return out


def analyse(e):
    """Completeness facts of one entry: key params set, extras, subckt parasitics, foreign devices inside."""
    txt = model_text(e)
    info = {"set": [], "extra": [], "parasitics": 0, "elements": Counter(), "dtype": None, "nlines": len(txt)}
    if not txt:
        info["missing"] = True
        return info
    if e["type"].startswith("model"):
        t, p = card_params(txt[0])
        info["dtype"] = t
        info["set"] = [k for k in KEY if k in p]
        info["extra"] = sorted(k for k in p if k in EXTRA)
        info["params"] = p
        return info
    inner = {}
    refs = set()
    for ll in txt[1:]:
        low = ll.lower()
        if low.startswith(".model"):
            t, p = card_params(ll)
            nm = ll.split()[1].lower() if len(ll.split()) > 1 else ""
            inner[nm] = (t, p)
            continue
        if low.startswith((".", "*")):
            continue
        c = low[0]
        info["elements"][c] += 1
        tok = ll.split()
        if c == "d" and len(tok) >= 4:
            refs.add(tok[3].lower())
        if c in "lcr":
            info["parasitics"] += 1
    if refs - set(inner):
        fm = None
        for r in refs - set(inner):
            fm = fm if fm is not None else file_models(e)
            if r in fm:
                inner[r] = fm[r]
    # the main junction: the referenced D model setting the most key params
    best = None
    for r in refs:
        if r in inner and inner[r][0] == "D":
            p = inner[r][1]
            s = [k for k in KEY if k in p]
            if best is None or len(s) > len(best[0]):
                best = (s, sorted(k for k in p if k in EXTRA), p)
    # breakdown modelled by a second junction (zener macro: forward D + reverse D with its own IS/N)
    if best:
        info["set"], info["extra"], info["params"] = best
        allset = set()
        for r in refs:
            if r in inner and inner[r][0] == "D":
                allset |= {k for k in KEY if k in inner[r][1]}
        if len(refs) > 1 and "bv" not in allset and info["elements"]["d"] >= 2:
            allset.add("bv")  # reverse junction stands for the breakdown
        info["set"] = [k for k in KEY if k in allset]
    info["dtype"] = "SUBCKT"
    info["foreign"] = sorted(c for c in info["elements"] if c in "qmjz")
    return info


def completeness(e, info):
    s = len(info["set"]) / len(KEY)
    s += 0.03 * min(3, len(info["extra"]))
    if e["type"] == "subckt" and info["parasitics"]:
        s += 0.05
    return round(min(1.0, s), 3)


CLASS = {"exact": 0, "approx": 1, "accurate-only": 2}


def meta_score(e):
    return (1 if e.get("pins") else 0) + (1 if e.get("manufacturer") else 0) + (1 if (e.get("description") or "").strip() else 0)


KINDS = ["led", "schottky", "zener", "diode"]
USED_RENAMES = set()
CATHODE = {"K", "C", "CA", "CAT", "CATH", "CATHODE", "KATHODE", "KAT", "CATODE", "NEG", "MINUS"}
ANODE = {"A", "AN", "ANO", "ANODE", "POS", "PLUS"}


def pin_sig(e):
    """(pin count, order): a .model card is a 2-pin anode-cathode part; a 2-pin subcircuit whose pin names put the
    cathode first is (2, 'KA')."""
    pins = [p.upper() for p in (e.get("pins") or [])]
    if not pins:
        return (2, "AK")
    if len(pins) == 2 and pins[0] in CATHODE and pins[1] in ANODE:
        return (2, "KA")
    return (len(pins), "AK" if len(pins) == 2 else "")


def sig_text(sg):
    return f"{sg[0]} pins" + (" (cathode first)" if sg[1] == "KA" else "")


def sig_suffix(sg):
    return "KA" if sg[1] == "KA" else f"{sg[0]}PIN"
CACHE = os.environ.get("AUDIT_A_CACHE", "D:/BetterSPICE-temp/agents/A")


def load_info(kind, E):
    """analyse() of every entry of a kind, cached on D: (the file reads are the slow part)."""
    cp = os.path.join(CACHE, f"info-{kind}.json")
    cache = {}
    if os.path.exists(cp) and "--fresh" not in sys.argv:
        with open(cp, encoding="utf-8") as f:
            cache = json.load(f)
    todo = [e for e in E if e["id"] not in cache]
    for e in sorted(todo, key=lambda e: (e["source"], e["file"], e["line"])):
        i = analyse(e)
        i["elements"] = dict(i["elements"])
        cache[e["id"]] = i
    if todo:
        os.makedirs(CACHE, exist_ok=True)
        with open(cp, "w", encoding="utf-8") as f:
            json.dump(cache, f)
    return cache


def main():
    only = [a for a in sys.argv[1:] if a in KINDS] or KINDS
    specs.load_ds(REPO)
    E, S, INFO = {}, {}, {}
    for k in KINDS:
        E[k] = json.load(open(os.path.join(CAT, f"models-{k}.json"), encoding="utf-8"))
        S.update(json.load(open(os.path.join(CAT, "model-status", f"{k}.json"), encoding="utf-8"))["models"])
        INFO.update(load_info(k, E[k]))
    fixes = {k: specs.load_fixes(k, REPO) for k in KINDS}
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    OUT = {k: {"kind": k, "generated": now, "agent": "A", "drop": [], "meta": [], "rename": [], "fix": [], "retire": [],
               "rekind": [], "maker": [], "checked": [], "flagged": []} for k in KINDS}
    ST = {k: Counter() for k in KINDS}
    # one group per part: entries that share the part key (library tags stripped) or the plain normalised MPN
    parent = {}

    def find(x):
        while parent.setdefault(x, x) != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for k in KINDS:
        for e in E[k]:
            a_, b_ = "c:" + specs.canon(e["mpn"]), "n:" + norm(e["mpn"])
            ra, rb = find(a_), find(b_)
            if ra != rb:
                parent[max(ra, rb)] = min(ra, rb)
    ALLN = {norm(e["mpn"]) for k in KINDS for e in E[k]}
    groups = defaultdict(list)
    for k in KINDS:
        for e in E[k]:
            groups[find("c:" + specs.canon(e["mpn"]))[2:]].append(e)
    mfg = {}
    for k in KINDS:
        for e in E[k]:
            mf = specs.card_mfg(e, INFO[e["id"]])
            if mf:
                mfg[e["id"]] = mf

    def rank(r):
        e, v = r
        st = S.get(e["id"], {})
        return (-v["level"], -completeness(e, INFO[e["id"]]), priority(e), CLASS.get(st.get("class"), 3),
                -meta_score(e), len(e["file"]), e["file"], e["line"])

    WRONG = []  # parts whose best copy runs but is wrong (input of audit_diodes_fix.py)
    for key, grp in sorted(groups.items()):
        # not a diode at all
        rows = []
        for e in grp:
            rk = specs.rekind(e["kind"], e, INFO[e["id"]], S.get(e["id"], {}))
            if rk:
                OUT[e["kind"]]["rekind"].append({"id": e["id"], "mpn": e["mpn"], "to": rk[0], "why": rk[1]})
                ST[e["kind"]]["rekind_out"] += 1
            else:
                rows.append(e)
        if not rows:
            continue
        if specs.junk_name(key):
            if len(rows) > 1:
                used = set()
                for e in rows:
                    new = specs.junk_rename(e)
                    if norm(new) in used or norm(new) in ALLN:
                        new = f"{new}_L{e['line']}"
                    used.add(norm(new))
                    OUT[e["kind"]]["rename"].append({"id": e["id"], "mpn": new,
                                                     "why": f"generic name '{e['mpn']}' shared by {len(rows)} different "
                                                            f"models; named after its file"})
                    ST[e["kind"]]["rename"] += 1
            continue
        # the part's kind: the name says it, else the majority of copies, else the best copy's kind
        nk = None
        for e in rows:
            nk = specs.name_kind(e["mpn"])
            if nk:
                break
        cnt = Counter(e["kind"] for e in rows)
        if nk:
            target = nk
        elif len(cnt) == 1:
            target = rows[0]["kind"]
        else:
            top = cnt.most_common()
            if top[0][1] > top[1][1]:
                target = top[0][0]
            else:
                tmp = sorted(((e, specs.check(e["kind"], e, S.get(e["id"], {}), INFO[e["id"]])) for e in rows),
                             key=rank)
                target = tmp[0][0]["kind"]
        R = [(e, specs.check(e["kind"], e, S.get(e["id"], {}), INFO[e["id"]], as_kind=target)) for e in rows]
        R.sort(key=rank)
        ke, kv = R[0]
        kst = S.get(ke["id"], {})
        fx = fixes[target].get(key)
        out = OUT[target]
        if fx:
            out["fix"].append({"id": ke["id"], "file": fx["file"], "mpn": fx["mpn"], "datasheet": fx["datasheet"],
                               "changed": fx["changed"]})
            ST[target]["fix"] += 1
        retired = False
        if kv["level"] < 0 and not fx:
            for e, v in R:
                OUT[e["kind"]]["retire"].append({"id": e["id"], "mpn": e["mpn"], "why": v["why"],
                                                 "tried": "no running copy among the duplicates; " + specs.TRIED})
                ST[e["kind"]]["retire"] += 1
            retired = True
        elif kv["level"] == 0 and not fx:
            if specs.retire_wrong(target, ke, kv):
                for e, v in R:
                    OUT[e["kind"]]["retire"].append({"id": e["id"], "mpn": e["mpn"], "why": v["why"],
                                                     "tried": "every copy contradicts the part's datasheet values; "
                                                              + specs.TRIED})
                    ST[e["kind"]]["retire"] += 1
                retired = True
            else:
                out["flagged"].append({"id": ke["id"], "mpn": ke["mpn"], "why": kv["why"]})
                ST[target]["flagged"] += 1
        if kv["level"] == 0 and not fx:
            WRONG.append({"key": key, "kind": target, "why": kv["why"],
                          "rows": [{"id": e["id"], "mpn": e["mpn"], "kind": e["kind"], "level": v["level"],
                                    "why": v["why"]} for e, v in R]})
        c = specs.datasheet_check(target, key, ke, kst, kv, fx, retired)
        if c:
            out["checked"].append(c)
        if retired:
            continue
        if ke["kind"] != target:
            OUT[ke["kind"]]["rekind"].append({"id": ke["id"], "mpn": ke["mpn"], "to": target,
                                              "why": f"the part number is a {target} (copies under "
                                                     f"{', '.join(sorted(cnt))}); filed under {ke['kind']}"})
            ST[ke["kind"]]["rekind_out"] += 1
            ST[target]["rekind_in"] += 1
        # metadata into the keeper
        mk = specs.maker_vote(ke, [r[0] for r in R], mfg)
        if mk and mk[0]:
            OUT[ke["kind"]]["maker"].append({"id": ke["id"], "manufacturer": mk[0], "why": mk[1]})
            ST[ke["kind"]]["maker"] += 1
        elif mk:
            ST[ke["kind"]]["maker_unknown"] += 1
        md = {}
        if not (ke.get("description") or "").strip():
            for e, v in R[1:]:
                d = (e.get("description") or "").strip()
                if d and specs.good_description(d, ke):
                    md["description"] = d
                    md["from"] = e["id"]
                    break
        if not ke.get("pins"):
            for e, v in R[1:]:
                if e.get("pins") and e["type"] == ke["type"]:
                    md["pins"] = e["pins"]
                    md.setdefault("from", e["id"])
                    break
        if md:
            OUT[ke["kind"]]["meta"].append({"id": ke["id"], **{k: v for k, v in md.items() if k != "from"},
                                            "why": f"taken from dropped copy {md['from']}"})
            ST[ke["kind"]]["meta"] += 1
        ksc = completeness(ke, INFO[ke["id"]])
        # pin layout: an old circuit is redirected from a dropped id to its keeper, so copies with another pin count
        # or a cathode-first 2-pin order keep their own part (renamed with a suffix), with their own duplicates
        ksig = pin_sig(ke)
        classes = defaultdict(list)
        for e, v in R[1:]:
            sg = pin_sig(e)
            if sg != ksig:
                classes[sg].append((e, v))
        class_keep = {}
        for sg, rows_ in classes.items():
            ce, cv = rows_[0]
            if cv["level"] < 0:
                for e, v in rows_:
                    OUT[e["kind"]]["retire"].append({"id": e["id"], "mpn": e["mpn"], "why": v["why"],
                                                     "tried": f"no running copy with this pin layout ({sig_text(sg)}); "
                                                              f"the part's keeper {ke['id']} has {sig_text(ksig)}"})
                    ST[e["kind"]]["retire"] += 1
                    class_keep[e["id"]] = None
                continue
            if cv["level"] == 0:
                ST[target]["pin_class_wrong"] += 1
                out["flagged"].append({"id": ce["id"], "mpn": ce["mpn"], "why": "pin-layout variant: " + cv["why"]})
            new = f"{ke['mpn']}-{sig_suffix(sg)}"
            if norm(new) in ALLN or norm(new) in USED_RENAMES:
                new = f"{new}-L{ce['line']}"
            USED_RENAMES.add(norm(new))
            OUT[ce["kind"]]["rename"].append({"id": ce["id"], "mpn": new,
                                              "why": f"same part number as {ke['mpn']} ({ke['id']}, {sig_text(ksig)}) but "
                                                     f"{sig_text(sg)}: kept as its own part so circuits wired to this pin "
                                                     f"layout keep working"})
            ST[ce["kind"]]["rename"] += 1
            ST[ce["kind"]]["pin_classes"] += 1
            if ce["kind"] != target:
                OUT[ce["kind"]]["rekind"].append({"id": ce["id"], "mpn": ce["mpn"], "to": target,
                                                  "why": f"the part number is a {target}; filed under {ce['kind']}"})
                ST[ce["kind"]]["rekind_out"] += 1
                ST[target]["rekind_in"] += 1
            for e, v in rows_:
                class_keep[e["id"]] = ce
        for e, v in R[1:]:
            if e["id"] in class_keep:
                ce = class_keep[e["id"]]
                if ce is None or ce["id"] == e["id"]:
                    continue
                OUT[e["kind"]]["drop"].append({"id": e["id"], "keep": ce["id"], "mpn": e["mpn"],
                                               "why": f"duplicate of {ce['mpn']} with the same pin layout "
                                                      f"({sig_text(pin_sig(e))}); the part's main keeper {ke['id']} has "
                                                      f"{sig_text(ksig)}",
                                               "score": {"keep": completeness(ce, INFO[ce["id"]]),
                                                         "this": completeness(e, INFO[e["id"]])}})
                ST[e["kind"]]["drop"] += 1
                continue
            why = f"duplicate of {ke['mpn']} ({ke['source']}:{ke['file']}:{ke['line']})"
            reason = []
            if v["level"] < kv["level"]:
                reason.append("this copy: " + (v["why"] or "less verified"))
            sc = completeness(e, INFO[e["id"]])
            if sc < ksc:
                reason.append(f"less complete ({sc} < {ksc})")
            elif v["level"] == kv["level"]:
                reason.append("same correctness and completeness; source / class / metadata / path decide")
            if e["kind"] != target:
                reason.append(f"filed under {e['kind']}, the part is a {target}")
            why += "; " + "; ".join(reason)
            d = {"id": e["id"], "keep": ke["id"], "mpn": e["mpn"], "why": why, "score": {"keep": ksc, "this": sc}}
            OUT[e["kind"]]["drop"].append(d)
            ST[e["kind"]]["drop"] += 1
    os.makedirs(CACHE, exist_ok=True)
    with open(os.path.join(CACHE, "wrong.json"), "w", encoding="utf-8") as f:
        json.dump(WRONG, f, indent=1)
    os.makedirs(os.path.join(HERE, "audit"), exist_ok=True)
    for k in only:
        ST[k]["entries"] = len(E[k])
        ST[k]["mpns"] = len({norm(e["mpn"]) for e in E[k]})
        gone = {x["id"] for x in OUT[k]["drop"]} | {x["id"] for x in OUT[k]["retire"]} | \
               {x["id"] for x in OUT[k]["rekind"]}
        ST[k]["after"] = len(E[k]) - len(gone) + ST[k]["rekind_in"]
        OUT[k]["stats"] = dict(ST[k])
        with open(os.path.join(HERE, "audit", f"{k}.json"), "w", encoding="utf-8") as f:
            json.dump(OUT[k], f, indent=1, ensure_ascii=False)
        print(k, json.dumps(dict(ST[k])))


if __name__ == "__main__":
    main()
