"""Tests for the zener / TVS, capacitor and MOSFET rules of index.py (catalog clean-up 2026-11-11) and their in-place use
in rekind_rules.py. Run: python -I tools/model-index/test_rekind_rules.py

Every case is a real catalog entry that was filed under the wrong kind (zeners and TVS as diodes, AVX tantalum as
diodes, Infineon MOSFETs as other), or a neighbour that must keep its kind.
"""
import importlib.util
import os
import unittest
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))


def _load(name):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


IX = _load("index")
RR = _load("rekind_rules")


def kind(name, pins, inner=(), header="", el=None, hint=""):
    return IX.classify_subckt(name, pins.split(), set(inner), header, Counter(el or {}), hint)


ZENER_BODY = """.SUBCKT {name} 1 2
*        Terminals    A   K
D1 1 2 DF
DZ 3 1 DR
VZ 2 3 7.65
.MODEL DF D ( IS=20.6p RS=33.0 N=1.10 CJO=39.7p VJ=0.750 M=0.330 TT=50.1n )
.MODEL DR D ( IS=4.12f RS=4.11 N=3.00 )
.ENDS
"""

TANTALUM = """.SUBCKT TACH226K004R 1 9
Lesl 1 2 4.000000e-010
Rels 1 2 10
Rp 2 9 5.000000e+006
Dp 9 2 DFWD
R1 2 3 RMOD1 1.722624e+000
C1 2 3 CMOD1 2.760275e-005
R2 3 4 RMOD2 4.884145e-001
C2 4 9 CMOD2 7.103245e-007
R3 4 5 RMOD3 5.035311e-001
C3 5 9 CMOD3 1.420649e-006
.MODEL CMOD1 CAP (T_MEASURED=25 TC1=1.463615e-003)
.MODEL DFWD D (RS=0.1 IS=8e-13 N=2.5 XTI=0 EG=0.1)
.ENDS
"""


class Zeners(unittest.TestCase):
    def test_zener_subcircuits_of_plain_diodes(self):
        # KiCad Diode/zener.lib and Central CMZ5334B_SERIES.LIB: D1 / DZ / VZ, only plain D models inside
        self.assertEqual(kind("CMZ5334B", "1 2", {"diode"}), "zener")
        self.assertEqual(kind("mm3z3v3t1g", "1 2", {"diode"}), "zener")
        self.assertEqual(kind("szmmsz5235bt1g", "1 2", {"diode"}), "zener")
        # no family in the name: the PSpice Model Editor lines above it say so
        self.assertEqual(kind("DI_ZM4742A", "1 2", {"diode"}, hint="SRC=ZM4742A;DI_ZM4742A;Diodes;Zener 10V-50V; 12.0V 1.00W SYM=HZEN"), "zener")
        self.assertEqual(kind("CMHZ4697", "1 2", {"diode"}, hint="SYM=HZEN"), "zener")

    def test_tvs_subcircuits_are_filed_with_the_zeners(self):
        for n in ("tpsma16a", "smf24at1", "1pmt12at3", "3smc22ca", "p6smb11tvs", "TVSP_DO-214AA_824520162", "sa5_0a", "esd7004mutag", "nup2105l-tvs"):
            self.assertEqual(kind(n, "1 2", {"diode"}), "zener", n)

    def test_rectifiers_and_signal_diodes_stay_diodes(self):
        for n in ("1N4007", "1N4148", "P600J", "SA157", "DI_10A02", "BYV26C", "MUR460"):
            self.assertEqual(kind(n, "1 2", {"diode"}), "diode", n)
        # a schottky inside is not a zener, a 3-pin ESD array keeps its kind
        self.assertEqual(kind("smf24at1", "1 2", {"schottky"}), "schottky")
        self.assertNotEqual(kind("esd1913", "1 2 3", {"diode"}), "zener")


class Capacitors(unittest.TestCase):
    def test_tantalum_rc_ladder_with_a_leakage_diode_is_not_a_diode(self):
        el = {"l": 1, "r": 8, "c": 6, "d": 1}
        self.assertEqual(kind("TACH226K004R", "1 9", {"diode"}, el=el), "other")
        self.assertEqual(kind("TPSW476K010R0125_IC", "1 2", {"diode"}, el=el), "other")

    def test_a_diode_with_its_junction_capacitor_stays_a_diode(self):
        # Micro-Cap On_Semi.lib D1N4148/27C: one D and one C
        self.assertEqual(kind("D1N4148/27C", "1 2", {"diode"}, el={"d": 1, "c": 1}), "diode")
        # an active RC model (Microsemi UMX5601 PIN diode: G and E sources) is not a capacitor
        self.assertFalse(IX.capacitor_body(Counter({"c": 8, "l": 1, "r": 15, "g": 4, "e": 2, "v": 2, "d": 1})))


class Mosfets(unittest.TestCase):
    def test_infineon_models_called_through_x_cards(self):
        self.assertEqual(kind("IMZA65R027M1H", "drain gate source source_k Tj Tcase"), "nmos")
        self.assertEqual(kind("BSC010N04LS6", "drain gate source Tj Tcase"), "nmos")
        self.assertEqual(kind("IPT60R022S7", "drain gate source source_sense Tj Tcase"), "nmos")

    def test_polarity(self):
        # CoolMOS P7 is N-channel (the P7 is the family), sky130 sizes (W1p65) are not a P
        self.assertEqual(kind("IPU80R600P7_L1", "drain gate source"), "nmos")
        self.assertEqual(kind("sky130_fd_pr__rf_nfet_01v8_aM02W1p65L0p15", "d g s b"), "nmos")
        self.assertEqual(kind("sky130_fd_pr__rf_pfet_01v8_aM02W1p65L0p15", "d g s b"), "pmos")
        # Infineon SIPMOS / OptiMOS-P P-channel
        self.assertEqual(kind("BSL207SP", "drain gate source"), "pmos")
        self.assertEqual(kind("SPU08P06P_L1", "drain gate source"), "pmos")
        self.assertEqual(kind("ISP650P06NM", "drain gate source"), "pmos")

    def test_not_a_single_mosfet(self):
        self.assertFalse(IX.mosfet_pins("drain1 gate1 source1 drain2 gate2 source2".split()))
        self.assertFalse(IX.mosfet_pins("d g s vcc vee".split()))
        self.assertFalse(IX.mosfet_pins("d di g gi s si".split()))
        self.assertFalse(IX.mosfet_pins("th tl".split()))
        self.assertEqual(kind("BSC0911ND_L1", "VIN VSWH GND GATEH GATEL", {"nmos"}), "other")


class InPlace(unittest.TestCase):
    """rekind_rules.decide on the source text of an entry."""

    def entry(self, text, name, kind_, pins, typ="subckt"):
        info = RR.index_text(text)
        e = {"id": "x", "mpn": name, "kind": kind_, "pins": pins, "type": typ, "line": 1, "description": ""}
        return RR.decide(e, RR.features(info, e), info)

    def test_zener_from_text(self):
        # DI_ZM4742A (KiCad Diode/zener.lib): no zener family in the name, the comment block above says it
        text = "*SRC=ZM4742A;DI_ZM4742A;Diodes;Zener 10V-50V; 12.0V 1.00W" + chr(10) + "*SYM=HZEN" + chr(10) + ZENER_BODY.format(name="DI_ZM4742A")
        info = RR.index_text(text)
        e = {"id": "x", "mpn": "DI_ZM4742A", "kind": "diode", "pins": ["1", "2"], "type": "subckt", "line": 3, "description": ""}
        self.assertEqual(RR.decide(e, RR.features(info, e), info), ("zener", "zener / TVS in the comment above"))
        # the same subcircuit without the comment block stays a diode
        info = RR.index_text(ZENER_BODY.format(name="DI_ZM4742A"))
        e["line"] = 1
        self.assertIsNone(RR.decide(e, RR.features(info, e), info))

    def test_tantalum_from_text(self):
        self.assertEqual(self.entry(TANTALUM, "TACH226K004R", "diode", ["1", "9"])[0], "other")

    def test_mosfet_polarity_from_the_inner_model(self):
        text = """.SUBCKT SI2301 drain gate source
X1 drain gate source SI2301_core
.ENDS
.SUBCKT SI2301_core d g s
M1 d g s s PCH W=1u L=1u
.MODEL PCH PMOS (VTO=-1)
.ENDS
"""
        d = self.entry(text, "SI2301", "other", ["drain", "gate", "source"])
        self.assertEqual(d[0], "pmos")
        self.assertIn("transistor model", d[1])


class CurrentSense(unittest.TestCase):
    """Current-sense amplifiers (fixed-gain or resistor-set difference amplifiers for a shunt, datasheets of TI INA19x /
    21x / 24x / 28x / 29x / 30x, ADI AD821x / AD841x, Maxim MAX43xx / MAX99xx, LT LT610x) have op-amp-like pin names, so
    index.py filed many under opamp. The op-amp bench measured their fixed gain as the open-loop gain (INA293A1: 26.0 dB =
    20 V/V, its A1 gain) and the smoke bench's follower did not converge (edge-m01, 28 Nov). They are `other` (F2)."""

    def test_current_sense_amplifiers_are_not_opamps(self):
        for n, pins in (("INA293A1", "IN+ IN- VS GND OUT"), ("INA199A1", "IN+ IN- V+ GND OUT REF"), ("INA210", "IN+ IN- V+ GND OUT REF"),
                        ("INA241A1", "IN+ IN- VS OUT GND REF1 REF2"), ("INA281A1", "IN+ IN- VS GND OUT"), ("INA139", "IN+ IN- V+ GND OUT"),
                        ("AD8418", "1 2 3 4 5 6 7"), ("MAX4372T", "1 2 3 4 5"), ("LT6105", "1 2 3 4 5 6")):
            self.assertEqual(kind(n, pins), "other", n)

    def test_opamps_and_instrumentation_amplifiers_keep_their_kind(self):
        # INA2132 is a dual difference amplifier, AD8221 / INA128 instrumentation amplifiers, MAX9924 a VR sensor interface,
        # MAX9921 a Hall sensor interface: none is a current-sense amplifier
        for n in ("INA2132", "INA128", "INA333", "INA826", "OPA2333", "LT1028", "AD8221", "AD8411", "MAX4239", "MAX9921", "MAX9924", "LTC6090"):
            self.assertIsNone(IX.CURRENT_SENSE_NAME.match(n), n)
        self.assertEqual(kind("OPA2333", "IN+ IN- V+ V- OUT"), "opamp")
        self.assertEqual(kind("INA2132", "1 2 3 4 5 8 9"), "opamp")

    def test_in_place_move_of_a_catalog_entry(self):
        e = {"id": "a2ff469ea82d872a", "mpn": "INA293A1", "kind": "opamp", "pins": ["IN+", "IN-", "VS", "GND", "OUT"], "type": "subckt", "line": 1, "description": ""}
        d = RR.decide(e, None, None)
        self.assertEqual(d[0], "other")
        self.assertIn("current-sense amplifier", d[1])
        self.assertTrue(RR.wanted(e))
        self.assertFalse(RR.wanted({**e, "mpn": "OPA2333"}))
        self.assertFalse(RR.wanted({**e, "kind": "comparator"}))


if __name__ == "__main__":
    unittest.main()
