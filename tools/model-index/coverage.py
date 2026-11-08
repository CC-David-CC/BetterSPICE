"""Jelly-bean coverage report: which commonly used parts have at least one model in the catalog.

    python -I tools/model-index/coverage.py [--catalog ui/public/catalog] [--out docs/MODEL_COVERAGE.md]

Inputs:  tools/model-index/jellybeans.json  ("core" parts, "extended" parts, "headline_n" per category)
         ui/public/catalog/models-*.json    (built by index.py)
Output:  docs/MODEL_COVERAGE.md  and  tools/model-index/coverage-history.json (one line per run: before/after tracking)

Matching works on names only. A catalog model counts for a part when, after upper-casing and dropping punctuation,
  - the names are equal ("exact"), or
  - the catalog name starts with the part name and the rest looks like a package / grade / ordering suffix
    (LM358 -> LM358N, LM358DR, LM358ADR2G; 2N3904 -> 2N3904BU; TL431 -> TL431ACLP, TL431-5), or
  - the catalog name is a known vendor prefix + part name (SN74HC00, MC7805, UA741, KA431), or
  - the part's own '|' aliases match under the same rules.
Variant matches are reported separately from exact ones. A part without any model whose name is also not a KiCad
symbol is "unverified" (the checklist was written from memory, it may be a typo) and is listed apart from real gaps.
"""
import argparse
import bisect
import glob
import json
import os
import re
import sys
import time
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
MAIN = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # the repo

VENDOR_PREFIXES = ["SN", "MC", "CD", "UA", "KA", "MM", "DM", "TC", "HEF", "NTE", "NJM", "CA", "HA", "RC", "ST", "ON", "MIC", "IR", "ISL", "LTC", "AD", "LT", "TI", "M", "F", "N", "I", "S"]
# suffix: package / grade / ordering code, optionally digit-bearing (DR2G, CP, LT1G, TA, BU)
SUFFIX_RE = re.compile(r"^[A-Z]{1,5}\d?[A-Z]{0,4}$|^[A-Z]\d{1,2}$")


def norm(s):
    return re.sub(r"[^A-Z0-9]", "", s.upper())


def load_catalog(cat_dir):
    entries = []
    for fn in sorted(glob.glob(os.path.join(cat_dir, "models-*.json"))):
        with open(fn, encoding="utf-8") as fh:
            entries.extend(json.load(fh))
    return entries


def kicad_symbol_names():
    names = set()
    root = os.path.join(MAIN, "sources", "models", "kicad-symbols")
    for dp, dns, fns in os.walk(root):
        for fn in fns:
            if fn.endswith(".kicad_sym"):
                names.add(norm(fn[:-len(".kicad_sym")]))
    return names


class Index:
    def __init__(self, entries):
        self.keys = []  # (norm key, entry index, stripped-prefix)
        raw = []
        for i, e in enumerate(entries):
            n = norm(e["mpn"])
            if not n:
                continue
            raw.append((n, i, ""))
            for p in VENDOR_PREFIXES:
                if n.startswith(p) and len(n) - len(p) >= 3 and n[len(p)].isalnum():
                    raw.append((n[len(p):], i, p))
        raw.sort()
        self.keys = raw
        self.kk = [k[0] for k in raw]
        self.entries = entries

    def find(self, part):
        """-> (best, entries). best is 'exact' | 'variant' | None."""
        p = norm(part)
        if not p:
            return None, []
        lo = bisect.bisect_left(self.kk, p)
        exact, variant = [], []
        j = lo
        while j < len(self.kk) and self.kk[j].startswith(p):
            key, i, pref = self.keys[j]
            rest = key[len(p):]
            if rest == "":
                exact.append(i)
            elif SUFFIX_RE.match(rest) and not (rest[0].isdigit()):
                variant.append(i)
            else:
                # dash-separated variants ("LM1117-3.3", "TL431-5") keep a separator in the raw name
                raw = self.entries[i]["mpn"].upper()
                if re.match(re.escape(part.upper()) + r"[-_./ ]", raw):
                    variant.append(i)
            j += 1
        if exact:
            return "exact", exact
        if variant:
            return "variant", variant
        return None, []


REG_PREFIXES = ["", "L", "LM", "MC", "UA", "KA", "KIA", "AN", "TA", "SG", "HA", "NJM", "CS", "TL"]
REG_RE = re.compile(r"^(?:L|LM|MC|UA|KA|KIA|AN|TA|SG|HA|NJM|CS)?(7[89](?:L|M|S)?\d\d)$")


def family_names(part):
    """Looser names for the same family: the part without its grade letter / voltage suffix, 78xx regulator makers."""
    p = part.upper()
    out = []
    m = REG_RE.match(norm(p))
    if m:
        out += [pre + m.group(1) for pre in REG_PREFIXES]
    m = re.match(r"^(.+?)[-_ ]((?:\d+(?:\.\d+)?V?\d*)|ADJ|ADJUSTABLE)$", p)
    if m and len(m.group(1)) >= 4:
        out.append(m.group(1))
    m = re.match(r"^(.*\d)([A-Z]{1,2})$", norm(p))
    if m and len(m.group(1)) >= 4:
        out.append(m.group(1))
    return list(dict.fromkeys(out))


def split_alias(tok):
    return tok.split("|")


def sym_has(sorted_syms, part):
    p = norm(part)
    j = bisect.bisect_left(sorted_syms, p)
    while j < len(sorted_syms) and sorted_syms[j].startswith(p):
        rest = sorted_syms[j][len(p):]
        if rest == "" or (SUFFIX_RE.match(rest) and not rest[0].isdigit()):
            return True
        j += 1
    return False


def evaluate(parts, idx, symnames):
    """parts: list of tokens. -> list of dict(part, status, n, kinds, src, sample, verified)."""
    out = []
    for tok in parts:
        names = split_alias(tok)
        best, hit = None, []
        for nm in names:
            b, h = idx.find(nm)
            if b == "exact" or (b == "variant" and best is None):
                if b == "exact" and best != "exact":
                    best, hit = b, h
                elif best is None:
                    best, hit = b, h
        if best is None:
            for nm in names:
                for fam in family_names(nm):
                    b, h = idx.find(fam)
                    if b:
                        best, hit = "family", h
                        break
                if best:
                    break
        verified = True
        if best is None:
            verified = any(sym_has(symnames, nm) for nm in names)
        ents = [idx.entries[i] for i in hit]
        out.append({"part": names[0], "status": best, "n": len(ents),
                    "kinds": sorted({e["kind"] for e in ents}),
                    "sources": sorted({e["source"] for e in ents}),
                    "sample": ents[0]["mpn"] if ents else "", "verified": verified})
    return out


def pct(a, b):
    return f"{100.0 * a / b:.1f}%" if b else "-"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", default=os.path.join(REPO, "ui", "public", "catalog"))
    ap.add_argument("--list", default=os.path.join(HERE, "jellybeans.json"))
    ap.add_argument("--out", default=os.path.join(REPO, "docs", "MODEL_COVERAGE.md"))
    ap.add_argument("--history", default=os.path.join(HERE, "coverage-history.json"))
    ap.add_argument("--label", default="")
    a = ap.parse_args()

    jb = json.load(open(a.list, encoding="utf-8"))
    entries = load_catalog(a.catalog)
    idx = Index(entries)
    syms = sorted(kicad_symbol_names())
    headline_n = jb.get("headline_n", {})
    t0 = time.time()

    tiers = {}
    for tier in ("core", "extended"):
        tiers[tier] = {cat: evaluate(parts, idx, syms) for cat, parts in jb.get(tier, {}).items()}

    def tally(rows):
        t = {"total": len(rows), "exact": 0, "variant": 0, "family": 0, "none": 0, "unverified": 0}
        for r in rows:
            if r["status"] == "exact":
                t["exact"] += 1
            elif r["status"] == "variant":
                t["variant"] += 1
            elif r["status"] == "family":
                t["family"] += 1
            else:
                t["none"] += 1
                if not r["verified"]:
                    t["unverified"] += 1
        t["covered"] = t["exact"] + t["variant"] + t["family"]
        t["gaps"] = t["none"] - t["unverified"]
        return t

    headline = {cat: rows[:headline_n[cat]] if cat in headline_n else rows for cat, rows in tiers["core"].items()}
    summary = {
        "headline": {cat: tally(rows) for cat, rows in headline.items()},
        "core": {cat: tally(rows) for cat, rows in tiers["core"].items()},
        "extended": {cat: tally(rows) for cat, rows in tiers["extended"].items()},
    }

    def total(d):
        t = defaultdict(int)
        for v in d.values():
            for k, x in v.items():
                t[k] += x
        return dict(t)

    totals = {k: total(v) for k, v in summary.items()}

    # ---- history
    hist = []
    if os.path.exists(a.history):
        try:
            hist = json.load(open(a.history, encoding="utf-8"))
        except Exception:
            hist = []
    hist.append({"when": time.strftime("%Y-%m-%d %H:%M"), "label": a.label, "models": len(entries),
                 "headline": totals["headline"], "core": totals["core"], "extended": totals["extended"],
                 "by_cat_core": {c: [v["covered"], v["total"]] for c, v in summary["core"].items()}})
    json.dump(hist, open(a.history, "w", encoding="utf-8"), indent=1)

    # ---- markdown
    L = []
    L.append("# Model coverage of the jelly-bean checklist")
    L.append("")
    L.append(f"Generated by `tools/model-index/coverage.py` on {time.strftime('%Y-%m-%d %H:%M')} from {len(entries):,} catalog models "
             f"(`ui/public/catalog/models-*.json`) and `tools/model-index/jellybeans.json`. Do not edit by hand, re-run the script.")
    L.append("")
    L.append("A part is **covered** when the catalog holds a model whose name equals the part (exact), carries a package / grade / vendor-prefix "
             "variant of it (LM358 -> LM358N, LM358DR2G, SN74HC00, MC7805) or is the same family under a looser name (family: 1N5226B -> 1N5226, "
             "LM1117-3.3 -> LM1117, L7805 -> LM7805). Matching is by name only: a covered part may still be a model that "
             "fails validation (see `model-status`). Parts with no model and no KiCad symbol of that name are listed as *unverified* "
             "(the checklist was written from memory and may contain typos) and are not counted as gaps.")
    L.append("")
    L.append("| Tier | Parts | Covered | Exact | Variant | Family | No model (real gap) | No model, unverified |")
    L.append("|---|---|---|---|---|---|---|---|")
    for tier in ("headline", "core", "extended"):
        t = totals[tier]
        L.append(f"| {tier} | {t['total']} | {t['covered']} ({pct(t['covered'], t['total'])}) | {t['exact']} | {t['variant']} | {t['family']} | {t['gaps']} | {t['unverified']} |")
    L.append("")
    L.append("`headline` = the first parts of each core category (the most iconic ones); `core` = all commonly used parts; "
             "`extended` = full families and second sources.")
    L.append("")
    if len(hist) > 1:
        L.append("## History")
        L.append("")
        L.append("| Run | Catalog models | Headline covered | Core covered | Extended covered |")
        L.append("|---|---|---|---|---|")
        for h in hist[-12:]:
            L.append(f"| {h['when']} {h['label']} | {h['models']:,} | {h['headline']['covered']}/{h['headline']['total']} "
                     f"({pct(h['headline']['covered'], h['headline']['total'])}) | {h['core']['covered']}/{h['core']['total']} "
                     f"({pct(h['core']['covered'], h['core']['total'])}) | {h['extended']['covered']}/{h['extended']['total']} "
                     f"({pct(h['extended']['covered'], h['extended']['total'])}) |")
        L.append("")
    L.append("## Per category")
    L.append("")
    L.append("| Category | Headline | Core | Extended |")
    L.append("|---|---|---|---|")
    cats = list(dict.fromkeys(list(summary["core"]) + list(summary["extended"])))
    for c in cats:
        def cell(tier):
            t = summary[tier].get(c)
            return f"{t['covered']}/{t['total']} ({pct(t['covered'], t['total'])})" if t else "-"
        L.append(f"| {c} | {cell('headline')} | {cell('core')} | {cell('extended')} |")
    L.append("")
    L.append("## Gaps: core parts with no model anywhere in the catalog")
    L.append("")
    L.append("These are candidates for downloads (see the manual list in `docs/MODELS.md`) or behavioural `.bspart` models.")
    L.append("")
    for c, rows in tiers["core"].items():
        miss = [r["part"] for r in rows if r["status"] is None and r["verified"]]
        if miss:
            L.append(f"**{c}** ({len(miss)}): " + ", ".join(miss))
            L.append("")
    L.append("## Unverified (core): no model and not a KiCad symbol name")
    L.append("")
    for c, rows in tiers["core"].items():
        miss = [r["part"] for r in rows if r["status"] is None and not r["verified"]]
        if miss:
            L.append(f"**{c}** ({len(miss)}): " + ", ".join(miss))
            L.append("")
    L.append("## Extended parts with no model (real gaps only)")
    L.append("")
    for c, rows in tiers["extended"].items():
        miss = [r["part"] for r in rows if r["status"] is None and r["verified"]]
        if miss:
            L.append(f"**{c}** ({len(miss)}): " + ", ".join(miss[:400]) + (" ..." if len(miss) > 400 else ""))
            L.append("")
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    with open(a.out, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(L) + "\n")
    print(f"{len(entries)} models; {time.time() - t0:.1f}s")
    for tier in ("headline", "core", "extended"):
        t = totals[tier]
        print(f"{tier}: {t['covered']}/{t['total']} covered ({pct(t['covered'], t['total'])}), exact {t['exact']}, variant {t['variant']}, family {t['family']}, gaps {t['gaps']}, unverified {t['unverified']}")
    for c, v in summary["core"].items():
        print(f"  core {c:16s} {v['covered']:4d}/{v['total']:4d} {pct(v['covered'], v['total'])}")


if __name__ == "__main__":
    main()
