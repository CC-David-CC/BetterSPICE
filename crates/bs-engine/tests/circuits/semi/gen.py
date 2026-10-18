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


if __name__ == "__main__":
    diode_set()
    bjt_set()
