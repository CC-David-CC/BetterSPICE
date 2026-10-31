#!/usr/bin/env python3
"""Small ngspice benches for the agent-D model audit (tools/model-index/audit_ics.py), run headless through
`bspice ngspice` (BSPICE_PORT=1). Results go to tools/model-index/audit_ics_bench.json, which audit_ics.py reads.

  comparator output stage: V+ 5 V, V- 0 V, IN+ 3 V / IN- 2 V (output high) and the reverse (output low), output
      loaded by 100 kOhm to ground only, then by 10 kOhm to V+. Push-pull: high without the pull-up. Open
      collector / open drain: about 0 V without the pull-up, high with it.
  timer astable: the 555 astable of the validation bench (RA 1 k, RB 10 k, 10 nF, CV 10 nF, 5 V, OUT 10 k), 3 ms from
      the operating point (no UIC: with UIC a CMOS 555's 3 x 100 kOhm divider charges the CV capacitor for ms);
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


def converted_path(e):
    """`bspice models convert` output (ngspice-native deck of the model and what it calls), cached on D:."""
    d = os.path.join(TEMP, "conv")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, e["id"] + ".lib").replace("\\", "/")
    if not os.path.isfile(p):
        env = dict(os.environ, BSPICE_PORT="1")
        try:
            r = subprocess.run([BSPICE, "models", "convert", path_of(e), e["mpn"]], capture_output=True, text=True,
                               timeout=120, env=env)
        except subprocess.TimeoutExpired:
            return None
        if ".subckt" not in r.stdout.lower():
            return None
        with open(p, "w", encoding="utf-8") as fh:
            fh.write(r.stdout)
    return p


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
    if e["id"] in CMP_ROLES:
        return bench_comparator_roles(e, CMP_ROLES[e["id"]])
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
            if not (res or {}).get("series"):
                cp = converted_path(e)
                if cp:
                    res, err = run(deck.replace(path_of(e), cp), f"cmp_{e['id']}_{case}_{load}_conv")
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
    lines += [f"X1 {' '.join(nodes)} {e['mpn']}", ".tran 0.2u 3m 0 0.2u", ".end", ""]
    res, err = run(chr(10).join(lines), f"tmr_{e['id']}")
    if not (res or {}).get("x"):  # no operating point: start from zero instead (UIC)
        lines = [ln.replace(".tran 0.2u 3m 0 0.2u", ".tran 0.2u 3m 0 0.2u uic") for ln in lines]
        res, err = run(chr(10).join(lines), f"tmr_{e['id']}_uic")
    if not (res or {}).get("x"):  # LTspice / Micro-Cap syntax: the converted model
        cp = converted_path(e)
        if cp:
            lines = [ln.replace(path_of(e), cp) for ln in lines]
            res, err = run(chr(10).join(lines), f"tmr_{e['id']}_conv")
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
            for r, names in (("a", ("a", "anode")), ("k", ("k", "cathode", "c")), ("r", ("r", "ref", "reference", "fb"))):
                if p in names and r not in role:
                    role[r] = i
        if not ({"a", "k"} <= set(role)) or len(role) != len(pins):
            return {"result": None, "why": "pin roles unknown"}
        lines += [f"RA {nodes[role['a']]} 0 1m", "VS vs 0 5", f"RS vs {nodes[role['k']]} 2.5k"]
        if "r" in role:  # adjustable shunt: ref / FB tied to the cathode (TL431 2.495 V, LM385 1.24 V)
            lines.append(f"RK {nodes[role['k']]} {nodes[role['r']]} 1m")
        outn = nodes[role["k"]]
    lines += [f"X1 {' '.join(nodes)} {e['mpn']}", ".op", ".end", ""]
    res, err = run(chr(10).join(lines), f"ref_{e['id']}")
    v = val(res, outn)
    if v is None:
        return {"result": None, "why": f"ngspice: {err or 'no output'}"[:300]}
    return {"result": "v", "vref": round(v[0], 4)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["comparator", "timer", "reference", "regulator"])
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
        todo = [e for e in ents if norm(e["mpn"]) in S.CMP_DS and e["kind"] in ("comparator", "opamp", "regulator")]
    elif a.what == "timer":
        todo = [e for e in ents if e["kind"] == "timer" and S.TIMER_RE.search(norm(e["mpn"]))]
    else:
        todo = [e for e in ents if e["kind"] == "reference" and re.match(r"^(REF0|REF10|AD58|TL431|TLV431|ATL431)", norm(e["mpn"]))]
    fn = {"comparator": bench_comparator, "timer": bench_timer, "reference": bench_reference,
          "regulator": bench_reg_entry}[a.what]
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



def bench_opamp_file(path, name, order, vs=2.5, step=1.0, gain=10.0, tag="op"):
    """GBW and slew of an op-amp subcircuit: non-inverting gain `gain` AC sweep (-3 dB bandwidth x gain), and a
    unity-gain buffer step of +-step V (max dV/dt between 20 % and 80 %). `order`: node names of the subcircuit's
    pins in terms of inp, inn, vp, vn, out."""
    con = " ".join(order)
    # open loop with a DC servo: 1 GH from OUT to IN- (unity follower at DC, offset removed), the AC drive through
    # 1 GF into IN-, IN+ grounded through 1 ohm: |V(out)| = Aol, GBW = its unity crossing
    ac = (f"* {name} gbw\n.include \"{path}\"\nVP vp 0 {vs}\nVN vn 0 {-vs}\nVI src 0 dc 0 ac 1\n"
          f"CS src inn 1G\nLF out inn 1G\nRI inp 0 1\nRL out 0 10k\nX1 {con} {name}\n.ac dec 40 1 1g\n.end\n")
    res, err = run(ac, f"{tag}_ac")
    out = {}
    if res and res.get("x"):
        f = res["x"]
        v = im = None
        for s in res["series"]:
            if s.get("raw", "").lower() in ("out", "v(out)"):
                v, im = s.get("values"), s.get("imag") or [0.0] * len(s.get("values"))
        if v:
            mag = [abs(complex(a, b)) for a, b in zip(v, im)]
            import math
            out["aol_db"] = round(20 * math.log10(max(mag[1], 1e-12)), 1)  # at 1.2 Hz
            ux = next((i for i in range(2, len(mag)) if mag[i - 1] >= 1 > mag[i]), None)
            if ux:  # log interpolation of the unity crossing
                a, b = math.log10(mag[ux - 1]), math.log10(mag[ux])
                fr = a / (a - b) if a != b else 0
                out["gbw"] = round(10 ** (math.log10(f[ux - 1]) + fr * (math.log10(f[ux]) - math.log10(f[ux - 1]))))
                # inverting drive: V(out) = -Aol, so the phase of V(out) at unity is the phase margin
                out["pm"] = round(math.degrees(math.atan2(im[ux], v[ux])), 1)
    else:
        out["ac_err"] = (err or "")[-200:]
    tr = (f"* {name} slew\n.include \"{path}\"\nVP vp 0 {vs}\nVN vn 0 {-vs}\n"
          f"VI inp 0 pulse({-step} {step} 1u 1n 1n 20u 40u)\nRL out 0 10k\nX1 {' '.join(o if o != 'inn' else 'out' for o in order)} {name}\n"
          f".tran 1n 30u 0 1n\n.end\n")
    res, err = run(tr, f"{tag}_tr")
    if res and res.get("x"):
        t = res["x"]
        v = val(res, "out")
        if v:
            lo, hi = -step + 0.2 * 2 * step, -step + 0.8 * 2 * step
            sr = 0
            for i in range(1, len(v)):
                if lo <= v[i] <= hi and t[i] < 21e-6 and t[i] > t[i - 1]:
                    sr = max(sr, (v[i] - v[i - 1]) / (t[i] - t[i - 1]))
            out["slew"] = round(sr)
            out["vout_hi"] = round(max(v), 3)
    else:
        out["tr_err"] = (err or "")[-200:]
    return out


GATE_FN = {"INV": lambda b: not b[0], "NAND": lambda b: not all(b), "OR": lambda b: any(b), "AND": lambda b: all(b),
           "NOR": lambda b: not any(b), "BUF": lambda b: b[0]}


def logic_roles(path, name, pins):
    """Supplies by name (the TTL eSim netlists feed VCC through `net-_r1-pad1_`), inputs = ports clamped by a diode
    to ground or driving a MOSFET gate, outputs = the other ports."""
    txt = open(path, encoding="latin-1").read().lower()
    m = re.search(r"^\s*\.subckt\s+" + re.escape(name.lower()) + r"\b.*?^\s*\.ends", txt, re.S | re.M)
    body = m.group(0) if m else txt
    low = [p.lower() for p in pins]
    gnd = {i for i, p in enumerate(low) if p in ("gnd", "gndpwr", "vss", "vgnd", "dgnd", "0")}
    vcc = {i for i, p in enumerate(low) if p in ("vcc", "vdd", "vpwr") or p == "net-_r1-pad1_"}
    ins = set()
    for ln in body.splitlines():
        t = ln.split()
        if not t:
            continue
        if t[0].startswith("d") and len(t) >= 3 and t[1] in [low[i] for i in gnd]:
            ins |= {i for i, p in enumerate(low) if p == t[2]}
        if t[0].startswith("m") and len(t) >= 4:
            ins |= {i for i, p in enumerate(low) if p == t[2]}
    ins -= gnd | vcc
    outs = {i for i, p in enumerate(low) if p != "?" and i not in gnd | vcc | ins}
    return sorted(vcc), sorted(gnd), sorted(ins), sorted(outs)


def logic_op(path, name, pins, vcc, gnd, levels, outs, tag, pullup=2e3):
    nodes = ["n%d" % i for i in range(len(pins))]
    lines = [f"* {name} op", f".include \"{path}\"", "VCC vcc 0 5"]
    lines += [f"RV{i} {nodes[i]} vcc 1m" for i in vcc] + [f"RG{i} {nodes[i]} 0 1m" for i in gnd]
    for i, b in levels.items():
        lines.append(f"VI{i} {nodes[i]} 0 {5 if b else 0}")
    lines += [f"RO{i} {nodes[i]} vcc {pullup}" for i in outs]
    used = set(vcc) | set(gnd) | set(levels) | set(outs)
    lines += [f"RX{i} {nodes[i]} 0 1meg" for i in range(len(pins)) if i not in used and pins[i] != "?"]
    lines += [f"X1 {' '.join(nodes)} {name}", ".op", ".end", ""]
    res, err = run(chr(10).join(lines), tag)
    if not res:
        return None, err
    return {i: (val(res, nodes[i]) or [None])[0] for i in outs}, None


def bench_logic_file(path, name, pins, fn, tag, pullup=2e3, vcc_pin=None, roles=None):
    vcc, gnd, ins, outs = roles or logic_roles(path, name, pins)
    if vcc_pin is not None:
        vcc, outs = [vcc_pin], [o for o in outs if o != vcc_pin]
    if not vcc or not gnd or not ins or not outs:
        return {"result": None, "why": f"roles vcc {vcc} gnd {gnd} in {ins} out {outs}"}
    base0, err = logic_op(path, name, pins, vcc, gnd, {i: 0 for i in ins}, outs, f"{tag}_b0", pullup)
    base1, _ = logic_op(path, name, pins, vcc, gnd, {i: 1 for i in ins}, outs, f"{tag}_b1", pullup)
    if base0 is None or base1 is None:
        return {"result": None, "why": f"ngspice: {err}"[:300]}
    dep = {o: set() for o in outs}
    for i in ins:
        for base, b in ((base0, 0), (base1, 1)):
            lv = {j: b for j in ins}
            lv[i] = 1 - b
            r, _ = logic_op(path, name, pins, vcc, gnd, lv, outs, f"{tag}_p{i}{b}", pullup)
            for o in outs:
                if r and r[o] is not None and base[o] is not None and (r[o] > 2.5) != (base[o] > 2.5):
                    dep[o].add(i)
    gates = {o: sorted(d) for o, d in dep.items() if d}
    if not gates:
        return {"result": "fail", "why": "no output responds to any input", "roles": [vcc, gnd, ins, outs]}
    k = max(len(d) for d in gates.values())
    bad = []
    for j in range(2 ** k):
        lv = {i: 0 for i in ins}
        for o, d in gates.items():
            for m, i in enumerate(d):
                lv[i] = (j >> m) & 1
        r, _ = logic_op(path, name, pins, vcc, gnd, lv, outs, f"{tag}_t{j}", pullup)
        for o, d in gates.items():
            want = GATE_FN[fn]([lv[i] for i in d])
            got = r and r[o] is not None and r[o] > 2.5
            if bool(got) != bool(want):
                bad.append((o, j))
    return {"result": "ok" if not bad else "fail", "gates": {str(o): d for o, d in gates.items()},
            "n_gates": len(gates), "fails": bad[:6], "roles": [vcc, gnd, ins, outs]}


REG_NAME_ROLE = {"in": "in", "input": "in", "vin": "in", "out": "out", "output": "out", "vout": "out",
                 "gnd": "gnd", "vgnd": "gnd", "ground": "gnd", "gnd_0": "gnd", "gnd_1": "gnd", "aj": "gnd",
                 "adj": "gnd", "sense": "out", "shdn": "en_hi", "shutdown": "en_lo", "fb": "tap", "vtap": "tap",
                 "error_bar": "pull", "byp": "open", "bypass": "open"}


def reg_op(e, roles, vin, rload, tag):
    nodes = ["n%d" % i for i in range(len(e["pins"]))]
    lines = [f"* {e['mpn']} regulator", f".include \"{path_of(e)}\"", f"VIN vin 0 {vin}"]
    outn = None
    for i, r in roles.items():
        n = nodes[i]
        if r == "in":
            lines.append(f"RIN{i} {n} vin 1m")
        elif r == "gnd":
            lines.append(f"RG{i} {n} 0 1m")
        elif r == "out":
            if outn is None:
                outn = n
                lines.append(f"RL {n} 0 {rload}")
            else:
                lines.append(f"RS{i} {n} {outn} 1m")
        elif r == "en_hi":
            lines.append(f"RE{i} {n} vin 1k")
        elif r == "en_lo":
            lines.append(f"RE{i} {n} 0 1k")
        elif r == "tap":
            lines.append(f"RT{i} {n} tapnet 1m")
        elif r == "pull":
            lines.append(f"RP{i} {n} vin 100k")
        else:
            lines.append(f"RX{i} {n} 0 1G")
    lines += [f"RX{i} {nodes[i]} 0 1G" for i in range(len(nodes)) if i not in roles]
    lines += [f"X1 {' '.join(nodes)} {e['mpn']}", ".op", ".end", ""]
    res, err = run(chr(10).join(lines), tag)
    if not (res or {}).get("series"):
        cp = converted_path(e)
        if cp:
            lines[1] = f".include \"{cp}\""
            res, err = run(chr(10).join(lines), tag + "_conv")
    v = val(res, outn) if outn else None
    return (v[0] if v else None), err


def bench_regulator(e, roles, vin, rload, expected):
    """Vout at vin and vin + 2 V (line regulation) with the given pin roles; for 3 numeric pins with no match,
    every pin order is tried and the one that regulates at the name's voltage is reported."""
    out = {}
    v1, err = reg_op(e, roles, vin, rload, f"reg_{e['id']}_a")
    v2, _ = reg_op(e, roles, vin + (2 if vin > 0 else -2), rload, f"reg_{e['id']}_b")
    out.update({"vout": None if v1 is None else round(v1, 4), "vout_hi_in": None if v2 is None else round(v2, 4),
                "roles": {e["pins"][i]: r for i, r in roles.items()}, "vin": vin, "rload": rload})
    if v1 is None:
        out["why"] = f"ngspice: {err}"[:300]
    ok = v1 is not None and v2 is not None and abs(v1 - expected) <= 0.05 * abs(expected) + 0.02 and abs(v2 - v1) < 0.05 * abs(expected)
    if not ok and len(e["pins"]) == 3:
        import itertools
        for perm in itertools.permutations(range(3)):
            r = {perm[0]: "in", perm[1]: "gnd", perm[2]: "out"}
            if r == roles:
                continue
            a, _ = reg_op(e, r, vin, rload, f"reg_{e['id']}_p{''.join(map(str, perm))}a")
            b, _ = reg_op(e, r, vin + (2 if vin > 0 else -2), rload, f"reg_{e['id']}_p{''.join(map(str, perm))}b")
            if a is not None and b is not None and abs(a - expected) <= 0.05 * abs(expected) + 0.02 and abs(b - a) < 0.05 * abs(expected):
                out.update({"vout": round(a, 4), "vout_hi_in": round(b, 4), "roles": {e["pins"][i]: x for i, x in r.items()},
                            "note": "pin order found by trying every order"})
                ok = True
                break
    out["result"] = "ok" if ok else ("fail" if v1 is not None else None)
    return out


# pin roles by node number, from each model's own terminal comment block (Micro-Cap linear.lib *& lines) or the
# package pin-out of the datasheet (78L TO-92: 1 OUT 2 GND 3 IN; NCP1117 SOT-223
# nodes 3 IN 1 GND/ADJ 2 OUT)
REG_NODE_ROLES = [
    (r"^LT1761", {"5": "out", "4": "open", "2": "gnd", "3": "en_hi", "1": "in"}),
    (r"^LT1762", {"8": "in", "1": "out", "2": "out", "3": "open", "4": "gnd", "5": "en_hi"}),
    (r"^LT1763", {"8": "in", "1": "out", "2": "out", "3": "gnd", "4": "open", "5": "en_hi"}),
    (r"^LT1764", {"2": "in", "4": "out", "5": "out", "3": "gnd", "1": "en_hi"}),
    (r"^78L\d", {"1": "out", "2": "gnd", "3": "in"}),
    (r"^UA78M", {"1": "in", "2": "out", "3": "gnd", "99": "gnd"}),  # header: 1 IN, 2 OUT, 3 GND, 99 zero reference
    (r"^NCP1117", {"3": "in", "1": "gnd", "2": "out"}),
]


def reg_roles(e):
    n = norm(e["mpn"])
    for rx, m in REG_NODE_ROLES:
        if re.match(rx, n):
            return {i: m[p] for i, p in enumerate(e["pins"]) if p in m}
    roles = {i: REG_NAME_ROLE[p.lower()] for i, p in enumerate(e["pins"]) if p.lower() in REG_NAME_ROLE}
    if not roles and len(e["pins"]) == 3:
        roles = {0: "in", 1: "gnd", 2: "out"}
    return roles


def bench_reg_entry(e, prm):
    exp, _ = S.expected_vout(e["mpn"])
    if exp is None:
        return {"result": None, "why": "no voltage in the name"}
    vin = (abs(exp) + 3 if abs(exp) > 2 else 5.0) * (1 if exp > 0 else -1)
    if abs(exp) < 2:
        vin = 5.0 if exp > 0 else -5.0
    rload = max(abs(exp) / 0.02, 10)
    r = bench_regulator(e, reg_roles(e), vin, rload, exp)
    r["expected"] = exp
    return r



# positional pin roles for comparators whose pins the generic matcher cannot name: from each model's own node
# comment (ADCMP601, AD8561, TLV3501 node = package pin) or the datasheet pin-out (DIP-8 LT1011: 1 GND 2 IN+ 3 IN-
# 4 V- 5 BAL 6 BAL/STB 7 OUT 8 V+; LT1016 / LT1394 / LT1671: 1 V+ 2 +IN 3 -IN 4 V- 5 LATCH 6 GND 7 Q 8 Q-bar)
CMP_ROLES = {
    "601368bebff20b7d": ["inp", "inn", "vp", "vn", "open", "out", "vn"],          # TI LM311: IN+ IN- VCC+ VCC- STROB COL_OUT EMIT_OUT
    "98027c29a4c71de5": ["inp", "inn", "vn", "vp", "vn", "out"],                  # TI TLV1805: IN+ IN- SHDN V+ V- OUT (SHDN low = on)
    "6ff5c3fd285a53f8": ["inp", "inn", "out", "vp", "vn"],                        # TI tlv9022 channel: IN1+ IN1- OUT1 V+ V-
    "b61b8ab4a2c128e0": ["vn", "inp", "inn", "vn", "open", "open", "out", "vp"],  # LT1011 DIP-8 (GND pin to V-)
    "6a260d8c78ccabfd": ["vp", "inp", "inn", "vn", "vn", "vn", "out", "open"],    # LT1016 (LATCH low = transparent)
    "92ed1f8f77f08f45": ["vp", "inp", "inn", "vn", "vn", "vn", "out", "open"],    # LT1394
    "ab523a5ce14356bf": ["vp", "inp", "inn", "vn", "vn", "vn", "out", "open"],    # LT1671
    "6c0ec8b729777e01": ["inp", "inn", "vp", "vp", "vn", "out"],                  # ADCMP601: 3 IN+ 4 IN- 5 LE/HYS 6 V+ 2 V- 1 OUT
    "9dac258248b1b28d": ["inp", "inn", "vp", "vn", "vn", "vn", "out", "open"],    # AD8561: IN+ IN- V+ V- LATCH DGND Q QNOT
    "88d45435ad2b10f1": ["inp", "out", "inn", "vn", "vp", "vp"],                  # TLV3501 nodes 3 1 4 2 5 6 = IN+ OUT IN- V- SHDN V+ (SHDN active low)
}


def bench_comparator_roles(e, roles):
    nodes = ["n%d" % i for i in range(len(e["pins"]))]
    out = {}
    for case, (vp, vn) in (("high", (3, 2)), ("low", (2, 3))):
        for load in ("nopu", "pu"):
            lines = [f"* {e['mpn']} output stage {case} {load}", f".include \"{path_of(e)}\"", "VCC vp 0 5"]
            outn = None
            for i, r in enumerate(roles):
                n = nodes[i]
                if r == "inp":
                    lines.append(f"VP{i} {n} 0 {vp}")
                elif r == "inn":
                    lines.append(f"VN{i} {n} 0 {vn}")
                elif r == "vp":
                    lines.append(f"RV{i} {n} vp 1m")
                elif r == "vn":
                    lines.append(f"RG{i} {n} 0 1m")
                elif r == "out":
                    outn = n
                    lines.append(f"RL {n} 0 100k" if load == "nopu" else f"RL {n} vp 10k")
                else:
                    lines.append(f"RX{i} {n} 0 1meg")
            lines += [f"X1 {' '.join(nodes)} {e['mpn']}", ".op", ".end", ""]
            res, err = run(chr(10).join(lines), f"cmpr_{e['id']}_{case}_{load}")
            if not (res or {}).get("series"):
                cp = converted_path(e)
                if cp:
                    lines[1] = f".include \"{cp}\""
                    res, err = run(chr(10).join(lines), f"cmpr_{e['id']}_{case}_{load}_conv")
            v = val(res, outn)
            if v is None:
                return {"result": None, "why": f"ngspice: {err or 'no output'}"[:300]}
            out[f"{case}_{load}"] = round(v[0], 3)
    hi_n, hi_p, lo_p = out["high_nopu"], out["high_pu"], out["low_pu"]
    if lo_p > 1.0 or hi_p < 3.5:
        return {"result": None, "why": "does not switch with the pull-up", "v": out, "roles": roles}
    if hi_n > 3.5:
        return {"result": "pp", "v": out, "roles": roles}
    if hi_n < 1.0:
        return {"result": "oc", "v": out, "roles": roles}
    return {"result": None, "why": "ambiguous output level", "v": out, "roles": roles}


if __name__ == "__main__":
    main()
