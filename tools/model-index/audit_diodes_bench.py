#!/usr/bin/env python3
"""Zener voltage at the datasheet test current IZT, for the agent-A audit (2026-10-31).

The catalog bench measures V at 1 mA, but zener voltages are specified at IZT (1N4733A: 49 mA, BZX84C5V1: 5 mA,
MMSZ4689: 50 uA), and low-voltage zeners are soft below IZT. This runs each named zener (2-pin, name with a Vz) in
`bspice ngspice` (read-only use of the installed CLI, BSPICE_PORT=1) with IZT forced into the cathode, both pin
orders for 2-pin subcircuits, and writes tools/model-index/audit_diodes_bench.json {id: {izt, vz, vf}}.

    python tools/model-index/audit_diodes_bench.py [zener diode ...] [--jobs 6] [--ids id,id,...]
"""
import json
import os
import re
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import audit_diodes as ad  # noqa: E402
import audit_diodes_specs as specs  # noqa: E402

REPO = ad.REPO
BSPICE = os.path.join(REPO, "target", "release", "bspice.exe")
WORK = os.environ.get("AUDIT_A_BENCH", "D:/BetterSPICE-temp/agents/A/bench")
OUT = os.path.join(HERE, "audit_diodes_bench.json")


def subckt_text(lines, name):
    """Logical lines of `.subckt name ... .ends` in a file, or []."""
    for i, s in enumerate(lines):
        t = s.lstrip()
        if t[:7].lower() == ".subckt" and len(t.split()) > 1 and t.split()[1].lower() == name.lower():
            out = []
            for ll in ad.logical(lines, i):
                out.append(ll)
                if re.match(r"\.ends\b", ll, re.I):
                    break
            return out
    return []


def model_card(lines, name):
    for i, s in enumerate(lines):
        t = s.lstrip()
        if t[:6].lower() == ".model" and len(t.split()) > 1 and t.split()[1].lower() == name.lower():
            return next(ad.logical(lines, i), "")
    return ""


def deck_body(e, txt=None, lines=None):
    """The definition plus the models / subcircuits it references from its own file."""
    txt = txt if txt is not None else ad.model_text(e)
    if not txt:
        return None
    if e is not None and e["type"].startswith("model"):
        return [ad.strip_comment(txt[0])]
    lines = lines if lines is not None else (ad.file_lines(ad.path_of(e)) or [])
    body = list(txt)
    have_m = {ll.split()[1].lower() for ll in body if ll.lower().startswith(".model") and len(ll.split()) > 1}
    have_s = {txt[0].split()[1].lower()}
    for _ in range(3):
        extra = []
        for ll in body:
            low = ll.lower()
            tok = ll.split()
            if low[:1] == "d" and len(tok) >= 4 and tok[3].lower() not in have_m:
                c = model_card(lines, tok[3])
                if c:
                    extra.append(c)
                    have_m.add(tok[3].lower())
            if low[:1] == "x" and len(tok) >= 3:
                cand = [t for t in tok[1:] if "=" not in t and not t.lower().startswith("params:")]
                if cand:
                    sub = cand[-1].lower()
                    if sub not in have_s:
                        st = subckt_text(lines, sub)
                        if st:
                            extra.extend(st)
                            have_s.add(sub)
        if not extra:
            break
        body.extend(extra)
    return [ad.strip_comment(x) if not x.lower().startswith(".subckt") else x for x in body]


def run_deck(deck, timeout=40):
    fd, p = tempfile.mkstemp(suffix=".cir", dir=WORK)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(deck)
    env = dict(os.environ, BSPICE_PORT="1", BSPICE_THREADS="1")
    try:
        r = subprocess.run([BSPICE, "ngspice", p, "--analysis", ".op", "--out", "json", "--threads", "1"], cwd=WORK,
                           capture_output=True, text=True, timeout=timeout, env=env)
        try:
            j = json.loads(r.stdout)
        except ValueError:
            return None, (r.stdout + r.stderr)[-300:]
        return {s["name"].upper(): s["values"][0] for s in j.get("series", []) if s.get("values")}, None
    except subprocess.TimeoutExpired:
        return None, "timeout"
    finally:
        try:
            os.remove(p)
        except OSError:
            pass


def run(e, i_test, body=None, model=None):
    """V at i_test reverse (and the forward drop) of entry e, or of a deck body with type `model` (True/False)."""
    body = body or deck_body(e)
    if not body:
        return {"err": "no text"}
    is_model = model if model is not None else e["type"].startswith("model")
    name = body[0].split()[1]
    if name[:1].isdigit() or "." in name:
        # ngspice reads `X1 a b 1.5KE350A` as a number: bench under a safe name (the model text is unchanged)
        safe = "N_" + re.sub(r"[^A-Za-z0-9_]", "_", name)
        tok = body[0].split()
        tok[1] = safe
        body = [" ".join(tok)] + list(body[1:])
        name = safe
    if is_model:
        dut = [f"Ia 0 ka DC {i_test:.6g}", f"Da 0 ka {name}", "If 0 f DC 10m", f"Df f 0 {name}"]
    else:
        dut = [f"Ia 0 ka DC {i_test:.6g}", f"Xa 0 ka {name}", f"Ib 0 kb DC {i_test:.6g}", f"Xb kb 0 {name}"]
    deck = "* audit-A zener bench\n" + "\n".join(body) + "\n" + "\n".join(dut) + "\n.end\n"
    v, err = run_deck(deck)
    if v is None:
        return {"err": err}
    if is_model:
        a, f_ = v.get("V(KA)"), v.get("V(F)")
        if a is None:
            return {"err": "no V(ka)"}
        return {"vz": round(a, 4), "vf": round(f_, 4) if f_ is not None else None}
    a, b = v.get("V(KA)"), v.get("V(KB)")
    if a is None or b is None:
        return {"err": "no V(ka)/V(kb)"}
    return {"vz": round(max(a, b), 4), "vf": round(min(a, b), 4), "swapped": b > a}


def main():
    kinds = [a for a in sys.argv[1:] if a in ad.KINDS] or ["zener", "diode"]
    jobs = int(sys.argv[sys.argv.index("--jobs") + 1]) if "--jobs" in sys.argv else 6
    os.makedirs(WORK, exist_ok=True)
    with open(os.path.join(WORK, ".spiceinit"), "w") as f:
        f.write("set ngbehavior=ltpsa\n")
    res = {}
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as f:
            res = json.load(f)
    todo = []
    for k in kinds:
        S = json.load(open(os.path.join(ad.CAT, "model-status", f"{k}.json"), encoding="utf-8"))["models"]
        for e in json.load(open(os.path.join(ad.CAT, f"models-{k}.json"), encoding="utf-8")):
            if e["id"] in res or len(e.get("pins") or []) > 2:
                continue
            if S.get(e["id"], {}).get("s") not in ("works",):
                continue
            t = specs.tvs(e["mpn"])
            if t:  # TVS: VBR at IT = 1 mA (the catalog bench stops at -100 V without a BV card)
                todo.append((e, specs.tvs_it(t[0], t[1]), (t[0], "TVS-" + t[1])))
                continue
            z = specs.zener_vz(e["mpn"])
            if not z:
                continue
            todo.append((e, specs.izt(e["mpn"], z[0], z[1]), z))
    todo.sort(key=lambda t: (t[0]["source"], t[0]["file"], t[0]["line"]))
    print(len(todo), "to bench", flush=True)

    def one(t):
        e, i_test, z = t
        r = run(e, i_test)
        r.update({"izt": round(i_test, 6), "vnom": z[0], "fam": z[1], "mpn": e["mpn"]})
        return e["id"], r

    n = 0
    with ThreadPoolExecutor(jobs) as ex:
        for i, r in ex.map(one, todo):
            res[i] = r
            n += 1
            if n % 500 == 0:
                print(n, flush=True)
                with open(OUT, "w", encoding="utf-8") as f:
                    json.dump(res, f, indent=0, sort_keys=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(res, f, indent=0, sort_keys=True)
    errs = sum(1 for r in res.values() if "err" in r)
    print("done", len(res), "errors", errs)


if __name__ == "__main__":
    main()


def safe_name(body):
    """Body with a top-level name ngspice can read in an X line (`1.5KE350A`, `P4SMAJ5.0CA`)."""
    name = body[0].split()[1]
    if not (name[:1].isdigit() or "." in name):
        return body, name
    safe = "N_" + re.sub(r"[^A-Za-z0-9_]", "_", name)
    tok = body[0].split()
    tok[1] = safe
    return [" ".join(tok)] + list(body[1:]), safe
