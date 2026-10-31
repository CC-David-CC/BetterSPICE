"""Overnight model audit, agent B: own ngspice pin-order bench for BJT subcircuits the catalog bench could not drive.

The catalog validation (model-status) drives a 3-pin subcircuit as C B E in its declared node order; 1,083 npn / pnp
keepers "do not conduct like a npn / pnp" that way. This bench tries all six node orders in one ngspice run per part
(VCE 5 V, IB 100 uA, polarity from the kind) and reports which order conducts with gain:

    python -I tools/model-index/audit_bjt_pins.py --kind npn [--limit N] [--jobs 4]

Writes <scratch>/<kind>-pins.json: {id: {"order": "BCE" | None, "gain": {...}, "err": ...}}. Read-only: it never
touches the catalog; audit_bjt_jfet.py decide reads the result (meta pins / rekind).
"""
import argparse
import itertools
import json
import os
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import audit_bjt_jfet as A  # noqa: E402
import index as IX  # noqa: E402

EXE = os.path.join(A.REPO, "target", "release", "bspice.exe")
CARD = re.compile(r"^\s*\.(model|subckt)\s+(\S+)", re.I)


def defs_of(text):
    """name(lower) -> list of logical lines of each top-level .subckt / .model in the file."""
    lines = [s for _, s in IX.logical_lines(text)]
    out = {}
    i = 0
    while i < len(lines):
        m = CARD.match(lines[i])
        if not m:
            i += 1
            continue
        name = m.group(2).lower()
        if m.group(1).lower() == "model":
            out.setdefault(name, [lines[i]])
            i += 1
            continue
        body, depth = [], 0
        while i < len(lines):
            s = lines[i]
            low = s.strip().lower()
            body.append(s)
            if low.startswith(".subckt"):
                depth += 1
            elif low.startswith(".ends"):
                depth -= 1
                if depth <= 0:
                    i += 1
                    break
            i += 1
        out.setdefault(name, body)
    return out


def closure(name, defs):
    """The subckt plus every .model / .subckt of the file it references (by token), recursively."""
    need, seen, out = [name.lower()], set(), []
    while need:
        n = need.pop()
        if n in seen or n not in defs:
            continue
        seen.add(n)
        out.extend(defs[n])
        for s in defs[n][1:]:
            if s.strip().startswith(("*", ".")):
                continue
            for tok in IX.strip_inline_comment(s).split()[1:]:
                t = tok.lower()
                if t in defs and t not in seen:
                    need.append(t)
    return out


def bench(e, kind, defs):
    pins = e["pins"]
    if len(pins) < 3:
        return {"err": "fewer than 3 pins"}
    body = closure(e["mpn"], defs)
    if not body:
        return {"err": "definition not found"}
    s = -1 if kind == "pnp" else 1
    extra = len(pins) - 3
    lines = ["* pin-order bench"] + body
    orders = list(itertools.permutations("CBE"))
    for k, o in enumerate(orders):
        nodes = {"C": f"c{k}", "B": f"b{k}", "E": "0"}
        # pins beyond the first three (substrate, thermal, case) go to their own node through 1 G
        rest = [f"x{k}_{j}" for j in range(extra)]
        lines.append(f"VC{k} c{k} 0 {5 * s}")
        lines.append(f"IB{k} 0 b{k} {100e-6 * s}")
        lines.append(f"XQ{k} {' '.join(nodes[c] for c in o)} {' '.join(rest)} {e['mpn']}")
        for r in rest:
            lines.append(f"R{r} {r} 0 1G")
    lines.append(".end")
    with tempfile.NamedTemporaryFile("w", suffix=".cir", delete=False, dir=os.path.join(A.SCRATCH, "pins"),
                                     encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
        path = fh.name
    try:
        r = subprocess.run([EXE, "ngspice", path, "--analysis", ".op", "--out", "json"], capture_output=True, text=True,
                           timeout=60, env=dict(os.environ, BSPICE_PORT="1"))
    except subprocess.TimeoutExpired:
        return {"err": "timeout"}
    finally:
        try:
            os.remove(path)
        except OSError:
            pass
    out = r.stdout[r.stdout.find("{"):] if "{" in r.stdout else ""
    try:
        ser = {x["name"].upper(): x["values"][0] for x in json.loads(out)["series"]}
    except (ValueError, KeyError, IndexError):
        return {"err": "ngspice: " + (r.stdout + r.stderr).strip().splitlines()[-1][:160] if (r.stdout + r.stderr).strip() else "no output"}
    gain, vb = {}, {}
    for k, o in enumerate(orders):
        ic = ser.get(f"I(VC{k})")
        v = ser.get(f"V(B{k})")
        if ic is None or v is None:
            continue
        gain["".join(o)] = round(-ic * s / 100e-6, 2)  # current into the collector over IB
        vb["".join(o)] = round(v * s, 3)
    # a real C-B-E order: the base sits one or two junction drops above the emitter (0.3-12 V: up to 3 V for a
    # Darlington, more behind the input resistor of a pre-biased transistor), the collector current
    # stays below 0.5 A (a wrong order forward-biases a junction straight from the 5 V source), and the gain is >= 5
    ok = {o: g for o, g in gain.items() if 0.3 <= vb[o] <= 12 and 0 < g * 100e-6 < 0.5 and g >= 5}
    best = max(ok, key=ok.get) if ok else None
    return {"order": best, "gain": gain, "vb": vb}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kind", required=True, choices=["npn", "pnp"])
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args()
    os.makedirs(os.path.join(A.SCRATCH, "pins"), exist_ok=True)
    entries, status, _ = A.load_kind(a.kind)
    dec = A.load_json(os.path.join(A.OUT, f"{a.kind}.json"))
    gone = {x["id"] for x in dec["drop"]} | {x["id"] for x in dec["retire"]} | {x["id"] for x in dec["rekind"]}
    todo = [e for e in entries if e["id"] not in gone and e["type"] == "subckt"
            and "does not conduct" in status.get(e["id"], {}).get("reason", "") and not e.get("encrypted")]
    if a.limit:
        todo = todo[: a.limit]
    byfile = {}
    for e in todo:
        byfile.setdefault((e["source"], e["file"]), []).append(e)
    res = {}

    def job(item):
        (src, rel), es = item
        try:
            with open(os.path.join(A.ROOTS[src], rel), "rb") as fh:
                text, _ = IX.decode(fh.read())
            defs = defs_of(text or "")
        except OSError as ex:
            return {e["id"]: {"err": str(ex)} for e in es}
        return {e["id"]: dict(bench(e, a.kind, defs), mpn=e["mpn"], pins=e["pins"]) for e in es}

    with ThreadPoolExecutor(a.jobs) as ex:
        for k, r in enumerate(ex.map(job, byfile.items())):
            res.update(r)
            if k % 50 == 0:
                print(f"  {k}/{len(byfile)} files, {len(res)} parts", flush=True)
    p = os.path.join(A.SCRATCH, f"{a.kind}-pins.json")
    with open(p, "w", encoding="utf-8") as fh:
        json.dump(res, fh, indent=0)
    orders = {}
    for v in res.values():
        key = v.get("order") or ("error" if v.get("err") else "none")
        orders[key] = orders.get(key, 0) + 1
    print(a.kind, len(res), "benched ->", p, orders)


if __name__ == "__main__":
    main()
