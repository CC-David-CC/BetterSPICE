"""Apply a name-dedupe plan (DSR's dedupe/plan.json: clusters of catalog entries that are the same part under different
names) to the audited catalog, through the existing alias flow.

Every merge is re-verified here before it is accepted (independent of the classifier that made the plan):
  * keeper and alias are both live entries, in the same kind, neither is a keeper or alias elsewhere in the plan
  * the keeper is not worse (a working alias never goes into a broken or unvalidated keeper; encrypted never wins)
  * pin lists, when both have one, are the same length
  * the two model texts read from the library (block at file:line) are identical after comments, case, spacing and the
    model's own name are neutralised, OR (reason "identical parameter set") the .model cards have the same type and
    the same parameters. Anything else is left out and listed as `rejected`.

`dry`   writes the full change list to --out (JSON) and changes nothing.
`apply` removes the aliases from the shards, writes tools/model-index/audit/zz-dedupe.json (so audit_apply.py apply
        reproduces it), journals every removed entry in library/broken/audit/journal/<kind>.json (audit_apply.py restore
        brings them back), lists them in ui/public/catalog/duplicates/<kind>.json, adds old id -> keeper to aliases.json,
        and recounts categories.json. Backups of every file it changes go to --backup first.
`undo`  puts the removed entries back from the journal records tagged agent `dedupe`, removes their aliases.

Usage:
    python -I tools/model-index/dedupe_apply.py dry   --plan P --out R.json [--batch Q.json]
    python -I tools/model-index/dedupe_apply.py apply --plan P --out R.json --backup DIR [--batch Q.json]
"""
import argparse
import glob
import json
import os
import re
import shutil
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
CAT = os.path.join(REPO, "ui", "public", "catalog")
BROKEN = os.path.join(REPO, "library", "broken")
DECISION = os.path.join(HERE, "audit", "zz-dedupe.json")
AGENT = "dedupe"
TEXT_ROOTS = ["D:/BetterSPICETest/models/library",
              "D:/BetterSPICETest/models/sources/models/KiCad-Spice-Library/Models",
              os.path.join(os.environ.get("LOCALAPPDATA", ""), "LTspice", "lib"),
              os.path.join(REPO, "library"),
              os.path.join(REPO, "sources", "models", "KiCad-Spice-Library", "Models")]


def load_json(p, default=None):
    if not os.path.isfile(p):
        return default
    with open(p, encoding="utf-8") as fh:
        return json.load(fh)


def save_json(p, d, compact=True):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8", newline="\n") as fh:
        if compact:
            json.dump(d, fh, ensure_ascii=False, separators=(",", ":"))
        else:
            json.dump(d, fh, ensure_ascii=False, indent=1)


# ---------------------------------------------------------------- model text
_cache = {}


def _lines(path):
    if path in _cache:
        return _cache[path]
    out = None
    try:
        raw = open(path, "rb").read()
        if raw[:2] in (b"\xff\xfe", b"\xfe\xff"):
            txt = raw.decode("utf-16", "replace")
        else:
            txt = raw.decode("latin-1")
        out = txt.splitlines()
    except OSError:
        pass
    if len(_cache) > 400:
        _cache.clear()
    _cache[path] = out
    return out


def find_lines(e):
    for root in TEXT_ROOTS:
        for sub in ("", "raw", "raw-fix"):
            p = os.path.join(root, sub, e["file"]) if sub else os.path.join(root, e["file"])
            ls = _lines(p)
            if ls is not None:
                return ls
    return None


def block(lines, line):
    """The .model card or .subckt body starting at 1-based `line`, continuation lines joined."""
    i = max(0, int(line or 1) - 1)
    # skip leading blank / comment lines
    while i < len(lines) and (not lines[i].strip() or lines[i].lstrip()[:1] in "*;"):
        i += 1
    if i >= len(lines):
        return None
    head = lines[i].strip().lower()
    out = [lines[i]]
    j = i + 1
    if head.startswith(".subckt") or head.startswith(".macro"):
        depth = 1
        while j < len(lines) and depth:
            s = lines[j].strip().lower()
            if s.startswith((".subckt", ".macro")):
                depth += 1
            elif s.startswith((".ends", ".eom")):
                depth -= 1
            out.append(lines[j])
            j += 1
            if j - i > 20000:
                break
    else:
        while j < len(lines) and lines[j].lstrip().startswith("+"):
            out.append(lines[j])
            j += 1
    return out


def norm_text(blk):
    """Comments, case, spacing and the model's own name neutralised."""
    rows = []
    for l in blk:
        l = re.sub(r"(;|\$ ).*$", "", l)
        if l.lstrip().startswith("*"):
            continue
        l = l.strip()
        if l.startswith("+") and rows:
            rows[-1] += " " + l[1:].strip()
        elif l:
            rows.append(l)
    txt = "\n".join(re.sub(r"\s+", " ", r.upper()) for r in rows)
    txt = re.sub(r"\s*=\s*", "=", txt)
    txt = re.sub(r"\s*([()])\s*", r"\1", txt)
    m = re.match(r"\.(MODEL|SUBCKT|MACRO)\s+(\S+)", txt)
    if m:
        name = m.group(2)
        txt = txt.replace(name, "@NAME@")
    txt = re.sub(r"\.ENDS\b[^\n.]*", ".ENDS", txt)
    # electrical numbers compared as values (8842 = 8.842E+03, 9F = 9E-15)
    txt = re.sub(r"(?<![A-Z0-9_.@])[+-]?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?(?:MEG|MIL|[TGKMUNPF])?(?![A-Z0-9_.@])",
                 lambda m: repr(num(m.group(0))), txt)
    return txt


META = {"MFG", "TYPE", "VPK", "IAVE", "IPK", "ICRATING", "VCEO", "VRATING", "IRATING", "IRMS", "ISURGE", "TJMAX", "SRC", "DESC"}
SUF = {"T": 1e12, "G": 1e9, "MEG": 1e6, "K": 1e3, "M": 1e-3, "U": 1e-6, "N": 1e-9, "P": 1e-12, "F": 1e-15, "MIL": 25.4e-6}


def num(v):
    m = re.fullmatch(r"([+-]?(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?)(MEG|MIL|[TGKMUNPF])?[A-Z]*", v)
    if not m:
        return v
    x = float(m.group(1)) * SUF.get(m.group(2) or "", 1.0)
    return float("%.6g" % x)


def params_of(blk):
    """(device type, {param: value}) of a .model card; electrical values compared as numbers, informational ones
    (MFG, TYPE, ratings) ignored. None for anything but a plain .model."""
    return params_from_norm(norm_text(blk))


def params_from_norm(t):
    t = t.replace(chr(10), " ")
    m = re.match(r"\.MODEL @NAME@ ([A-Z0-9_]+)\(?(.*?)\)?\s*$", t, re.S)
    if not m:
        return None
    kv = {}
    for k, v in re.findall(r"([A-Z0-9_]+)=([^\s()]+)", m.group(2)):
        if k not in META:
            kv[k] = num(v)
    return (m.group(1), tuple(sorted(kv.items())))


def unwrap_bjt(t):
    """`.SUBCKT n a b c / Q1 a b c M / .MODEL M TYPE params / .ENDS` (a vendor's wrapper around one transistor card)
    -> the bare `.MODEL @NAME@ TYPE params` it stands for (same pin order: collector, base, emitter). Else None."""
    L = t.split(chr(10))
    if len(L) != 4 or L[3] != ".ENDS":
        return None
    m0 = re.match(r"\.SUBCKT @NAME@ (\S+) (\S+) (\S+)$", L[0])
    m1 = re.match(r"Q1 (\S+) (\S+) (\S+) (\S+)$", L[1])
    m2 = re.match(r"\.MODEL (\S+) (.*)$", L[2])
    if not (m0 and m1 and m2) or m0.groups() != m1.groups()[:3] or m1.group(4) != m2.group(1):
        return None
    return ".MODEL @NAME@ " + m2.group(2)


def entry_text(e):
    ls = find_lines(e)
    if ls is None:
        return None
    b = block(ls, e.get("line"))
    return b


# ---------------------------------------------------------------- catalog
def load_catalog():
    cats = load_json(os.path.join(CAT, "categories.json"))
    ents = {}
    for kind, fs in cats["files"].items():
        for f in fs:
            for e in load_json(os.path.join(CAT, f), []):
                ents[e["id"]] = (kind, e)
    return cats, ents


ST_RANK = {"w": 3, "c": 2, None: 1, "e": 0, "b": 0}


def quality(e):
    return (ST_RANK.get(e.get("st"), 1), not e.get("encrypted"), bool(e.get("pins")), e.get("copies") or 0)


def verify(plan_merges, ents, wrapper_ok=False):
    """-> (accepted drops [(alias, keeper, why)], rejected [{...}])"""
    acc, rej = [], []
    keepers = {m["keeper"] for m in plan_merges}
    aliases_seen = Counter(a for m in plan_merges for a in m["aliases"])
    for m in plan_merges:
        k = m["keeper"]
        for a in m["aliases"]:
            def no(why):
                rej.append({"keeper": k, "alias": a, "mpns": [m.get("keeper_mpn"), (m.get("alias_mpns") or ["?"])[0]], "why": why})
            if k not in ents or a not in ents:
                no("keeper or alias not in the live catalog")
                continue
            if a in keepers or aliases_seen[a] > 1:
                no("alias is also a keeper / listed twice in the plan")
                continue
            (kk, ke), (ak, ae) = ents[k], ents[a]
            if kk != ak:
                no(f"different kinds ({ak} vs {kk})")
                continue
            if ae.get("audit", {}).get("fix") or ae.get("part") and ae.get("part") != ae.get("mpn") and ke.get("part") != ae.get("part"):
                no("alias is a corrected model or a renamed distinct part")
                continue
            kp, ap = ke.get("pins") or [], ae.get("pins") or []
            if kp and ap and len(kp) != len(ap):
                no(f"pin counts differ ({len(ap)} vs {len(kp)})")
                continue
            if ST_RANK.get(ae.get("st"), 1) > ST_RANK.get(ke.get("st"), 1) or (ke.get("encrypted") and not ae.get("encrypted")):
                no(f"keeper is worse than the alias (st {ke.get('st')} vs {ae.get('st')})")
                continue
            if not wrapper_ok and ke.get("type") and ae.get("type") and ke["type"] != ae["type"]:
                no(f"model types differ ({ae['type']} vs {ke['type']})")
                continue
            kb, ab = entry_text(ke), entry_text(ae)
            if kb is None or ab is None:
                if ke.get("encrypted") and ae.get("encrypted"):
                    no("both encrypted, text not readable")
                else:
                    no("model text not found in the library")
                continue
            if norm_text(kb) == norm_text(ab):
                acc.append((a, k, "identical model text (re-read)"))
                continue
            pk, pa = params_of(kb), params_of(ab)
            if pk and pa and pk == pa:
                acc.append((a, k, "identical model type and parameters (re-read)"))
                continue
            if wrapper_ok:
                tk, ta = norm_text(kb), norm_text(ab)
                uk, ua = unwrap_bjt(tk) or tk, unwrap_bjt(ta) or ta
                if (uk != tk or ua != ta) and (uk == ua or (params_from_norm(uk) and params_from_norm(uk) == params_from_norm(ua))):
                    acc.append((a, k, "same transistor card, one copy wrapped in a 3-pin subcircuit (re-read)"))
                    continue
            no("model texts differ on re-read")
    return acc, rej


def batch_merges(queue, ents):
    """Review items marked same-behaviour -> merges (keeper = better entry); only pairs the verification would accept
    are NOT used here: their texts differ by definition, so they are listed separately for hand-checking."""
    out = []
    for it in queue:
        if it.get("batch_class") != "same-behaviour":
            continue
        ids = [i for i in it["ids"] if i in ents]
        if len(ids) < 2:
            continue
        ids.sort(key=lambda i: quality(ents[i][1]), reverse=True)
        out.append({"core": it["core"], "keeper": ids[0], "aliases": ids[1:], "keeper_mpn": ents[ids[0]][1]["mpn"],
                    "alias_mpns": [ents[i][1]["mpn"] for i in ids[1:]], "reason": "batch same-behaviour"})
    return out


# ---------------------------------------------------------------- apply
def apply(drops, report, backup, stamp):
    cats = load_json(os.path.join(CAT, "categories.json"))
    by_kind = defaultdict(dict)
    _, ents = load_catalog()
    for a, k, why in drops:
        by_kind[ents[a][0]][a] = (k, why)
    def bk(p):
        rel = os.path.relpath(p, REPO)
        dst = os.path.join(backup, rel)
        if os.path.exists(p) and not os.path.exists(dst):
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(p, dst)
    journal = defaultdict(list)
    for kind, mp in by_kind.items():
        for f in cats["files"][kind]:
            p = os.path.join(CAT, f)
            arr = load_json(p, [])
            keep = []
            for e in arr:
                if e["id"] in mp:
                    journal[kind].append({"op": "drop", "keep": mp[e["id"]][0], "why": mp[e["id"]][1], "agent": AGENT, "parents": None, "entry": e})
                else:
                    keep.append(e)
            if len(keep) != len(arr):
                bk(p)
                save_json(p, keep)
    for kind, rows in journal.items():
        jp = os.path.join(BROKEN, "audit", "journal", f"{kind}.json")
        bk(jp)
        doc = load_json(jp, {"kind": kind, "generated": stamp, "count": 0, "entries": []})
        doc["entries"] = [r for r in doc["entries"] if r.get("agent") != AGENT] + rows
        doc["count"] = len(doc["entries"])
        save_json(jp, doc)
        dp = os.path.join(CAT, "duplicates", f"{kind}.json")
        bk(dp)
        d = load_json(dp, {"kind": kind, "generated": stamp, "count": 0, "entries": []})
        d["entries"] = [x for x in d["entries"] if x["id"] not in {r["entry"]["id"] for r in rows}] + \
            [{"id": r["entry"]["id"], "mpn": r["entry"]["mpn"], "source": r["entry"]["source"], "keeper": r["keep"]} for r in rows]
        d["count"] = len(d["entries"])
        save_json(dp, d)
    ap = os.path.join(CAT, "aliases.json")
    bk(ap)
    al = load_json(ap)
    new = {a: k for a, k, _ in drops}
    for a, k in list(al["aliases"].items()):       # keepers that are dropped now: repoint chains
        if k in new:
            al["aliases"][a] = new[k]
    al["aliases"].update(new)
    al["aliases"] = dict(sorted(al["aliases"].items()))
    al["count"] = len(al["aliases"])
    al["generated"] = stamp
    save_json(ap, al)
    # decision file: the same drops, for audit_apply.py
    bk(DECISION)
    save_json(DECISION, {"kind": "dedupe", "generated": stamp, "agent": AGENT,
                         "drop": [{"id": a, "keep": k, "mpn": ents[a][1]["mpn"], "why": f"same part under another name: {why} ({ents[k][1]['mpn']})"}
                                  for a, k, why in sorted(drops)]}, compact=False)
    # counts
    sys.path.insert(0, HERE)
    import retire
    bk(os.path.join(CAT, "categories.json"))
    cats = load_json(os.path.join(CAT, "categories.json"))
    retire.recount(CAT, cats, BROKEN)
    cats = load_json(os.path.join(CAT, "categories.json"))
    cats.setdefault("audit", {})["dedupe"] = {"applied": stamp, "dropped": len(drops)}
    save_json(os.path.join(CAT, "categories.json"), cats, compact=False)


def undo(stamp):
    cats = load_json(os.path.join(CAT, "categories.json"))
    back = defaultdict(list)
    ids = set()
    for p in glob.glob(os.path.join(BROKEN, "audit", "journal", "*.json")):
        doc = load_json(p)
        keep = []
        for r in doc["entries"]:
            if r.get("agent") == AGENT:
                back[doc["kind"]].append(r["entry"])
                ids.add(r["entry"]["id"])
            else:
                keep.append(r)
        doc["entries"] = keep
        doc["count"] = len(keep)
        save_json(p, doc)
    for kind, es in back.items():
        f = cats["files"][kind][-1]
        arr = load_json(os.path.join(CAT, f), [])
        save_json(os.path.join(CAT, f), arr + es)
    ap = os.path.join(CAT, "aliases.json")
    al = load_json(ap)
    al["aliases"] = {a: k for a, k in al["aliases"].items() if a not in ids}
    al["count"] = len(al["aliases"])
    save_json(ap, al)
    for p in glob.glob(os.path.join(CAT, "duplicates", "*.json")):
        d = load_json(p)
        d["entries"] = [x for x in d["entries"] if x["id"] not in ids]
        d["count"] = len(d["entries"])
        save_json(p, d)
    if os.path.exists(DECISION):
        os.remove(DECISION)
    sys.path.insert(0, HERE)
    import retire
    cats = load_json(os.path.join(CAT, "categories.json"))
    cats.get("audit", {}).pop("dedupe", None)
    retire.recount(CAT, cats, BROKEN)
    print(f"restored {len(ids)} entries")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["dry", "apply", "undo"])
    ap.add_argument("--plan")
    ap.add_argument("--batch", help="review_queue.json: also use its same-behaviour items (only with --use-batch)")
    ap.add_argument("--use-batch", action="store_true")
    ap.add_argument("--out")
    ap.add_argument("--backup")
    a = ap.parse_args()
    import datetime
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    if a.cmd == "undo":
        return undo(stamp)
    plan = load_json(a.plan)
    cats, ents = load_catalog()
    acc, rej = verify(plan["merges"], ents)
    batch = []
    if a.batch:
        batch = batch_merges(load_json(a.batch), ents)
    drops = list(acc)
    def flat(ds):
        """One drop per alias (a later source wins), chains followed to a keeper that is not itself dropped."""
        m = {}
        for x, k, w in ds:
            m[x] = (k, w)
        out = []
        for x, (k, w) in m.items():
            seen = {x}
            while k in m and k not in seen:
                seen.add(k)
                k = m[k][0]
            if k != x:
                out.append((x, k, w))
        return out
    rep_extra = {}
    if a.use_batch:
        bacc, brej = verify(batch, ents, wrapper_ok=True)
        drops += bacc
        rep_extra = {"batch_accepted": len(bacc), "batch_left_for_owner": len(brej)}
    drops = flat(drops)
    before = Counter(k for k, _ in ents.values())
    after = Counter(before)
    for al, k, _ in drops:
        after[ents[al][0]] -= 1
    rej_why = Counter(re.sub(r"\(.*", "", r["why"]).strip() for r in rej)
    rep = {"generated": stamp, "plan_merges": len(plan["merges"]), "plan_aliases": sum(len(m["aliases"]) for m in plan["merges"]),
           "accepted": len(acc), "rejected": len(rej), "rejected_by_reason": dict(rej_why), "batch_items": len(batch),
           "batch_aliases": sum(len(m["aliases"]) for m in batch), "batch_used": a.use_batch,
           "entries_before": sum(before.values()), "entries_after": sum(after.values()),
           "before": dict(before), "after": dict(after),
           "drops": [{"alias": x, "keeper": k, "kind": ents[x][0], "alias_mpn": ents[x][1]["mpn"], "keeper_mpn": ents[k][1]["mpn"], "why": w} for x, k, w in drops],
           "rejected_list": rej, "batch": batch, **rep_extra}
    if a.out:
        save_json(a.out, rep, compact=False)
    print({k: v for k, v in rep.items() if k not in ("drops", "rejected_list", "batch")})
    if a.cmd == "apply":
        if not a.backup:
            sys.exit("--backup DIR required")
        apply(drops, rep, a.backup, stamp)
        print("applied", len(drops))


if __name__ == "__main__":
    main()
