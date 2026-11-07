"""Generate the semiconductor-model verification circuits (AG18).

Each circuit is a list of parts (id, type, nets, params) wired by net labels,
plus a `.verify.json` sidecar with the analyses `bspice verify` runs against
ngspice. Model parameters are copied from vendor `.model` cards
(KiCad-Spice-Library / LTspice libraries; numbers only).

    python crates/bs-engine/tests/circuits/semi/gen.py [--force]

A sidecar that was edited by hand after generation carries `knownDifferences` (a signal on which ngspice is known to be
wrong, DF-02, with the split sweeps that go with it) or `"handEdited": true`. Re-running this script would turn it back
into a plain comparison that fails, so such a sidecar is left as it is (the .bsc is still written) and the script says
so. `--force` overwrites them anyway.
"""
import json
import os
import sys

FORCE = "--force" in sys.argv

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
    path = os.path.join(HERE, fname + ".verify.json")
    if not FORCE and os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            old = json.load(f)
        if old.get("knownDifferences") or old.get("handEdited"):
            print("kept hand-edited sidecar (use --force to overwrite): " + fname + ".verify.json")
            return
    with open(path, "w", newline="\n") as f:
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


# ------------------------------------------------------------------ BJTs
Q2N3904 = {"is": 1e-14, "vaf": 100, "bf": 300, "ikf": 0.4, "xtb": 1.5, "br": 4, "cjc": 4e-12, "cje": 8e-12, "rb": 20, "rc": 0.1, "re": 0.1, "tr": 250e-9, "tf": 350e-12, "itf": 1, "vtf": 2, "xtf": 3}
Q2N3906 = {"is": 1e-14, "vaf": 100, "bf": 200, "ikf": 0.4, "xtb": 1.5, "br": 4, "cjc": 4.5e-12, "cje": 10e-12, "rb": 20, "rc": 0.1, "re": 0.1, "tr": 250e-9, "tf": 350e-12, "itf": 1, "vtf": 2, "xtf": 3}
QBC547B = {"is": 2.39e-14, "nf": 1.008, "ise": 3.545e-15, "ne": 1.541, "bf": 294.3, "ikf": 0.1357, "vaf": 63.2, "nr": 1.004, "isc": 6.272e-14, "nc": 1.243, "br": 7.946, "ikr": 0.1144, "var": 25.9, "rb": 1, "irb": 1.0e-6, "rbm": 1, "re": 0.4683, "rc": 0.85, "xtb": 0, "eg": 1.11, "xti": 3, "cje": 1.358e-11, "vje": 0.65, "mje": 0.3279, "tf": 4.391e-10, "xtf": 120, "vtf": 2.643, "itf": 0.7495, "ptf": 0, "cjc": 3.728e-12, "vjc": 0.3997, "mjc": 0.2955, "xcjc": 0.6193, "tr": 1.0e-32, "cjs": 0, "vjs": 0.75, "mjs": 0.333, "fc": 0.9579}
QTIP31C = {"is": 1.62181e-13, "ise": 1.75416e-11, "isc": 4.36516e-14, "xti": 3, "bf": 83.6, "br": 20.607, "ikf": 6.98433, "ikr": 0.997156, "xtb": 1.5301, "vaf": 110.5, "var": 159.374, "vje": 0.636, "vjc": 0.408, "re": 0.56, "rc": 0.96, "rb": 164.793, "rbm": 0.100291, "irb": 1.24287e-7, "cje": 4.77e-10, "cjc": 7.29e-11, "xcjc": 0.589205, "fc": 0.5, "nf": 0.9899, "nr": 0.989511, "ne": 1.95, "nc": 1.014, "mje": 0.327, "mjc": 0.339, "tf": 2.3733e-8, "tr": 1.0e-8, "itf": 1, "vtf": 10, "xtf": 10, "eg": 1.1605}
QMJE3055 = {"is": 457.5e-15, "xti": 3, "eg": 1.11, "vaf": 50, "bf": 156.7, "ise": 1.346e-12, "ne": 1.34, "ikf": 3.296, "nkf": 0.5961, "xtb": 2.2, "br": 7.639, "isc": 604.1e-15, "nc": 2.168, "ikr": 8.131e-3, "rc": 91.29e-3, "cjc": 278.7e-12, "mjc": 0.385, "vjc": 0.75, "fc": 0.5, "cje": 433e-12, "mje": 0.5, "vje": 0.75, "tr": 1.412e-6, "tf": 37.34e-9, "itf": 35.68, "xtf": 1.163, "vtf": 10, "rb": 0.1}
Q2N3055 = {"bf": 73, "br": 2.66, "rb": 0.81, "rc": 0.0856, "re": 0.000856, "cjc": 1000e-12, "pc": 0.75, "mc": 0.33, "tr": 0.5703e-6, "is": 2.37e-8, "cje": 415e-12, "pe": 0.75, "me": 0.5, "tf": 99.52e-9, "ne": 1.26, "ik": 1}
Q2SA1576A = {"is": 70.000e-15, "bf": 266.38, "vaf": 50.700, "ikf": 0.27914, "ise": 70.000e-15, "ne": 1.7618, "br": 1.8730, "var": 100, "ikr": 2.0006, "isc": 270.82e-12, "nc": 1.7915, "re": 0.2, "rb": 7.8035, "rc": 1.0862, "cje": 22.937e-12, "mje": 0.58268, "cjc": 11.613e-12, "mjc": 0.43988, "tf": 328.92e-12, "xtf": 331.17, "vtf": 254.25, "itf": 8.1505, "tr": 327.28e-9, "xtb": 1.5}


def bjt_set():
    npn = [("2n3904", Q2N3904, 0.05), ("bc547b", QBC547B, 0.05), ("tip31c", QTIP31C, 2), ("mje3055", QMJE3055, 2), ("2n3055", Q2N3055, 3)]
    for key, card, imax in npn:
        write(
            f"bjt_{key}_gummel",
            f"NPN {key.upper()} Gummel",
            f"{key.upper()} vendor card: Vce = 2 V, Vbe swept 0.2..1.1 V through 1 Ohm (IS/NF/ISE/IKF/RB/RE/RC).",
            [("VC", "vdc", ["C", "0"], {"v": 2}), ("VB", "vdc", ["BB", "0"], {"v": 0.7}), ("RB", "res", ["BB", "B"], {"r": 1}), ("Q1", "npn", ["C", "B", "0"], card)],
            [op(), dc("VB", 0.2, 1.1, 0.005)],
        )
        ib = imax / 100
        write(
            f"bjt_{key}_output",
            f"NPN {key.upper()} output",
            f"{key.upper()} vendor card: Ib = {ib} A, Vce swept -1..10 V (saturation, Early, reverse region).",
            [("IB", "idc", ["B", "0"], {"i": ib}), ("VC", "vdc", ["C", "0"], {"v": 5}), ("Q1", "npn", ["C", "B", "0"], card)],
            [op(), dc("VC", -1, 10, 0.05)],
        )
    for key, card in [("2n3906", Q2N3906), ("2sa1576a", Q2SA1576A)]:
        write(
            f"bjt_{key}_pnp",
            f"PNP {key.upper()}",
            f"{key.upper()} card: emitter at 5 V, base through 10 kOhm, collector load 1 kOhm; base drive swept.",
            [("VE", "vdc", ["E", "0"], {"v": 5}), ("VB", "vdc", ["BB", "0"], {"v": 4}), ("RB", "res", ["BB", "B"], {"r": 1e4}), ("RL", "res", ["C", "0"], {"r": 1000}), ("Q1", "pnp", ["C", "B", "E"], card)],
            [op(), dc("VB", 0, 5, 0.02), ac("VB", 10, 1e9, 10)],
        )
    for key, card in [("2n3904", Q2N3904), ("bc547b", QBC547B)]:
        write(
            f"bjt_{key}_ce",
            f"CE amplifier {key.upper()}",
            f"{key.upper()} card: divider bias, Rc 2.2 k, Re 470 bypassed, 1 kHz 10 mV input; AC to 1 GHz (TF/XTF/VTF/ITF, CJC/XCJC).",
            [
                ("VCC", "vdc", ["VCC", "0"], {"v": 12}),
                ("V1", "vsin", ["SIG", "0"], {"amp": 0.01, "freq": 1000}),
                ("RS", "res", ["SIG", "SRC"], {"r": 50}),
                ("C1", "cap", ["SRC", "B"], {"c": 1e-5}),
                ("R1", "res", ["VCC", "B"], {"r": 47000}),
                ("R2", "res", ["B", "0"], {"r": 10000}),
                ("RC", "res", ["VCC", "C"], {"r": 2200}),
                ("Q1", "npn", ["C", "B", "E"], card),
                ("RE", "res", ["E", "0"], {"r": 470}),
                ("CE", "cap", ["E", "0"], {"c": 1e-4}),
                ("C2", "cap", ["C", "OUT"], {"c": 1e-5}),
                ("RL", "res", ["OUT", "0"], {"r": 10000}),
            ],
            [op(), ac("V1", 10, 1e9, 10), tran(3e-3, 2e-6)],
        )
    for key, card, rc in [("2n3904", Q2N3904, 1000), ("tip31c", QTIP31C, 20)]:
        write(
            f"bjt_{key}_switch",
            f"{key.upper()} saturated switch",
            f"{key.upper()} card: 0/5 V pulse through 1 kOhm into the base, {rc} Ohm collector load to 10 V (storage time, TF/TR).",
            [
                ("VCC", "vdc", ["VCC", "0"], {"v": 10}),
                ("V1", "vpulse", ["IN", "0"], {"v1": 0, "v2": 5, "delay": 1e-7, "rise": 5e-9, "fall": 5e-9, "width": 1e-6, "period": 2e-6}),
                ("RB", "res", ["IN", "B"], {"r": 1000}),
                ("RL", "res", ["VCC", "C"], {"r": rc}),
                ("Q1", "npn", ["C", "B", "0"], card),
            ],
            [op(), tran(4e-6, 2e-9)],
        )
    for tdeg in (-40, 100):
        write(
            f"bjt_temp_{'m' if tdeg < 0 else ''}{abs(tdeg)}",
            f"BJTs at {tdeg} C",
            f"2N3904, BC547B, TIP31C and 2N3906 at TEMP = {tdeg} C (XTB, EG/XTI, ISE/NE, junction potentials).",
            [
                ("VCC", "vdc", ["VCC", "0"], {"v": 5}),
                ("VB", "vdc", ["BB", "0"], {"v": 1.0}),
                ("RB1", "res", ["BB", "B1"], {"r": 1e5}),
                ("RC1", "res", ["VCC", "C1"], {"r": 1000}),
                ("Q1", "npn", ["C1", "B1", "0"], dict(Q2N3904, temp=tdeg)),
                ("RB2", "res", ["BB", "B2"], {"r": 1e5}),
                ("RC2", "res", ["VCC", "C2"], {"r": 1000}),
                ("Q2", "npn", ["C2", "B2", "0"], dict(QBC547B, temp=tdeg)),
                ("RB3", "res", ["BB", "B3"], {"r": 1e3}),
                ("RC3", "res", ["VCC", "C3"], {"r": 10}),
                ("Q3", "npn", ["C3", "B3", "0"], dict(QTIP31C, temp=tdeg)),
                ("RB4", "res", ["B4", "0"], {"r": 1e5}),
                ("RC4", "res", ["C4", "0"], {"r": 1000}),
                ("Q4", "pnp", ["C4", "B4", "VCC"], dict(Q2N3906, temp=tdeg)),
            ],
            [op(), dc("VB", 0, 5, 0.05), ac("VB", 10, 1e8, 10)],
        )
    # Kull quasi-saturation: BD136 vendor card (RCO/QCO/GAMMA) and a QUASIMOD=1 variant at 70 C
    QBD136 = {"is": 10e-15, "xti": 3, "eg": 1.11, "vaf": 95.7, "bf": 178.7, "ise": 134.1e-15, "ne": 1.553, "ikf": 2, "nk": 0.8366, "xtb": 1.5, "br": 5, "isc": 85e-15, "nc": 2, "rc": 0, "cjc": 60e-12, "mjc": 0.4, "vjc": 0.8, "fc": 0.8, "cje": 115.6e-12, "mje": 0.3766, "vje": 0.7703, "tr": 116e-9, "tf": 500e-12, "itf": 1, "xtf": 0, "vtf": 10, "qco": 1e-10, "gamma": 5e-9, "rco": 5}
    QKULL = dict(Q2N3904, rco=20, vo=3, gamma=1e-10, qco=2e-11, quasimod=1, temp=70)
    for key, ty, card in [("bd136", "pnp", QBD136), ("kull", "npn", QKULL)]:
        if ty == "pnp":
            parts = [("IB", "idc", ["0", "B"], {"i": 0.01}), ("VC", "vdc", ["C", "0"], {"v": -5}), ("Q1", "pnp", ["C", "B", "0"], card)]
            sweep = dc("VC", -10, 0.5, 0.05)
        else:
            parts = [("IB", "idc", ["B", "0"], {"i": 1e-3}), ("VC", "vdc", ["C", "0"], {"v": 5}), ("Q1", "npn", ["C", "B", "0"], card)]
            sweep = dc("VC", -0.5, 10, 0.05)
        write(f"bjt_{key}_quasisat", f"BJT {key.upper()} quasi-saturation", f"{key.upper()} card with Kull quasi-saturation (RCO/VO/GAMMA/QCO): output characteristic at fixed base current.", parts, [op(), sweep])
    write(
        "bjt_kull_drive",
        "Quasi-saturation large signal",
        "Kull card (QCO 0: ngspice-47 stops on the charge step its QCO term has where VRCI changes sign) driven into and out of saturation by a 100 kHz sine through 2.2 kOhm, 100 Ohm load to 10 V. (No AC: in quasi-saturation ngspice-47's small-signal Irci terms differ from the exact derivatives by up to 0.6 dB.)",
        [
            ("VCC", "vdc", ["VCC", "0"], {"v": 10}),
            ("V1", "vsin", ["IN", "0"], {"amp": 2.5, "freq": 1e5, "offset": 2.5, "phase": 90}),
            ("RB", "res", ["IN", "B"], {"r": 2200}),
            ("RL", "res", ["VCC", "C"], {"r": 100}),
            ("Q1", "npn", ["C", "B", "0"], dict(QKULL, qco=0)),
        ],
        [op(), tran(3e-5, 2e-8)],
    )
    full = dict(QBC547B, cjs=2e-12, vjs=0.6, mjs=0.4, iss=1e-16, ns=1.1, area=2, areab=1.5, areac=3, temp=80, tnom=40,
                tlev=1, tlevc=1, tbf1=2e-3, tbr1=1e-3, tikf1=-1e-3, trb1=3e-3, trc1=2e-3, tre1=1e-3, trm1=1e-3, tvaf1=-1e-3, tnf1=1e-5,
                tne1=1e-4, cte=1e-3, ctc=1e-3, cts=1e-3, tvje=1e-3, tvjc=1e-3, tvjs=1e-3, ttf1=1e-3, ttr1=1e-3, tmje1=1e-4, titf1=1e-3)
    tl3 = dict(Q2N3904, ise=1e-15, isc=1e-14, temp=60, tlev=3, tis1=1e-3, tise1=1e-3, tisc1=1e-3, xtb=1.2)
    write(
        "bjt_full_card",
        "BJT temperature levels and substrate",
        "BC547B card with CJS/ISS substrate, AREA/AREAB/AREAC, TLEV 1 / TLEVC 1 coefficients at 80 C (TNOM 40); 2N3904 with TLEV 3 at 60 C; lateral-substrate PNP and SUBS=-1 NPN.",
        [
            ("VCC", "vdc", ["VCC", "0"], {"v": 5}),
            ("VB", "vdc", ["BB", "0"], {"v": 0.75}),
            ("RB1", "res", ["BB", "B1"], {"r": 100}),
            ("RC1", "res", ["VCC", "C1"], {"r": 1000}),
            ("Q1", "npn", ["C1", "B1", "0"], full),
            ("RB2", "res", ["BB", "B2"], {"r": 100}),
            ("RC2", "res", ["VCC", "C2"], {"r": 1000}),
            ("Q2", "npn", ["C2", "B2", "0"], tl3),
            ("RB3", "res", ["B3", "0"], {"r": 2e4}),
            ("RC3", "res", ["C3", "0"], {"r": 1000}),
            ("Q3", "pnp", ["C3", "B3", "VCC"], dict(Q2N3906, cjs=3e-12, mjs=0.3, iss=1e-15, area=1.5, areab=2)),
            ("RB4", "res", ["BB", "B4"], {"r": 100}),
            ("RC4", "res", ["VCC", "C4"], {"r": 1000}),
            ("Q4", "npn", ["C4", "B4", "0"], dict(Q2N3904, subs=-1, cjs=3e-12, areac=2)),
        ],
        [op(), dc("VB", 0, 1.2, 0.01), ac("VB", 10, 1e9, 10)],
    )


# ------------------------------------------------------------------ MOSFETs
# vendor cards (PSpice-only extras such as RG/RB/RDS/N dropped, as the model mapper does;
# model-card L/W go on the instance)
DN2530 = {"level": 3, "rs": 0.25, "nsub": 5.0e14, "delta": 0.1, "kappa": 0.20, "tpg": 1, "cgdo": 3.1716e-10, "rd": 7.0, "vto": -2.20, "vmax": 1.0e7, "eta": 0.0223089, "nfs": 6.6e10, "tox": 750e-10, "ld": 1.698e-9, "uo": 862.425, "xj": 6.4666e-7, "theta": 1.0e-5, "cgso": 2.50e-9, "l": 3.0e-6, "w": 59e-3, "kp": 12e-6}
LND150 = {"level": 3, "rs": 150.0, "nsub": 5.0e13, "delta": 0.1, "kappa": 1.0, "tpg": 1, "cgdo": 2.1716e-12, "rd": 40.0, "vto": -2.0, "vmax": 1.0e8, "eta": 0.1, "nfs": 6.6e10, "tox": 1.0e-7, "ld": 1.698e-9, "uo": 862.425, "xj": 6.4666e-7, "theta": 1.0e-5, "cgso": 5.09e-10, "l": 10.0e-6, "w": 600e-6}
MCORE = {"level": 3, "vmax": 2537.44, "theta": 0.239872, "eta": 0.0160853, "vto": 3.40431, "kp": 142.441, "tnom": 25, "is": 1e-30, "kappa": 0.10591, "nsub": 3.04475e13, "gamma": 0.303769, "phi": 0.482277, "rd": 0.011728, "rs": 0.00112659}
IXFH58 = {"level": 3, "l": 2e-6, "w": 58, "kp": 1.043e-6, "rs": 10e-3, "rd": 24.491e-3, "vto": 3.6288, "tox": 2e-6, "cgso": 154.48e-12, "cgdo": 7.6e-12, "cbd": 3.6792e-9, "mj": 1.0215, "pb": 3, "is": 11.429e-6, "gamma": 0, "kappa": 0}
SILM1 = {"level": 3, "kp": 5.6117e-1, "vto": 1.000010}
SILM1P = {"level": 3, "kp": 8.3042e-2, "vto": -9.996929e-1}
HC_N = {"level": 2, "kp": 45.3e-6, "vto": 0.72, "tox": 51.5e-9, "nsub": 2800e12, "gamma": 0.94, "phi": 0.65, "vmax": 150e3, "rs": 40, "rd": 40, "xj": 110e-9, "ld": 520e-9, "delta": 0.315, "cj": 0.71e-3, "cgso": 10e-9, "cgdo": 10e-9, "cgbo": 10e-9, "cjsw": 2e-9, "l": 5e-6, "w": 50e-6, "ad": 2e-10, "as": 2e-10, "pd": 60e-6, "ps": 60e-6}
HC_P = {"level": 2, "kp": 22.1e-6, "vto": -0.71, "tox": 51.5e-9, "nsub": 33000e12, "gamma": 0.92, "phi": 0.65, "vmax": 970e3, "rs": 80, "rd": 80, "xj": 630e-9, "ld": 230e-9, "delta": 2.24, "cj": 0.71e-3, "cgso": 10e-9, "cgdo": 10e-9, "cgbo": 10e-9, "cjsw": 2e-9, "l": 5e-6, "w": 100e-6, "ad": 4e-10, "as": 4e-10, "pd": 110e-6, "ps": 110e-6}
L1FULL = {"level": 1, "vto": 0.8, "kp": 1.1e-4, "gamma": 0.45, "phi": 0.7, "lambda": 0.03, "rd": 15, "rs": 12, "is": 1e-15, "pb": 0.75, "cgso": 2e-10, "cgdo": 2e-10, "cgbo": 1e-10,
          "cj": 3e-4, "mj": 0.45, "cjsw": 3e-10, "mjsw": 0.3, "js": 1e-4, "tox": 2e-8, "ld": 0.2e-6, "fc": 0.5, "l": 2e-6, "w": 40e-6, "ad": 1e-10, "as": 1e-10, "pd": 50e-6, "ps": 50e-6}
L1NSUB = {"level": 1, "tox": 25e-9, "nsub": 1e16, "nss": 1e10, "tpg": 1, "uo": 550, "lambda": 0.02, "rsh": 20, "nrd": 2, "nrs": 1.5, "l": 1e-6, "w": 20e-6}
L2NFS = {"level": 2, "vto": 0.9, "tox": 40e-9, "nsub": 5e15, "uo": 650, "ucrit": 5e4, "uexp": 0.15, "nfs": 1e11, "xj": 0.4e-6, "neff": 2, "delta": 0.5, "l": 3e-6, "w": 30e-6, "cgso": 3e-10, "cgdo": 3e-10}


def mos_set():
    for key, ty, card, vg, vd in [
        ("dn2530", "nmos", DN2530, (-3, 3), 10),
        ("lnd150", "nmos", LND150, (-3, 2), 20),
        ("mcore", "nmos", MCORE, (0, 8), 10),
        ("ixfh58", "nmos", IXFH58, (0, 8), 10),
        ("silm1", "nmos", SILM1, (0, 5), 10),
        ("hc_n", "nmos", HC_N, (0, 5), 5),
        ("l1full", "nmos", L1FULL, (0, 5), 5),
        ("l1nsub", "nmos", L1NSUB, (-1, 4), 3),
        ("l2nfs", "nmos", L2NFS, (0, 4), 5),
    ]:
        write(
            f"mos_{key}_transfer",
            f"MOSFET {key.upper()} transfer",
            f"{key.upper()} card (level {card['level']}): Vds = {vd} V through 1 Ohm, Vgs swept {vg[0]}..{vg[1]} V; body to source.",
            [("VD", "vdc", ["DD", "0"], {"v": vd}), ("RD", "res", ["DD", "D"], {"r": 1}), ("VG", "vdc", ["G", "0"], {"v": (vg[0] + vg[1]) / 2}), ("M1", ty, ["D", "G", "0", "0"], card)],
            [op(), dc("VG", vg[0], vg[1], (vg[1] - vg[0]) / 200)],
        )
        write(
            f"mos_{key}_output",
            f"MOSFET {key.upper()} output",
            f"{key.upper()} card: Vgs = {vg[1]} V, Vds swept -1..{vd} V through 1 Ohm (linear, saturation, reverse mode).",
            [("VD", "vdc", ["DD", "0"], {"v": vd / 2}), ("RD", "res", ["DD", "D"], {"r": 1}), ("VG", "vdc", ["G", "0"], {"v": vg[1]}), ("M1", ty, ["D", "G", "0", "0"], card)],
            [op(), dc("VD", -1, vd, vd / 100)],
        )
    # body effect: bulk at -2 V
    for key, card in [("l1full", L1FULL), ("hc_n", HC_N), ("dn2530", DN2530), ("l2nfs", L2NFS)]:
        write(
            f"mos_{key}_body",
            f"MOSFET {key.upper()} body effect",
            f"{key.upper()} card: source at 0, bulk swept 0..-3 V, Vgs 3 V, Vds 2 V (GAMMA/NSUB threshold shift).",
            [("VD", "vdc", ["D", "0"], {"v": 2}), ("VG", "vdc", ["G", "0"], {"v": 3}), ("VB", "vdc", ["B", "0"], {"v": -1}), ("M1", "nmos", ["D", "G", "0", "B"], card)],
            [op(), dc("VB", -3, 0.3, 0.03)],
        )
    # CMOS inverter with the CD4069UB-style level-2 pair: DC transfer, AC around the switching point, transient
    write(
        "mos_cmos_l2_inverter",
        "CMOS inverter, level 2",
        "HC_NMOS / HC_PMOS level-2 cards (CD4069UB style) at 5 V: transfer curve, AC at 2.5 V, 1 MHz square drive into 10 pF.",
        [
            ("VDD", "vdc", ["VDD", "0"], {"v": 5}),
            ("VIN", "vdc", ["IN", "0"], {"v": 2.5}),
            ("MP", "pmos", ["OUT", "IN", "VDD", "VDD"], HC_P),
            ("MN", "nmos", ["OUT", "IN", "0", "0"], HC_N),
            ("CL", "cap", ["OUT", "0"], {"c": 10e-12}),
        ],
        [op(), dc("VIN", 0, 5, 0.02), ac("VIN", 1e3, 1e10, 10)],
    )
    write(
        "mos_cmos_l2_tran",
        "CMOS inverter switching, level 2",
        "HC level-2 inverter driven by a 0/5 V 1 MHz pulse (20 ns edges) into 10 pF: Meyer, overlap and junction charges.",
        [
            ("VDD", "vdc", ["VDD", "0"], {"v": 5}),
            ("VIN", "vpulse", ["IN", "0"], {"v1": 0, "v2": 5, "delay": 1e-7, "rise": 2e-8, "fall": 2e-8, "width": 4.8e-7, "period": 1e-6}),
            ("MP", "pmos", ["OUT", "IN", "VDD", "VDD"], HC_P),
            ("MN", "nmos", ["OUT", "IN", "0", "0"], HC_N),
            ("CL", "cap", ["OUT", "0"], {"c": 10e-12}),
        ],
        [op(), tran(2.5e-6, 2e-9)],
    )
    # level-3 PMOS / NMOS inverter (Siliconix core cards)
    write(
        "mos_l3_inverter",
        "Inverter, level 3 cores",
        "Siliconix-style level-3 NMOS/PMOS core cards as an inverter at 10 V with 100 Ohm gate resistors; transfer and AC.",
        [
            ("VDD", "vdc", ["VDD", "0"], {"v": 10}),
            ("VIN", "vdc", ["IN", "0"], {"v": 5}),
            ("RG", "res", ["IN", "G"], {"r": 100}),
            ("MP", "pmos", ["OUT", "G", "VDD", "VDD"], dict(SILM1P, w=1e-3)),
            ("MN", "nmos", ["OUT", "G", "0", "0"], dict(SILM1, w=1e-4)),
            ("RL", "res", ["OUT", "0"], {"r": 1e5}),
        ],
        [op(), dc("VIN", 0, 10, 0.05), ac("VIN", 1e3, 1e9, 10)],
    )
    # common-source amplifier, AC and transient (level 1 full and level 3 depletion)
    for key, card, vgs, rl in [("l1full", L1FULL, 1.6, 5e3), ("dn2530", DN2530, -1.0, 20), ("l2nfs", L2NFS, 1.6, 5e3)]:
        write(
            f"mos_{key}_cs",
            f"CS amplifier {key.upper()}",
            f"{key.upper()} card: gate bias {vgs} V + 10 mV 10 kHz, {rl} Ohm drain load to 10 V; AC to 1 GHz and transient.",
            [
                ("VDD", "vdc", ["VDD", "0"], {"v": 10}),
                ("VG", "vsin", ["G", "0"], {"amp": 0.01, "freq": 1e4, "offset": vgs, "phase": 90}),
                ("RL", "res", ["VDD", "D"], {"r": rl}),
                ("M1", "nmos", ["D", "G", "0", "0"], card),
            ],
            [op(), ac("VG", 10, 1e9, 10), tran(2e-4, 2e-7)],
        )
    # switching with gate resistance (power level-3 core)
    write(
        "mos_mcore_switch",
        "Power MOSFET core switching",
        "mcoremod level-3 core (TNOM 25) with external 1 nF / 200 pF gate caps: 0/10 V gate pulse through 10 Ohm, 10 Ohm load to 20 V.",
        [
            ("VDD", "vdc", ["VDD", "0"], {"v": 20}),
            ("VG", "vpulse", ["IN", "0"], {"v1": 0, "v2": 10, "delay": 1e-7, "rise": 1e-8, "fall": 1e-8, "width": 1e-6, "period": 2e-6}),
            ("RG", "res", ["IN", "G"], {"r": 10}),
            ("RL", "res", ["VDD", "D"], {"r": 10}),
            ("M1", "nmos", ["D", "G", "0", "0"], dict(MCORE, cgs=1e-9, cgd=2e-10)),
        ],
        [op(), tran(3e-6, 2e-9)],
    )
    # (an IXFH58N20 switching bench is not included: ngspice-47 itself stops with
    # "timestep too small" on that card at the first gate edge)
    # temperature
    for tdeg in (-40, 100):
        write(
            f"mos_temp_{'m' if tdeg < 0 else ''}{abs(tdeg)}",
            f"MOSFETs at {tdeg} C",
            f"Level 1 (full), level 2 (HC_NMOS) and level 3 (DN2530) at TEMP = {tdeg} C, Vds 3 V through 100 Ohm, Vgs swept.",
            [
                ("VD", "vdc", ["DD", "0"], {"v": 3}),
                ("VG", "vdc", ["G", "0"], {"v": 2}),
                ("R1", "res", ["DD", "D1"], {"r": 100}),
                ("M1", "nmos", ["D1", "G", "0", "0"], dict(L1FULL, temp=tdeg)),
                ("R2", "res", ["DD", "D2"], {"r": 100}),
                ("M2", "nmos", ["D2", "G", "0", "0"], dict(HC_N, temp=tdeg)),
                ("R3", "res", ["DD", "D3"], {"r": 100}),
                ("M3", "nmos", ["D3", "G", "0", "0"], dict(DN2530, temp=tdeg)),
                ("R4", "res", ["DD", "D4"], {"r": 100}),
                ("M4", "nmos", ["D4", "G", "0", "0"], dict(L1NSUB, temp=tdeg, tnom=40)),
            ],
            [op(), dc("VG", -3, 5, 0.04)],
        )


# ------------------------------------------------------------------ VDMOS
V_IRF540 = {"vdmos": 1, "vto": 3.542, "rs": 0.03646, "kp": 35.149, "rd": 0.0291, "rg": 6, "cgdmax": 2.70e-9, "cgdmin": 4.00e-11, "cjo": 4.76e-10, "is": 1.32e-12, "rb": 0.01, "tt": 2.305e-07, "cgs": 1.54e-09, "ksubthres": 0.1}
V_2N7000 = {"vdmos": 1, "rg": 3, "vto": 1.6, "rd": 0, "rs": 0.75, "rb": 0.14, "kp": 0.17, "mtriode": 1.25, "cgdmax": 80e-12, "cgdmin": 12e-12, "cgs": 50e-12, "cjo": 50e-12, "is": 0.04e-12}
V_BS170 = {"vdmos": 1, "vto": 1.824, "rg": 270, "rs": 1.572, "rd": 1.436, "rb": 0.768, "kp": 0.1233, "cgdmax": 20e-12, "cgdmin": 3e-12, "cgs": 28e-12, "cjo": 35e-12, "rds": 1.2e8, "is": 5e-12, "bv": 60, "ibv": 10e-6, "tt": 161.6e-9}
V_IRFZ44N = {"vdmos": 1, "rg": 1.94, "vto": 4, "rd": 5.0e-3, "rs": 0.0, "rb": 6.8e-3, "kp": 19, "cgdmax": 2.0e-9, "cgdmin": 0.08e-9, "cgs": 1.4e-9, "cjo": 0.9e-9, "is": 1.5e-12, "tt": 63e-9, "ksubthres": 0.1}
V_BS250P = {"vdmos": 1, "rg": 160, "vto": -3.193, "rs": 2.041, "rd": 0.697, "is": 2e-13, "kp": 0.277, "cjo": 105e-12, "pb": 1, "lambda": 1.2e-2, "rb": 0.309, "rds": 1.2e8, "cgdmax": 57e-12, "cgdmin": 5e-12, "cgs": 47e-12, "tt": 86.56e-9, "bv": 45, "ibv": 10e-6}
V_FDMC8462 = {"vdmos": 1, "rg": 1, "vto": 2.6, "rd": 5e-3, "rs": 0, "rb": 2e-3, "kp": 100, "mtriode": 2, "lambda": 0.08, "cgdmin": 150e-12, "cgdmax": 800e-12, "cgs": 1.7e-9, "cjo": 1e-9, "is": 200e-12, "n": 1.2, "ksubthres": 0.1}
V_SQ7002K = {"vdmos": 1, "kp": 0.46, "rs": 0.8751, "rg": 150, "vto": 1.8, "rds": 50e6, "lambda": 60e-3, "cgdmax": 20e-12, "cgdmin": 2e-12, "cgs": 17e-12, "tt": 500e-9, "a": 0.47, "is": 3.25e-9, "n": 1.744, "rb": 0.118608, "m": 0.348, "vj": 0.23, "cjo": 14e-12, "mtriode": 1}
V_KP301B = {"vdmos": 1, "kp": 200e-6, "mtriode": 2.5, "rs": 200, "rd": 100, "rg": 60, "vto": -4, "lambda": 0.03, "cgdmax": 1.5e-12, "cgdmin": 1e-12, "cgs": 1.5e-12, "tt": 720e-9, "is": 10e-9, "n": 1, "rb": 10, "m": 0.5, "vj": 1, "cjo": 10e-12}
V_QS = dict(V_IRF540, rq=0.2, vq=5, theta=0.05, subshift=0.1)
V_DN2540 = {"vdmos": 1, "rg": 1, "vto": -1.50, "kp": 0.82, "lambda": 8e-3, "rs": 0.30, "ksubthres": 0.11, "mtriode": 0.8, "rd": 10, "rb": 0.2, "bex": -1.9, "vtotc": -0.8e-3, "tksubthres1": 1e-3, "trs1": 3e-3, "trd1": 3e-3, "cgdmax": 60e-12, "cgdmin": 1e-12, "a": 0.1, "cgs": 60e-12, "cjo": 170e-12, "m": 0.75, "vj": 0.75, "is": 240e-12, "n": 1.4}


def vdmos_set():
    nch = [("irf540", V_IRF540, 10, 30), ("2n7000", V_2N7000, 5, 20), ("bs170", V_BS170, 5, 20), ("irfz44n", V_IRFZ44N, 10, 30), ("fdmc8462", V_FDMC8462, 8, 20), ("sq7002k", V_SQ7002K, 5, 20), ("qs", V_QS, 10, 30), ("dn2540", V_DN2540, 2, 20)]
    for key, card, vgmax, vdmax in nch:
        vgmin = -4 if key == "dn2540" else 0
        write(
            f"vdmos_{key}_transfer",
            f"VDMOS {key.upper()} transfer",
            f"{key.upper()} VDMOS card: Vds = {vdmax / 2} V through 0.1 Ohm, Vgs swept {vgmin}..{vgmax} V (subthreshold KSUBTHRES, RS/RD/RG).",
            [("VD", "vdc", ["DD", "0"], {"v": vdmax / 2}), ("RD", "res", ["DD", "D"], {"r": 0.1}), ("VG", "vdc", ["G", "0"], {"v": vgmax * 0.6}), ("M1", "nmos", ["D", "G", "0"], card)],
            [op(), dc("VG", vgmin, vgmax, (vgmax - vgmin) / 200)],
        )
        write(
            f"vdmos_{key}_output",
            f"VDMOS {key.upper()} output",
            f"{key.upper()} VDMOS card: Vgs = {vgmax} V, Vds swept -2..{vdmax} V through 0.1 Ohm (MTRIODE, LAMBDA, body diode in reverse).",
            [("VD", "vdc", ["DD", "0"], {"v": 1}), ("RD", "res", ["DD", "D"], {"r": 0.1}), ("VG", "vdc", ["G", "0"], {"v": vgmax}), ("M1", "nmos", ["D", "G", "0"], card)],
            [op(), dc("VD", -2, vdmax, vdmax / 100)],
        )
    for key, card in [("bs250p", V_BS250P), ("kp301b", V_KP301B)]:
        write(
            f"vdmos_{key}_pch",
            f"P-channel VDMOS {key.upper()}",
            f"{key.upper()} pchan VDMOS card: source at 10 V, 1 kOhm load, gate swept 0..10 V; AC at mid-swing.",
            [("VS", "vdc", ["S", "0"], {"v": 10}), ("VG", "vdc", ["G", "0"], {"v": 6}), ("RL", "res", ["D", "0"], {"r": 1000}), ("M1", "pmos", ["D", "G", "S"], card)],
            [op(), dc("VG", 0, 10, 0.05), ac("VG", 10, 1e9, 10)],
        )
    # body diode breakdown
    write(
        "vdmos_bs170_avalanche",
        "BS170 drain avalanche",
        "BS170 VDMOS card (body diode BV 60 V, IBV 10 uA, RDS): gate off, drain swept 0..70 V through 1 kOhm; body diode forward to -2 V.",
        [("VD", "vdc", ["DD", "0"], {"v": 30}), ("RD", "res", ["DD", "D"], {"r": 1000}), ("M1", "nmos", ["D", "0", "0"], V_BS170)],
        [op(), dc("VD", -3, 70, 0.25)],
    )
    # switching: gate charge (CGS, CGDMIN/CGDMAX/A), body diode TT/CJO
    for key, card, vdd, rl in [("irf540", V_IRF540, 50, 5), ("2n7000", V_2N7000, 20, 100), ("bs250p", V_BS250P, 20, 200)]:
        pch = key == "bs250p"
        parts = [
            ("VDD", "vdc", ["VDD", "0"], {"v": vdd}),
            ("VG", "vpulse", ["IN", "0"], {"v1": vdd if pch else 0, "v2": vdd - 10 if pch else 10, "delay": 1e-7, "rise": 1e-8, "fall": 1e-8, "width": 1e-6, "period": 2e-6}),
            ("RG", "res", ["IN", "G"], {"r": 50}),
        ]
        if pch:
            parts += [("RL", "res", ["D", "0"], {"r": rl}), ("M1", "pmos", ["D", "G", "VDD"], card)]
        else:
            parts += [("RL", "res", ["VDD", "D"], {"r": rl}), ("M1", "nmos", ["D", "G", "0"], card)]
        write(f"vdmos_{key}_switch", f"VDMOS {key.upper()} switching", f"{key.upper()} VDMOS card: 10 V gate pulse through 50 Ohm, {rl} Ohm load to {vdd} V (Miller plateau, CGDMAX/CGDMIN).", parts, [op(), tran(3e-6, 2e-9)])
    # body diode reverse recovery in a half bridge leg
    write(
        "vdmos_irf540_diode",
        "IRF540 body diode recovery",
        "IRF540 body diode (TT 230 ns, CJO, RB) switched from 2 A forward to 20 V reverse through 10 Ohm by a pulse source.",
        [("V1", "vpulse", ["IN", "0"], {"v1": -20, "v2": 20, "delay": 2e-7, "rise": 1e-8, "fall": 1e-8, "width": 1e-6, "period": 2e-6}), ("R1", "res", ["IN", "D"], {"r": 10}), ("M1", "nmos", ["D", "0", "0"], V_IRF540)],
        [op(), tran(2.5e-6, 2e-9)],
    )
    for tdeg in (-40, 125):
        write(
            f"vdmos_temp_{'m' if tdeg < 0 else ''}{abs(tdeg)}",
            f"VDMOS at {tdeg} C",
            f"IRF540, DN2540 (BEX, VTOTC, TKSUBTHRES1, TRS1/TRD1) and BS170 at TEMP = {tdeg} C, Vds 5 V through 1 Ohm, Vgs swept.",
            [
                ("VD", "vdc", ["DD", "0"], {"v": 5}),
                ("VG", "vdc", ["G", "0"], {"v": 4}),
                ("R1", "res", ["DD", "D1"], {"r": 1}),
                ("M1", "nmos", ["D1", "G", "0"], dict(V_IRF540, temp=tdeg)),
                ("R2", "res", ["DD", "D2"], {"r": 1}),
                ("M2", "nmos", ["D2", "G", "0"], dict(V_DN2540, temp=tdeg)),
                ("R3", "res", ["DD", "D3"], {"r": 1}),
                ("M3", "nmos", ["D3", "G", "0"], dict(V_BS170, temp=tdeg, tnom=50)),
            ],
            [op(), dc("VG", -3, 8, 0.05)],
        )


# ------------------------------------------------------------------ JFETs
# PSpice-only ALPHA/VK/ISR/NR/M dropped (ngspice's JFET has none of them)
J2N5457 = {"beta": 1.125e-3, "betatce": -0.5, "rd": 1, "rs": 1, "lambda": 2.3e-3, "vto": -1.372, "vtotc": -2.5e-3, "is": 181.3e-15, "n": 1, "xti": 3, "cgd": 4e-12, "pb": 0.5, "fc": 0.5, "cgs": 4.627e-12}
JJ310 = {"vto": -3.8366, "beta": 2.88371e-3, "betatce": -0.5, "lambda": 2.00998e-2, "rd": 1.53610, "rs": 1.53610, "cgs": 7.4e-12, "cgd": 6.2e-12, "pb": 7.58274e-1, "is": 4.189e-16, "xti": 3, "fc": 0.5, "n": 1}
JBF245A = {"vto": -2.20, "beta": 3.15e-3, "lambda": 8.86e-3, "rd": 300, "rs": 270, "is": 5.64e-15, "pb": 1, "fc": 0.5, "cgs": 3.85e-12, "cgd": 1.15e-12}
J2N5460 = {"is": 1.5e-12, "vto": 3.4, "vtotc": -3e-3, "beta": 1.0e-3, "lambda": 10e-3, "betatce": -0.5, "rd": 10, "rs": 10, "cgs": 5e-12, "cgd": 5e-12}  # pjf: vto is the p-channel value
JJ176 = {"vto": 2.3, "beta": 2.89414e-3, "betatce": -0.5, "lambda": 2.0e-2, "rd": 1.02409, "rs": 1.02409, "cgs": 1.0e-11, "cgd": 1.05e-11, "pb": 7.0586e-1, "is": 4.51393e-16, "xti": 3, "fc": 0.5, "n": 1}
JSYD = {"vto": -2.5, "beta": 2e-3, "lambda": 0.01, "b": 0.6, "pb": 0.8, "is": 1e-14, "n": 1.2, "cgs": 3e-12, "cgd": 1.5e-12, "fc": 0.5, "tcv": 2e-3, "bex": -1.2, "eg": 1.2, "area": 1.5}


def jfet_set():
    for key, ty, card, vds in [("2n5457", "njf", J2N5457, 10), ("j310", "njf", JJ310, 10), ("bf245a", "njf", JBF245A, 10), ("sydney", "njf", JSYD, 10), ("2n5460", "pjf", J2N5460, -10), ("j176", "pjf", JJ176, -10)]:
        vg = (-5, 0.5) if ty == "njf" else (-0.5, 5)
        write(
            f"jfet_{key}_transfer",
            f"JFET {key.upper()} transfer",
            f"{key.upper()} card: Vds = {vds} V through 10 Ohm, Vgs swept {vg[0]}..{vg[1]} V (into gate conduction).",
            [("VD", "vdc", ["DD", "0"], {"v": vds}), ("RD", "res", ["DD", "D"], {"r": 10}), ("VG", "vdc", ["G", "0"], {"v": 0}), ("J1", ty, ["D", "G", "0"], card)],
            [op(), dc("VG", vg[0], vg[1], 0.025)],
        )
        write(
            f"jfet_{key}_output",
            f"JFET {key.upper()} output",
            f"{key.upper()} card: Vgs = 0, Vds swept through 10 Ohm across both polarities (linear, saturation, inverse mode).",
            [("VD", "vdc", ["DD", "0"], {"v": vds / 2}), ("RD", "res", ["DD", "D"], {"r": 10}), ("J1", ty, ["D", "0", "0"], card)],
            [op(), dc("VD", -abs(vds) / 2, abs(vds), 0.05) if ty == "njf" else dc("VD", -abs(vds), abs(vds) / 2, 0.05)],
        )
    # source follower / common source with AC and transient
    for key, card in [("2n5457", J2N5457), ("j310", JJ310), ("sydney", JSYD)]:
        write(
            f"jfet_{key}_cs",
            f"JFET {key.upper()} amplifier",
            f"{key.upper()} card: self-biased common source (Rs 1 kOhm bypassed, Rd 4.7 kOhm to 15 V), 10 mV 10 kHz input; AC to 1 GHz and transient.",
            [
                ("VDD", "vdc", ["VDD", "0"], {"v": 15}),
                ("V1", "vsin", ["IN", "0"], {"amp": 0.01, "freq": 1e4, "phase": 90}),
                ("RG", "res", ["IN", "G"], {"r": 1e3}),
                ("RGG", "res", ["G", "0"], {"r": 1e6}),
                ("RD", "res", ["VDD", "D"], {"r": 4700}),
                ("J1", "njf", ["D", "G", "S"], card),
                ("RS", "res", ["S", "0"], {"r": 1000}),
                ("CS", "cap", ["S", "0"], {"c": 1e-5}),
            ],
            [op(), ac("V1", 10, 1e9, 10), tran(3e-4, 2e-7)],
        )
    write(
        "jfet_switch",
        "JFET analog switch",
        "J176 (pjf) and J310 (njf) cards switched by 0/-10 V and 0/+10 V gate pulses: gate charge CGS/CGD and gate conduction.",
        [
            ("VIN", "vdc", ["VIN", "0"], {"v": 1}),
            ("VGN", "vpulse", ["GN", "0"], {"v1": -10, "v2": 0.5, "delay": 1e-7, "rise": 1e-8, "fall": 1e-8, "width": 1e-6, "period": 2e-6}),
            ("RGN", "res", ["GN", "G1"], {"r": 1e3}),
            ("J1", "njf", ["VIN", "G1", "O1"], JJ310),
            ("RL1", "res", ["O1", "0"], {"r": 1e3}),
            ("VGP", "vpulse", ["GP", "0"], {"v1": 10, "v2": -0.5, "delay": 1e-7, "rise": 1e-8, "fall": 1e-8, "width": 1e-6, "period": 2e-6}),
            ("RGP", "res", ["GP", "G2"], {"r": 1e3}),
            ("J2", "pjf", ["VIN", "G2", "O2"], JJ176),
            ("RL2", "res", ["O2", "0"], {"r": 1e3}),
        ],
        [op(), tran(3e-6, 2e-9)],
    )
    for tdeg in (-40, 100):
        write(
            f"jfet_temp_{'m' if tdeg < 0 else ''}{abs(tdeg)}",
            f"JFETs at {tdeg} C",
            f"2N5457 (VTOTC, BETATCE, XTI), synthetic Sydney card (TCV, BEX, B) and 2N5460 at TEMP = {tdeg} C; Vgs swept.",
            [
                ("VD", "vdc", ["DD", "0"], {"v": 10}),
                ("VG", "vdc", ["G", "0"], {"v": -1}),
                ("R1", "res", ["DD", "D1"], {"r": 100}),
                ("J1", "njf", ["D1", "G", "0"], dict(J2N5457, temp=tdeg)),
                ("R2", "res", ["DD", "D2"], {"r": 100}),
                ("J2", "njf", ["D2", "G", "0"], dict(JSYD, temp=tdeg, tnom=40)),
                ("VDP", "vdc", ["DP", "0"], {"v": -10}),
                ("R3", "res", ["DP", "D3"], {"r": 100}),
                ("VGP", "vdc", ["GP", "0"], {"v": 1}),
                ("J3", "pjf", ["D3", "GP", "0"], dict(J2N5460, temp=tdeg)),
            ],
            [op(), dc("VG", -4, 0.5, 0.02)],
        )


if __name__ == "__main__":
    diode_set()
    bjt_set()
    mos_set()
    vdmos_set()
    jfet_set()
