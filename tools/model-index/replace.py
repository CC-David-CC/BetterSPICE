"""Replacement table: for every catalog entry that is broken or encrypted (or has a check issue), a working entry of the
same part from another source, written to tools/model-index/replacements.json and baked into the shards as
`replacedBy` by bake.py. The library and Assign model then place the working model, with the original shown as
"replaced by <mpn> from <source>".

Same part means:
  - the same normalised part number: case, spaces, `-`, `_`, `.` ignored; a vendor tag after `/` (`BSS138/ZTX`,
    `BF720/SIE`), the Diodes Inc `DI_` prefix and TI's `_TRANS` suffix dropped (`DI_MMSZ5232B` = `MMSZ5232B`);
  - the same device class: diode kinds (diode, zener, schottky, led) stand in for each other, every other kind only
    for itself;
  - the same pins: a subcircuit replaces a subcircuit with the same pin count, and when both name their pins
    (not just numbers) with the same names in the same order; a 2- to 4-pin diode subcircuit, or a 3- to 4-pin
    transistor subcircuit, may be replaced by a `.model` card of the same class (placed on the same symbol);
  - a working replacement: model-status `works` or `converted`, not encrypted, no check issue, not itself replaced.
Ranking: works before converted, the same manufacturer, then vendor downloads before LTspice / KiCad / Micro-Cap
before community mirrors before GitHub copies (index.py priority), then more identical copies.

Usage (after validation and `bspice models check --out tools/model-index/check-report.json`):
    python -I tools/model-index/replace.py [--catalog ui/public/catalog] [--check tools/model-index/check-report.json]
then python -I tools/model-index/bake.py.
"""
import argparse
import glob
import json
import os
import re
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
OUT = os.path.join(HERE, "replacements.json")
DIODES = {"diode", "zener", "schottky", "led"}
COMMUNITY = {"community-reg", "ltspice-yahoo-group", "bordodynov", "kraus-spice-model-cd", "funet-spice", "cordell-audio", "duncanamps-tubes", "koren-tubes"}


def norm_mpn(m):
    s = m.strip()
    if "/" in s:
        s = s.split("/", 1)[0]
    s = re.sub(r"^DII?_", "", s, flags=re.I)
    s = re.sub(r"_TRANS$", "", s, flags=re.I)
    return re.sub(r"[\s\-_.]+", "", s).lower()


# names of macromodel internals that recur in many files with different contents (TI `LDCR`, `COMPWDEL_0`,
# `SCHEMATIC1_S66`, `OR2_BASIC_GEN`): only part numbers are matched
INTERNAL = re.compile(r"_(U\d+_)*[SFH]\d{1,2}$|_HT\d{1,2}$|_\d+$|BASIC|_GEN\b|^SCHEMATIC|^(n?and|n?or|x?n?or|inv|buf)\d", re.I)


GENERIC_PREFIX = {"opamp", "op", "amp", "comp", "buf", "dac", "adc", "vco", "osc", "ref", "bit", "gate", "logic", "block", "stage", "driver", "switch", "sw", "mux", "hpa"}


def part_like(mpn, n, kind="other", subckt=True):
    if not (len(n) >= 4 and re.search(r"\d", n) and re.search(r"[a-z]", n) and not INTERNAL.search(mpn)):
        return False
    if subckt and kind not in DIODES:
        # an IC or block: a part number (TPS7A3901_TRANS, LM1086-ADJ, 74AS533, B82422-A3181-K100/SIE), not a macromodel
        # internal of one vendor library (OPAMP3A, 5BIT_DAC, BUF_U2_DIFFER1, HPA_NAND4)
        base = re.sub(r"_TRANS$", "", mpn.split("/", 1)[0], flags=re.I)
        if "_" in base and kind != "other":
            return False
        m = re.match(r"([A-Za-z]*)\d", base)
        if not m or m.group(1).lower() in GENERIC_PREFIX:
            return False
        if "_" in base and not re.match(r"[A-Za-z0-9]{6,}", base):
            return False
    return True


def klass(kind):
    return "diode" if kind in DIODES else kind


def priority(e):
    top = e["file"].split("/")[0].lower() if e["source"] == "raw" else ""
    if e["source"] == "ltspice":
        return 1
    if e["source"] == "kicad" or top.startswith("microcap"):
        return 1
    if top.startswith(("gh-", "gl-", "cb-")):
        return 3
    if top in COMMUNITY:
        return 2
    return 0


def origin(e):
    if e["source"] == "rawfix":
        p = e["file"].split("/")
        return f"{p[1] if len(p) > 2 else p[0]} vendor download"
    return e["file"].split("/")[0] if e["source"] == "raw" else {"kicad": "KiCad library", "ltspice": "LTspice library"}.get(e["source"], e["source"])


def named(pins):
    return any(not re.fullmatch(r"\d+", p) for p in pins)


def pins_fit(a, b):
    """Can entry b stand in for entry a (placed on the same symbol, wired the same)?"""
    sa, sb = a["type"] == "subckt", b["type"] == "subckt"
    if sa and sb:
        pa, pb = a.get("pins") or [], b.get("pins") or []
        if len(pa) != len(pb):
            return False
        if named(pa) and named(pb):
            # the same pin names (any order: the replacement is placed with its own pin map)
            return sorted(p.lower() for p in pa) == sorted(p.lower() for p in pb)
        if not named(pa) and not named(pb):
            return True
        # numbers against names: only device classes whose benches find the pin roles (the placement uses the
        # replacement's own fitted pin map), never a generic IC box
        return len(pa) <= 2 or a["kind"] not in ("other", "logic")
    if not sa and not sb:
        return a["type"] == b["type"] or (klass(a["kind"]) == "diode" and b["type"] == "model:D")
    if sa and not sb:
        n = len(a.get("pins") or [])
        k = klass(a["kind"])
        if k == "diode":
            return n == 2 and b["type"] == "model:D"
        if k in ("npn", "pnp", "jfet"):
            return n == 3
        if k in ("nmos", "pmos"):
            return n == 3
        return False
    return False  # a .model card is not replaced by a subcircuit (the pin order of the subcircuit is unknown)


ROLE = [(re.compile(r"^(v\+|vcc\w*|vdd\w*|vp|vpos|pwr)$"), "vcc"), (re.compile(r"^(0|gnd\w*|vss\w*|vee|v-|vneg)$"), "gnd")]


def pin_role(p):
    """Normalised pin name for comparing two pin lists: supplies to vcc / gnd, `_i` / `_o` / `bar` / `n` decorations
    dropped, A / IN / I / D -> in, Y / OUT / O / Q -> out (single-gate parts)."""
    n = p.strip().lower()
    for rx, r in ROLE:
        if rx.match(n):
            return r
    n = re.sub(r"(_i|_o|_in|_out)$", "", n)
    n = re.sub(r"(bar|_b|_n|\\)$", "b", n)
    return {"a": "in", "i": "in", "d": "in", "y": "out", "o": "out", "q": "out"}.get(n, n)


def generic_pins(pins):
    """Mostly placeholder names (numbers, eSim `net-_u1-pad1_`, `?`): nothing to compare by name."""
    return sum(bool(re.fullmatch(r"\d+|net-_\w+|n\d+|p\d+|pin\d+|\?+", p.lower())) for p in pins) * 2 >= len(pins)


def ext_pins_ok(pa, pb, e, b):
    """Check a mapping from another agent: the same pin count; when both name their pins, at least 70 % of the
    normalised names in common. A side with only generic names (numbers, eSim `net-_u1-pad1_`) cannot be checked by
    name: accepted on the pin count (the replacement is placed with its own pins)."""
    if e["type"] == "subckt" and b["type"] == "subckt" and len(pa) != len(pb):
        return False, f"{len(pa)} vs {len(pb)} pins"
    if not pa or not pb or generic_pins(pa) or generic_pins(pb):
        return True, f"{len(pb)} pins, names not comparable"
    ra, rb = Counter(pin_role(p) for p in pa), Counter(pin_role(p) for p in pb)
    common = sum((ra & rb).values())
    if common < 0.7 * len(pa):
        return False, f"pin names differ ({common}/{len(pa)} in common)"
    return True, f"pins match by name ({common}/{len(pa)})"


def load_status(cat):
    st = {}
    for f in glob.glob(os.path.join(cat, "model-status", "*.json")):
        if os.path.basename(f) == "index.json":
            continue
        with open(f, encoding="utf-8") as fh:
            for k, v in json.load(fh).get("models", {}).items():
                st[k] = (v.get("s"), v.get("reason") or "", v.get("sim"))
    return st


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", default=os.path.join(REPO, "ui", "public", "catalog"))
    ap.add_argument("--check", default=os.path.join(HERE, "check-report.json"))
    ap.add_argument("--out", default=OUT)
    ap.add_argument("--mappings", default=os.path.join(REPO, "docs", "replacements"), help="folder of *.json mappings from other agents")
    a = ap.parse_args()
    with open(os.path.join(a.catalog, "categories.json"), encoding="utf-8") as fh:
        cats = json.load(fh)
    status = load_status(a.catalog)
    issues = set()
    if os.path.isfile(a.check):
        with open(a.check, encoding="utf-8") as fh:
            for f in json.load(fh).get("findings", []):
                if f.get("class") in ("def_missing", "type_mismatch", "closure_incomplete", "pins_mismatch", "file_missing"):
                    issues.add(f["id"])
    entries = []
    for kind, files in cats["files"].items():
        for fn in files:
            with open(os.path.join(a.catalog, fn), encoding="utf-8") as fh:
                entries.extend(json.load(fh))
    by_norm = defaultdict(list)
    for e in entries:
        by_norm[(norm_mpn(e["mpn"]), klass(e["kind"]))].append(e)

    def works(e):
        s = status.get(e["id"], (None, ""))[0]
        return s in ("works", "converted") and not e.get("encrypted") and e["id"] not in issues

    def bad(e):
        st = status.get(e["id"], (None, "", None))
        if st[0] == "works" and st[2] == "pspice":
            return False  # Cadence-encrypted, verified in PSpice: Simulate runs the vendor model, no stand-in
        return st[0] in ("broken", "encrypted") or e.get("encrypted") or e["id"] in issues

    table = {}
    counts = Counter()
    for e in entries:
        if not bad(e):
            continue
        s = "encrypted" if e.get("encrypted") or status.get(e["id"], (None,))[0] == "encrypted" else "broken"
        counts[s] += 1
        n = norm_mpn(e["mpn"])
        if not part_like(e["mpn"], n, e["kind"], e["type"] == "subckt"):
            continue
        cands = [c for c in by_norm.get((n, klass(e["kind"])), []) if c["id"] != e["id"] and works(c) and pins_fit(e, c)]
        if not cands:
            continue
        mfr = (e.get("manufacturer") or "").lower()
        cands.sort(key=lambda c: (status[c["id"]][0] != "works", c["source"] != "rawfix", (c.get("manufacturer") or "").lower() != mfr if mfr else False, priority(c), -(c.get("copies") or 1), len(c["file"]), c["file"], c["line"]))
        b = cands[0]
        same = "same part number" if b["mpn"].lower() == e["mpn"].lower() else f"same part ({b['mpn']} = {e['mpn']})"
        maker = "" if not b.get("manufacturer") else (f", {b['manufacturer']}" if (b.get("manufacturer") or "").lower() == mfr else f", second source {b['manufacturer']}")
        why = f"{'encrypted' if s == 'encrypted' else 'fails in ngspice'}; {same}{maker}, {'runs unmodified' if status[b['id']][0] == 'works' else 'runs after conversion'}"
        table[e["id"]] = {"id": b["id"], "mpn": b["mpn"], "kind": b["kind"], "origin": origin(b), "reason": why}
        counts["replaced_" + s] += 1
    # mappings from the other agents (docs/replacements/*.json: digital.json from DIG, conv.json, bench.json, ...):
    # used when the replacement exists, validates, and the pins check out; they win over the automatic match
    by_id = {e["id"]: e for e in entries}
    ext = Counter()
    for fn in sorted(glob.glob(os.path.join(a.mappings, "*.json"))):
        src = os.path.basename(fn)
        with open(fn, encoding="utf-8") as fh:
            doc = json.load(fh)
        # rows come as a list of records with `id`, or a map id -> record, under `entries` or `replacements`
        raw = doc.get("entries") or doc.get("replacements") or []
        rows = [dict(v, id=k) for k, v in raw.items()] if isinstance(raw, dict) else raw
        for r in rows:
            oid = r.get("id")
            # the target is `replacedBy` (DIG) or `replacement` (BENCH, CONV): an id, or a record with `id`
            to = r.get("replacedBy") or r.get("replacement")
            rid = to if isinstance(to, str) else (to or {}).get("id")
            e, b = by_id.get(oid), by_id.get(rid)
            if not e or not b:
                ext[f"{src}: id not in catalog"] += 1
                continue
            if not bad(e):
                ext[f"{src}: original works now"] += 1
                continue
            if not works(b):
                ext[f"{src}: replacement does not validate"] += 1
                continue
            ok, how = ext_pins_ok(e.get("pins") or r.get("pins") or [], b.get("pins") or r.get("replacement_pins") or [], e, b)
            if not ok:
                ext[f"{src}: pins rejected ({how})"] += 1
                continue
            s = "encrypted" if e.get("encrypted") or status.get(e["id"], (None,))[0] == "encrypted" else "broken"
            if e["id"] not in table:
                counts["replaced_" + s] += 1
            match = r.get("match") or "listed replacement"
            why = f"{'encrypted' if s == 'encrypted' else 'fails in ngspice'}; {match} ({src.rsplit('.', 1)[0]}), {how}, {'runs unmodified' if status[b['id']][0] == 'works' else 'runs after conversion'}"
            table[e["id"]] = {"id": b["id"], "mpn": b["mpn"], "kind": b["kind"], "origin": origin(b), "reason": why}
            ext[f"{src}: used ({how})"] += 1
    agg = Counter()
    for k, v in ext.items():
        agg[re.sub(r" \(\)", "", re.sub(r" ?\(\d+/\d+( in common)?\)|\d+ pins, |\d+ vs \d+ pins", "", k))] += v
    for k, v in sorted(agg.items()):
        print(f"  {k}: {v}")
    counts.update({f"external {k}": v for k, v in agg.items()})
    with open(a.out, "w", encoding="utf-8", newline="\n") as fh:
        json.dump({"about": "catalog id -> working replacement (tools/model-index/replace.py; baked as replacedBy by bake.py)", "counts": dict(counts),
                   "replacements": dict(sorted(table.items()))}, fh, ensure_ascii=False, indent=0, separators=(",", ":"))
    print(", ".join(f"{k} {v}" for k, v in sorted(counts.items())))


if __name__ == "__main__":
    main()
