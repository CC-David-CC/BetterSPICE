"""Model audit integration (agent E): the duplicates left after every agent's decisions are applied.

Agents A-D each settled their own kinds, but entries that moved between kinds tonight (agent D's ~2,000 header-word
misfiles out of `regulator`, index.py's new header rule, the rekinds to `other`) met copies of the same part that the
target kind's agent never saw. Run on the *applied* shards; it writes tools/model-index/audit/zz-residual.json, and a
second `audit_apply.py apply` (which restores first) then applies everything together.

One entry per normalised part number across the whole catalog. Keeper, lower wins:
  1. a corrected model (audit fix) over a vendor original;
  2. runs in ngspice > PSpice only > broken / encrypted / check issue;
  3. real pin names over netlister names (`net-_q1-pad3_`);
  4. a specific kind over `other` (the part has a kind; `other` is the remainder), unless the specific-kind copy's file
     says thyristor / triac / valve (filed there by mistake);
  5. index.py priority(); 6. metadata (maker, description, pins); 7. shorter path, file, line.

Usage:
    python -I tools/model-index/audit_residual.py [--catalog ui/public/catalog] [--out tools/model-index/audit/zz-residual.json]
"""
import argparse
import datetime
import json
import os
import re
import sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, HERE)
import index as IX  # noqa: E402

TIER = {"w": 0, "c": 0, "p": 1}
MISFILED = re.compile(r"triac|thyrist|\bscr|sidac|\bdiac|tube|valv|pentode|triode", re.I)


def norm(m):
    return re.sub(r"[^A-Z0-9]", "", (m or "").upper())


def rank(e):
    fix = 0 if (e.get("audit") or {}).get("fix") or (e["source"] == "rawfix" and e["file"].startswith("audit/")) else 1
    tier = 2 if e.get("issue") else TIER.get(e.get("st"), 2)
    bad = 1 if any(re.match(r"(net-_|unconnected-_)", p or "", re.I) for p in e.get("pins") or []) else 0
    meta = (1 if e.get("manufacturer") else 0) + (1 if e.get("description") else 0) + (1 if e.get("pins") else 0)
    # a specific-kind copy whose file says thyristor / triac / valve is filed there by mistake: it ranks after `other`
    kindpen = 1 if e["kind"] == "other" else 2 if MISFILED.search(os.path.basename(e["file"])) else 0
    return (fix, tier, bad, kindpen, IX.priority(e), -meta, len(e["file"]), e["file"], e["line"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", default=os.path.join(REPO, "ui", "public", "catalog"))
    ap.add_argument("--out", default=os.path.join(HERE, "audit", "zz-residual.json"))
    a = ap.parse_args()
    with open(os.path.join(a.catalog, "categories.json"), encoding="utf-8") as fh:
        cats = json.load(fh)
    if not cats.get("audit"):
        sys.exit("the shards are not audited: run audit_apply.py apply first")
    groups = defaultdict(list)
    for kind, fs in cats["files"].items():
        for f in fs:
            with open(os.path.join(a.catalog, f), encoding="utf-8") as fh:
                for e in json.load(fh):
                    e["kind"] = kind
                    n = norm(e.get("part") or e["mpn"])
                    if n:
                        groups[n].append(e)
    drop = []
    cross = within = 0
    for n, es in sorted(groups.items()):
        if len(es) < 2:
            continue
        es.sort(key=rank)
        k = es[0]
        for x in es[1:]:
            same = x["kind"] == k["kind"]
            within += same
            cross += not same
            why = (f"{'duplicate' if same else 'cross-kind duplicate'} left after the agents' decisions: {k['mpn']} "
                   f"({k['kind']}, {k['source']}/{k['file']}:{k['line']}, st {k.get('st')}) keeps the part")
            drop.append({"id": x["id"], "keep": k["id"], "mpn": x["mpn"], "kind": x["kind"], "why": why})
    doc = {"kind": "residual", "generated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "agent": "E",
           "about": "tools/model-index/audit_residual.py: duplicates left after all decision files were applied", "drop": drop}
    with open(a.out, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("{\n" + ",\n".join(f" {json.dumps(k)}: {json.dumps(v)}" for k, v in doc.items() if k != "drop"))
        fh.write(',\n "drop": [\n' + ",\n".join("  " + json.dumps(x, ensure_ascii=False) for x in drop) + "\n ]\n}\n")
    print(f"zz-residual.json: {len(drop)} drops ({within} within a kind, {cross} across kinds)")


if __name__ == "__main__":
    main()
