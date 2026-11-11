#!/usr/bin/env python3
"""Overnight model audit, agent D (project notes): one model per part for the IC kinds
timer, comparator, reference, logic, regulator and opamp, and scripted correctness checks.

Reads the catalog shards (models-<kind>.json), the validation results (model-status/<kind>.json), the live-view
fits (model-params/<kind>.json) and the model text the shards point at. Writes only
tools/model-index/audit/<kind>.json (the decision-file format of PLAN.md). It never writes into ui/public/catalog.

How a keeper is chosen within one kind and one normalised MPN (upper case, A-Z 0-9 only):
  1. correct:  tier 4 runs + the kind's bench found the behaviour + the name's promise holds (output / reference
               voltage from the name, datasheet GBW / slew / output type for the checked parts);
               tier 3 runs + bench behaviour found, nothing to check it against;
               tier 2 runs, but the bench found no behaviour of the kind (or it runs only in PSpice);
               tier 1 runs, but a scripted check says it is wrong; tier 0 broken or encrypted without PSpice.
  2. complete: score 0..1 (written to the decision file): 0.4 x share of the kind's bench measurements present
               (supply current, output swing / rails, GBW, slew ...), 0.3 x macro-model size (elements, including
               the subcircuits it calls in its own file; 150 elements = 1), 0.1 capacitances, 0.1 temperature
               coefficients, 0.1 pins (supply pins present for the kind).
  3. source:   index.py priority() (vendor > LTspice / KiCad / Micro-Cap > community > gh-/gl-/cb-).
  4. class:    exact > approx > accurate-only.
  5. metadata: pins named, a manufacturer, a description.
  6. tie-break: shorter path, then file and line.

Cross-kind: an MPN that sits in two of these six kinds is decided once (the kind its name family, its bench and
its copies agree on), and every copy is judged in that kind. Copies filed elsewhere become `drop` (keeper id in
the right kind) or, for the keeper itself, `rekind`. Comparators filed as op-amps (name family, description or the
file's own header) are rekinded to comparator; op-amps filed as regulators (LT1xxx with numeric pins) to opamp;
parts that are not of any of these kinds (a PROFET switch in timer, a NAND gate in regulator, ...) to other.

Generic block names (Error_Amplifier, EA, OPAMPL_0, OR2, COMPARATOR ...) that several unrelated vendor models
define for their own insides are different devices: each copy (after de-duplicating copies of the same parent
file) is renamed `<parent>_<name>`, so the MPNs become distinct.

usage: python tools/model-index/audit_ics.py [--kinds timer,comparator] [--out tools/model-index/audit] [--dry-run]
"""
import argparse
import datetime
import json
import math
import os
import re
import sys
from collections import Counter, OrderedDict, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
CAT = os.path.join(REPO, "ui", "public", "catalog")
sys.path.insert(0, HERE)
from index import priority  # noqa: E402  (same ranking as the indexer)
import audit_ics_specs as SPECS  # noqa: E402  (datasheet table, maker families, name rules)

KINDS = ["timer", "comparator", "reference", "logic", "regulator", "opamp"]
ROOTS = {
    "kicad": os.path.join(REPO, "sources", "models", "KiCad-Spice-Library", "Models"),
    "va-models": os.path.join(REPO, "sources", "models", "VA-Models"),
    "raw": os.path.join(REPO, "library", "raw"),
    "rawfix": os.path.join(REPO, "library", "raw-fix"),
    "ltspice": os.path.join(os.environ.get("LOCALAPPDATA", ""), "LTspice", "lib"),
}


def norm(mpn):
    return re.sub(r"[^A-Z0-9]", "", (mpn or "").upper())


# ------------------------------------------------------------------------------------------------ model text
class Texts:
    """Reads library files once (small LRU) and returns a subcircuit's logical lines, with the subcircuits it calls
    that are defined in the same file."""

    def __init__(self, size=48):
        self.cache = OrderedDict()
        self.size = size

    def path(self, e):
        root = ROOTS.get(e["source"])
        return os.path.join(root, e["file"]) if root else None

    def load(self, e):
        p = self.path(e)
        if p in self.cache:
            self.cache.move_to_end(p)
            return self.cache[p]
        lines, index = [], {}
        try:
            if p and os.path.isfile(p) and os.path.getsize(p) < 80 * 1024 * 1024:
                with open(p, "rb") as fh:
                    raw = fh.read()
                try:
                    txt = raw.decode("utf-8")
                except UnicodeDecodeError:
                    txt = raw.decode("latin-1")
                lines = txt.splitlines()
                for i, ln in enumerate(lines):
                    s = ln.lstrip()
                    if s[:7].lower() == ".subckt":
                        t = s.split()
                        if len(t) > 1:
                            index.setdefault(t[1].lower(), i)
        except OSError:
            pass
        rec = (lines, index)
        self.cache[p] = rec
        if len(self.cache) > self.size:
            self.cache.popitem(last=False)
        return rec

    @staticmethod
    def logical(lines, start, limit=20000):
        """Logical lines (continuations joined) of the subckt starting at `start` up to its .ends."""
        out, depth = [], 0
        for i in range(start, min(len(lines), start + limit)):
            s = lines[i].strip()
            if not s:
                continue
            if s.startswith("+") and out:
                out[-1] += " " + s[1:]
                continue
            out.append(s)
            low = s[:7].lower()
            if low == ".subckt":
                depth += 1
            elif s[:5].lower() == ".ends":
                depth -= 1
                if depth <= 0:
                    break
        return out

    def body(self, e, max_depth=3):
        lines, index = self.load(e)
        if not lines or e["line"] - 1 >= len(lines):
            return [], []
        own = self.logical(lines, e["line"] - 1)
        called, seen, todo = [], {e["mpn"].lower()}, [(own, 0)]
        while todo:
            blk, d = todo.pop()
            if d >= max_depth:
                continue
            for s in blk:
                if s[:1] in "xX":
                    toks = [t for t in s.split() if "=" not in t and not t.lower().startswith("params:")]
                    if len(toks) >= 2:
                        name = toks[-1].lower()
                        if name not in seen and name in index:
                            seen.add(name)
                            sub = self.logical(lines, index[name])
                            called.extend(sub)
                            todo.append((sub, d + 1))
        return own, called

    def head(self, e, n=60):
        lines, _ = self.load(e)
        return lines[:n]


ELEM = re.compile(r"^[A-Za-z]")


def text_features(own, called):
    allb = own + called
    elems = [s for s in allb if ELEM.match(s) and not s.startswith("*")]
    txt = "\n".join(allb).upper()
    has_cap = bool(re.search(r"^C\w*\s", "\n".join(elems).upper(), re.M)) or bool(
        re.search(r"\b(CJO|CJE|CJC|CGS|CGD|CBD|CBS|TT|TF)\s*=", txt))
    has_temp = bool(re.search(r"\b(TC1|TC2|TC|XTI|EG|TNOM|TCE|TEMP|TCV)\b\s*=?|\bTEMP\b", txt))
    return {"n_elem": len(elems), "has_cap": has_cap, "has_temp": has_temp,
            "body_key": "\n".join(re.sub(r"\s+", " ", s.upper()) for s in own[1:] if not s.startswith("*"))}


# ------------------------------------------------------------------------------------------------ status helpers
BENCH_KEYS = {
    "opamp": ["gbw", "slew", "iq", "vout_max", "vout_min", "a0_db", "zout", "vos"],
    "comparator": ["vth", "voh", "vol", "iq", "tpd"],
    "regulator": ["vout", "iq", "line_reg", "vdo", "rout"],
    "reference": ["vref", "line_reg", "rout"],
    "logic": ["levels_ok", "toggles", "tpd", "tt"],
    "timer": ["f", "duty"],
}
KIND_MIN_PINS = {"opamp": 5, "comparator": 5, "regulator": 3, "reference": 2, "logic": 3, "timer": 8}
NO_BEHAVIOUR = ("no pin order", "no pin roles", "does not oscillate", "needs its inductor")


def runs(st):
    return st.get("s") in ("works", "converted")


def bench_ok(kind, st):
    m = st.get("m") or {}
    r = st.get("reason", "") or ""
    if not runs(st):
        return False
    if st.get("sim") == "pspice":
        return False
    if any(w in r for w in NO_BEHAVIOUR):
        return False
    if kind == "opamp":
        return (m.get("gbw") or 0) > 0
    if kind == "comparator":
        return m.get("vth") is not None and (m.get("voh", 0) - m.get("vol", 0)) > 1.0
    if kind == "regulator":
        return m.get("vout") is not None and abs(m.get("vout")) > 0.3
    if kind == "reference":
        return (m.get("vref") or 0) > 0.3
    if kind == "logic":
        return (m.get("levels_ok") or 0) >= 0.8 and (m.get("toggles") or 0) > 0
    if kind == "timer":
        return "astable bench" not in r or (m.get("f") or 0) > 0
    return True


def bench_share(kind, st):
    m = st.get("m") or {}
    keys = BENCH_KEYS[kind]
    if not runs(st) or not m:
        return 0.0
    got = 0
    for k in keys:
        v = m.get(k)
        if v is None:
            continue
        if isinstance(v, (int, float)) and (math.isnan(v) or (k in ("iq", "gbw", "slew", "vref", "f") and v <= 0)):
            continue
        got += 1
    return got / len(keys)


def class_rank(c):
    return {"exact": 0, "approx": 1, "accurate-only": 2}.get(c, 3)


JUNK_DESC = re.compile(r"^[\s|*.:\-=+#_/]*$")


def good_desc(d):
    return (bool(d) and not JUNK_DESC.match(d) and len(re.sub(r"[^A-Za-z]", "", d)) >= 6
            and not re.search(r"copyright|all rights reserved|\(c\)|©|remodel|modell?ed (by|using|with)|"
                              r"\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|^subcircuit\b|^subckt\b|\bcreated\b|\brevision\b|"
                              r"\brev\.?\s*\d|\bmodified\b|\bversion\b|\bnetlist\b|\bconnections?\b", d, re.I))


def named_pins(pins):
    return bool(pins) and not all(re.fullmatch(r"\d+", p or "") for p in pins)


# ------------------------------------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kinds", default=",".join(KINDS))
    ap.add_argument("--out", default=os.path.join(HERE, "audit"))
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--dump", help="write per-entry features (debug JSON) here")
    a = ap.parse_args()
    want = [k for k in a.kinds.split(",") if k]

    entries, status, params = [], {}, {}
    before = {}
    for k in KINDS:
        with open(os.path.join(CAT, f"models-{k}.json"), encoding="utf-8") as fh:
            sh = json.load(fh)
        before[k] = {"entries": len(sh), "mpns": len({norm(e["mpn"]) for e in sh})}
        entries.extend(sh)
        with open(os.path.join(CAT, "model-status", f"{k}.json"), encoding="utf-8") as fh:
            status.update(json.load(fh)["models"])
        pp = os.path.join(CAT, "model-params", f"{k}.json")
        if os.path.isfile(pp):
            with open(pp, encoding="utf-8") as fh:
                params.update(json.load(fh)["models"])
    byid = {e["id"]: e for e in entries}
    texts = Texts()

    # ---- 1. kind each entry belongs in
    rcs = SPECS.reclass_all(entries, texts)
    kind_mpns = defaultdict(set)
    for e in entries:
        kind_mpns[e["kind"]].add(norm(e["mpn"]))
    decided = {}  # id -> (kind, why)
    for e in sorted(entries, key=lambda e: (e["source"], e["file"], e["line"])):
        to, why = SPECS.right_kind(e, status.get(e["id"], {}), texts, rcs.get(e["id"], {}), kind_mpns)
        if to and to != e["kind"]:
            decided[e["id"]] = (to, why)
    # an MPN in several of the six kinds is judged in one
    by_n = defaultdict(list)
    for e in entries:
        e["_k"] = decided.get(e["id"], (e["kind"],))[0]
        if e["_k"] in KINDS:
            by_n[norm(e["mpn"])].append(e)
    for n, es in by_n.items():
        if len({e["_k"] for e in es}) < 2:
            continue
        to, why = SPECS.cross_kind(n, es, status)
        for e in es:
            if e["_k"] != to:
                decided[e["id"]] = (to, f"{e['mpn']} is listed under several kinds; judged as {to} ({why})")
                e["_k"] = to
    for e in entries:
        e.pop("_k", None)

    def kind_of(e):
        return decided.get(e["id"], (e["kind"],))[0]

    # ---- 2. generic block names: split by parent file
    rename = {}  # id -> (new mpn, why)
    gen_groups = defaultdict(list)
    for e in entries:
        k = kind_of(e)
        if k not in KINDS:
            continue
        gen_groups[(k, norm(e["mpn"]))].append(e)
    for (k, nm), es in gen_groups.items():
        if len(es) < 2 or not SPECS.generic_name(nm, es):
            continue
        if not any(SPECS.used_as_block(e, texts) for e in es):
            continue
        parents = {SPECS.parent_of(e, texts) for e in es}
        if len(parents) < 2:
            continue
        for e in es:
            p = SPECS.parent_of(e, texts)
            rename[e["id"]] = (f"{p}_{e['mpn']}", f"generic block name `{e['mpn']}` is defined by {len(parents)} "
                                                  f"unrelated vendor models; this one is the block inside {p} "
                                                  f"({e['file']})")

    def mpn_of(e):
        return rename[e["id"]][0] if e["id"] in rename else e["mpn"]

    # ---- 3. features + keeper per (kind, mpn)
    groups = defaultdict(list)
    for e in entries:
        k = kind_of(e)
        if k in KINDS:
            groups[(k, norm(mpn_of(e)))].append(e)

    feats = {}

    def features(e, k):
        if e["id"] in feats:
            return feats[e["id"]]
        st = status.get(e["id"], {})
        own, called = texts.body(e)
        tf = text_features(own, called)
        size = min(1.0, math.log10(1 + tf["n_elem"]) / math.log10(151))
        pins_ok = 1.0 if len(e.get("pins") or []) >= KIND_MIN_PINS.get(k, 2) else 0.0
        bs = bench_share(k, st)
        score = round(0.4 * bs + 0.3 * size + 0.1 * tf["has_cap"] + 0.1 * tf["has_temp"] + 0.1 * pins_ok, 3)
        chk = SPECS.check(k, mpn_of(e), e, st, params.get(e["id"], {}))
        if not runs(st):
            tier = 0
        elif chk and chk["ok"] is False:
            tier = 1
        elif chk and chk["ok"] and chk.get("bench", "").startswith("audit_ics_bench"):
            tier = 4  # measured right on the audit's own bench (the validation bench may have missed its pins)
        elif bench_ok(k, st):
            tier = 4 if (chk and chk["ok"]) else 3
        else:
            tier = 2
        cls = (params.get(e["id"]) or {}).get("class") or st.get("class")
        meta = (1 if named_pins(e.get("pins")) else 0) + (1 if e.get("manufacturer") else 0) + (
            1 if good_desc(e.get("description")) else 0)
        f = {"tier": tier, "score": score, "prio": priority(e), "class": cls, "meta": meta, "check": chk,
             "n_elem": tf["n_elem"], "body_key": tf["body_key"], "s": st.get("s")}
        feats[e["id"]] = f
        return f

    def sort_key(e, k):
        f = features(e, k)
        return (-f["tier"], -f["score"], f["prio"], class_rank(f["class"]), -f["meta"], len(e["file"]), e["file"],
                e["line"])

    out = {k: {"kind": k, "generated": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
               "agent": "D", "drop": [], "meta": [], "rename": [], "fix": [], "retire": [], "rekind": [], "maker": [],
               "checked": [], "flags": []} for k in KINDS}

    keepers = {}
    order = sorted(groups.items(), key=lambda kv: min((e["source"], e["file"]) for e in kv[1]))
    for (k, nm), es in order:
        for e in sorted(es, key=lambda e: (e["source"], e["file"], e["line"])):
            features(e, k)
        es.sort(key=lambda e: sort_key(e, k))
        keep = es[0]
        keepers[(k, nm)] = keep
        fk = feats[keep["id"]]
        for e in es[1:]:
            f = feats[e["id"]]
            why = SPECS.drop_reason(fk, f)
            out[e["kind"]]["drop"].append({"id": e["id"], "keep": keep["id"], "mpn": mpn_of(e),
                                           "why": f"duplicate of {mpn_of(keep)} ({keep['source']}:{keep['file']}:"
                                                  f"{keep['line']}); {why}",
                                           "score": {"keep": fk["score"], "this": f["score"]},
                                           **({"kind_to": k} if e["kind"] != k else {})})
        # rekind / rename of the keeper
        if keep["kind"] != k:
            out[keep["kind"]]["rekind"].append({"id": keep["id"], "to": k, "why": decided[keep["id"]][1]})
        for e in es[:1]:
            if e["id"] in rename:
                out[e["kind"]]["rename"].append({"id": e["id"], "mpn": rename[e["id"]][0], "why": rename[e["id"]][1]})
        # metadata merge
        mk = SPECS.maker_fix(keep, es, mpn_of(keep))
        if mk:
            out[keep["kind"]]["maker"].append({"id": keep["id"], "manufacturer": mk[0], "why": mk[1]})
        meta = {}
        if not good_desc(keep.get("description")):
            ds = [e for e in es[1:] if good_desc(e.get("description"))]
            same = [e for e in ds if feats[e["id"]]["body_key"] == fk["body_key"]] or ds
            descs = Counter(e["description"] for e in same)
            if descs and (len(descs) == 1 or same is not ds):
                d, _ = descs.most_common(1)[0]
                src = next(e for e in same if e["description"] == d)
                meta["description"] = d
                meta["why"] = f"description taken from dropped copy {src['id']} ({src['source']}:{src['file']})"
        if not named_pins(keep.get("pins")):
            n = len(keep.get("pins") or [])
            for e in es[1:]:
                if len(e.get("pins") or []) != n or not named_pins(e.get("pins")):
                    continue
                same_text = feats[e["id"]]["body_key"] == fk["body_key"] and fk["body_key"]
                pm_k = (params.get(keep["id"]) or {}).get("pinmap")
                pm_e = (params.get(e["id"]) or {}).get("pinmap")
                if same_text or (pm_k and pm_k == pm_e and SPECS.pins_match_roles(e["pins"], pm_e, k)):
                    meta["pins"] = e["pins"]
                    meta["why"] = (meta.get("why", "") + "; " if meta.get("why") else "") + (
                        f"pin names from dropped copy {e['id']} ("
                        + ("identical subcircuit body" if same_text else f"same bench pin roles {pm_e}") + ")")
                    break
        if meta:
            out[keep["kind"]]["meta"].append({"id": keep["id"], **meta})
        # scripted check result of the keeper
        if fk["check"] and (fk["check"]["ok"] is False or fk["check"].get("suspect")):
            out[k]["flags"].append({"id": keep["id"], "mpn": mpn_of(keep), "check": fk["check"],
                                    "copies": len(es), "s": fk["s"]})

    # rekind of entries that leave the six kinds (to other, ...)
    for e in entries:
        k = kind_of(e)
        if k not in KINDS:
            out[e["kind"]]["rekind"].append({"id": e["id"], "to": k, "why": decided[e["id"]][1]})

    # renames of non-keepers are moot (dropped); keeper renames already recorded
    SPECS.apply_manual(out, keepers, byid, feats, status, params, texts, mpn_of, kind_of)

    # ---- counts
    for k in KINDS:
        o = out[k]
        dropped = {d["id"] for d in o["drop"]}
        moved_out = {r["id"] for r in o["rekind"]} | {d["id"] for d in o["drop"] if d.get("kind_to")}
        retired = {r["id"] for r in o["retire"]}
        keep_ids = {e["id"] for (kk, nm), e in keepers.items() if kk == k}
        gone_keepers = {r["id"] for kk in KINDS for r in out[kk]["retire"] + out[kk]["drop"]} & keep_ids
        after_entries = len(keep_ids - gone_keepers) + sum(1 for f in o["fix"] if not f["id"])
        o["counts"] = {"before": before[k],
                       "after": {"entries": after_entries, "mpns": after_entries},
                       "dropped": len(dropped), "renamed": len(o["rename"]),
                       "fixed": sum(1 for f in o["fix"] if f["id"]), "added": sum(1 for f in o["fix"] if not f["id"]),
                       "retired": len(retired), "rekinded_out": len(o["rekind"]),
                       "dropped_into_other_kind": sum(1 for d in o["drop"] if d.get("kind_to")),
                       "rekinded_in": sum(1 for kk in KINDS for r in out[kk]["rekind"] if r["to"] == k),
                       "maker": len(o["maker"]), "meta": len(o["meta"]), "checked": len(o["checked"]),
                       "flags": len(o["flags"])}
        print(k, json.dumps(o["counts"]))

    if a.dump:
        with open(a.dump, "w", encoding="utf-8") as fh:
            json.dump({i: {kk: v for kk, v in f.items() if kk != "body_key"} for i, f in feats.items()}, fh)
    if a.dry_run:
        return
    os.makedirs(a.out, exist_ok=True)
    for k in want:
        o = out[k]
        for key in ("drop", "meta", "rename", "fix", "retire", "rekind", "maker", "flags"):
            o[key].sort(key=lambda r: (r.get("mpn") or "", r["id"] or ""))
        o["checked"].sort(key=lambda r: r["mpn"])
        with open(os.path.join(a.out, f"{k}.json"), "w", encoding="utf-8") as fh:
            json.dump(o, fh, indent=1, ensure_ascii=False)
            fh.write("\n")
        print("wrote", os.path.join(a.out, f"{k}.json"))


if __name__ == "__main__":
    main()
