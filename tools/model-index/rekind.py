"""Move entries that run but show no behaviour of their kind to `other` (and remember it).

A catalog entry is filed under a kind (op-amp, comparator, nmos, ...) from its name, its pins and what it contains.
When the model runs in ngspice but the kind's bench finds none of that kind's behaviour in any pin order, supply,
polarity, gate drive or channel it was given (the reason starts with `Runs (works|converted), but` and says the search
was finished), the part is something else: a current-sense or instrumentation amplifier, a fixed-gain buffer, a gate
driver, a detector. Those belong in `other`, where the generic operating-point bench applies. This is not a pass for
the old kind: the entry gets a new status from the `other` bench, and only if it runs there does it stay.

    python -I tools/model-index/rekind.py [--catalog ui/public/catalog] [--dry-run] [--kinds opamp,comparator,...]

- reads model-status (reason) and the model shards; the decision per entry is in `kind-overrides.json`
  (`{"overrides": {id: {"kind": "other", "was": "opamp", "mpn": ..., "why": reason}}}`), which `index.py` applies,
  so a later index run files the entry under `other` from the start;
- moves the entries in the shards (categories.json follows) and writes their ids to `rekind-moved.ids` next to the
  overrides; `rebuild.py` then runs `bspice models reshard` and `validate --kind all --ids <that file>`.

Only kinds with a trustworthy bench verdict are moved: op-amp / comparator when the electrical pin search ran to the
end, discrete subcircuits with more than three pins and no transistor pin names (power blocks, drivers: a single transistor that does not behave is a model problem, not another kind), references. Regulators are left alone
(a switching regulator needs more than the DC bench; that is a bench question, not a kind question).
"""
import argparse
import glob
import json
import os
import re
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
OVERRIDES = os.path.join(HERE, "kind-overrides.json")
MOVED = os.path.join(HERE, "rekind-moved.ids")
HOLD = os.path.join(HERE, "retire-hold.json")
MAX_FILE_JSON = 7_500_000

RUNS_BUT = re.compile(r"^(broken: )?Runs \((works|converted)\), but ")
DISCRETE = {"diode", "zener", "schottky", "led", "npn", "pnp", "nmos", "pmos", "jfet"}
DEFAULT_KINDS = ["opamp", "comparator", "reference"] + sorted(DISCRETE)


def transistor_pins(pins):
    """Pins of a single device: two or three terminals, or names a transistor has (d g s [b], drain gate source, c b e) -
    such a part that does not behave is a model the converter or ngspice cannot run properly, not another kind of part."""
    low = {p.strip().lower() for p in pins}
    if len(pins) <= 3:
        return True
    return any(low >= set(x) for x in (("d", "g", "s"), ("drain", "gate", "source"), ("c", "b", "e"), ("collector", "base", "emitter"), ("d1", "g", "s")))


def verdict(kind, reason):
    """True when the reason is a finished verdict that the part is not of `kind`."""
    if not RUNS_BUT.match(reason or ""):
        return False
    r = reason
    if kind == "opamp":
        return "no pin order tried makes a unity-gain buffer" in r and "electrical probes" in r and "stopped at the time limit" not in r
    if kind == "comparator":
        return "no pin order tried switches cleanly" in r and "electrical probes" in r and "stopped at the time limit" not in r
    if kind == "reference":
        return "no pin order tried gives a reference voltage" in r
    if kind in DISCRETE:
        return "does not behave like a" in r and "bench variants" in r and "stopped" not in r
    return False


def load_json(p, default=None):
    if not os.path.isfile(p):
        return default
    with open(p, encoding="utf-8") as fh:
        return json.load(fh)


def save_json(p, data, **kw):
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(data, fh, ensure_ascii=False, **kw)
    os.replace(tmp, p)


def load_status(cat):
    st = {}
    for f in glob.glob(os.path.join(cat, "model-status", "*.json")):
        if os.path.basename(f) == "index.json":
            continue
        st.update(load_json(f, {}).get("models", {}))
    return st


def write_shards(cat, entries):
    """models-<kind>[-n].json for these entries (index.py's layout) and the matching categories.json fields."""
    by_kind = defaultdict(list)
    for e in entries:
        by_kind[e["kind"]].append(e)
    for fn in os.listdir(cat):
        if fn.startswith("models-") and fn.endswith(".json"):
            os.remove(os.path.join(cat, fn))
    files = {}
    for kind, items in sorted(by_kind.items()):
        items.sort(key=lambda e: (e["mpn"].lower(), e["source"], e["file"]))
        chunks, cur, size = [], [], 2
        for e in items:
            s = len(json.dumps(e, ensure_ascii=False, separators=(",", ":")).encode("utf-8")) + 1
            if cur and size + s > MAX_FILE_JSON:
                chunks.append(cur)
                cur, size = [], 2
            cur.append(e)
            size += s
        if cur:
            chunks.append(cur)
        names = []
        for i, ch in enumerate(chunks):
            fn = f"models-{kind}.json" if len(chunks) == 1 else f"models-{kind}-{i + 1}.json"
            save_json(os.path.join(cat, fn), ch, separators=(",", ":"))
            names.append(fn)
        files[kind] = names
    cats = load_json(os.path.join(cat, "categories.json"), {})
    cats["files"] = files
    cats["kinds"] = dict(Counter(e["kind"] for e in entries).most_common())
    cats["total"] = len(entries)
    save_json(os.path.join(cat, "categories.json"), cats, indent=1)


def run(cat, kinds, dry=False, overrides_path=OVERRIDES, moved_path=MOVED):
    entries = []
    for f in sorted(glob.glob(os.path.join(cat, "models-*.json"))):
        entries += load_json(f, [])
    status = load_status(cat)
    ov = load_json(overrides_path, {"overrides": {}})
    ov.setdefault("overrides", {})
    # entries held for a bench review (retire-hold.json) stay in their kind until the review settles them
    held = set(load_json(HOLD, {}).get("hold", {}))
    moved = []
    for e in entries:
        if e["kind"] not in kinds or e.get("encrypted") or e["type"] != "subckt" or e["id"] in held:
            continue
        s = status.get(e["id"]) or {}
        if s.get("s") != "broken" or not verdict(e["kind"], s.get("reason", "")):
            continue
        if e["kind"] in DISCRETE and transistor_pins(e.get("pins", [])):
            continue
        ov["overrides"][e["id"]] = {"kind": "other", "was": e["kind"], "mpn": e["mpn"], "why": (s.get("reason") or "")[:240]}
        moved.append((e["id"], e["kind"]))
        if not dry:
            e["kind"] = "other"
    c = Counter(k for _, k in moved)
    print(f"{len(moved)} entries run but show no behaviour of their kind: " + ", ".join(f"{k} {n}" for k, n in c.most_common()) + (" (dry run)" if dry else " -> other"))
    if not dry and moved:
        ov["about"] = ("Entries that run in ngspice but whose kind's bench finished without finding that kind's behaviour (pins, supplies, "
                       "polarity, gate drive all tried) are filed under other. Written by rekind.py, applied by index.py.")
        save_json(overrides_path, ov, indent=1)
        write_shards(cat, entries)
        with open(moved_path, "w", encoding="utf-8", newline="\n") as fh:
            fh.write("\n".join(i for i, _ in moved) + "\n")
    return moved


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", default=os.path.join(HERE, "..", "..", "ui", "public", "catalog"))
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--kinds", default=",".join(DEFAULT_KINDS))
    a = ap.parse_args()
    run(os.path.normpath(a.catalog), set(a.kinds.split(",")), a.dry_run)


if __name__ == "__main__":
    main()
