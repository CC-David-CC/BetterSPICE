"""Overnight model audit 2026-10-31, agent E: the `other` kind and duplicates across kinds.

One model per part (project notes, "The shared contract"). Reads the catalog shards, model-status
and the model text each entry points at; writes only tools/model-index/audit/other.json.

What happens to an `other` entry, in this order:
  1. fragment  a building block of a vendor macromodel listed as a part: a name that is not a part number (`LDCR`,
               `ONE_SHOT`, `D_D1`, `LDO_BASIC`, `DFFSR_RHPBASIC_GEN`) in a single-part macromodel file whose stem names a
               part-number sibling (TI `TPS54290.lib` holds `TPS54290` and its blocks). Encrypted TI libraries hide the
               parent's X cards, so index.py could not see that these are used inside a parent. They go to
               fragments.json (the resolver still finds them by name in their files).
  2. retire    junk names with no part behind them: empty after normalisation (`+`, `!~`), a bare designator (`X1`,
               `U2`, `R`), one or two digits, `MODEL` / `TEST` / `SUB` / `TOP` ...
  3. cross-kind  the normalised part number is also listed under a specific kind (diode ... logic): the specific kind
               keeps the part. The entry is dropped in favour of the best copy there (runs > PSpice-only > broken, then
               source priority, metadata, path); the audit agent of that kind picks its final keeper and the apply step
               follows the chain. When no copy in the specific kind runs and this one does, it stays (listed for the
               integration). When every copy there is a thyristor / valve filed there by mistake (file name or
               description), those copies move here (`rekind` to other) and compete with this one.
  4. one per part  the remaining copies of a normalised part number keep one entry, ranked (lower wins):
               1. correct: runs in ngspice (works / converted, no check issue) > runs in PSpice only > broken / encrypted;
                  then real pin names over netlister names (`net-_q1-pad3_`);
               2. complete: definition size (element lines + 0.25 x parameters), as a share of the largest copy, rounded
                  to 0.1;
               3. source priority (index.py priority()); 4. works unmodified > converted; class exact > approx >
                  accurate-only; 5. metadata (manufacturer, description, pins); 6. shorter path, then file and line.
               Metadata merge: a keeper without a manufacturer or description takes it from a dropped copy (when the
               dropped copies agree); a community keeper whose maker disagrees with a vendor-folder copy takes the
               vendor's maker.

Usage:
    python -I tools/model-index/audit_other.py [--catalog ui/public/catalog] [--out tools/model-index/audit/other.json]
"""
import argparse
import datetime
import glob
import json
import os
import re
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
MAIN = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # the repo
sys.path.insert(0, HERE)
import index as IX  # noqa: E402  (decode, priority)

SPECIFIC = ["diode", "zener", "schottky", "led", "npn", "pnp", "jfet", "nmos", "pmos", "opamp", "comparator", "regulator", "reference", "timer", "logic"]
JUNK_WORDS = {"MODEL", "TEST", "TESTS", "SUB", "SUBCKT", "SUBCIRCUIT", "TOP", "MAIN", "DUT", "CIRCUIT", "CKT", "NEW", "TMP", "TEMP",
              "DUMMY", "EXAMPLE", "DEMO", "UNTITLED", "NONAME", "DEFAULT", "BLOCK", "SCHEMATIC", "SHEET", "TESTBENCH", "TB"}
VENDOR_FOLDERS_EXCLUDE = IX.COMMUNITY_FOLDERS


def norm(m):
    return re.sub(r"[^A-Z0-9]", "", (m or "").upper())


def part_like(n):
    """A part number has a run of two or more digits (LM358, 2N3904, GRM188R71C104, 7447709100, OP07)."""
    return bool(re.search(r"\d{2,}", n))



def nz_params(s):
    """Parameters set on a line, not counting `k=0` (LTspice writes `Rser=0.0` on every inductor; it adds nothing)."""
    n = 0
    for m in re.finditer(r"=\s*\{?\s*([^\s,)}]+)", s):
        try:
            if float(re.sub(r"[a-zA-Z]+$", "", m.group(1)) or "x") == 0:
                continue
        except ValueError:
            pass
        n += 1
    return n


def junk(n, e):
    """Names with no part behind them: empty (`+`, `!~`), `MODEL` / `TEST` / ..., a lone letter or designator (`X`, `U1`,
    `D2`), TI's generic diode blocks (`D_D1`), or one or two digits that are not the file's own name (a valve type such as
    `46` lives in `46.mod`; `8` and `63` in a Wolfspeed module netlist are nodes of the module)."""
    if not n or n in JUNK_WORDS:
        return True
    if re.fullmatch(r"\d{1,2}", n):
        # valve types are numbers (45, 76, 6L6's cousins): kept in valve libraries and in files named after them
        return norm(os.path.splitext(os.path.basename(e["file"]))[0]) != n and not re.search(r"tube|valv|r.hre", e["file"], re.I)
    if re.fullmatch(r"[A-Z]\d{0,2}", n):
        return True
    if re.fullmatch(r"DD\d{0,2}(0|NEW)?", n):
        return True
    return False


# a specific-kind copy filed there by mistake: its file or description says thyristor / triac / valve
MISFILED = re.compile(r"triac|thyrist|\bscr|sidac|\bdiac|tube|valv|pentode|triode|vacuum", re.I)


def load_decisions(ddir, skip):
    """The other agents' decisions, as the apply step will see them: id -> keeper (drop), removed ids, id -> new kind."""
    drop, gone, kind = {}, set(), {}
    for p in sorted(glob.glob(os.path.join(ddir, "*.json"))):
        if os.path.basename(p) == skip:
            continue
        try:
            d = load(p)
        except Exception:
            continue
        for x in d.get("drop") or []:
            if x.get("id") and x.get("keep"):
                drop.setdefault(x["id"], x["keep"])
        for op in ("retire", "fragment"):
            for x in d.get(op) or []:
                if x.get("id"):
                    gone.add(x["id"])
        for x in d.get("rekind") or []:
            if x.get("id") and x.get("to"):
                kind.setdefault(x["id"], x["to"])
    return drop, gone, kind


def top(e):
    return e["file"].split("/")[0] if e["source"] == "raw" else e["source"]


def load(p):
    with open(p, encoding="utf-8") as fh:
        return json.load(fh)


def roots(cats):
    out = {}
    for k, v in cats["sources"].items():
        r = v["root"]
        if r.startswith("${"):
            var, tail = r[2:].split("}", 1)
            out[k] = os.path.join(os.environ.get(var, ""), tail.lstrip("/"))
        else:
            out[k] = os.path.join(MAIN, r)
    return out


ST_TIER = {"w": 0, "c": 0, "p": 1}
WC = {"w": 0, "c": 1, "p": 2}
CLASS = {"exact": 0, "approx": 1, "accurate-only": 2}


def bad_pins(e):
    """Pins named by a schematic netlister (`net-_q1-pad3_`, `unconnected-_u1-pad7_`: FOSSEE eSim exports) tell the user
    nothing about which pin is which; such a copy cannot be wired correctly and ranks after one with real pin names."""
    return 1 if any(re.match(r"(net-_|unconnected-_)", p or "", re.I) for p in (e.get("pins") or [])) else 0


def tier(e):
    if e.get("issue"):
        return 2
    return ST_TIER.get(e.get("st"), 2)


# ---------------------------------------------------------------- model text -> completeness
class Texts:
    """Definition text of entries, one file read at a time (cached by file for the current batch)."""

    def __init__(self, rootmap):
        self.roots = rootmap
        self.cache_key = None
        self.cache = None

    def lines(self, e):
        key = (e["source"], e["file"])
        if key != self.cache_key:
            p = os.path.join(self.roots.get(e["source"], ""), *e["file"].split("/"))
            try:
                with open(p, "rb") as fh:
                    raw = fh.read(IX.MAX_BYTES)
                txt, _ = IX.decode(raw)
            except OSError:
                txt = None
            self.cache_key, self.cache = key, (txt.replace("\r\n", "\n").replace("\r", "\n").split("\n") if txt else None)
        return self.cache

    def score(self, e):
        """(raw completeness, encrypted?) of a subckt definition: element lines + 0.25 x parameters."""
        ls = self.lines(e)
        if not ls:
            return None, False
        i = max(0, e["line"] - 1)
        el = pa = 0
        enc = False
        for ln in ls[i + 1:i + 6000]:
            s = ln.strip()
            if not s:
                continue
            u = s.upper()
            if u.startswith(".ENDS"):
                break
            if "$CDNENC" in u or "ENCRYPTED" in u or u.startswith(".PROTECT"):
                enc = True
            if s[0] in "*;$":
                continue
            if s[0] == "+":
                pa += nz_params(s)
                continue
            if s[0] == ".":
                pa += nz_params(s)
                continue
            el += 1
            pa += nz_params(s)
        return el + 0.25 * pa, enc


def meta_score(e):
    return (1 if e.get("manufacturer") else 0) + (1 if e.get("description") else 0) + (1 if e.get("pins") else 0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", default=os.path.join(REPO, "ui", "public", "catalog"))
    ap.add_argument("--out", default=os.path.join(HERE, "audit", "other.json"))
    ap.add_argument("--decisions", default=os.path.join(HERE, "audit"), help="folder of the other agents' decision files")
    ap.add_argument("--fixes", default=os.path.join(HERE, "audit_other_fixes.json"), help="corrected models to list as `fix`")
    ap.add_argument("--checked", default=os.path.join(HERE, "audit_other_checked.json"), help="datasheet checks to merge in")
    a = ap.parse_args()
    cat = a.catalog
    cats = load(os.path.join(cat, "categories.json"))
    T = Texts(roots(cats))
    overrides = set(load(os.path.join(HERE, "kind-overrides.json")).get("overrides", {})) if os.path.isfile(os.path.join(HERE, "kind-overrides.json")) else set()
    klass = {}
    for f in glob.glob(os.path.join(cat, "model-status", "other*.json")):
        for k, v in load(f).get("models", {}).items():
            if v.get("class"):
                klass[k] = v["class"]

    # the other agents' decisions so far: dropped / retired copies are no candidates, rekinded ones count in their new kind
    dec_drop, dec_gone, dec_kind = load_decisions(a.decisions, "other.json")
    print(f"other agents' decisions: {len(dec_drop)} drops, {len(dec_gone)} retired / fragments, {len(dec_kind)} rekinds", flush=True)
    # specific kinds: normalised part number -> copies; files -> names (siblings)
    spec = defaultdict(list)
    into_other = []
    siblings = defaultdict(set)
    for kind in SPECIFIC:
        for f in cats["files"].get(kind, []):
            for e in load(os.path.join(cat, f)):
                n = norm(e.get("part") or e["mpn"])
                siblings[(e["source"], e["file"])].add(n)
                if e["id"] in dec_drop or e["id"] in dec_gone:
                    continue
                r = {k: e.get(k) for k in ("id", "mpn", "part", "kind", "st", "issue", "source", "file", "line", "manufacturer", "description", "pins", "encrypted")}
                r["kind"] = dec_kind.get(e["id"], kind)
                if r["kind"] == "other":
                    r["from_kind"] = kind
                    into_other.append(r)  # moved here by its kind's agent: competes with the other copies
                    continue
                spec[n].append(r)
    other = []
    for f in cats["files"]["other"]:
        for e in load(os.path.join(cat, f)):
            other.append({k: e.get(k) for k in ("id", "mpn", "part", "st", "issue", "source", "file", "line", "manufacturer", "description", "pins", "encrypted", "copies")})
            siblings[(e["source"], e["file"])].add(norm(e.get("part") or e["mpn"]))
    for r in into_other:
        if r["id"] not in dec_gone:
            other.append(r)
    for fr in load(os.path.join(cat, "fragments.json")):
        siblings[(fr["source"], fr["file"])].add(norm(fr["mpn"]))
    print(f"other: {len(other)} entries; specific kinds: {sum(len(v) for v in spec.values())} entries", flush=True)

    out = {"drop": [], "meta": [], "rename": [], "fix": [], "retire": [], "fragment": [], "rekind": [], "maker": [], "checked": []}
    stats = Counter()
    rest = []
    for e in other:
        if e.get("from_kind") is None and (e["id"] in dec_drop or e["id"] in dec_gone or dec_kind.get(e["id"], "other") != "other"):
            stats["handled by another agent"] += 1
            continue
        n = norm(e.get("part") or e["mpn"])
        e["n"] = n
        stem = norm(os.path.splitext(os.path.basename(e["file"]))[0])
        if not part_like(n):
            par = sorted(s for s in siblings[(e["source"], e["file"])] if s != n and part_like(s) and len(s) >= 4 and s in stem)
            if par:
                out["fragment"].append({"id": e["id"], "mpn": e["mpn"], "parents": par[:3],
                                        "why": f"building block of the {par[0]} macromodel in {e['file']} (a name, not a part number; the parent's X cards are "
                                               f"{'encrypted' if e.get('st') == 'p' or e.get('encrypted') else 'not visible to index.py'})"})
                stats["fragment"] += 1
                continue
        if junk(n, e):
            out["retire"].append({"id": e["id"], "mpn": e["mpn"], "why": f"junk name `{e['mpn']}`: no part behind it ({top(e)}/{e['file']}:{e['line']})",
                                  "tried": "a part number in the name, description or file name to rename it to: none"})
            stats["retire junk"] += 1
            continue
        rest.append(e)

    # 3. cross-kind: the specific kind keeps the part
    def spec_rank(c):
        return (tier(c), bad_pins(c), IX.priority(c), -meta_score(c), len(c["file"]), c["file"], c["line"])

    left = []
    misfiled_done = set()
    for e in rest:
        cands = spec.get(e["n"])
        if not cands:
            left.append(e)
            continue
        sane = [c for c in cands if not MISFILED.search(os.path.basename(c["file"]) + " " + (c.get("description") or ""))]
        if not sane:
            # every copy in the specific kinds is a thyristor / valve filed there by mistake: they move here and compete
            for c in cands:
                if c["id"] not in misfiled_done:
                    misfiled_done.add(c["id"])
                    out["rekind"].append({"id": c["id"], "mpn": c["mpn"], "to": "other",
                                          "why": f"{c['mpn']} is filed under {c['kind']} but its file / description says otherwise ({c['file']}); it is a part of the other kind"})
                    stats["rekind misfiled to other"] += 1
                    c2 = dict(c, n=e["n"], from_kind=c["kind"])
                    left.append(c2)
            left.append(e)
            continue
        cands = sane
        best = min(cands, key=spec_rank)
        kinds = Counter(c["kind"] for c in cands)
        if tier(best) == 2 and tier(e) < 2:
            # no copy in the specific kind runs and this one does: it stays here (moving it would need that kind's bench;
            # several of those copies are themselves misfiled). The integration's cross-kind check lists it.
            left.append(e)
            stats["cross kept (only this copy runs)"] += 1
            continue
        out["drop"].append({"id": e["id"], "keep": best["id"], "mpn": e["mpn"],
                            "why": f"cross-kind duplicate: {e['mpn']} is listed under {best['kind']} ({best['source']}/{best['file']}:{best['line']}); the specific kind keeps it"})
        stats["drop cross"] += 1
        if not best.get("manufacturer") and e.get("manufacturer"):
            out["maker"].append({"id": best["id"], "manufacturer": e["manufacturer"], "why": f"taken from the dropped `other` copy {e['id']} ({top(e)})"})

    # 4. one per part within other
    groups = defaultdict(list)
    for e in left:
        groups[e["n"]].append(e)
    multi = {n: es for n, es in groups.items() if len(es) > 1}
    print(f"cross-kind: {stats['drop cross']} dropped, {stats['rekind cross']} rekinded; groups with copies: {len(multi)} "
          f"({sum(len(v) for v in multi.values())} entries)", flush=True)
    need = sorted((e for es in multi.values() for e in es), key=lambda e: (e["source"], e["file"], e["line"]))
    for k, e in enumerate(need):
        sc, enc = T.score(e)
        e["raw"] = sc
        e["enc"] = enc or bool(e.get("encrypted"))
        if k and k % 20000 == 0:
            print(f"  read {k} / {len(need)} definitions", flush=True)
    for n, es in sorted(multi.items()):
        mx = max((x["raw"] or 0) for x in es) or 1
        for x in es:
            x["score"] = round((x["raw"] or 0) / mx, 2) if x["raw"] is not None and not x["enc"] else 0.5

        def rank(x):
            return (tier(x), bad_pins(x), -round(x["score"], 1), IX.priority(x), WC.get(x.get("st"), 3), CLASS.get(klass.get(x["id"]), 3), -meta_score(x),
                    len(x["file"]), x["file"], x["line"])

        es.sort(key=rank)
        keep = es[0]
        for x in es[1:]:
            why = (f"duplicate of {keep['mpn']} ({top(keep)}/{keep['file']}:{keep['line']}): "
                   + ("the keeper runs in ngspice" if tier(keep) < tier(x) and tier(keep) == 0 else
                      "the keeper runs" if tier(keep) < tier(x) else
                      "the keeper is more complete" if round(keep["score"], 1) > round(x["score"], 1) else
                      "better source" if IX.priority(keep) < IX.priority(x) else
                      "the keeper runs unmodified / better class or metadata" if (WC.get(keep.get("st"), 3), CLASS.get(klass.get(keep["id"]), 3), -meta_score(keep)) <
                      (WC.get(x.get("st"), 3), CLASS.get(klass.get(x["id"]), 3), -meta_score(x)) else "same rank, shorter path"))
            out["drop"].append({"id": x["id"], "keep": keep["id"], "mpn": x["mpn"], "why": why, "score": {"keep": keep["score"], "this": x["score"]}})
            stats["drop dup"] += 1
        # metadata merge into the keeper
        dropped = es[1:]
        makers = {x["manufacturer"] for x in dropped if x.get("manufacturer")}
        vendor = [x for x in dropped if x.get("manufacturer") and IX.priority(x) == 0 and x["source"] in ("raw", "rawfix") and top(x) not in VENDOR_FOLDERS_EXCLUDE]
        if not keep.get("manufacturer") and len(makers) == 1:
            out["maker"].append({"id": keep["id"], "manufacturer": makers.pop(), "why": "taken from the dropped copies (they agree)"})
            stats["maker merged"] += 1
        elif keep.get("manufacturer") and IX.priority(keep) >= 2 and vendor and len({v["manufacturer"] for v in vendor}) == 1 \
                and vendor[0]["manufacturer"] != keep["manufacturer"]:
            out["maker"].append({"id": keep["id"], "manufacturer": vendor[0]["manufacturer"],
                                 "why": f"community copy named {keep['manufacturer']}; the vendor's own copy ({top(vendor[0])}/{vendor[0]['file']}) says {vendor[0]['manufacturer']}"})
            stats["maker corrected"] += 1
        if not keep.get("description"):
            descs = [x["description"] for x in dropped if x.get("description") and re.search(r"[a-z]{3}", x["description"], re.I)]
            if descs:
                out["meta"].append({"id": keep["id"], "description": Counter(descs).most_common(1)[0][0], "why": "description taken from a dropped copy"})
                stats["meta merged"] += 1
    if os.path.isfile(a.checked):
        out["checked"] = load(a.checked).get("checked", [])
    # corrected models (library/raw-fix/audit/other/, SOURCES.txt there): written by hand from the datasheet and benched
    if os.path.isfile(a.fixes):
        out["fix"] = load(a.fixes).get("fix", [])
    doc = {"kind": "other", "generated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "agent": "E",
           "about": "tools/model-index/audit_other.py: other kind (fragments, junk, cross-kind duplicates, one model per part)", **out}
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    tmp = a.out + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
        # one decision per line: readable diffs, still plain JSON
        fh.write("{\n")
        head = [k for k in doc if not isinstance(doc[k], list)]
        for k in head:
            fh.write(f" {json.dumps(k)}: {json.dumps(doc[k], ensure_ascii=False)},\n")
        lists = [k for k in doc if isinstance(doc[k], list)]
        for j, k in enumerate(lists):
            items = doc[k]
            fh.write(f" {json.dumps(k)}: [" + ("\n" if items else ""))
            fh.write(",\n".join("  " + json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in items))
            fh.write(("\n ]" if items else "]") + ("," if j < len(lists) - 1 else "") + "\n")
        fh.write("}\n")
    os.replace(tmp, a.out)
    print("other.json: " + ", ".join(f"{k} {len(v)}" for k, v in out.items()))
    print("details: " + ", ".join(f"{k} {v}" for k, v in stats.items()))


if __name__ == "__main__":
    main()
