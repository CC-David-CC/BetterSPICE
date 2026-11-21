"""Datasheet-check records for the catalog: turns the part-check results (one JSON per checked part, written by the
datasheet program) into ui/public/catalog/datasheet-check.json, keyed by catalog model id.

  python -I tools/model-index/datasheet_check.py [--results DIR] [--catalog DIR] [--out FILE] [--dry]

Rerunnable: it reads every results/<vendor>/<core>.json again and rewrites the one output file; nothing else is touched.
A result becomes a record only when it is backed: part status PASS or FLAG, a catalog model id that exists in
models-*.json, and at least one spec with a datasheet number and a verdict. REVIEW, FLAG-REVIEW (flag not confirmed yet)
and NOT-CHECKABLE results produce no record, so the app never shows a mark without a result behind it.

Record (compact keys): { c: 1, d: date, o: PASS|PARTIAL|FLAG, v: vendor folder, k: kind, t: datasheet title, u: source URL,
  h: start of the sheet's sha256, s: [ { i: spec id, r: PASS|FLAG|NOTE, q: 1 when the reading is unsure, lo/ty/hi: sheet
  min/typ/max in SI units, u: SI unit, m: model value (SI), p: sheet page, w: the sheet row text, b: bias } ],
  n: number of specs that could not be checked, g: the series code when the sheet is the maker's series datasheet }.
PARTIAL = every checked spec passed but some spec could not be checked.
g (series datasheet): parts with series ordering codes (IHLP inductors, NTC thermistors, varistors, TDK/EPCOS B-codes) may be
checked against the maker's series datasheet that covers them without printing the full code (part-check DS9 series gate,
level "S"). The level and the series code come from the part's source.json (<results>/../datasheets/pdf/<vendor>/<core>/)
when its sha256 is the result's sheet; the app then says "Checked against the series datasheet (<series>)"."""
import argparse
import glob
import json
import os
import re
import sys
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_RESULTS = "D:/BetterSPICE-temp/part-check/results"
DEFAULT_CATALOG = os.path.join(ROOT, "ui", "public", "catalog")
SHOWN = {"PASS", "FLAG"}  # part statuses that become a record
VERDICT = {"PASS": "PASS", "PASS-UNSURE": "PASS", "NOTE": "NOTE", "NOTE-UNSURE": "NOTE", "FLAG": "FLAG"}


def title_of(doc, core):
    path = urllib.parse.unquote(urllib.parse.urlparse((doc or {}).get("url", "")).path)
    base = re.sub(r"\.pdf$", "", os.path.basename(path), flags=re.I)
    return (base or core).replace("_", " ")


def si(v, scale):
    return None if v is None else float(f"{v * (scale if scale is not None else 1):.6g}")


def spec_record(s):
    verdict = VERDICT.get(s.get("status"))
    if verdict is None or s.get("page") is None:
        return None
    r = {"i": s["id"], "r": verdict, "p": s["page"], "u": s.get("unit") or "",
         "m": float(f"{s['model']:.6g}") if isinstance(s.get("model"), (int, float)) else None}  # a list (one value per bias point) has no single model value to show
    if s.get("status", "").endswith("UNSURE"):
        r["q"] = 1
    for key, src in (("lo", "min"), ("ty", "typ"), ("hi", "max")):
        v = si(s.get(src), s.get("scale"))
        if v is not None:
            r[key] = v
    if s.get("row"):
        r["w"] = s["row"]
    if s.get("bias"):
        r["b"] = s["bias"]
    return r


def confirmed_flags(results_dir):
    """Flags a person checked against the sheet's page and found real (results/ds5_checked.txt, lines "vendor/core:spec real").
    Only these reach the app: on parts the guards were not fitted on about 1 flag in 3 was a misreading (DS5, 20 Nov)."""
    p = os.path.join(results_dir, "ds5_checked.txt")
    if not os.path.exists(p):
        return set()
    out = set()
    for line in open(p, encoding="utf-8", errors="replace"):
        k, _, v = line.strip().partition(" ")
        if k and v.startswith("real"):
            out.add(k)
    return out


CONFIRMED = set()
SOURCES = None   # <results>/../datasheets/pdf: the part-check source.json files (series gate level and series code)


def series_of(res, doc):
    """The series code when the result's sheet passed the series gate (level S) and not the exact-number gate, else None."""
    if not SOURCES:
        return None
    p = os.path.join(SOURCES, res.get("vendor", ""), res.get("core", ""), "source.json")
    try:
        with open(p, encoding="utf8") as fh:
            src = json.load(fh)
    except (OSError, ValueError):
        return None
    ser = src.get("series") if isinstance(src.get("series"), dict) else {}
    if src.get("pre_gate") != "S" or not ser.get("code"):
        return None
    if doc.get("sha256") and src.get("sha256") and doc["sha256"][:16] != src["sha256"][:16]:
        return None   # the result was made from another sheet
    return str(ser["code"])


def record_of(res):
    """The compact record of one result, or None when the result is not a backed check."""
    if res.get("status") not in SHOWN:
        return None
    specs = [x for x in (spec_record(s) for s in res.get("specs", [])) if x and x["m"] is not None]
    if not specs:
        return None
    unchecked = sum(1 for s in res.get("specs", []) if s.get("status") == "NOT-CHECKABLE")
    # an unconfirmed flag is not shown: the spec is left out and counted as under review
    key = f'{res.get("vendor", "")}/{res.get("core", "")}'
    review = [x for x in specs if x["r"] == "FLAG" and f'{key}:{x["i"]}' not in CONFIRMED]
    specs = [x for x in specs if x not in review]
    if not specs:
        return None
    unchecked += len(review)
    flagged = any(x["r"] == "FLAG" for x in specs)
    overall = "FLAG" if flagged else ("PARTIAL" if unchecked else "PASS")
    doc = res.get("doc") or {}
    rec = {"c": 1, "d": (res.get("when") or "")[:10], "o": overall, "v": res.get("vendor", ""), "k": res.get("kind", ""),
           "t": title_of(doc, res.get("core", "")), "u": doc.get("url", ""), "h": (doc.get("sha256") or "")[:16],
           "s": specs, "n": unchecked}
    g = series_of(res, doc)
    if g:
        rec["g"] = g
    return rec


def catalog_ids(cat):
    ids = set()
    for f in glob.glob(os.path.join(cat, "models-*.json")):
        with open(f, encoding="utf8") as fh:
            ids.update(m["id"] for m in json.load(fh))
    return ids


def load_aliases(cat):
    """Old catalog id -> keeper id (aliases.json, written when the dedupe drops a duplicate)."""
    try:
        with open(os.path.join(cat, "aliases.json"), encoding="utf8") as fh:
            j = json.load(fh)
    except OSError:
        return {}
    a = j.get("aliases", j) if isinstance(j, dict) else {}
    return {k: v for k, v in a.items() if isinstance(v, str)}


def resolve(mid, ids, aliases):
    """The catalog id a result belongs to: itself, else its keeper through the aliases (chains followed), else None."""
    seen = set()
    while mid not in ids and mid in aliases and mid not in seen:
        seen.add(mid)
        mid = aliases[mid]
    return mid if mid in ids else None


def build(results_dir, ids, aliases=None):
    """(records by model id, stats). Results with no catalog id, or whose id is not in the catalog, are counted and skipped."""
    out, st = {}, {"results": 0, "no_record": 0, "no_catalog_match": 0, "matched": 0, "duplicate_id": 0, "by_overall": {}}
    global CONFIRMED, SOURCES
    CONFIRMED = confirmed_flags(results_dir)
    SOURCES = os.path.join(os.path.dirname(os.path.abspath(results_dir)), "datasheets", "pdf")
    for f in sorted(glob.glob(os.path.join(results_dir, "*", "*.json"))):
        with open(f, encoding="utf8") as fh:
            res = json.load(fh)
        st["results"] += 1
        rec = record_of(res)
        if rec is None:
            st["no_record"] += 1
            continue
        mid = (res.get("model") or {}).get("id")
        if mid and ids is not None:
            keeper = resolve(mid, ids, aliases or {})
            if keeper and keeper != mid:
                st["via_alias"] = st.get("via_alias", 0) + 1
            mid = keeper
        if not mid:
            st["no_catalog_match"] += 1
            continue
        if mid in out:
            st["duplicate_id"] += 1
            if out[mid]["d"] >= rec["d"]:
                continue
        else:
            st["matched"] += 1
        out[mid] = rec
    for r in out.values():
        st["by_overall"][r["o"]] = st["by_overall"].get(r["o"], 0) + 1
    return out, st


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--results", default=DEFAULT_RESULTS)
    ap.add_argument("--catalog", default=DEFAULT_CATALOG)
    ap.add_argument("--out")
    ap.add_argument("--dry", action="store_true")
    a = ap.parse_args(argv)
    out_file = a.out or os.path.join(a.catalog, "datasheet-check.json")
    recs, st = build(a.results, catalog_ids(a.catalog), load_aliases(a.catalog))
    doc = {"about": "Datasheet check per catalog model id (tools/model-index/datasheet_check.py, from the part-check results). See that file for the keys.",
           "count": len(recs), "models": dict(sorted(recs.items()))}
    if not a.dry:
        with open(out_file, "w", encoding="utf8", newline="\n") as fh:
            json.dump(doc, fh, separators=(",", ":"), ensure_ascii=False)
    print(json.dumps(st))
    return 0


if __name__ == "__main__":
    sys.exit(main())
