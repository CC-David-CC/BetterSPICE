#!/usr/bin/env python3
"""Small ngspice benches for the agent-D model audit (tools/model-index/audit_ics.py), run headless through
`bspice ngspice` (BSPICE_PORT=1). Results go to tools/model-index/audit_ics_bench.json, which audit_ics.py reads.

  comparator output stage: V+ 5 V, V- 0 V, IN+ 3 V / IN- 2 V (output high) and the reverse (output low), output
      loaded by 100 kOhm to ground only, then by 10 kOhm to V+. Push-pull: high without the pull-up. Open
      collector / open drain: about 0 V without the pull-up, high with it.
  timer astable: the 555 astable of the validation bench (RA 1 k, RB 10 k, 10 nF, CV 10 nF, 5 V, OUT 10 k), 3 ms;
      f from the OUT edges, expected 1.44 / ((RA + 2 RB) C) = 6.86 kHz. Pins by name, or the DIP-8 order
      (GND TRIG OUT RESET CV THR DIS VCC) for 8 numeric pins / the first half of a DIP-14 556.

usage: python tools/model-index/audit_ics_bench.py comparator|timer [--ids a,b] [--jobs 4]
"""
import argparse
import concurrent.futures as cf
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
CAT = os.path.join(REPO, "ui", "public", "catalog")
BSPICE = os.path.join(REPO, "target", "release", "bspice.exe")
TEMP = os.environ.get("AUDIT_D_TEMP", "D:/BetterSPICE-temp/agents/D")
OUT = os.path.join(HERE, "audit_ics_bench.json")
sys.path.insert(0, HERE)
import audit_ics_specs as S  # noqa: E402
from audit_ics import ROOTS, norm  # noqa: E402


def run(deck_text, name):
    d = os.path.join(TEMP, "decks")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, re.sub(r"[^A-Za-z0-9_.-]", "_", name) + ".cir")
    with open(p, "w", encoding="utf-8") as fh:
        fh.write(deck_text)
    env = dict(os.environ, BSPICE_PORT="1", TMP=os.path.join(TEMP, "..", "..", "tmp"),
               TEMP=os.path.join(TEMP, "..", "..", "tmp"))
    try:
        r = subprocess.run([BSPICE, "ngspice", p, "--out", "json"], capture_output=True, text=True, timeout=90, env=env)
    except subprocess.TimeoutExpired:
        return None, "timeout"
    try:
        return json.loads(r.stdout), None
    except ValueError:
        return None, (r.stderr or r.stdout)[-300:]


def val(res, node):
    for s in (res or {}).get("series", []):
        if s.get("raw", "").lower() in (node, f"v({node})") or s.get("name", "").lower() == f"v({node})":
            return s["values"]
    return None


def path_of(e):
    return os.path.join(ROOTS[e["source"]], e["file"]).replace("\\", "/")


ROLE_RX = {"in+": 0, "in-": 1, "out": 2, "v+": 3, "v-": 4}


def cmp_pins(e, prm):
    pins = e["pins"]
    pm = (prm or {}).get("pinmap")
    if pm and len(pm) == 5:
        return pm  # bench order in+, in-, out, v+, v-
    if len(pins) == 5:
        roles = []
        for rx in S.IX.OPAMP_PIN_ROLES:
            hit = [i for i, p in enumerate(pins) if re.match(rx, p.strip(), re.I)]
            roles.append(hit[0] if len(hit) == 1 else None)
        if None not in roles and len(set(roles)) == 5:
            return roles
        if all(re.fullmatch(r"\d+", p) for p in pins):
            return [0, 1, 4, 2, 3]  # standard 5-pin op-amp / comparator order: in+ in- v+ v- out
    return None


def bench_comparator(e, prm):
    pm = cmp_pins(e, prm)
    if not pm:
        return {"result": None, "why": "pin roles unknown"}
    nodes = ["n%d" % i for i in range(len(e["pins"]))]
    role_node = {r: nodes[pm[i]] for r, i in ROLE_RX.items()}
    out = {}
    for case, (vp, vn) in (("high", (3, 2)), ("low", (2, 3))):
        for load, rl in (("nopu", f"RL {role_node['out']} 0 100k"), ("pu", f"RL {role_node['out']} {role_node['v+']} 10k")):
            deck = (f"* {e['mpn']} output stage {case} {load}\n.include \"{path_of(e)}\"\n"
                    f"VCC {role_node['v+']} 0 5\nVEE {role_node['v-']} 0 0\nVP {role_node['in+']} 0 {vp}\n"
                    f"VN {role_node['in-']} 0 {vn}\n{rl}\n"
                    + "".join(f"RX{i} {nodes[i]} 0 1meg\n" for i in range(len(nodes)) if i not in pm)
                    + f"X1 {' '.join(nodes)} {e['mpn']}\n.op\n.end\n")
            res, err = run(deck, f"cmp_{e['id']}_{case}_{load}")
            v = val(res, role_node["out"])
            if v is None:
                return {"result": None, "why": f"ngspice: {err or 'no output'}"[:300]}
            out[f"{case}_{load}"] = round(v[0], 3)
    hi_n, hi_p, lo_n, lo_p = out["high_nopu"], out["high_pu"], out["low_nopu"], out["low_pu"]
    if lo_p > 1.0 or hi_p < 3.5:
        return {"result": None, "why": "does not switch with the pull-up", "v": out}
    if hi_n > 3.5:
        return {"result": "pp", "v": out}
    if hi_n < 1.0:
        return {"result": "oc", "v": out}
    return {"result": None, "why": "ambiguous output level", "v": out}


TIMER_DIP8 = ["gnd", "trig", "out", "reset", "cv", "thr", "dis", "vcc"]
TIMER_DIP14 = ["dis", "thr", "cv", "reset", "out", "trig", "gnd", "trig2", "out2", "reset2", "cv2", "thr2", "dis2", "vcc"]
TROLE = {"gnd": ("gnd", "vss", "ground", "vn", "dgnd"), "vcc": ("vcc", "vdd", "v+", "vplus", "vs", "vp"),
         "trig": ("trig", "tr", "trigger", "trg", "trigb", "trign", "triggerbar"),
         "out": ("out", "q", "output", "o"), "reset": ("reset", "res", "rst", "r", "resetb", "rstb", "resetbar", "rs"),
         "cv": ("cont", "cv", "ctrl", "con", "control", "ctl", "vc", "volt", "ct"),
         "thr": ("thres", "thr", "th", "threshold", "thresh", "thre"),
         "dis": ("disch", "dis", "discharge", "dsch", "disc", "d")}


def timer_roles(pins):
    roles = {}
    for i, p in enumerate(pins):
        t = re.sub(r"[^a-z+]", "", p.lower())
        for r, names in TROLE.items():
            if t in names and r not in roles:
                roles[r] = i
    if all(r in roles for r in ("gnd", "vcc", "trig", "out", "thr", "dis")):
        return roles
    if all(re.fullmatch(r"\d+", p) for p in pins):
        if len(pins) == 8:
            return {r: i for i, r in enumerate(TIMER_DIP8)}
        if len(pins) == 14:
            return {r: i for i, r in enumerate(TIMER_DIP14) if not r.endswith("2")}
    return None


def bench_timer(e, prm):
    roles = timer_roles(e["pins"])
    if not roles:
        return {"result": None, "why": "pin roles unknown"}
    nodes = ["n%d" % i for i in range(len(e["pins"]))]
    n = {r: nodes[i] for r, i in roles.items()}
    lines = [f"* {e['mpn']} astable", f".include \"{path_of(e)}\"", "VCC bsvcc 0 5", f"RG {n['gnd']} 0 1m",
             f"RV {n['vcc']} bsvcc 1m", f"RA bsvcc {n['dis']} 1k", f"RB {n['dis']} {n['thr']} 10k",
             f"C1 {n['thr']} 0 10n", f"RO {n['out']} 0 10k"]
    if n["trig"] != n["thr"]:
        lines.append(f"RT {n['trig']} {n['thr']} 1m")
    if "reset" in n:
        lines.append(f"RR {n['reset']} bsvcc 1m")
    if "cv" in n:
        lines.append(f"CCV {n['cv']} 0 10n")
    used = set(roles.values())
    lines += [f"RX{i} {nodes[i]} 0 1meg" for i in range(len(nodes)) if i not in used]
    lines += [f"X1 {' '.join(nodes)} {e['mpn']}", ".tran 1u 3m 0 1u uic", ".end", ""]
    res, err = run("\n".join(lines), f"tmr_{e['id']}")
    v = val(res, n["out"])
    t = (res or {}).get("x")
    if v is None or t is None:
        return {"result": None, "why": f"ngspice: {err or 'no output'}"[:300]}
    rises = [t[i] for i in range(1, len(v)) if v[i - 1] < 2.5 <= v[i] and t[i] > 0.5e-3]
    if len(rises) < 3:
        return {"result": "no", "why": f"OUT does not oscillate ({len(rises)} rising edges after 0.5 ms)",
                "vmax": round(max(v), 3)}
    f = (len(rises) - 1) / (rises[-1] - rises[0])
    ok = 6.86e3 / 2 < f < 6.86e3 * 2
    return {"result": "ok" if ok else "off", "f": round(f, 1), "f_expected": 6857.1}


def bench_reference(e, prm):
    """Series reference with DIP-8 pin numbers (2 VIN, 4 GND, 6 VOUT; ADI REF0x / AD58x macro-models): VIN 15 V,
    10 kOhm load, other pins open (1 GOhm). Shunt reference with named pins (A / K / R or anode / cathode / ref):
    cathode tied to ref, 1 mA from 5 V through 2.5 kOhm."""
    pins = [re.sub(r"[^a-z0-9]", "", p.lower()) for p in e["pins"]]
    nodes = ["n%d" % i for i in range(len(pins))]
    lines = [f"* {e['mpn']} reference", f".include \"{path_of(e)}\""]
    if all(re.fullmatch(r"\d+", p) for p in pins) and {"2", "4", "6"} <= set(pins):
        i2, i4, i6 = pins.index("2"), pins.index("4"), pins.index("6")
        lines += [f"VIN {nodes[i2]} 0 15", f"RG {nodes[i4]} 0 1m", f"RL {nodes[i6]} 0 10k"]
        lines += [f"RX{i} {nodes[i]} 0 1G" for i in range(len(pins)) if i not in (i2, i4, i6)]
        outn = nodes[i6]
    else:
        role = {}
        for i, p in enumerate(pins):
            for r, names in (("a", ("a", "anode")), ("k", ("k", "cathode", "c")), ("r", ("r", "ref", "reference"))):
                if p in names and r not in role:
                    role[r] = i
        if len(role) != 3:
            return {"result": None, "why": "pin roles unknown"}
        lines += [f"RA {nodes[role['a']]} 0 1m", f"RK {nodes[role['k']]} {nodes[role['r']]} 1m",
                  f"VS vs 0 5", f"RS vs {nodes[role['k']]} 2.5k"]
        outn = nodes[role["k"]]
    lines += [f"X1 {' '.join(nodes)} {e['mpn']}", ".op", ".end", ""]
    res, err = run(chr(10).join(lines), f"ref_{e['id']}")
    v = val(res, outn)
    if v is None:
        return {"result": None, "why": f"ngspice: {err or 'no output'}"[:300]}
    return {"result": "v", "vref": round(v[0], 4)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["comparator", "timer", "reference"])
    ap.add_argument("--ids")
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args()
    res = {}
    if os.path.isfile(OUT):
        with open(OUT, encoding="utf-8") as fh:
            res = json.load(fh)
    ents = []
    for k in ("comparator", "opamp", "regulator", "timer", "reference"):
        with open(os.path.join(CAT, f"models-{k}.json"), encoding="utf-8") as fh:
            ents += json.load(fh)
    prm = {}
    for k in ("comparator", "opamp"):
        with open(os.path.join(CAT, "model-params", f"{k}.json"), encoding="utf-8") as fh:
            prm.update(json.load(fh)["models"])
    if a.ids:
        want = set(a.ids.split(","))
        todo = [e for e in ents if e["id"] in want]
    elif a.what == "comparator":
        todo = [e for e in ents if norm(e["mpn"]) in S.CMP_DS]
    elif a.what == "timer":
        todo = [e for e in ents if e["kind"] == "timer" and S.TIMER_RE.search(norm(e["mpn"]))]
    else:
        todo = [e for e in ents if e["kind"] == "reference" and re.match(r"^(REF0|REF10|AD58|TL431|TLV431|ATL431)", norm(e["mpn"]))]
    fn = {"comparator": bench_comparator, "timer": bench_timer, "reference": bench_reference}[a.what]
    sec = res.setdefault(a.what, {})
    with cf.ThreadPoolExecutor(a.jobs) as ex:
        futs = {ex.submit(fn, e, prm.get(e["id"])): e for e in todo}
        for fu in cf.as_completed(futs):
            e = futs[fu]
            try:
                r = fu.result()
            except Exception as x:  # keep going
                r = {"result": None, "why": f"error: {x}"}
            r["mpn"] = e["mpn"]
            sec[e["id"]] = r
            print(e["id"], e["mpn"], json.dumps(r)[:160], flush=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(res, fh, indent=1, sort_keys=True)
        fh.write("\n")


if __name__ == "__main__":
    main()
