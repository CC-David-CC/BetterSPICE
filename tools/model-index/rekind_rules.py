"""File catalog entries under the kind their part is, by index.py's classification rules (catalog clean-up 2026-11-11).

index.py used to file three groups of parts under the wrong kind:
  - zener and TVS subcircuits under `diode`: a zener subcircuit holds only plain `D` models (forward diode, reverse diode,
    a series V source for the knee), so its contents said "diode" (KiCad / Micro-Cap `*SYM=HZEN`, Central CMZ, onsemi
    MM3Z / SZMMSZ / ESD / NUP / 1PMT / SMF, Wurth WE-TVS, Vishay TPSMx ...);
  - capacitor models under `diode`: AVX / Kyocera tantalum (TAJ, TPS, TPSW), TCJ polymer and niobium oxide (NOJ) RC
    ladders hold one leakage diode;
  - MOSFETs under `other`: Infineon OptiMOS / CoolMOS / CoolSiC and other vendor models whose level model is called with
    an X card (pins `drain gate source [source_k] [Tj Tcase]`), so no transistor is seen inside.
Current-sense amplifiers (INA19x / 21x / 24x / 28x / 29x, AD821x, MAX43xx ...: index.py CURRENT_SENSE_NAME) filed under
`opamp` by their op-amp-like pins go to `other` the same way (F2, 28 Nov: INA293A1 did not converge in the op-amp smoke
bench's follower, and the op-amp bench had measured its fixed gain of 20 V/V as open-loop gain).
index.py now has the rules (zener_evidence, capacitor_body, mosfet_pins). This script applies them to the current
catalog without a full re-index, from each entry's source text:

    python -I tools/model-index/rekind_rules.py [--catalog ui/public/catalog] [--dry-run] [--list FILE]

- the decision per entry goes into kind-overrides.json (`{"kind", "was", "mpn", "why": "rule: ..."}`, keyed by the
  entry id: the evidence is one bench run of one copy), which index.py applies, so the next index run gives the same
  kinds. Part-level corrections live in the file's `by_part` map (normalised part number, optional file/source), which
  index.py and placed() consult when the id is not listed;
- the entries move in the shards (categories.json follows), their live-view equivalents move to the new kind's
  model-equiv file, and their ids go to rekind-moved.ids; then run `bspice models reshard` and
  `bspice models validate --kind all --ids tools/model-index/rekind-moved.ids --force` (rebuild.py's rekind step does
  the same), then `rekind_rules.py --settle`: a moved entry that the new kind's bench calls broken while it ran under its
  old kind goes back (the override is removed) - the move is kept only where the new bench agrees.

Left alone: entries a decision already placed (kind-overrides.json, an audit rekind, retire-hold.json), encrypted entries
(no bench can confirm them), and ESD / TVS arrays with more than two pins.
"""
import argparse
import glob
import importlib.util
import json
import os
import re
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
OVERRIDES = os.path.join(HERE, "kind-overrides.json")
MOVED = os.path.join(HERE, "rekind-moved.ids")
HOLD = os.path.join(HERE, "retire-hold.json")
RULE = "rule: "  # `why` prefix of the overrides this script writes (--settle only touches those)
BACK = "rule sent back: the new kind's bench calls it broken: "  # `why` of a settled move that went back


def _load(name):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


IX = _load("index")
RK = _load("rekind")
ROOTS = {src: root for src, root in IX.DEFAULT_SOURCES}


# ---------------------------------------------------------------- source text
class Files:
    """Library files read once each (decoded like index.py), with their subcircuits and .model types indexed."""

    def __init__(self):
        self.cache = {}

    def get(self, src, rel):
        key = (src, rel)
        if key in self.cache:
            return self.cache[key]
        if len(self.cache) > 64:
            self.cache.clear()
        info = None
        root = ROOTS.get(src)
        p = os.path.join(root, rel) if root else None
        if p and os.path.isfile(p):
            with open(p, "rb") as fh:
                text, _ = IX.decode(fh.read())
            if text is not None:
                info = index_text(text)
        self.cache[key] = info
        return info


def index_text(text):
    """{'lines': [(line no, text)], 'subckt': {name: index into lines}, 'mtype': {model name: kind}}"""
    lines = list(IX.logical_lines(text))
    subckt, mtype = {}, {}
    for i, (_, s) in enumerate(lines):
        m = IX.CARD_RE.match(IX.strip_inline_comment(s.strip()))
        if not m:
            continue
        card, name, rest = m.group(1).lower(), m.group(2), m.group(3)
        if card == "model":
            mm = re.match(r"\s*\(?\s*([A-Za-z_]\w*)\s*(.*)$", rest)
            if mm:
                k = IX.classify_model(mm.group(1), name, mm.group(2))
                if k:
                    mtype[name.lower()] = k
        else:
            subckt.setdefault(name.lower(), i)
    return {"lines": lines, "subckt": subckt, "mtype": mtype, "byline": {ln: i for i, (ln, _) in enumerate(lines)}}


def body(info, start):
    """Lines of the subcircuit that starts at lines[start], up to its .ends (nested definitions included)."""
    out, depth = [], 0
    for _, s in info["lines"][start:start + 5000]:
        st = s.strip()
        out.append(st)
        if re.match(r"\.(subckt|subcircuit)\b", st, re.I):
            depth += 1
        elif IX.ENDS_RE.match(st):
            depth -= 1
            if depth <= 0:
                break
    return out


def features(info, e):
    """Element counts, inner model kinds, the comment block above and the M / X references of an entry's subcircuit.
    `rc`: the channels of its real transistor cards (a drain=source M card is the Micro-Cap body/capacitance trick),
    resolved through the `.MODEL` cards of this subcircuit only, as index.py's per-subcircuit `mkinds` does (a model name
    reused elsewhere in the file must not decide another subcircuit's channel)."""
    start = info["byline"].get(e["line"])
    if start is not None:
        m = IX.CARD_RE.match(IX.strip_inline_comment(info["lines"][start][1].strip()))
        if not (m and m.group(2).lower() == e["mpn"].lower()):
            start = None
    if start is None:
        start = info["subckt"].get(e["mpn"].lower())
    if start is None:
        return None
    lines = body(info, start)
    el, inner, ms, xs, mtypes, real_tokens = Counter(), set(), [], [], {}, []
    for st in lines[1:]:
        if not st or not st[0].isalpha():
            m = IX.CARD_RE.match(IX.strip_inline_comment(st)) if st.startswith(".") else None
            if m and m.group(1).lower() == "model":
                mm = re.match(r"\s*\(?\s*([A-Za-z_]\w*)\s*(.*)$", m.group(3))
                if mm:
                    k = IX.classify_model(mm.group(1), m.group(2), mm.group(2))
                    if k:
                        inner.add(k)
                        mtypes[m.group(2).lower()] = k
            continue
        el[st[0].lower()] += 1
        if st[0] in "mM":
            t = IX.mos_model_token(st)
            if t:
                ms.append(t.lower())
                real_tokens.append((t.lower(), IX.mcard_body_trick(st)))
        elif st[0] in "xX":
            t = IX.x_target(st)
            if t:
                xs.append(t)
    rc = {mtypes.get(t) for t, trick in real_tokens if not trick} & {"nmos", "pmos"}
    hint = []
    for _, s in reversed(info["lines"][max(0, start - 12):start]):
        st = s.strip()
        if not st:
            continue
        if not st.startswith(("*", "$", ";", "//")):
            break
        hint.append(st.lstrip("*$;/ ").strip())
    return {"el": el, "inner": inner, "m": ms, "x": xs, "hint": " ".join(reversed(hint[:6])), "start": start, "rc": rc,
            "mtypes": mtypes}


def polarity(info, f, name, depth=3):
    """nmos / pmos from the MOSFET models the subcircuit uses (through its X cards, a few levels deep), else its name.

    A wrapper subcircuit that holds no `M` card of its own (Micro-Cap 12 Vishay Si…DP / SiA…EDJ) is settled the way
    index.py's file-level pass settles it: the channel of the first transistor its first `X` card reaches, when that `X`
    path yields exactly one channel. A complementary wrapper (X cards to both channels) keeps the part-number fallback."""
    if f is not None and not f["rc"] and f["x"]:
        k = IX.wrapper_channel(f["x"], _Siblings(info), depth)
        if k:
            return k, "its transistor model"
    seen, kinds = set(), set()
    todo = [(f, depth)]
    while todo:
        ff, d = todo.pop()
        if ff is None:
            continue
        for t in ff["m"]:
            k = info["mtype"].get(t)
            if k in ("nmos", "pmos"):
                kinds.add(k)
        if d <= 0:
            continue
        for x in ff["x"]:
            if x in seen or x not in info["subckt"]:
                continue
            seen.add(x)
            todo.append((features(info, {"line": -1, "mpn": x}) or {"m": [], "x": []}, d - 1))
    if len(kinds) == 1:
        return kinds.pop(), "its transistor model"
    return IX.mos_polarity_by_name(name), "its part number"


class _Siblings:
    """The subcircuits of one file as index.py's wrapper rule reads them: name -> (real-transistor channels, its `X`
    targets). Read on demand, so a wrapper check parses only the subckts the `X` cards name."""

    def __init__(self, info):
        self.info = info

    def __contains__(self, name):
        return name in self.info["subckt"]

    def __getitem__(self, name):
        f = features(self.info, {"line": -1, "mpn": name})
        if f is None:
            raise KeyError(name)
        return f["rc"], f["x"]


# ---------------------------------------------------------------- the rules
def decide(e, f, info):
    """(new kind, why) for an entry, or None when it stays."""
    k, n, pins = e["kind"], e["mpn"], e.get("pins") or []
    if k == "opamp" and IX.CURRENT_SENSE_NAME.match(n):
        return "other", "current-sense amplifier family by part number (a fixed-gain shunt amplifier, not an op-amp)"
    if k == "diode" and e["type"].startswith("model:"):
        if IX.ZENER_TVS_NAME.match(n):
            return "zener", "zener / TVS family by part number"
        return None
    if e["type"] != "subckt" or f is None:
        return None
    if k == "diode" and len(pins) == 2:
        if IX.capacitor_body(f["el"]) and f["inner"] <= {"diode"}:
            return "other", f"capacitor model: RC ladder of {f['el']['c']} capacitors with a leakage diode"
        why = IX.zener_evidence(n, pins, f["inner"], f["hint"] + " " + (e.get("description") or ""))
        if why:
            return "zener", why
        return None
    if k == "other" and IX.mosfet_pins(pins):
        if f["inner"] and not (f["inner"] & {"nmos", "pmos"} or f["inner"] <= {"diode", "zener", "schottky"}):
            return None
        pol, how = polarity(info, f, n)
        return pol, f"MOSFET pins ({' '.join(pins)}), polarity from {how}"
    if k in ("nmos", "pmos") and e["type"] == "subckt" and f is not None:
        # K1: the kind must be the channel index.py files: the single real-transistor channel a wrapper's X cards reach
        # (file-level pass in index.py), else the first M card's model. Same predicate, same local `.MODEL` scope.
        # K1b: a wrapper whose X cards reach both channels is a complementary N+P dual (both channels in one model) and
        # is `other`, the catalog's kind for a multi-transistor package - the same decision index.py's pass files.
        if not f["rc"] and f["x"]:
            chans = IX.wrapper_channels(f["x"], _Siblings(info), 3)
            if chans == {"nmos", "pmos"}:
                return "other", ("complementary N+P dual: its X cards reach both an NMOS and a PMOS transistor "
                                 "(both channels in one model)")
            pol = next(iter(chans)) if len(chans) == 1 else None
            if pol and pol != k:
                return pol, f"MOSFET: the single transistor channel its X cards reach is {pol} (its transistor model), filed as {k}"
            return None
        if f["m"]:
            own = f["mtypes"].get(f["m"][0].lower())
            if own in ("nmos", "pmos") and own != k:
                return own, f"MOSFET: its first transistor is {own} (its transistor model), filed as {k}"
        return None
    return None


def load_json(p, default=None):
    if not os.path.isfile(p):
        return default
    with open(p, encoding="utf-8") as fh:
        return json.load(fh)


def save_json(p, data, **kw):
    RK.save_json(p, data, **kw)


def placed(e, ov, held, by_part=None):
    """Entries a decision already placed: a rekind override, an audit rekind, a bench-review hold, and a part-keyed
    `by_part` override that applies (the entry's kind is its `was`, or already its `kind`)."""
    if e["id"] in ov or e["id"] in held:
        return True
    o = IX.by_part_override(e, by_part or {})
    if o and e["kind"] in (o.get("was"), o.get("kind")):
        return True
    a = e.get("audit") or {}
    return "kind" in (a.get("was") or {})


def wanted(e):
    """An entry a rule here looks at: a diode, an `other` subcircuit with MOSFET pins, an op-amp of a current-sense family,
    or a nmos / pmos subcircuit (K1: the check that the filed channel is the first transistor's channel)."""
    return (e["kind"] == "diode" or (e["kind"] == "other" and e["type"] == "subckt" and IX.mosfet_pins(e.get("pins") or []))
            or (e["kind"] == "opamp" and bool(IX.CURRENT_SENSE_NAME.match(e.get("mpn") or "")))
            or (e["kind"] in ("nmos", "pmos") and e["type"] == "subckt"))


def all_entries(cat):
    out = []
    for fn in sorted(glob.glob(os.path.join(cat, "models-*.json"))):
        out += load_json(fn, [])
    return out


# ---------------------------------------------------------------- live-view equivalents follow the kind
def equiv_files(cat, kind):
    d = os.path.join(cat, "model-equiv")
    one = os.path.join(d, f"{kind}.json")
    return [one] if os.path.isfile(one) else sorted(glob.glob(os.path.join(d, f"{kind}-[0-9]*.json")), key=lambda p: int(re.findall(r"-(\d+)\.json$", p)[0]))


def move_equivs(cat, moves):
    """moves: [(id, old kind, new kind)]. A record moves to the new kind's file (its last part when it has several)."""
    if not os.path.isdir(os.path.join(cat, "model-equiv")):
        return 0
    by_old = defaultdict(list)
    for i, a, b in moves:
        by_old[a].append((i, b))
    take = defaultdict(dict)
    for old, items in by_old.items():
        want = dict(items)
        for p in equiv_files(cat, old):
            j = load_json(p)
            hit = [i for i in want if i in j.get("models", {})]
            if not hit:
                continue
            for i in hit:
                take[want[i]][i] = j["models"].pop(i)
            j["count"] = len(j["models"])
            save_json(p, j, separators=(",", ":"))
    n = 0
    for new, recs in take.items():
        files = equiv_files(cat, new)
        if not files:
            continue  # no equivalents file for that kind: the record is dropped (bspice models equiv makes it again)
        p = files[-1]
        j = load_json(p)
        j.setdefault("models", {}).update(recs)
        j["count"] = len(j["models"])
        save_json(p, j, separators=(",", ":"))
        n += len(recs)
    return n


# ---------------------------------------------------------------- run
def run(cat, dry=False, list_path=None):
    entries = all_entries(cat)
    ovj = load_json(OVERRIDES, {"overrides": {}})
    ov = ovj.setdefault("overrides", {})
    by_part = ovj.get("by_part") or {}
    held = set(load_json(HOLD, {}).get("hold", {}))
    files = Files()
    moves, rows = [], []
    todo = [e for e in entries if not e.get("encrypted") and not placed(e, ov, held, by_part) and wanted(e)]
    todo.sort(key=lambda e: (e["source"], e["file"]))
    for e in todo:
        info = files.get(e["source"], e["file"]) if e["type"] == "subckt" else None
        f = features(info, e) if info else None
        d = decide(e, f, info)
        if not d:
            continue
        new, why = d
        moves.append((e["id"], e["kind"], new))
        rows.append({"id": e["id"], "mpn": e["mpn"], "was": e["kind"], "kind": new, "why": why, "file": e["file"], "source": e["source"],
                     "maker": e.get("manufacturer"), "st": e.get("st")})
        if not dry:
            ov[e["id"]] = {"kind": new, "was": e["kind"], "mpn": e["mpn"], "why": RULE + why}
            e["kind"] = new
    c = Counter((a, b) for _, a, b in moves)
    print(f"{len(moves)} entries filed under their part's kind: " + ", ".join(f"{a} -> {b} {n}" for (a, b), n in c.most_common()) + (" (dry run)" if dry else ""))
    if list_path:
        save_json(list_path, rows, indent=1)
    if dry or not moves:
        return rows
    ovj["about"] = ("Entries filed under another kind than index.py's rules give them. rekind.py: entries that run in ngspice but whose kind's "
                    "bench finished without finding that kind's behaviour are filed under other. rekind_rules.py (why starts with 'rule:'): "
                    "zeners / TVS, capacitor models, MOSFETs and current-sense amplifiers the old rules missed. `overrides` is keyed by the "
                    "catalog id and holds one model copy's decision; `by_part` is keyed by the normalised part number (optional file/source) "
                    "and holds part-level knowledge that must survive a line shift. Applied by index.py.")
    save_json(OVERRIDES, ovj, indent=1)
    RK.write_shards(cat, entries)
    print(f"live-view equivalents moved: {move_equivs(cat, moves)}")
    with open(MOVED, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(i for i, _, _ in moves) + "\n")
    return rows


ST = {"works": "w", "converted": "c", "encrypted": "e", "broken": "b", "pspice": "p"}  # bake.py's letters


def settle(cat, before_status=None, dry=False):
    """After reshard + validate of the moved ids: a moved entry whose new kind's bench calls it broken while it was not
    broken under its old kind goes back to the old kind (a reverse override keeps it there; its ids go to rekind-moved.ids
    for another reshard + validate). The entries that stay get their new verdict baked in (`st`, as bake.py does). Moved
    entries with no verdict yet are left as they are (the next validate gives them one; run --settle again after it).
    Returns the ids sent back."""
    ovj = load_json(OVERRIDES, {"overrides": {}})
    ov = ovj.get("overrides", {})
    mine = {i: o for i, o in ov.items() if (o.get("why") or "").startswith(RULE)}
    status = RK.load_status(cat)
    old = before_status or {}
    back = [i for i in mine if (status.get(i) or {}).get("s") == "broken" and (old.get(i) or {}).get("s") != "broken"]
    c = Counter((mine[i]["was"], mine[i]["kind"], (status.get(i) or {}).get("s", "none")) for i in mine)
    print(f"{len(mine)} moved by rule; verdicts under the new kind: " + ", ".join(f"{a}->{b} {s} {n}" for (a, b, s), n in sorted(c.items())))
    print(f"{len(back)} broken under the new kind but not under the old one: sent back")
    if dry:
        return back
    entries = all_entries(cat)
    by = {e["id"]: e for e in entries}
    moves = []
    for i in back:
        o = mine[i]
        e = by.get(i)
        if e:
            moves.append((i, e["kind"], o["was"]))
            e["kind"] = o["was"]
        # a reverse override: index.py's rules file the entry under the new kind again, this sends it back there too
        # (a part that runs under its old kind is not left broken under the new one, where a --retire run would drop it)
        ov[i] = {"kind": o["was"], "was": o["kind"], "mpn": o.get("mpn"), "why": BACK + (status.get(i) or {}).get("reason", "")[:200]}
    for i in mine:
        if i in back or i not in by:
            continue
        s = (status.get(i) or {}).get("s")
        if s in ST:
            by[i]["st"] = ST[s]
    if back:
        save_json(OVERRIDES, ovj, indent=1)
        move_equivs(cat, moves)
        with open(MOVED, "w", encoding="utf-8", newline="\n") as fh:
            fh.write("\n".join(back) + "\n")
    RK.write_shards(cat, entries)
    return back


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", default=os.path.join(REPO, "ui", "public", "catalog"))
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--list", default=None, help="write the decisions (id, mpn, was, kind, why, file) to this JSON file")
    ap.add_argument("--settle", action="store_true", help="after validate: send back the moves the new kind's bench calls broken")
    ap.add_argument("--before", default=None, help="with --settle: a model-status folder from before the move (old verdicts)")
    a = ap.parse_args()
    cat = os.path.normpath(a.catalog)
    if a.settle:
        before = None
        if a.before:
            before = {}
            for fn in glob.glob(os.path.join(a.before, "*.json")):
                if os.path.basename(fn) != "index.json":
                    before.update(load_json(fn, {}).get("models", {}))
        settle(cat, before, a.dry_run)
    else:
        run(cat, a.dry_run, a.list)


if __name__ == "__main__":
    main()
