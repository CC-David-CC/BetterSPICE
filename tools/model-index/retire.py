"""Retire catalog entries that cannot be made to work, and bring them back when they do (owner's policy: "only if all
options are exhausted then note them, remove them and put them in a broken folder").

An entry is retired only when all of these hold, after re-validation with every fix:
  - its model-status is `broken` or `encrypted` (or the catalog flags it encrypted);
  - it has no `replacedBy` (replace.py / bake.py found no working copy of the part);
  - no vendor fetch is pending for it: its part number is not listed in tools/model-index/vendor-fetch.json, or the
    fetch was done (a SOURCES.txt under library/raw-fix records it).
Retired entries leave the user-facing shards (ui/public/catalog/models-*.json) and are written to
ui/public/catalog/broken/<kind>.json with id, mpn, maker, source file:line, the final reason and what was tried, plus
the readable summary library/broken/README.md. The vendor files in library/raw are never touched: retiring is a
catalog operation only.

Reversible: `restore` puts every retired entry back into its kind's shard (rebuild.py does this first, so the entry
is validated again with the current fixes), and `retire` takes it out again only if it still qualifies.

Usage:
    python -I tools/model-index/retire.py restore [--catalog ui/public/catalog]
    python -I tools/model-index/retire.py retire  [--catalog ui/public/catalog] [--dry-run]
"""
import argparse
import datetime
import glob
import json
import os
import re
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
MAIN = r"."


def norm(m):
    return re.sub(r"[\s\-_./]+", "", m).lower()


def shard_files(cat):
    with open(os.path.join(cat, "categories.json"), encoding="utf-8") as fh:
        cats = json.load(fh)
    return cats, {k: [os.path.join(cat, f) for f in fs] for k, fs in cats["files"].items()}


def load_json(p, default):
    if not os.path.isfile(p):
        return default
    with open(p, encoding="utf-8") as fh:
        return json.load(fh)


def save_json(p, data, compact=True):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
        if compact:
            json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
        else:
            json.dump(data, fh, ensure_ascii=False, indent=1)
    os.replace(tmp, p)


def load_status(cat):
    st = {}
    for f in glob.glob(os.path.join(cat, "model-status", "*.json")):
        if os.path.basename(f) == "index.json":
            continue
        for k, v in load_json(f, {}).get("models", {}).items():
            st[k] = v
    return st


def pending_fetches(manifest, fetched_roots):
    """Normalised part numbers with a vendor fetch listed but not done yet."""
    man = load_json(manifest, {"items": []})
    done = ""
    for root in fetched_roots:
        for p in glob.glob(os.path.join(root, "**", "SOURCES.txt"), recursive=True):
            with open(p, encoding="utf-8", errors="replace") as fh:
                done += fh.read().lower() + "\n"
    out = set()
    for it in man.get("items", []):
        for part in it.get("parts", []):
            if part.lower() not in done:
                out.add(norm(part))
    return out


def tried(e, s):
    """What was tried for an entry, from its record and status."""
    r = (s.get("reason") or "")
    t = ["dependency resolver (includes, folder, collection, standard / generic libraries, global index)"]
    t.append("ngspice-native conversion" + (" (converted deck also failed)" if "converted deck" in r or "raw text also fails" in r else ""))
    t.append("validation benches re-run (--retry-broken)")
    t.append("replacement search: no working copy of the same part (replace.py, docs/replacements/*.json)")
    t.append("vendor fetch: none pending (tools/model-index/vendor-fetch.json)")
    return t


def restore(cat, quiet=False):
    """Put every retired entry back into its kind's shard (the last shard of the kind)."""
    cats, files = shard_files(cat)
    bdir = os.path.join(cat, "broken")
    n = 0
    for p in glob.glob(os.path.join(bdir, "*.json")):
        doc = load_json(p, {})
        kind = doc.get("kind") or os.path.splitext(os.path.basename(p))[0]
        back = [r["entry"] for r in doc.get("entries", []) if r.get("entry")]
        if not back:
            os.remove(p)
            continue
        if kind not in files or not files[kind]:
            fn = f"models-{kind}.json"
            cats["files"][kind] = [fn]
            files[kind] = [os.path.join(cat, fn)]
            save_json(files[kind][0], [])
        have = set()
        for f in files[kind]:
            have.update(e["id"] for e in load_json(f, []))
        target = files[kind][-1]
        arr = load_json(target, [])
        for e in back:
            if e["id"] not in have:
                arr.append(e)
                n += 1
        save_json(target, arr)
        os.remove(p)
    recount(cat, cats)
    if not quiet:
        print(f"restored {n} retired entries into the shards")
    return n


def recount(cat, cats):
    kinds = Counter()
    for k, fs in cats["files"].items():
        for f in fs:
            kinds[k] += len(load_json(os.path.join(cat, f), []))
    cats["kinds"] = dict(kinds.most_common())
    cats["total"] = sum(kinds.values())
    save_json(os.path.join(cat, "categories.json"), cats, compact=False)


def retire(cat, manifest=os.path.join(HERE, "vendor-fetch.json"), fetched=(os.path.join(MAIN, "library", "raw-fix"),),
           readme=os.path.join(REPO, "library", "broken", "README.md"), dry_run=False, quiet=False):
    cats, files = shard_files(cat)
    status = load_status(cat)
    pending = pending_fetches(manifest, fetched)
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    out = defaultdict(list)
    for kind, fs in files.items():
        for f in fs:
            arr = load_json(f, [])
            keep = []
            for e in arr:
                s = status.get(e["id"], {})
                st = s.get("s")
                bad = st in ("broken", "encrypted") or (e.get("encrypted") and st != "works" and st != "converted")
                if bad and not e.get("replacedBy") and norm(e["mpn"]) not in pending:
                    out[kind].append({"id": e["id"], "mpn": e["mpn"], "maker": e.get("manufacturer"), "source": e["source"],
                                      "at": f"{e['file']}:{e['line']}", "status": st or "encrypted", "reason": (s.get("reason") or "")[:600],
                                      "tried": tried(e, s), "retired": now, "entry": e})
                else:
                    keep.append(e)
            if not dry_run and len(keep) != len(arr):
                save_json(f, keep)
    n = sum(len(v) for v in out.values())
    if not dry_run:
        for kind, rows in out.items():
            save_json(os.path.join(cat, "broken", f"{kind}.json"), {"kind": kind, "generated": now, "count": len(rows), "entries": rows})
        recount(cat, cats)
        write_readme(readme, out, now)
    if not quiet:
        print(f"retired {n} entries" + (" (dry run)" if dry_run else "") + ": " + ", ".join(f"{k} {len(v)}" for k, v in sorted(out.items())))
    return out


def cause(r):
    r = r.lower()
    for k, w in (("encrypted", "encrypt"), ("missing dependency", "defined nowhere"), ("timeout", "no answer within"), ("crash", "crashed"),
                 ("undefined parameter", "undefined parameter"), ("unsupported construct", "no ngspice equivalent"), ("convergence", "timestep too small"),
                 ("syntax", "syntax"), ("model / subcircuit not found by ngspice", "unknown subckt"), ("model not found by ngspice", "can't find model")):
        if w in r:
            return k
    return "other ngspice failure"


def write_readme(path, out, now):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    lines = ["# Retired catalog entries", "",
             f"Generated {now} by `tools/model-index/retire.py` (last step of `tools/model-index/rebuild.py`).", "",
             "These catalog entries are still broken or encrypted after every fix (dependency resolver, ngspice-native conversion, "
             "bench re-runs), have no working copy of the same part (`replace.py`, `docs/replacements/*.json`) and no pending vendor "
             "fetch (`tools/model-index/vendor-fetch.json`). They are out of the library; the vendor files in `library/raw` are untouched. "
             "The machine-readable records (id, part, maker, file:line, reason, what was tried, the original catalog entry) are in "
             "`ui/public/catalog/broken/<kind>.json`. A later rebuild restores every entry first and retires it again only if it still fails.", ""]
    tot = sum(len(v) for v in out.values())
    lines += [f"**{tot} entries retired.**", "", "| kind | retired | top causes |", "|---|---|---|"]
    for k, rows in sorted(out.items(), key=lambda x: -len(x[1])):
        c = Counter(cause(r["reason"] if r["status"] != "encrypted" else "encrypted") for r in rows)
        lines.append(f"| {k} | {len(rows)} | " + ", ".join(f"{a} {b}" for a, b in c.most_common(4)) + " |")
    lines += ["", "## Examples per kind", ""]
    for k, rows in sorted(out.items()):
        lines.append(f"### {k}")
        for r in rows[:15]:
            lines.append(f"- `{r['mpn']}` ({r['maker'] or 'unknown maker'}), {r['source']}/{r['at']}: {r['status']}: {re.sub(r'[|`]', ' ', r['reason'])[:180]}")
        if len(rows) > 15:
            lines.append(f"- ... {len(rows) - 15} more in `ui/public/catalog/broken/{k}.json`")
        lines.append("")
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(lines))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["retire", "restore"])
    ap.add_argument("--catalog", default=os.path.join(REPO, "ui", "public", "catalog"))
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    if a.cmd == "restore":
        restore(a.catalog)
    else:
        retire(a.catalog, dry_run=a.dry_run)
