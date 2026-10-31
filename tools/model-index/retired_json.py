"""Write ui/public/catalog/retired.json from library/broken/catalog/*.json (what retire.py writes at the end of a
rebuild, for when the broken folder is already up to date and only this file is missing).

The app and bspice read it so a circuit that stores a retired id (or the id of a duplicate whose keeper was retired,
see aliases.json) is told "retired: <reason>" instead of "not found".

Usage:
    python -I tools/model-index/retired_json.py [--catalog ui/public/catalog] [--broken library/broken]
"""
import argparse
import glob
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", default=os.path.join(REPO, "ui", "public", "catalog"))
    ap.add_argument("--broken", default=os.path.join(REPO, "library", "broken"))
    a = ap.parse_args()
    rows, now = {}, ""
    for p in sorted(glob.glob(os.path.join(a.broken, "catalog", "*.json"))):
        if os.path.basename(p).startswith("_"):
            continue
        with open(p, encoding="utf-8") as fh:
            doc = json.load(fh)
        now = max(now, doc.get("generated", ""))
        for r in doc.get("entries", []):
            rows[r["id"]] = {"mpn": r["mpn"], "kind": doc.get("kind") or r.get("kind", ""), "maker": r.get("maker") or "", "reason": (r.get("reason") or "")[:300]}
    out = os.path.join(a.catalog, "retired.json")
    with open(out, "w", encoding="utf-8", newline="\n") as fh:
        json.dump({"generated": now, "count": len(rows), "about": "retired catalog entries (library/broken/catalog has the full records)", "retired": rows}, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"wrote {out}: {len(rows)} retired entries")


if __name__ == "__main__":
    main()
