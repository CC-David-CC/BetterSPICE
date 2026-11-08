"""Retire catalog entries that cannot be made to work, and bring them back when they do (owner's policy: "only if all
options are exhausted then note them, remove them and put them in a broken folder").

Owner's rule ("whatever we can't run needs to be removed from the app, encrypted or not"): an entry stays in the
catalog only if it runs: model-status works / converted (ngspice), works through PSpice (agent PSP's marker
`engine: "pspice"`), or its `replacedBy` runs. Everything else, encrypted entries included, is retired.
Retired entries leave the user-facing shards (ui/public/catalog/models-*.json; categories.json counts follow) and are
written to library/broken/catalog/<kind>.json (id, mpn, maker, source file:line, final reason, what was tried, the
original entry), library/broken/index.csv (one row per entry) and library/broken/README.md (summary); a copy of each
retired entry's model file goes to library/broken/files/<source>/<same path>. Originals (library/raw, the KiCad
library, the LTspice install) are never moved or deleted.

Reversible: `restore` puts every retired entry back into its kind's shard (rebuild.py does this first, so the entry
is validated again with the current fixes), and `retire` takes it out again only if it still qualifies.

Usage:
    python -I tools/model-index/retire.py restore [--catalog ui/public/catalog]
    python -I tools/model-index/retire.py retire  [--catalog ui/public/catalog] [--dry-run]
"""
import argparse
import csv
import shutil
import datetime
import glob
import json
import os
import re
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
MAIN = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # the repo
HOLD = os.path.join(HERE, "retire-hold.json")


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


RUNS = ("works", "converted")


def runs(s):
    """A status record that runs: works / converted in ngspice, or works through PSpice (agent PSP's marker
    `engine: "pspice"`, TI models)."""
    if not s:
        return False
    if s.get("s") in RUNS:
        return True
    # broken-in-PSpice records carry engine "pspice" too: only a PSpice pass counts
    if s.get("s") == "broken":
        return False
    eng = s.get("engine")
    return eng == "pspice" or (isinstance(eng, dict) and eng.get("engine") == "pspice" and eng.get("pass", True))


def tried(e, s, replaced):
    """What was tried for an entry, from its record and status."""
    r = (s.get("reason") or "")
    t = ["dependency resolver (includes, folder, collection, standard / generic libraries, global index)"]
    if s.get("s") == "encrypted" or e.get("encrypted"):
        t.append("encrypted vendor model: ngspice cannot read it; PSpice run: " + ("passed" if runs(s) else "no PSpice result"))
    else:
        t.append("ngspice-native conversion" + (" (converted deck also failed)" if "converted deck" in r or "raw text also fails" in r else ""))
        t.append("validation benches re-run (--retry-broken)")
    t.append("replacement search: " + (f"replacement {replaced} does not run" if replaced else "no working copy of the same part (replace.py, docs/replacements/*.json)"))
    t.append("vendor fetch: tools/model-index/vendor-fetch.json / library/raw-fix")
    return t


def source_roots(cat):
    """Catalog source -> folder (categories.json roots, resolved like catalog::resolve_root)."""
    cats = load_json(os.path.join(cat, "categories.json"), {})
    out = {}
    for k, v in cats.get("sources", {}).items():
        r = v.get("root", "")
        if r.startswith("${"):
            var, tail = r[2:].split("}", 1)
            out[k] = os.path.join(os.environ.get(var, ""), tail.lstrip("/"))
            continue
        for base in (REPO, MAIN):
            p = os.path.join(base, r)
            if os.path.isdir(p):
                out[k] = p
                break
        else:
            out[k] = os.path.join(MAIN, r)
    return out


def restore(cat, broken_dir=os.path.join(REPO, "library", "broken"), quiet=False):
    """Put every retired entry back into its kind's shard (the last shard of the kind) and drop the file copies; the
    next retire judges every entry again."""
    cats, files = shard_files(cat)
    n = 0
    # records live in library/broken/catalog (outside the app); ui/public/catalog/broken is the old place
    for p in glob.glob(os.path.join(records_dir(broken_dir), "*.json")) + glob.glob(os.path.join(cat, "broken", "*.json")):
        doc = load_json(p, {})
        kind = doc.get("kind") or os.path.splitext(os.path.basename(p))[0]
        back = [r["entry"] for r in doc.get("entries", []) if r.get("entry")]
        if back:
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
    if os.path.isfile(os.path.join(cat, "retired.json")):
        os.remove(os.path.join(cat, "retired.json"))
    # copies of retired model files are no longer needed once their entries are back
    shutil.rmtree(os.path.join(broken_dir, "files"), ignore_errors=True)
    for f in ("index.csv",):
        if os.path.isfile(os.path.join(broken_dir, f)):
            os.remove(os.path.join(broken_dir, f))
    recount(cat, cats, broken_dir)
    if not quiet:
        print(f"restored {n} retired entries into the shards")
    return n


def records_dir(broken_dir):
    """Retired catalog records: next to the README and index.csv, not under ui/public (the app ships that)."""
    return os.path.join(broken_dir, "catalog")


def recount(cat, cats, broken_dir=os.path.join(REPO, "library", "broken")):
    """categories.json counts follow the shards: total, per kind, per status (st), encrypted."""
    kinds, st, enc = Counter(), Counter(), 0
    for k, fs in cats["files"].items():
        for f in fs:
            arr = load_json(os.path.join(cat, f), [])
            kinds[k] += len(arr)
            for e in arr:
                st[e.get("st") or "none"] += 1
                enc += bool(e.get("encrypted"))
    cats["kinds"] = dict(kinds.most_common())
    cats["total"] = sum(kinds.values())
    cats["encrypted"] = enc
    if "status_counts" in cats:
        sc = cats["status_counts"]
        for k in ("w", "c", "e", "b", "none"):
            sc[k] = st.get(k, 0)
        sc["replaced"] = sum(1 for k2, fs in cats["files"].items() for f in fs for e in load_json(os.path.join(cat, f), []) if e.get("replacedBy"))
    broken = load_json(os.path.join(records_dir(broken_dir), "_summary.json"), None)
    cats["retired"] = broken.get("total", 0) if broken else 0
    save_json(os.path.join(cat, "categories.json"), cats, compact=False)


def retire(cat, manifest=os.path.join(HERE, "vendor-fetch.json"), fetched=(os.path.join(MAIN, "library", "raw-fix"),),
           broken_dir=os.path.join(REPO, "library", "broken"), dry_run=False, quiet=False, copy_files=True):
    """Owner's rule: an entry stays only if it runs (works / converted in ngspice, works through PSpice), or its
    replacedBy runs. Everything else, encrypted or not, is retired with its reason and what was tried."""
    cats, files = shard_files(cat)
    status = load_status(cat)
    roots = source_roots(cat)
    # retire-hold.json: entries whose new broken verdict waits for a bench review (a forced re-run turned working parts
    # broken that may be bench faults: OPAx241, LMV711 "no pin order makes a unity-gain buffer"); they stay listed
    held = set(load_json(HOLD, {}).get("hold", {}))
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    out = defaultdict(list)
    for kind, fs in files.items():
        for f in fs:
            arr = load_json(f, [])
            keep = []
            for e in arr:
                s = status.get(e["id"], {})
                rb = e.get("replacedBy") or {}
                if runs(s) or (rb.get("id") and runs(status.get(rb["id"], {}))) or e["id"] in held:
                    keep.append(e)
                    continue
                st = s.get("s") or ("encrypted" if e.get("encrypted") else "not validated")
                if e.get("encrypted") and st == "broken":
                    st = "encrypted"
                out[kind].append({"id": e["id"], "mpn": e["mpn"], "kind": kind, "maker": e.get("manufacturer"), "source": e["source"],
                                  "file": e["file"], "line": e["line"], "at": f"{e['file']}:{e['line']}", "status": st,
                                  "reason": (s.get("reason") or ("never validated" if not s else ""))[:600],
                                  "tried": tried(e, s, rb.get("mpn")), "retired": now, "entry": e})
            if not dry_run and len(keep) != len(arr):
                save_json(f, keep)
    n = sum(len(v) for v in out.values())
    if not dry_run:
        for kind, rows in out.items():
            save_json(os.path.join(records_dir(broken_dir), f"{kind}.json"), {"kind": kind, "generated": now, "count": len(rows), "entries": rows})
        save_json(os.path.join(records_dir(broken_dir), "_summary.json"), {"generated": now, "total": n, "kinds": {k: len(v) for k, v in out.items()}}, compact=False)
        recount(cat, cats, broken_dir)
        write_readme(os.path.join(broken_dir, "README.md"), out, now)
        write_index(os.path.join(broken_dir, "index.csv"), out)
        write_retired_json(cat, out, now)
        if copy_files:
            copy_models(out, roots, os.path.join(broken_dir, "files"))
    if not quiet:
        print(f"retired {n} entries" + (" (dry run)" if dry_run else "") + ": " + ", ".join(f"{k} {len(v)}" for k, v in sorted(out.items())))
    return out


def write_retired_json(cat, out, now):
    """ui/public/catalog/retired.json: id -> {mpn, kind, maker, reason} of every retired entry, small enough for the app
    to fetch on demand. A circuit that stored a retired id (or the id of a duplicate whose keeper was retired, see
    aliases.json) is told "retired: <reason>" by the app and by bspice instead of "not found"."""
    rows = {}
    for kind, rs in out.items():
        for r in rs:
            rows[r["id"]] = {"mpn": r["mpn"], "kind": kind, "maker": r.get("maker") or "", "reason": (r.get("reason") or "")[:300]}
    save_json(os.path.join(cat, "retired.json"), {"generated": now, "count": len(rows), "about": "retired catalog entries (library/broken/catalog has the full records)", "retired": rows})


def write_index(path, out):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["id", "mpn", "kind", "maker", "source", "file", "line", "status", "reason", "tried"])
        for kind, rows in sorted(out.items()):
            for r in rows:
                w.writerow([r["id"], r["mpn"], kind, r["maker"] or "", r["source"], r["file"], r["line"], r["status"],
                            re.sub(r"\s+", " ", r["reason"])[:300], "; ".join(r["tried"])])


def copy_models(out, roots, dest):
    """Copies (never moves) of the retired entries' model files: library/broken/files/<source>/<same path>."""
    done = set()
    for rows in out.values():
        for r in rows:
            key = (r["source"], r["file"])
            if key in done:
                continue
            done.add(key)
            src = os.path.join(roots.get(r["source"], ""), *r["file"].split("/"))
            if not os.path.isfile(src):
                continue
            dst = os.path.join(dest, r["source"], *r["file"].split("/"))
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            if not os.path.isfile(dst) or os.path.getsize(dst) != os.path.getsize(src):
                shutil.copy2(src, dst)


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
             "These catalog entries do not run in BetterSPICE (not works / converted in ngspice, no PSpice pass) and have no running "
             "replacement, encrypted entries included, after every fix (dependency resolver, ngspice-native conversion, bench re-runs, "
             "replacement search, vendor fetch). They are out of the library. Copies of their model files are in `library/broken/files/`, "
             "one row per entry in `library/broken/index.csv`; the originals in `library/raw` are untouched. "
             "The machine-readable records (id, part, maker, file:line, reason, what was tried, the original catalog entry) are in "
             "`library/broken/catalog/<kind>.json`. A later rebuild restores every entry first and retires it again only if it still fails.", ""]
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
            lines.append(f"- ... {len(rows) - 15} more in `catalog/{k}.json`")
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
