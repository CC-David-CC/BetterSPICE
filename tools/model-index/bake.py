"""Bake validation results into the catalog shards so the library can show them without loading model-status.

For every entry of ui/public/catalog/models-*.json:
    st     "w" works | "c" converted | "e" encrypted | "b" broken  (bspice models validate, model-status/*.json)
    issue  why the entry cannot be used as listed, from `bspice models check --out <report>` (undefined
           dependencies, malformed header, definition not found); absent when the check found nothing
    replacedBy  {id, mpn, kind, origin, reason} of the working entry of the same part (replace.py ->
           tools/model-index/replacements.json), on broken / encrypted / issue entries only

Usage (after index.py, `bspice models reshard`, `bspice models validate` and `bspice models check --out tools/model-index/check-report.json`):
    python -I tools/model-index/bake.py [--catalog ui/public/catalog] [--check tools/model-index/check-report.json]
index.py calls bake() itself, so a rebuilt catalog keeps the fields.
"""
import time
import argparse
import glob
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
ST = {"works": "w", "converted": "c", "encrypted": "e", "broken": "b", "pspice": "p"}
# classes of `bspice models check` that make an entry unusable as listed (kind_suspect / line_moved are indexer
# bugs, fixed at the source, not user-facing)
ISSUE = {"def_missing": "definition not found in its file", "type_mismatch": "the file defines a different card",
         "closure_incomplete": "uses models that are not in its file (missing include)",
         "pins_mismatch": "malformed .subckt header", "file_missing": "model file missing"}


def load_status(cat):
    out = {}
    for f in glob.glob(os.path.join(cat, "model-status", "*.json")):
        if os.path.basename(f) == "index.json":
            continue
        with open(f, encoding="utf-8") as fh:
            for k, v in json.load(fh).get("models", {}).items():
                # Cadence-encrypted entries that run through PSpice (sim: pspice) get their own marker `p`
                out[k] = "pspice" if v.get("sim") == "pspice" and v.get("s") in ("works", "converted") else v.get("s")
    return out


def load_issues(path):
    if not path or not os.path.isfile(path):
        return {}
    with open(path, encoding="utf-8") as fh:
        rep = json.load(fh)
    out = {}
    for f in rep.get("findings", []):
        about = ISSUE.get(f.get("class"))
        if about:
            d = f.get("detail", "")
            d = d.split(": ", 1)[1] if ": " in d else d
            out[f["id"]] = f"{about}: {d}"[:160]
    return out


def load_replacements(path):
    if not path or not os.path.isfile(path):
        return {}
    with open(path, encoding="utf-8") as fh:
        return json.load(fh).get("replacements", {})


def open_retry(p, tries=20):
    """Open for writing. On Windows a file written a moment ago can refuse a new open for a few seconds (Errno 22, a
    scanner still holds it): index.py writes a shard and bakes it straight after, and that killed a rebuild."""
    for k in range(tries):
        try:
            return open(p, "w", encoding="utf-8", newline="\n")
        except OSError:
            if k == tries - 1:
                raise
            time.sleep(0.5)


def bake(cat, check=None, quiet=False, replacements=os.path.join(HERE, "replacements.json")):
    with open(os.path.join(cat, "categories.json"), encoding="utf-8") as fh:
        cats = json.load(fh)
    status = load_status(cat)
    issues = load_issues(check)
    repl = load_replacements(replacements)
    # a replacement that the model audit dropped as a duplicate points at its keeper (audit_apply.py, aliases.json)
    ap = os.path.join(cat, "aliases.json")
    if os.path.isfile(ap):
        with open(ap, encoding="utf-8") as fh:
            aliases = json.load(fh).get("aliases", {})
        repl = {k: (dict(v, id=aliases[v["id"]]) if isinstance(v, dict) and v.get("id") in aliases else v) for k, v in repl.items()}
    counts = {"w": 0, "c": 0, "e": 0, "b": 0, "p": 0, "none": 0, "issue": 0, "replaced": 0}
    for kind, files in cats["files"].items():
        for fn in files:
            p = os.path.join(cat, fn)
            with open(p, encoding="utf-8") as fh:
                arr = json.load(fh)
            for e in arr:
                s = ST.get(status.get(e["id"]))
                if s:
                    e["st"] = s
                else:
                    e.pop("st", None)
                counts[s or "none"] += 1
                if e["id"] in issues:
                    e["issue"] = issues[e["id"]]
                    counts["issue"] += 1
                elif check:
                    e.pop("issue", None)
                # a working copy of the same part stands in for a broken / encrypted entry (replace.py)
                # (not for "p": a PSpice-verified encrypted entry runs as it is)
                r = repl.get(e["id"]) if s != "p" and (s in ("b", "e") or e.get("issue") or e.get("encrypted")) else None
                if r:
                    e["replacedBy"] = r
                    counts["replaced"] += 1
                else:
                    e.pop("replacedBy", None)
            with open_retry(p) as fh:
                json.dump(arr, fh, ensure_ascii=False, separators=(",", ":"))
    cats.setdefault("optional_fields", {})["st"] = "validation status: w works, c converted, e encrypted, b broken, p Cadence-encrypted and runs in PSpice (bake.py)"
    cats["optional_fields"]["issue"] = "why the entry cannot be used as listed (bspice models check, bake.py)"
    cats["optional_fields"]["replacedBy"] = "{id, mpn, kind, origin, reason}: the working entry of the same part that is placed instead (replace.py, bake.py)"
    cats["status_counts"] = counts
    with open(os.path.join(cat, "categories.json"), "w", encoding="utf-8", newline="\n") as fh:
        json.dump(cats, fh, ensure_ascii=False, indent=1)
    if not quiet:
        print("baked: " + ", ".join(f"{k} {v}" for k, v in counts.items()))
    return counts


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", default=os.path.join(REPO, "ui", "public", "catalog"))
    ap.add_argument("--check", default=os.path.join(HERE, "check-report.json"))
    ap.add_argument("--replacements", default=os.path.join(HERE, "replacements.json"))
    a = ap.parse_args()
    bake(a.catalog, a.check, replacements=a.replacements)
