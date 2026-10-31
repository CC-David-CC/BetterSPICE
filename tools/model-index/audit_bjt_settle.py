"""Overnight model audit, agent B: settle the pin order of BJT subcircuits the catalog bench could not drive.

Input: <scratch>/<kind>-pins.json from audit_bjt_pins.py (six node orders benched at VCE 2 / 5 / 10 V, IB 100 uA, plus
the comment lines around each .subckt header). Evidence, strongest first:
  1. names   the subcircuit's own node names (c/col/collector, b/base/in, e/emit/emtr/gnd, out = collector of a
             pre-biased transistor);
  2. header  a comment line that lists the pins (`* C B E`, `* collector base emitter`, `* 1=B 2=E 3=C`);
  3. bench   one order conducts like a transistor: base 0.3-3 V above the emitter (12 V behind the input resistor of a
             pre-biased part), collector current < 0.5 A, gain >= 5, Early ratio Ic(10 V) / Ic(2 V) <= 1.6 (an inverted
             C/E has VAR of a few volts), and the next valid order has at most half its gain.
Names / header must agree with the bench when the bench has an answer; a conflict is reported, not settled.

    python -I tools/model-index/audit_bjt_settle.py --kind npn     # -> <scratch>/<kind>-pinorder.json + summary
"""
import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import audit_bjt_jfet as A  # noqa: E402

ROLE = [("C", re.compile(r"^(c|col|coll|collector|out|vout|o)$", re.I)),
        ("B", re.compile(r"^(b|base|in|input|vin|i)$", re.I)),
        ("E", re.compile(r"^(e|emit|emitter|emtr|gnd|com|common)$", re.I))]
WORD = [("C", re.compile(r"^(c|col|coll|collector|kollektor)$", re.I)),
        ("B", re.compile(r"^(b|base|basis)$", re.I)),
        ("E", re.compile(r"^(e|emit|emitter|emtr)$", re.I))]
PREBIASED = re.compile(r"^(P?DT[ABCD]|MUN|MMUN|BCR\d|EM[ABDFHLX]|UM[ABDFHLX]|IM[ABDFHLX]|FM[ABDFHLX]|NSB|NSV|PUM[BDHX]|PEMD|"
                       r"PIMD|PBRN|PBRP|RN[12]|UNR|DDT[ABC]|DI_DDT|DI_DD[ABC]|SMUN|NST[AB]|PDT)", re.I)
NOT_BJT = re.compile(r"(VREF|INV\b|OPAMP|COMP|NON.?INV|V\+|V-|OUT AND GATE|LOGIC|GATE DRIVE|ERROR AMP)", re.I)


def by_names(pins):
    roles = []
    for p in pins[:3]:
        hit = [r for r, rx in ROLE if rx.match(p.strip())]
        if len(hit) != 1:
            return None
        roles.append(hit[0])
    return "".join(roles) if sorted(roles) == ["B", "C", "E"] else None


def by_header(head, pins):
    for line in head:
        t = line.lstrip("*;$ ").strip()
        # "1=B 2=E 3=C" / "pin 1: collector"
        m = re.findall(r"\b([123])\s*[=:-]\s*(collector|base|emitter|c|b|e)\b", t, re.I)
        if len(m) >= 3:
            d = {n: r[0].upper() for n, r in m}
            if set(d) >= {"1", "2", "3"} and sorted(d[k] for k in "123") == ["B", "C", "E"]:
                return "".join(d[k] for k in "123"), line
        toks = re.split(r"[\s,;|()/]+", t)
        if not (3 <= len(toks) <= 8):
            continue
        roles = []
        for tok in toks:
            hit = [r for r, rx in WORD if rx.match(tok)]
            if hit:
                roles.append(hit[0])
        if len(roles) == 3 and sorted(roles) == ["B", "C", "E"]:
            return "".join(roles), line
    return None, None


def confirm(v, mpn, ib):
    """At one base drive: the single order that is forward-active (gain >= 5, base 0.3-3 V above the emitter, 12 V
    behind a pre-biased part's input resistor, Ic < 3 A, gain > 2,000 only with two junctions, and a flat output:
    Ic(10 V) / Ic(2 V) <= 1.6). Returns (order, note) or (None, reason)."""
    if not v or v.get("err"):
        return None, (v or {}).get("err", "not benched")[:80]
    g, vb, er = v.get("gain") or {}, v.get("vb") or {}, v.get("early") or {}
    vmax = 12 if PREBIASED.match(mpn) else 3
    ok = sorted(((x, o) for o, x in g.items() if 0.3 <= vb.get(o, 99) <= vmax and 0 < x * ib < 3 and x >= 5
                 and (x < 2000 or vb.get(o, 0) >= 0.95) and er.get(o, 99) <= 1.6), reverse=True)
    if not ok:
        return None, "no forward-active order"
    if len(ok) > 1 and ok[1][0] > ok[0][0] / 2:
        return None, f"{ok[0][1]} and {ok[1][1]} both forward-active"
    o = ok[0][1]
    return o, f"IB {ib*1e6:g} uA: gain {ok[0][0]:.0f}, VBE {vb[o]:.2f} V, Ic(10 V)/Ic(2 V) {er[o]:.2f}"


def by_bench_multi(vs, mpn):
    """Forward-active confirmations at IB 10 uA, 100 uA and 1 mA must agree."""
    hits, why = [], []
    for ib, v in vs:
        o, note = confirm(v, mpn, ib)
        (hits if o else why).append((o, note) if o else f"IB {ib*1e6:g} uA: {note}")
    orders = {o for o, _ in hits}
    if len(orders) == 1:
        return hits[0][0], "; ".join(n for _, n in hits)
    if len(orders) > 1:
        return None, "drives disagree: " + "; ".join(f"{o} ({n})" for o, n in hits)
    return None, "; ".join(why)


def by_bench(v, mpn):
    g, vb, er = v.get("gain") or {}, v.get("vb") or {}, v.get("early") or {}
    vmax = 12 if PREBIASED.match(mpn) else 3
    # Ic up to 3 A (a Darlington at IB 100 uA); a wrong order that forward-biases a junction from the 5 V source gives
    # thousands of amperes with the "base" at one diode drop, so it never passes
    # a gain above 2,000 needs two junctions (a Darlington: base >= 0.95 V); one diode drop with such a gain is a
    # wrong order leaking straight from the supply
    ok = sorted(((x, o) for o, x in g.items() if 0.3 <= vb.get(o, 99) <= vmax and 0 < x * 1e-4 < 3 and x >= 5
                 and (x < 2000 or vb.get(o, 0) >= 0.95)), reverse=True)
    if not ok:
        return None, "no order conducts like a transistor"
    if len(ok) > 1 and ok[1][0] > ok[0][0] / 2:
        # two orders with similar gain: the forward one has the flat output (Early ratio near 1), the inverted C/E not
        e0, e1 = er.get(ok[0][1], 99), er.get(ok[1][1], 99)
        if e1 < e0:
            ok[0], ok[1] = ok[1], ok[0]
            e0, e1 = e1, e0
        if not (e0 <= 1.6 and e1 >= 2.5):
            return None, f"two orders conduct alike ({ok[0][1]} gain {ok[0][0]:.0f} Early {e0:.2f}, {ok[1][1]} gain {ok[1][0]:.0f} Early {e1:.2f})"
    return ok[0][1], f"gain {ok[0][0]:.0f}, VBE {vb[ok[0][1]]:.2f} V, Early ratio {er.get(ok[0][1], 0):.2f}" + (
        f"; next {ok[1][1]} gain {ok[1][0]:.0f}" if len(ok) > 1 else "")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kind", required=True, choices=["npn", "pnp"])
    ap.add_argument("--tag", default="", help="read <kind>-pins<tag>*.json, write <kind>-pinorder<tag>.json")
    a = ap.parse_args()
    res = A.load_json(os.path.join(A.SCRATCH, f"{a.kind}-pins{a.tag}.json"))
    extra = {}
    for tag, ib in (("_ib1e-5", 1e-5), ("_ib1e-3", 1e-3)):
        p = os.path.join(A.SCRATCH, f"{a.kind}-pins{a.tag}{tag}.json")
        extra[ib] = A.load_json(p) if os.path.isfile(p) else {}
    out, tally = {}, {}
    for i, v in res.items():
        mpn, pins, head = v["mpn"], v.get("pins") or [], v.get("head") or []
        n = by_names(pins)
        h, hline = by_header(head, pins) if not n else (None, None)
        b, why = by_bench_multi([(1e-5, extra[1e-5].get(i)), (1e-4, v), (1e-3, extra[1e-3].get(i))], mpn)
        if n or h:
            src, order = ("names", n) if n else ("header", h)
            if b and b != order:
                rec = {"status": "conflict", "order": None, "why": f"{src} say {order}, bench says {b} ({why})"}
            else:
                rec = {"status": src, "order": order, "why": f"{src}: {' '.join(pins[:3]) if src == 'names' else (hline or '')[:80]}"
                       + (f"; bench agrees ({why})" if b else f"; bench: {why}")}
        elif b:
            rec = {"status": "bench", "order": b, "why": why}
        elif any(NOT_BJT.search(l) for l in head) or len(pins) > 6:
            rec = {"status": "not-a-transistor", "order": None, "why": "header describes an IC block (" + next(l for l in head if NOT_BJT.search(l))[:60] + ")" if any(NOT_BJT.search(l) for l in head) else f"{len(pins)} pins"}
        else:
            rec = {"status": "unsettled", "order": None, "why": why}
        rec.update(mpn=mpn, pins=pins, gain=v.get("gain"), vb=v.get("vb"), early=v.get("early"), file=v.get("file"))
        out[i] = rec
        tally[rec["status"]] = tally.get(rec["status"], 0) + 1
    p = os.path.join(A.SCRATCH, f"{a.kind}-pinorder{a.tag}.json")
    with open(p, "w", encoding="utf-8") as fh:
        json.dump(out, fh, indent=0)
    print(a.kind, tally, "->", p)


if __name__ == "__main__":
    main()
