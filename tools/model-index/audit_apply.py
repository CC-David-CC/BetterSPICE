"""Apply the model-audit decision files (tools/model-index/audit/<kind>.json) to the catalog shards: one model per part.

Each decision file (format in project notes, "Decision files") lists, by catalog id:
    drop     duplicates of a part that another entry (`keep`) covers: removed, old id -> keeper in aliases.json
    retire   wrong / junk entries with no working copy and no clear fix: removed, recorded in library/broken/audit/
    fragment building blocks of a vendor macromodel listed as parts (TI `LDCR`, `ONE_SHOT`, `D_D1` inside encrypted
             libraries, where index.py cannot see the parent's X card): moved to fragments.json like index.py's own
             fragments (the resolver still finds them by name in their files); {"id", "why", "parents": [...]}
    rekind   entries filed under the wrong kind: moved to the `to` kind's shards
    rename   two different devices that shared a part number: the entry gets `part` (the distinct part number). Its
             `mpn` stays the definition name in the file, because Simulate, validation and the resolver look the model up
             by that name
    maker    manufacturer corrections
    meta     description / pins taken from a dropped copy
    fix      corrected models in library/raw-fix/audit/<kind>/<MPN>.lib (index.py indexes library/raw-fix as source
             `rawfix`): the corrected entry becomes the keeper of its part; the old id and every other entry of the same
             part in that kind map to it
    checked  datasheet checks (counted only)

Runs after index.py (rebuild.py step `audit`, between index and reshard). It writes:
    ui/public/catalog/models-*.json          the shards, with the decisions applied (one shard in memory at a time)
    ui/public/catalog/categories.json        counts, file list, and an `audit` summary (marks the shards as applied)
    ui/public/catalog/aliases.json           {"aliases": {old id: keeper id}}: saved circuits and examples store
                                             `modelId`; the UI catalog and bspice resolve old ids through this map
    ui/public/catalog/duplicates/<kind>.json the dropped entries: id, mpn, source, keeper
    library/broken/audit/<kind>.json, index.csv, README.md   the retired entries (owner's policy: never removed silently)
    library/broken/audit/journal/<kind>.json the original of every removed entry (restore puts them back)
Changed entries carry `audit: {was: {...}, absent: [...], why, agent}` so restore can undo them in place.

Reversible like retire.py: `restore` undoes everything (entries back, fields back, kinds back, aliases removed). `apply` on
shards that are already applied restores first, so it can be re-run (rebuild.py --skip-index) and always gives the same
result for the same decision files.

Usage:
    python -I tools/model-index/audit_apply.py apply     [--dry-run] [--catalog DIR] [--decisions DIR]
    python -I tools/model-index/audit_apply.py restore   [--catalog DIR]
    python -I tools/model-index/audit_apply.py check-ids [--catalog DIR]   every modelId in examples/, verification/,
                                                         projects/ and crates/*/tests resolves (directly or by alias)
"""
import argparse
import csv
import datetime
import glob
import importlib.util
import json
import os
import re
import shutil
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
CATALOG = os.path.join(REPO, "ui", "public", "catalog")
DECISIONS = os.path.join(HERE, "audit")
BROKEN = os.path.join(REPO, "library", "broken")
MAX_FILE_JSON = 7_500_000
OPS = ("drop", "retire", "fragment", "rekind", "rename", "maker", "meta", "fix", "checked")


def norm_mpn(m):
    """The audit's part key: upper case, A-Z and 0-9 only (`BC547-B` = `bc547b`)."""
    return re.sub(r"[^A-Z0-9]", "", (m or "").upper())


def part_of(e):
    """The part number an entry stands for: a rename's `part`, else the definition name."""
    return e.get("part") or e.get("mpn") or ""


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_json(p, default=None):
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


def _retire_module():
    spec = importlib.util.spec_from_file_location("retire", os.path.join(HERE, "retire.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


# ---------------------------------------------------------------- aliases
def resolve_alias(i, aliases, limit=32):
    """Follow old id -> keeper id until an id that is not an alias (chains appear when a keeper is itself replaced by a
    corrected model later). A cycle or an over-long chain returns the input unchanged."""
    seen = {i}
    cur = i
    for _ in range(limit):
        nxt = aliases.get(cur)
        if not nxt:
            return cur
        if nxt in seen:
            return i
        seen.add(nxt)
        cur = nxt
    return i


def load_aliases(cat):
    """aliases.json: {"aliases": {...}} (or a flat map)."""
    doc = load_json(os.path.join(cat, "aliases.json"), {}) or {}
    a = doc.get("aliases", doc) if isinstance(doc, dict) else {}
    return {k: v for k, v in a.items() if isinstance(v, str)}


# ---------------------------------------------------------------- catalog index (slim, all shards)
class Index:
    """id -> slim record of every shard entry, read one shard at a time."""

    def __init__(self, cat):
        self.cat = cat
        self.cats = load_json(os.path.join(cat, "categories.json"))
        if not self.cats:
            sys.exit(f"no categories.json in {cat}")
        self.files = {k: list(v) for k, v in self.cats["files"].items()}
        self.rec = {}   # id -> dict(kind, mpn, part, source, file, line, manufacturer, desc, pins, audited)
        self.by_file = defaultdict(list)   # (source, file) -> [id]
        for kind, fs in self.files.items():
            for f in fs:
                for e in load_json(os.path.join(cat, f), []):
                    self.rec[e["id"]] = {"kind": kind, "mpn": e.get("mpn", ""), "part": part_of(e), "source": e.get("source", ""),
                                         "file": e.get("file", ""), "line": e.get("line", 0), "manufacturer": e.get("manufacturer"),
                                         "desc": bool(e.get("description")), "pins": len(e.get("pins") or []), "audited": "audit" in e}
                    self.by_file[(e.get("source", ""), e.get("file", ""))].append(e["id"])

    def kind_counts(self):
        c = Counter(r["kind"] for r in self.rec.values())
        return c


# ---------------------------------------------------------------- decisions -> plan
def load_decisions(ddir):
    docs = []
    for p in sorted(glob.glob(os.path.join(ddir, "*.json"))):
        try:
            d = load_json(p)
        except Exception as ex:  # a decision file being written right now, or broken: say so, go on
            print(f"WARNING: {os.path.basename(p)} is not valid JSON ({ex}); skipped")
            continue
        if not isinstance(d, dict):
            print(f"WARNING: {os.path.basename(p)} is not a decision object; skipped")
            continue
        d["_file"] = os.path.basename(p)
        d.setdefault("kind", os.path.splitext(os.path.basename(p))[0])
        docs.append(d)
    return docs


class Plan:
    def __init__(self):
        self.removed = {}             # id -> {"op": "drop"|"retire", "keep", "why", "tried", "agent", "file"}
        self.mods = defaultdict(dict)  # id -> field -> value  (part, manufacturer, description, pins, kind)
        self.why = defaultdict(list)   # id -> reasons for mods
        self.agent = {}                # id -> agent of the first mod
        self.fixinfo = {}              # fix id -> {datasheet, changed, file, from}
        self.aliases = {}              # old id -> final keeper id
        self.warn = defaultdict(list)  # category -> messages
        self.counts = defaultdict(Counter)  # decision kind -> op -> n (as listed)
        self.checked = Counter()
        self.cross = {}                # part number -> [(id, kind, mpn)] still under several kinds

    def w(self, cat, msg):
        self.warn[cat].append(msg)


def build_plan(idx, docs):
    """Turn the decision files into removals, field changes and aliases, checked against the catalog."""
    P = Plan()
    rec = idx.rec
    drops = {}    # id -> (keep, why, agent, file, kind)
    retires = {}
    for d in docs:
        dk, ag, fn = d.get("kind"), d.get("agent", "?"), d["_file"]
        for op in OPS:
            items = d.get(op) or []
            if not isinstance(items, list):
                P.w("format", f"{fn}: `{op}` is not a list")
                continue
            P.counts[dk][op] += len(items)
        for x in d.get("checked") or []:
            P.checked[(x.get("result") or "?").split()[0]] += 1
        for x in d.get("drop") or []:
            i, k = x.get("id"), x.get("keep")
            if not i or not k:
                P.w("format", f"{fn}: drop without id / keep: {x}")
                continue
            if i == k:
                P.w("conflict", f"{fn}: {i} is dropped in favour of itself; ignored")
                continue
            if i in drops and drops[i][0] != k:
                # a keeper that is not in the catalog cannot keep anything: the drop towards a live keeper wins (LTC1992-2: two copies
                # dropped for a retired third one by opamp.json, for each other by zz-residual2.json: both stayed)
                if drops[i][0] not in rec and k in rec:
                    P.w("conflict", f"{fn}: {i} dropped for {k}, already dropped for {drops[i][0]} ({drops[i][3]}), which is not in the catalog; {k} used")
                    drops[i] = (k, x.get("why", ""), ag, fn, dk)
                    continue
                P.w("conflict", f"{fn}: {i} dropped for {k}, already dropped for {drops[i][0]} ({drops[i][3]}); first kept")
                continue
            drops.setdefault(i, (k, x.get("why", ""), ag, fn, dk))
        # `rekind {id, to, keep}`: the target kind already has the part, so the entry is a duplicate of `keep` there
        for x in d.get("rekind") or []:
            if x.get("id") and x.get("keep") and x["keep"] != x["id"]:
                drops.setdefault(x["id"], (x["keep"], x.get("why", "") + f" (rekind to {x.get('to')}; that kind keeps {x['keep']})", ag, fn, dk))
        for x in d.get("retire") or []:
            i = x.get("id")
            if not i:
                P.w("format", f"{fn}: retire without id: {x}")
                continue
            retires.setdefault(i, (x.get("why", ""), x.get("tried", ""), ag, fn, dk, "retire", None))
        for x in d.get("fragment") or []:
            i = x.get("id")
            if not i:
                P.w("format", f"{fn}: fragment without id: {x}")
                continue
            if i in retires and retires[i][5] == "retire":
                P.w("conflict", f"{fn}: {i} is a fragment and retired ({retires[i][3]}); retired")
                continue
            retires.setdefault(i, (x.get("why", ""), "", ag, fn, dk, "fragment", x.get("parents")))
    # corrected models: the indexed rawfix entry becomes the keeper of its part in its kind
    fix_keepers = {}  # (kind, norm mpn) -> fix id
    for d in docs:
        dk, ag, fn = d.get("kind"), d.get("agent", "?"), d["_file"]
        for x in d.get("fix") or []:
            f = (x.get("file") or "").replace("\\", "/")
            rel = f.split("library/raw-fix/", 1)[1] if "library/raw-fix/" in f else f
            cands = idx.by_file.get(("rawfix", rel), [])
            want = norm_mpn(x.get("mpn"))
            names = {want, norm_mpn(x.get("subckt"))} - {""}
            hit = [c for c in cands if norm_mpn(rec[c]["mpn"]) in names] or cands[:1]
            if not hit and x.get("new_id") in rec:
                hit = [x["new_id"]]
            if not hit:
                P.w("fix-not-indexed", f"{fn}: {f} ({x.get('mpn')}) is not in the catalog yet (index.py indexes library/raw-fix)")
                continue
            fid = hit[0]
            P.fixinfo[fid] = {"file": f, "datasheet": x.get("datasheet", ""), "changed": x.get("changed", ""), "from": x.get("id"), "agent": ag}
            fix_keepers[(dk, want)] = fid
            if rec[fid]["kind"] != dk:
                P.mods[fid]["kind"] = dk
                P.why[fid].append(f"corrected model filed under {dk}")
                P.agent.setdefault(fid, ag)
            old = x.get("id")
            if old and old != fid:
                if old in drops and drops[old][0] != fid:
                    P.w("info", f"{fn}: {old} was dropped for {drops[old][0]}; it now maps to the corrected model {fid}")
                drops[old] = (fid, f"replaced by the corrected model {f}", ag, fn, dk)
                # the fix inherits the old entry's maker / description when it has none
                if old in rec:
                    if not rec[fid]["manufacturer"] and rec[old]["manufacturer"]:
                        P.mods[fid]["manufacturer"] = rec[old]["manufacturer"]
                        P.why[fid].append(f"manufacturer from {old}")
            retires.pop(fid, None)
    # every other entry of a fixed part (same kind, same part number) maps to the fix
    if fix_keepers:
        for i, r in rec.items():
            fid = fix_keepers.get((r["kind"], norm_mpn(r["part"])))
            if fid and i != fid and i not in drops and i not in retires:
                drops[i] = (fid, "duplicate of the corrected model", P.fixinfo[fid]["agent"], "fix", r["kind"])
    # drop beats retire (the old id keeps resolving)
    for i in list(retires):
        if i in drops:
            P.w("conflict", f"{i}: dropped ({drops[i][3]}) and {retires[i][5]} ({retires[i][3]}); dropped (keeps an alias)")
            del retires[i]
    # chains -> final keepers. A chain that ends at a keeper that is missing or retired keeps the last entry before it;
    # a cycle keeps its smallest id. Repeat until every chain ends at a live keeper.
    changed = True
    while changed:
        changed = False
        for i in sorted(drops):
            if i not in drops:
                continue
            path, seen, cur = [i], {i}, i
            while cur in drops:
                nxt = drops[cur][0]
                if nxt in seen:
                    m = min(path[path.index(nxt):])
                    P.w("conflict", f"{drops[m][3]}: drop {m} -> {drops[m][0]}: the keeper chain loops back; {m} is kept")
                    del drops[m]
                    changed = True
                    break
                path.append(nxt)
                seen.add(nxt)
                cur = nxt
            else:
                if cur not in rec or cur in retires:
                    pred = path[-2]
                    why = "is not in the catalog" if cur not in rec else f"is {retires[cur][5]} ({retires[cur][3]})"
                    P.w("missing" if cur not in rec else "conflict", f"{drops[pred][3]}: drop {pred}: keeper {cur} {why}; {pred} is kept")
                    del drops[pred]
                    changed = True
    raw = {i: v[0] for i, v in drops.items()}
    for i, (k, why, ag, fn, dk) in sorted(drops.items()):
        if i not in rec:
            P.w("missing", f"{fn}: drop {i}: not in the catalog (already applied, a fragment, or a stale id)")
            continue
        final = resolve_alias(i, raw)
        P.removed[i] = {"op": "drop", "keep": final, "why": why, "agent": ag, "file": fn}
        P.aliases[i] = final
    for i, (why, tried, ag, fn, dk, op, parents) in sorted(retires.items()):
        if i not in rec:
            P.w("missing", f"{fn}: {op} {i}: not in the catalog")
            continue
        P.removed[i] = {"op": op, "why": why, "tried": tried, "agent": ag, "file": fn, "parents": parents}
    # field changes (on keepers; a target that is dropped passes the change on to its keeper when that lacks it)
    for d in docs:
        ag, fn = d.get("agent", "?"), d["_file"]

        def target(i, op):
            if i not in rec:
                P.w("missing", f"{fn}: {op} {i}: not in the catalog")
                return None
            if i in P.removed:
                if P.removed[i]["op"] != "drop":
                    P.w("conflict", f"{fn}: {op} {i}: the entry is {P.removed[i]['op']}; ignored")
                    return None
                k = P.removed[i]["keep"]
                P.w("info", f"{fn}: {op} {i}: dropped, applied to its keeper {k}")
                return k
            return i

        for x in d.get("rekind") or []:
            i = target(x.get("id"), "rekind")
            to = x.get("to")
            if i and to and i == x.get("id") and to != rec[i]["kind"]:
                P.mods[i]["kind"] = to
                P.why[i].append(x.get("why", f"rekind to {to}"))
                P.agent.setdefault(i, ag)
        for x in d.get("rename") or []:
            i = target(x.get("id"), "rename")
            if i and x.get("mpn") and i == x.get("id"):
                P.mods[i]["part"] = x["mpn"]
                P.why[i].append(x.get("why", "rename"))
                P.agent.setdefault(i, ag)
        for x in d.get("maker") or []:
            i = target(x.get("id"), "maker")
            if i and x.get("manufacturer") == "" and i == x.get("id"):
                # `manufacturer: ""`: the maker was wrong and nothing better is known (agent B): clear it
                P.mods[i]["manufacturer"] = None
                P.why[i].append(x.get("why", "maker cleared"))
                P.agent.setdefault(i, ag)
            elif i and x.get("manufacturer"):
                if i != x.get("id") and rec[i]["manufacturer"]:
                    continue
                P.mods[i]["manufacturer"] = x["manufacturer"]
                P.why[i].append(x.get("why", "manufacturer"))
                P.agent.setdefault(i, ag)
        for x in d.get("meta") or []:
            i = target(x.get("id"), "meta")
            if not i:
                continue
            moved = i != x.get("id")
            if x.get("description") and not (moved and rec[i]["desc"]):
                P.mods[i]["description"] = x["description"]
            if isinstance(x.get("pins"), list) and x["pins"] and not (moved and rec[i]["pins"]):
                P.mods[i]["pins"] = [str(p) for p in x["pins"]]
            if x.get("manufacturer") and not (moved and rec[i]["manufacturer"]):
                P.mods[i]["manufacturer"] = x["manufacturer"]
            P.why[i].append(x.get("why", "metadata"))
            P.agent.setdefault(i, ag)
    for fid in P.fixinfo:
        P.mods.setdefault(fid, {})
    return P


# ---------------------------------------------------------------- summary of the result (dry run and apply)
def summarise(idx, P):
    rec = idx.rec
    before = idx.kind_counts()
    out = {}
    final_kind = {}
    final_part = {}
    for i, r in rec.items():
        if i in P.removed:
            continue
        m = P.mods.get(i, {})
        final_kind[i] = m.get("kind", r["kind"])
        final_part[i] = norm_mpn(m.get("part", r["part"]))
    kinds = sorted(set(before) | set(final_kind.values()))
    per = {k: Counter() for k in kinds}
    for i, v in P.removed.items():
        per[rec[i]["kind"]][v["op"]] += 1
    for i, m in P.mods.items():
        if i in P.removed:
            continue
        if "kind" in m:
            per[rec[i]["kind"]]["rekind out"] += 1
            per[m["kind"]]["rekind in"] += 1
        for f, lab in (("part", "rename"), ("manufacturer", "maker"), ("description", "meta"), ("pins", "meta")):
            if f in m:
                per[final_kind[i]][lab] += 1
    for fid in P.fixinfo:
        per[final_kind.get(fid, rec[fid]["kind"])]["fix"] += 1
    groups = defaultdict(Counter)
    members = defaultdict(list)
    for i, k in final_kind.items():
        groups[k][final_part[i]] += 1
        members[final_part[i]].append(i)
    cross = defaultdict(set)
    for k, c in groups.items():
        for p in c:
            cross[p].add(k)
    for k in kinds:
        c = groups.get(k, Counter())
        n_after = sum(c.values())
        out[k] = {"before": before.get(k, 0), "drop": per[k]["drop"], "retire": per[k]["retire"], "fragment": per[k]["fragment"], "rekind_out": per[k]["rekind out"],
                  "rekind_in": per[k]["rekind in"], "rename": per[k]["rename"], "maker": per[k]["maker"], "meta": per[k]["meta"], "fix": per[k]["fix"],
                  "after": n_after, "mpns": len(c), "extra": n_after - len(c),
                  "cross": sum(1 for p in c if len(cross[p]) > 1)}
    P.cross = {p: sorted((i, final_kind[i], rec[i]["mpn"]) for i in members[p]) for p, ks in cross.items() if len(ks) > 1}
    return out, sum(1 for p, ks in cross.items() if len(ks) > 1)


def print_summary(summary, cross, P, docs, verbose=0):
    print("decision files: " + (", ".join(f"{d['_file']} ({d.get('agent', '?')})" for d in docs) or "none"))
    cols = ["before", "drop", "retire", "fragment", "rekind_out", "rekind_in", "rename", "maker", "meta", "fix", "after", "mpns", "extra", "cross"]
    print("\n" + "kind".ljust(11) + "".join(c.rjust(11) for c in cols))
    tot = Counter()
    for k, row in summary.items():
        print(k.ljust(11) + "".join(str(row[c]).rjust(11) for c in cols))
        tot.update({c: row[c] for c in cols})
    print("total".ljust(11) + "".join(str(tot[c] if c != "cross" else cross).rjust(11) for c in cols))
    print("  (mpns = distinct normalised part numbers after; extra = entries beyond one per part number; cross = part numbers of the kind "
          "also listed under another kind)")
    if P.checked:
        print("datasheet checks: " + ", ".join(f"{k} {v}" for k, v in P.checked.most_common()))
    for cat, msgs in sorted(P.warn.items()):
        print(f"\n{cat}: {len(msgs)}")
        for m in msgs[: (len(msgs) if verbose else 8)]:
            print("  " + m)
        if len(msgs) > 8 and not verbose:
            print(f"  ... {len(msgs) - 8} more (--verbose)")


# ---------------------------------------------------------------- apply / restore
def journal_dir(broken_dir):
    return os.path.join(broken_dir, "audit", "journal")


def is_applied(cat):
    return bool((load_json(os.path.join(cat, "categories.json"), {}) or {}).get("audit"))


def _write_kind_files(cat, cats, kind, arrs):
    """Write a kind's shards (list of arrays), splitting any shard over MAX_FILE_JSON; updates cats["files"]."""
    chunks = []
    for arr in arrs:
        cur, size = [], 2
        for e in arr:
            s = len(json.dumps(e, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) + 1
            if cur and size + s > MAX_FILE_JSON:
                chunks.append(cur)
                cur, size = [], 2
            cur.append(e)
            size += s
        if cur or not chunks:
            chunks.append(cur)
    old = cats["files"].get(kind, [])
    names = [f"models-{kind}.json"] if len(chunks) == 1 else [f"models-{kind}-{i + 1}.json" for i in range(len(chunks))]
    for n, ch in zip(names, chunks):
        save_json(os.path.join(cat, n), ch)
    for f in old:
        if f not in names and os.path.isfile(os.path.join(cat, f)):
            os.remove(os.path.join(cat, f))
    cats["files"][kind] = names


def restore(cat=CATALOG, broken_dir=BROKEN, quiet=False):
    """Undo an apply: changed entries get their fields and kinds back, removed entries come back from the journal,
    aliases.json / duplicates/ / the audit records go."""
    cats = load_json(os.path.join(cat, "categories.json"))
    jdir = journal_dir(broken_dir)
    back = defaultdict(list)
    for p in glob.glob(os.path.join(jdir, "*.json")):
        doc = load_json(p, {})
        for r in doc.get("entries", []):
            if r.get("entry"):
                back[r["entry"].get("kind") or doc.get("kind")].append(r["entry"])
    if not cats.get("audit") and not back:
        if not quiet:
            print("nothing to restore (shards not audited)")
        return 0
    have = set()
    moved = defaultdict(list)
    n_fields = 0
    for kind in list(cats["files"]):
        arrs = []
        changed = False
        for f in cats["files"][kind]:
            arr = load_json(os.path.join(cat, f), [])
            keep = []
            for e in arr:
                a = e.pop("audit", None)
                if a is not None:
                    changed = True
                    n_fields += 1
                    for k, v in (a.get("was") or {}).items():
                        e[k] = v
                    for k in a.get("absent") or []:
                        e.pop(k, None)
                if e.get("kind", kind) != kind:
                    moved[e["kind"]].append(e)
                    changed = True
                    continue
                have.add(e["id"])
                keep.append(e)
            arrs.append(keep)
        if changed:
            _write_kind_files(cat, cats, kind, arrs)
    n = 0
    for kind in set(moved) | set(back):
        add = [e for e in moved.get(kind, [])]
        have.update(e["id"] for e in add)
        for e in back.get(kind, []):
            if e["id"] not in have:
                add.append(e)
                have.add(e["id"])
                n += 1
        if not add:
            continue
        arrs = [load_json(os.path.join(cat, f), []) for f in cats["files"].get(kind, [])] or [[]]
        arrs[-1].extend(add)
        _write_kind_files(cat, cats, kind, arrs)
    for p in (os.path.join(cat, "aliases.json"),):
        if os.path.isfile(p):
            os.remove(p)
    fp = os.path.join(cat, "fragments.json")
    fl = load_json(fp, None)
    if fl and any(x.get("audit") for x in fl):
        save_json(fp, [x for x in fl if not x.get("audit")])
    if cats.get("audit") and "fragments" in cats:
        cats["fragments"] = cats["fragments"] - cats["audit"].get("fragments", 0)
    shutil.rmtree(os.path.join(cat, "duplicates"), ignore_errors=True)
    shutil.rmtree(os.path.join(broken_dir, "audit"), ignore_errors=True)
    cats.pop("audit", None)
    _retire_module().recount(cat, cats, broken_dir)
    if not quiet:
        print(f"audit restore: {n} removed entries back, {n_fields} changed entries undone, {sum(len(v) for v in moved.values())} moved back")
    return n


def apply(cat=CATALOG, ddir=DECISIONS, broken_dir=BROKEN, dry_run=False, verbose=0, quiet=False, cross_out=None):
    if not dry_run and is_applied(cat):
        restore(cat, broken_dir, quiet=quiet)
    elif not dry_run:
        # fresh shards from index.py: records of an earlier apply describe shards that no longer exist
        shutil.rmtree(os.path.join(broken_dir, "audit"), ignore_errors=True)
    docs = load_decisions(ddir)
    idx = Index(cat)
    if dry_run and any(r["audited"] for r in idx.rec.values()):
        print("NOTE: the shards are already audited; the dry run shows the decisions against the applied catalog "
              "(already-dropped ids count as missing)")
    P = build_plan(idx, docs)
    summary, cross = summarise(idx, P)
    if cross_out:
        # part numbers still listed under more than one kind after the decisions (the integration's cross-kind check)
        save_json(cross_out, {"count": len(P.cross), "groups": {p: [{"id": i, "kind": k, "mpn": m} for i, k, m in v] for p, v in sorted(P.cross.items())}},
                  compact=False)
        print(f"cross-kind part numbers after the decisions: {len(P.cross)} -> {cross_out}")
    if not quiet or dry_run:
        print_summary(summary, cross, P, docs, verbose)
    if dry_run:
        return summary, P
    stamp = now_iso()
    cats = idx.cats
    rec = idx.rec
    journal = defaultdict(list)
    retired = defaultdict(list)
    moved = defaultdict(list)
    for kind in list(cats["files"]):
        arrs, changed = [], False
        for f in cats["files"][kind]:
            arr = load_json(os.path.join(cat, f), [])
            keep = []
            for e in arr:
                i = e["id"]
                rm = P.removed.get(i)
                if rm:
                    changed = True
                    journal[kind].append({"op": rm["op"], "keep": rm.get("keep"), "why": rm.get("why", ""), "agent": rm.get("agent"),
                                          "parents": rm.get("parents"), "entry": e})
                    if rm["op"] == "retire":
                        retired[kind].append({"id": i, "mpn": e["mpn"], "kind": kind, "maker": e.get("manufacturer"), "source": e["source"],
                                              "file": e["file"], "line": e["line"], "at": f"{e['file']}:{e['line']}", "status": "audit",
                                              "reason": rm.get("why", ""), "tried": rm.get("tried", ""), "agent": rm.get("agent"),
                                              "retired": stamp, "decisions": rm.get("file")})
                    continue
                m = P.mods.get(i)
                if m is not None:
                    changed = True
                    was, absent = {}, []
                    for k, v in m.items():
                        if k in e:
                            was[k] = e[k]
                        else:
                            absent.append(k)
                        e[k] = v
                    a = {"was": was, "absent": absent, "why": "; ".join(P.why.get(i, [])), "agent": P.agent.get(i)}
                    if i in P.fixinfo:
                        fi = P.fixinfo[i]
                        a["fix"] = {"datasheet": fi["datasheet"], "changed": fi["changed"], "from": fi["from"]}
                    e["audit"] = a
                    if e.get("kind", kind) != kind:
                        moved[e["kind"]].append(e)
                        continue
                keep.append(e)
            arrs.append(keep)
        if changed:
            _write_kind_files(cat, cats, kind, arrs)
    for kind, add in moved.items():
        arrs = [load_json(os.path.join(cat, f), []) for f in cats["files"].get(kind, [])] or [[]]
        arrs[-1].extend(add)
        _write_kind_files(cat, cats, kind, arrs)
    # journal (restore), retired records (owner's broken folder), duplicates (app), aliases (app + bspice)
    for kind, rows in journal.items():
        save_json(os.path.join(journal_dir(broken_dir), f"{kind}.json"), {"kind": kind, "generated": stamp, "count": len(rows), "entries": rows})
    write_retired(broken_dir, retired, stamp)
    frag = [r for rows in journal.values() for r in rows if r["op"] == "fragment"]
    if frag:
        fp = os.path.join(cat, "fragments.json")
        fl = [x for x in (load_json(fp, []) or []) if not x.get("audit")]
        for r in frag:
            e = r["entry"]
            fl.append({"id": e["id"], "mpn": e["mpn"], "kind": e["kind"], "source": e["source"], "file": e["file"], "line": e["line"],
                       "pins": e.get("pins", []), "parents": r.get("parents") or ["(building block)"], "reason": r.get("why", ""), "audit": True})
        save_json(fp, fl)
    dup = defaultdict(list)
    for kind, rows in journal.items():
        for r in rows:
            if r["op"] == "drop":
                e = r["entry"]
                dup[kind].append({"id": e["id"], "mpn": e["mpn"], "source": e["source"], "keeper": r["keep"]})
    ddir_out = os.path.join(cat, "duplicates")
    shutil.rmtree(ddir_out, ignore_errors=True)
    for kind, rows in dup.items():
        save_json(os.path.join(ddir_out, f"{kind}.json"), {"kind": kind, "generated": stamp, "count": len(rows), "entries": rows})
    aliases = write_aliases(cat, P.aliases, set(rec) - set(P.removed), stamp)
    cats["audit"] = {"applied": stamp, "decisions": [d["_file"] for d in docs], "dropped": sum(1 for v in P.removed.values() if v["op"] == "drop"),
                     "retired": sum(1 for v in P.removed.values() if v["op"] == "retire"),
                     "fragments": sum(1 for v in P.removed.values() if v["op"] == "fragment"), "changed": len([m for i, m in P.mods.items() if i not in P.removed]),
                     "fixed": len(P.fixinfo), "aliases": aliases}
    cats.setdefault("optional_fields", {})["part"] = "the distinct part number of an entry renamed by the model audit (mpn stays the definition name in the file)"
    cats["optional_fields"]["audit"] = "{was, absent, why, agent, fix}: what the model audit changed on this entry (audit_apply.py; restore undoes it)"
    if "fragments" in cats:
        cats["fragments"] = cats["fragments"] + cats["audit"]["fragments"]
    _retire_module().recount(cat, cats, broken_dir)
    if not quiet:
        print(f"\napplied: {cats['audit']['dropped']} dropped, {cats['audit']['retired']} retired, {cats['audit']['fragments']} to fragments.json, {cats['audit']['changed']} changed, "
              f"{cats['audit']['fixed']} corrected models, {aliases} aliases")
    return summary, P


def write_aliases(cat, new, live_ids, stamp):
    """aliases.json = this apply's drops plus earlier aliases whose old id is gone and whose keeper still resolves
    (saved circuits keep old ids forever). Every value is a final keeper (no chains)."""
    old = load_aliases(cat)
    merged = dict(old)
    merged.update(new)
    out = {}
    for k in merged:
        if k in live_ids:
            continue  # the id is a catalog entry again
        t = resolve_alias(k, merged)
        if t != k and t in live_ids:
            out[k] = t
    save_json(os.path.join(cat, "aliases.json"), {"generated": stamp, "count": len(out),
                                                   "about": "old catalog id -> the id of the entry that now stands for the same part (tools/model-index/audit_apply.py)",
                                                   "aliases": dict(sorted(out.items()))})
    return len(out)


def write_retired(broken_dir, retired, stamp):
    d = os.path.join(broken_dir, "audit")
    os.makedirs(d, exist_ok=True)
    for kind, rows in retired.items():
        save_json(os.path.join(d, f"{kind}.json"), {"kind": kind, "generated": stamp, "count": len(rows), "entries": rows}, compact=False)
    with open(os.path.join(d, "index.csv"), "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["id", "mpn", "kind", "maker", "source", "file", "line", "reason", "tried", "agent"])
        for kind, rows in sorted(retired.items()):
            for r in rows:
                w.writerow([r["id"], r["mpn"], kind, r["maker"] or "", r["source"], r["file"], r["line"], re.sub(r"\s+", " ", r["reason"])[:300],
                            re.sub(r"\s+", " ", r["tried"] or "")[:300], r["agent"] or ""])
    n = sum(len(v) for v in retired.values())
    lines = ["# Entries retired by the model audit", "", f"Generated {stamp} by `tools/model-index/audit_apply.py` from `tools/model-index/audit/*.json`.", "",
             "The audit (one model per part, every model checked) found these entries wrong or junk, with no correct copy of the part and "
             "no clear fix from a datasheet. They are out of the catalog; the model files in `library/raw` are untouched. One row per entry in "
             "`index.csv`, full records in `<kind>.json`. `audit_apply.py restore` (or a rebuild without the decision) brings them back.", "",
             f"**{n} entries retired.**", "", "| kind | retired |", "|---|---|"]
    for kind, rows in sorted(retired.items(), key=lambda x: -len(x[1])):
        lines.append(f"| {kind} | {len(rows)} |")
    with open(os.path.join(d, "README.md"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(lines) + "\n")


# ---------------------------------------------------------------- check-ids
ID_RE = re.compile(r"""modelId["']?\s*[:,=]\s*\(?\s*(?:json!\()?["']([0-9a-f]{16}(?:-\d+)?)["']""")


def check_ids(cat=CATALOG, roots=("examples", "verification", "projects", "crates"), quiet=False):
    """Every modelId stored in saved circuits, examples, verification decks and Rust tests resolves to a catalog entry,
    directly or through aliases.json. Returns the unresolved (path, id) list."""
    live = set()
    cats = load_json(os.path.join(cat, "categories.json"))
    for fs in cats["files"].values():
        for f in fs:
            live.update(e["id"] for e in load_json(os.path.join(cat, f), []))
    aliases = load_aliases(cat)
    seen, bad, via = 0, [], 0
    for root in roots:
        base = os.path.join(REPO, root)
        for dp, dns, fns in os.walk(base):
            dns[:] = [d for d in dns if d not in ("node_modules", "target", ".git") and not d.startswith("target-")]
            for fn in fns:
                if not fn.endswith((".bsc", ".json", ".rs", ".mjs", ".cjs", ".js", ".ts")):
                    continue
                p = os.path.join(dp, fn)
                try:
                    if os.path.getsize(p) > 20_000_000:
                        continue
                    txt = open(p, encoding="utf-8", errors="replace").read()
                except OSError:
                    continue
                for mid in set(ID_RE.findall(txt)):
                    seen += 1
                    if mid in live:
                        continue
                    t = resolve_alias(mid, aliases)
                    if t in live:
                        via += 1
                        continue
                    bad.append((os.path.relpath(p, REPO).replace("\\", "/"), mid))
    if not quiet:
        print(f"modelIds checked: {seen} (file, id) pairs; {via} resolve through aliases.json; {len(bad)} unresolved")
        for p, mid in bad[:50]:
            print(f"  {p}: {mid}")
    return bad


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["apply", "restore", "check-ids"])
    ap.add_argument("--catalog", default=CATALOG)
    ap.add_argument("--decisions", default=DECISIONS)
    ap.add_argument("--broken", default=BROKEN)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--verbose", "-v", action="count", default=0)
    ap.add_argument("--cross-out", default=None, help="write the part numbers still listed under several kinds (JSON)")
    a = ap.parse_args()
    if a.cmd == "restore":
        restore(a.catalog, a.broken)
    elif a.cmd == "check-ids":
        sys.exit(1 if check_ids(a.catalog) else 0)
    else:
        apply(a.catalog, a.decisions, a.broken, dry_run=a.dry_run, verbose=a.verbose, cross_out=a.cross_out)
