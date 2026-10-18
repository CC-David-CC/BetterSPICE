"""Generate the semiconductor-model verification circuits (AG18).

Each circuit is a list of parts (id, type, nets, params) wired by net labels,
plus a `.verify.json` sidecar with the analyses `bspice verify` runs against
ngspice. Model parameters are copied from vendor `.model` cards
(KiCad-Spice-Library / LTspice libraries; numbers only).

    python crates/bs-engine/tests/circuits/semi/gen.py
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))


def bsc(name, desc, parts):
    out_parts, labels = [], []
    x = 0
    gnd = False
    for pid, ty, nets, p in parts:
        pins = []
        for net in nets:
            x += 2
            pt = [x, 0]
            pins.append(pt)
            labels.append({"name": net, "at": pt})
            if net == "0" and not gnd:
                gnd = True
                out_parts.append({"id": "GND", "type": "gnd", "pins": [pt]})
        part = {"id": pid, "type": ty, "pins": pins}
        if p:
            part["p"] = p
        out_parts.append(part)
    return {"bsc": 1, "name": name, "category": "Verification", "description": desc, "parts": out_parts, "wires": [], "labels": labels}


def write(fname, name, desc, parts, analyses, note=None, extra=None):
    with open(os.path.join(HERE, fname + ".bsc"), "w", newline="\n") as f:
        json.dump(bsc(name, desc, parts), f, indent=1)
        f.write("\n")
    side = {"note": note or desc, "analyses": analyses}
    if extra:
        side.update(extra)
    with open(os.path.join(HERE, fname + ".verify.json"), "w", newline="\n") as f:
        json.dump(side, f, indent=1)
        f.write("\n")


def op():
    return {"type": "op"}


def dc(src, a, b, step):
    return {"type": "dc", "source": src, "start": a, "stop": b, "step": step}


def tran(stop, maxstep):
    return {"type": "tran", "stop": stop, "maxStep": maxstep}


def ac(src, f0, f1, ppd=10):
    return {"type": "ac", "source": src, "fstart": f0, "fstop": f1, "ppd": ppd}


# ------------------------------------------------------------------ diodes
# vendor cards (lower-case ngspice names; our diode keeps `m` = grading)
D1N4148 = {"is": 2.52e-9, "rs": 0.568, "n": 1.752, "cjo": 4e-12, "m": 0.4, "tt": 20e-9}
D1N4007 = {"is": 7.02767e-9, "rs": 0.0341512, "n": 1.80803, "eg": 1.05743, "xti": 5, "bv": 1000, "ibv": 5e-8, "cjo": 1e-11, "vj": 0.7, "m": 0.5, "fc": 0.5, "tt": 1e-7}
BZX84C5V1 = {"is": 163.3e-15, "n": 1.230, "rs": 0.11, "ikf": 1, "xti": 3, "eg": 1.11, "cjo": 199.6e-12, "m": 0.3281, "vj": 0.7908, "fc": 0.5, "bv": 5.179, "ibv": 0.108, "tbv1": -0.09e-3, "tt": 490.5e-9}
D1N5819 = {"is": 31.7e-6, "rs": 0.051, "n": 1.373, "cjo": 110e-12, "m": 0.35, "eg": 0.69, "xti": 2}
BYW96E = {"is": 59.77971e-6, "n": 3.61403, "rs": 52.308e-3, "ikf": 0.566356, "cjo": 27.010e-12, "m": 0.43978, "vj": 0.81612, "isr": 447.9139e-9, "nr": 2.54303, "bv": 1.2003e3, "ibv": 2.5910, "tt": 295.54e-9}
ZLLS350 = {"is": 14e-8, "n": 1.03, "isr": 90e-9, "nr": 2, "ikf": 0.043, "bv": 56, "ibv": 0.1e-3, "rs": 1.2, "tt": 1e-9, "cjo": 13.5e-12, "vj": 0.6, "m": 0.33, "eg": 0.63, "xti": 2, "trs1": 4e-3}


def diode_set():
    for key, card, vmax in [("1n4148", D1N4148, 1.2), ("1n4007", D1N4007, 1.2), ("1n5819", D1N5819, 0.8), ("byw96e", BYW96E, 4.0)]:
        write(
            f"dio_{key}_fwd",
            f"Diode {key.upper()} forward",
            f"{key.upper()} vendor card: forward sweep through 1 Ohm, op at 0.7 V.",
            [("V1", "vdc", ["IN", "0"], {"v": 0.7}), ("R1", "res", ["IN", "A"], {"r": 1}), ("D1", "diode", ["A", "0"], card)],
            [op(), dc("V1", 0, vmax, 0.01)],
        )
    # reverse / breakdown benches
    write(
        "dio_1n4007_rev",
        "Diode 1N4007 reverse breakdown",
        "1N4007 (BV 1000 V, IBV 50 nA): reverse sweep to -1100 V through 100 kOhm.",
        [("V1", "vdc", ["IN", "0"], {"v": -1050}), ("R1", "res", ["IN", "A"], {"r": 1e5}), ("D1", "diode", ["A", "0"], D1N4007)],
        [op(), dc("V1", -1100, 0, 5)],
    )
    write(
        "dio_bzx84c5v1",
        "Zener BZX84C5V1",
        "BZX84C5V1 vendor card (IKF, BV knee matched to IBV = 108 mA): 0..15 V through 470 Ohm into the cathode.",
        [("V1", "vdc", ["IN", "0"], {"v": 9}), ("R1", "res", ["IN", "K"], {"r": 470}), ("D1", "diode", ["0", "K"], BZX84C5V1)],
        [op(), dc("V1", -2, 15, 0.05)],
    )
    write(
        "dio_zlls350",
        "Schottky ZLLS350",
        "ZLLS350 card: ISR/NR recombination, IKF, BV 56 V, TRS1; sweep -60..2 V through 10 Ohm.",
        [("V1", "vdc", ["IN", "0"], {"v": 0.5}), ("R1", "res", ["IN", "A"], {"r": 10}), ("D1", "diode", ["A", "0"], ZLLS350)],
        [op(), dc("V1", -60, 2, 0.1)],
    )
    # transient: reverse recovery and junction charge
    write(
        "dio_1n4148_recovery",
        "1N4148 reverse recovery",
        "+5 / -5 V square wave into 1 kOhm and the 1N4148 card (TT 20 ns, CJO 4 pF).",
        [
            ("V1", "vpulse", ["IN", "0"], {"v1": 5, "v2": -5, "delay": 2e-7, "rise": 1e-9, "fall": 1e-9, "width": 3e-7, "period": 6e-7}),
            ("R1", "res", ["IN", "A"], {"r": 1000}),
            ("D1", "diode", ["A", "0"], D1N4148),
        ],
        [op(), tran(1.4e-6, 1e-9)],
    )
    write(
        "dio_bzx_tran",
        "Zener clipper BZX84C5V1",
        "10 V 10 kHz sine through 1 kOhm into the BZX84C5V1 card: breakdown, forward and junction charge.",
        [("V1", "vsin", ["IN", "0"], {"amp": 10, "freq": 1e4}), ("R1", "res", ["IN", "K"], {"r": 1000}), ("D1", "diode", ["0", "K"], BZX84C5V1)],
        [tran(2e-4, 2e-7)],
    )
    write(
        "dio_1n4007_ac",
        "1N4007 small signal",
        "1N4007 biased at 0.6 V through 100 Ohm: gd, depletion and diffusion capacitance in AC.",
        [("V1", "vdc", ["IN", "0"], {"v": 0.6}), ("R1", "res", ["IN", "A"], {"r": 100}), ("D1", "diode", ["A", "0"], D1N4007)],
        [op(), ac("V1", 1e3, 1e9, 10)],
    )
    # temperature
    for tdeg in (-40, 85):
        write(
            f"dio_temp_{'m' if tdeg < 0 else ''}{abs(tdeg)}",
            f"Diodes at {tdeg} C",
            f"1N5819, 1N4007 and BZX84C5V1 cards at TEMP = {tdeg} C (IS, EG/XTI, BV/TBV1, CJO/VJ scaling).",
            [
                ("V1", "vdc", ["IN", "0"], {"v": 1.0}),
                ("R1", "res", ["IN", "A"], {"r": 10}),
                ("D1", "diode", ["A", "0"], dict(D1N5819, temp=tdeg)),
                ("R2", "res", ["IN", "B"], {"r": 10}),
                ("D2", "diode", ["B", "0"], dict(D1N4007, temp=tdeg)),
                ("V2", "vdc", ["Z", "0"], {"v": 12}),
                ("R3", "res", ["Z", "K"], {"r": 470}),
                ("D3", "diode", ["0", "K"], dict(BZX84C5V1, temp=tdeg)),
            ],
            [op(), dc("V1", 0, 1.5, 0.01), ac("V2", 1e3, 1e9, 10)],
        )
    # every other level-1 feature on one synthetic card
    full = {
        "is": 1e-15, "n": 1.05, "rs": 2, "bv": 12, "ibv": 1e-4, "nbv": 1.6, "ikf": 0.02, "ikr": 0.005,
        "jsw": 1e-15, "ns": 1.3, "pj": 2, "area": 1.5, "cjp": 1e-12, "php": 0.8, "mjsw": 0.25, "fcs": 0.6, "ikp": 0.01,
        "isr": 1e-12, "nr": 2.2, "jtun": 1e-16, "jtunsw": 1e-17, "ntun": 25, "cjo": 3e-12, "vj": 0.75, "m": 0.45, "tt": 5e-9,
    }
    write(
        "dio_full_card",
        "Diode, every level-1 parameter",
        "Synthetic card with sidewall (JSW/NS/CJP/IKP), IKF/IKR, ISR/NR, tunnelling, AREA/PJ and NBV; sweep -14..1.2 V.",
        [("V1", "vdc", ["IN", "0"], {"v": 0.8}), ("R1", "res", ["IN", "A"], {"r": 50}), ("D1", "diode", ["A", "0"], full)],
        [op(), dc("V1", -14, 1.2, 0.02)],
    )
    write(
        "dio_full_card_tlev",
        "Diode temperature levels",
        "The synthetic card at 100 C with TNOM 50 C: TLEV 1 + TLEVC 1, and TLEV 2 + TLEVC 0 with GAP1/GAP2, TM1, TTT1, TRS.",
        [
            ("V1", "vdc", ["IN", "0"], {"v": 0.7}),
            ("R1", "res", ["IN", "A"], {"r": 50}),
            ("D1", "diode", ["A", "0"], dict(full, temp=100, tnom=50, tlev=1, tlevc=1, tcv=1e-3, cta=1e-3, ctp=2e-3, tpb=1e-3, tphp=2e-3, trs=5e-3)),
            ("R2", "res", ["IN", "B"], {"r": 50}),
            ("D2", "diode", ["B", "0"], dict(full, temp=100, tnom=50, tlev=2, tlevc=0, eg=1.2, gap1=7e-4, gap2=1100, tm1=1e-3, tm2=1e-6, ttt1=1e-3, trs=5e-3, trs2=1e-5, tcv=1e-3, xti=2.5)),
        ],
        [op(), dc("V1", -14, 1.2, 0.02), ac("V1", 1e3, 1e9, 10)],
    )


if __name__ == "__main__":
    diode_set()
