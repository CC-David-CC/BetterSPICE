"""Tests for the zener / TVS, capacitor and MOSFET rules of index.py (catalog clean-up 2026-11-11) and their in-place use
in rekind_rules.py. Run: python -I tools/model-index/test_rekind_rules.py

Every case is a real catalog entry that was filed under the wrong kind (zeners and TVS as diodes, AVX tantalum as
diodes, Infineon MOSFETs as other), or a neighbour that must keep its kind.
"""
import importlib.util
import json
import os
import re
import tempfile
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


# A single-channel Vishay MOSFET names its channel in the last digit of the base number: even = N-channel, odd =
# P-channel (Si2302 N / Si2301 P, SiR402 N / SiA433 P, Si7160 N / Si7145 P). The Si49xx / Si69xx / Si75xx / Si94xx /
# Si99xx dual and complementary families do not follow it; they and every non-Si part number return None here.
_VISHAY_SINGLE = re.compile(r"^(SI\d{4}|SI[A-Z]\d{3})(?!\d)")


def vishay_channel(mpn):
    """The channel a single-channel Vishay MOSFET part number names, or None when the number is not of that kind."""
    m = _VISHAY_SINGLE.match((mpn or "").upper())
    if not m:
        return None
    return "pmos" if int(m.group(1)[-1]) % 2 else "nmos"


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

class K1VishayWrappers(unittest.TestCase):
    """K1 (catalog kind fixes): the Micro-Cap 12 Vishay MOSFETs are wrappers that hold only X cards, the transistor sits in
    a sibling `_mos` subckt defined after the wrapper. index.py's name rule filed four SI…DP as pmos (the Vishay package
    code DP read as P-channel) and two SiA…EDJ as nmos (no P-channel signal, nmos default). The channel is the first
    transistor (M1) of the subckt the wrapper's first X card reaches; M2 is the D=S body/capacitance trick.

    The blocks are the real ones from microcap-12/vishaymosfet.lib at the line the catalog entry points at. The .MODEL
    parameter tails are trimmed (the channel evidence is the model type); the subckt headers, X cards and M cards are
    verbatim."""

    SI7160DP = """.subckt  Si7160DP d g s
x1 d g s Si7160DP_mos
x2 s d   Si7160DP_schottky
.ends Si7160DP
.SUBCKT Si7160DP_mos D G S
M1  3  GX S S NMOS W=4666550u L=0.25u
M2  S  GX S D PMOS W=4666550u L=0.25u
.MODEL  NMOS       NMOS ( LEVEL  = 3 )
.MODEL  PMOS       PMOS ( LEVEL  = 3 )
.ENDS Si7160DP_mos
"""
    SI7374DP = """.subckt  Si7374DP d g s
x1 d g s Si7374DP_mos
x2 s d   Si7374DP_schottky
.ends Si7374DP
.SUBCKT Si7374DP_mos D G S
M1  3  GX S S NMOS W=10133080u L=0.25u
M2  S  GX S D PMOS W=10133080u L=0.23u
.MODEL  NMOS       NMOS ( LEVEL  = 3 )
.MODEL  PMOS       PMOS ( LEVEL  = 3 )
.ENDS Si7374DP_mos
"""
    SI7748DP = """.SUBCKT Si7748DP D G S
X1 D G S Si7748DP_MOS
X2 S D   Si7748DP_SCHOTTKY
.ENDS Si7748DP
.SUBCKT Si7748DP_MOS D G S
M1 3 GX S S NMOS W= 3585770u L= 0.25u
M2 S GX S D PMOS W= 3585770u L= 3.799e-07
.MODEL NMOS NMOS ( LEVEL = 3 )
.MODEL PMOS PMOS ( LEVEL = 3 )
.ENDS Si7748DP_MOS
"""
    SI7774DP = """.SUBCKT Si7774DP D G S
X1 D G S Si7774DP_nmos
X2 S D   Si7774DP_schottky
.ENDS Si7774DP
.SUBCKT Si7774DP_nmos D G S
M1 3 GX S S NMOS W= 6589169u L= 0.25u
M2 S GX S D PMOS W= 6589169u L= 2.54e-07
.MODEL NMOS NMOS ( LEVEL = 3 )
.MODEL PMOS PMOS ( LEVEL = 3 )
.ENDS Si7774DP_nmos
"""
    SIA433EDJ = """.SUBCKT SiA433EDJ D G S
x1  D G S SiA433EDJ_mos
x2  G S     SiA433EDJ_esd
.ENDS  SiA433EDJ
.SUBCKT SiA433EDJ_mos D G S
M1 3 GX S S PMOS W= 2832500u L= 0.25u
M2 S GX S D NMOS W= 2832500u L= 1.168e-07
.MODEL PMOS PMOS ( LEVEL = 3 )
.MODEL NMOS NMOS ( LEVEL = 3 )
.ENDS SiA433EDJ_mos
"""
    SIA923EDJ = """.SUBCKT SiA923EDJ D G S
x1  D G S SiA923EDJ_mos
x2  G S    SiA923EDJ_esd
.ENDS  SiA923EDJ
.SUBCKT SiA923EDJ_mos D G S
M1 3 GX S S PMOS W= 790000u L= 0.25u
M2 S GX S D NMOS W= 790000u L= 4.893e-07
.MODEL PMOS PMOS ( LEVEL = 3 )
.MODEL NMOS NMOS ( LEVEL = 3 )
.ENDS SiA923EDJ_mos
"""
    # Si2301BDS is the P-channel neighbour with the transistor in its own body (M1 PMOS, line 2243), filed pmos: the
    # control that the new check does not flag a correct part.
    SI2301BDS = """.SUBCKT Si2301BDS 4 1 2
M1  3 1 2 2 PMOS W=323966u L=0.40u
M2  2 1 2 4 NMOS W=323966u L=0.60u
.MODEL  PMOS       PMOS (  LEVEL  = 3 )
.MODEL  NMOS       NMOS (  LEVEL  = 3 )
.ENDS
"""
    # Si7501DN is a complementary N+P pair in one package: the wrapper instantiates Si7501P (M1 PMOS) and Si7501N (M1
    # NMOS), with the file's own `*P-CH` / `*N-CH` comments. Either channel is half the part, so a first-X move would be
    # arbitrary; it is the wrapper the rule must leave alone.
    SI7501DN = """.SUBCKT Si7501DN 6 2 1 5 4
X1 6 2 1 Si7501P
X2 6 5 4 Si7501N
.ENDS Si7501DN
.SUBCKT Si7501P 4 1 2
M1  3 1 2 2 PMOS W=1171412u L=0.25u
M2  2 1 2 4 NMOS W=1171412u L=0.55u
.MODEL  PMOS       PMOS  ( LEVEL  = 3 )
.MODEL  NMOS       NMOS  ( LEVEL  = 3 )
.ENDS Si7501P
.SUBCKT Si7501N 4 1 2
M1  3 1 2 2 NMOS W=860799u L=0.25u
M2  2 1 2 4 PMOS W=860799u L=0.34u
.MODEL  NMOS       NMOS  ( LEVEL  = 3 )
.MODEL  PMOS       PMOS  ( LEVEL  = 3 )
.ENDS Si7501N
"""

    SIX = (SI7160DP, SI7374DP, SI7748DP, SI7774DP, SIA433EDJ, SIA923EDJ)

    def scan(self, text):
        """The indexer on a temp library file at the catalog's path, as a full re-index sees it."""
        d = tempfile.mkdtemp(prefix="bs-k1-")
        try:
            os.makedirs(os.path.join(d, "microcap-12"))
            p = os.path.join(d, "microcap-12", "vishaymosfet.lib")
            with open(p, "w", encoding="utf-8") as fh:
                fh.write(text)
            out, st = [], Counter()
            IX.scan_file("raw", d, p, out, st)
            return {e["mpn"]: e["kind"] for e in out}
        finally:
            import shutil
            shutil.rmtree(d, ignore_errors=True)

    def test_vishay_wrappers_file_the_channel_of_their_inner_transistor(self):
        k = self.scan("".join(self.SIX))
        self.assertEqual(k["Si7160DP"], "nmos")   # N-channel 30 V, M1 NMOS
        self.assertEqual(k["Si7374DP"], "nmos")
        self.assertEqual(k["Si7748DP"], "nmos")
        self.assertEqual(k["Si7774DP"], "nmos")
        self.assertEqual(k["SiA433EDJ"], "pmos")  # P-channel 20 V, M1 PMOS
        self.assertEqual(k["SiA923EDJ"], "pmos")  # dual P-channel 20 V

    def test_complementary_wrapper_files_other(self):
        # Si7501DN is a complementary N+P dual (X1 -> Si7501P, M1 PMOS; X2 -> Si7501N, M1 NMOS, 5 pins): both channels
        # are in one model, so its kind is `other`, the catalog's kind for a multi-transistor package (K1b). K1's guard
        # left the residual `nmos` the name rule gave it; the rule now decides it, on the index pass and in place.
        k = self.scan(self.SI7501DN)
        self.assertEqual(k["Si7501DN"], "other")

    def test_planted_wrong_kind_mosfet_entry_is_caught(self):
        info = RR.index_text(self.SI7160DP)
        e = {"id": "x", "mpn": "Si7160DP", "kind": "pmos", "pins": ["d", "g", "s"], "type": "subckt", "line": 1, "description": ""}
        self.assertTrue(RR.wanted(e), "a wrong-kind nmos/pmos entry is not examined at all")
        d = RR.decide(e, RR.features(info, e), info)
        self.assertIsNotNone(d, "the planted pmos-kind N-channel entry was not caught")
        self.assertEqual(d[0], "nmos")
        self.assertIn("transistor model", d[1])
        # the same text filed with its right kind does not move
        self.assertIsNone(RR.decide({**e, "kind": "nmos"}, RR.features(info, e), info))
        # a correct P-channel neighbour of the same library file (M1 PMOS in its own body) does not move
        info2 = RR.index_text(self.SI2301BDS)
        e2 = {"id": "y", "mpn": "Si2301BDS", "kind": "pmos", "pins": ["1", "2", "3", "4"], "type": "subckt", "line": 1, "description": ""}
        self.assertIsNone(RR.decide(e2, RR.features(info2, e2), info2))

    def test_first_transistor_polarity_through_the_wrapper(self):
        for text, name, want in ((self.SI7160DP, "Si7160DP", "nmos"), (self.SI7374DP, "Si7374DP", "nmos"),
                                 (self.SI7748DP, "Si7748DP", "nmos"), (self.SI7774DP, "Si7774DP", "nmos"),
                                 (self.SIA433EDJ, "SiA433EDJ", "pmos"), (self.SIA923EDJ, "SiA923EDJ", "pmos")):
            info = RR.index_text(text)
            e = {"id": "x", "mpn": name, "kind": "other", "pins": ["d", "g", "s"], "type": "subckt", "line": 1, "description": ""}
            self.assertEqual(RR.polarity(info, RR.features(info, e), name), (want, "its transistor model"), name)

    def test_lt1797_is_an_op_amp(self):
        # linear.lib:21989, a 5-terminal 10 MHz rail-to-rail op amp (INP/INN/VDD/VSS/OUTP, class-AB output stage)
        e = {"id": "fdfcbc30303d41c4", "mpn": "LT1797", "kind": "regulator", "pins": ["3", "4", "5", "2", "1"],
             "type": "subckt", "file": "microcap-12/linear.lib", "line": 21989, "description": ""}
        self.assertEqual(IX.apply_kind_overrides([e], os.path.join(HERE, "kind-overrides.json")), 1)
        self.assertEqual(e["kind"], "opamp")
        with open(os.path.join(HERE, "audit", "regulator.json"), encoding="utf-8") as fh:
            audit = json.load(fh)
        again = [x for x in audit.get("rekind") or [] if x.get("id") == e["id"] and x.get("to") == "comparator"]
        self.assertEqual(again, [], "the model audit would re-send LT1797 to comparator after the index override")
        # and the audit's own comparator name family must not name it either (audit_ics_specs.py CMP_RE)
        SPECS = _load("audit_ics_specs")
        self.assertFalse(SPECS.is_cmp("LT1797"))


class K1bFollowUps(unittest.TestCase):
    """K1b, the four K1 follow-ups: (a) jellybeans.json lists LT1797 as an op amp; (b) the six complementary N+P duals
    are `other` (K1's rule refused them); (c) the LT1797 override is part-keyed and survives a line shift; (d) each audit
    file's counts.rekinded_out snapshot equals its own rekind list.

    Every block below is a real one from `microcap-12/vishaymosfet.lib` at the line its catalog entry points at (the
    installed library; the same text as the repo retire copy). The body lines that carry no kind evidence (R/C/DBD/RTEMP)
    and the `.MODEL` parameter tails are trimmed; the subckt headers, X cards, M cards and `.MODEL` type lines are
    verbatim, as in K1VishayWrappers."""

    # Si7501DN :13672: X1 -> Si7501P (:13677, M1 PMOS), X2 -> Si7501N (:13703, M1 NMOS). One 5-pin package, both
    # channels in one model, so the kind is `other` (the catalog's SUD50NP04-77P precedent, not a new kind).
    SI7501DN = """.SUBCKT Si7501DN 6 2 1 5 4
X1 6 2 1 Si7501P
X2 6 5 4 Si7501N
.ENDS Si7501DN
.SUBCKT Si7501P 4 1 2
M1  3 1 2 2 PMOS W=1171412u L=0.25u
M2  2 1 2 4 NMOS W=1171412u L=0.55u
.MODEL  PMOS       PMOS  ( LEVEL  = 3 )
.MODEL  NMOS       NMOS  ( LEVEL  = 3 )
.ENDS Si7501P
.SUBCKT Si7501N 4 1 2
M1  3 1 2 2 NMOS W=860799u L=0.25u
M2  2 1 2 4 PMOS W=860799u L=0.34u
.MODEL  NMOS       NMOS  ( LEVEL  = 3 )
.MODEL  PMOS       PMOS  ( LEVEL  = 3 )
.ENDS Si7501N
"""
    # Si3850ADV :21346 -> Si3850N (M1 NMOS) + Si3850P (M1 PMOS). The file defines the pair twice (:4145/:4171 and
    # :21351/:21380); both copies give the same channels and index.py's sibling map is last-definition-wins, so the
    # duplicate does not change the answer.
    SI3850ADV = """.SUBCKT Si3850ADV D G1 S1 G2 S2
X1 D G1 S1 Si3850N
X2 D G2 S2 Si3850P
.ENDS Si3850ADV
.SUBCKT Si3850N 4 1 2
M1  3 1 2 2 NMOS W=49082u L=0.3u
M2  2 1 2 4 PMOS W=49082u L=0.5u
.MODEL  NMOS      NMOS ( LEVEL = 3 )
.MODEL  PMOS     PMOS ( LEVEL  = 3 )
.ENDS Si3850N
.SUBCKT Si3850P 4 1 2
M1  3 1 2 2 PMOS W=49082u L=0.5u
M2  2 1 2 4 NMOS W=49082u L=1.3u
.MODEL  PMOS     PMOS ( LEVEL  = 3 )
.MODEL  NMOS     NMOS ( LEVEL  = 3 )
.ENDS Si3850P
"""
    # Si3850DV :4140: the same two siblings, X1 -> Si3850N, X2 -> Si3850P.
    SI3850DV = """.SUBCKT Si3850DV 2 1 6 3 4
X1 2 1 6 Si3850N
X2 2 3 4 Si3850P
.ENDS Si3850DV
.SUBCKT Si3850N 4 1 2
M1  3 1 2 2 NMOS W=49082u L=0.3u
M2  2 1 2 4 PMOS W=49082u L=0.5u
.MODEL  NMOS      NMOS ( LEVEL = 3 )
.MODEL  PMOS     PMOS ( LEVEL  = 3 )
.ENDS Si3850N
.SUBCKT Si3850P 4 1 2
M1  3 1 2 2 PMOS W=49082u L=0.5u
M2  2 1 2 4 NMOS W=49082u L=1.3u
.MODEL  PMOS     PMOS ( LEVEL  = 3 )
.MODEL  NMOS     NMOS ( LEVEL  = 3 )
.ENDS Si3850P
"""
    # Si4500BDY :6569 -> Si4500N (:6574, M1 NMOS) + Si4500P (:6600, M1 PMOS)
    SI4500BDY = """.SUBCKT Si4500BDY D G1 S1 G2 S2
X1 D G1 S1 Si4500N
X2 D G2 S2 Si4500P
.ENDS Si4500BDY
.SUBCKT Si4500N D G S
M1  3 G S S NMOS W=1184119u L=0.25u
M2  S G S D PMOS W=1184119u L=0.40u
.MODEL  NMOS       NMOS ( LEVEL  = 3 )
.MODEL  PMOS       PMOS ( LEVEL  = 3 )
.ENDS Si4500N
.SUBCKT Si4500P D G S
M1  3 G S S PMOS W=698305u L=0.25u
M2  S G S D NMOS W=698305u L=0.40u
.MODEL  PMOS       PMOS  ( LEVEL  = 3 )
.MODEL  NMOS       NMOS  ( LEVEL  = 3 )
.ENDS Si4500P
"""
    # Si4501ADY :6629 -> Si4501N (:6634, M1 NMOS) + Si4501P (:6660, M1 PMOS)
    SI4501ADY = """.SUBCKT Si4501ADY D G1 S1 G2 S2
X1 D G1 S1 Si4501N
X2 D G2 S2 Si4501P
.ENDS Si4501ADY
.SUBCKT Si4501N D G S
M1  3 G S S NMOS W=2119936u L=0.50u
M2  S G S D PMOS W=2119936u L=0.60u
.MODEL  NMOS        NMOS ( LEVEL  = 3 )
.MODEL  PMOS        PMOS ( LEVEL  = 3 )
.ENDS Si4501N
.SUBCKT Si4501P D G S
M1  3 G S S PMOS W=581570u L=0.50u
M2  S G S D NMOS W=581570u L=1.10u
.MODEL  PMOS        PMOS ( LEVEL  = 3 )
.MODEL  NMOS        NMOS ( LEVEL  = 3 )
.ENDS Si4501P
"""
    # Si4544DY :6985 -> Si4544N (:6990, M1 NMOS) + Si4544P (:7016, M1 PMOS)
    SI4544DY = """.SUBCKT Si4544DY D G1 S1 G2 S2
X1 D G1 S1 Si4544N
X2 D G2 S2 Si4544P
.ENDS Si4544DY
.SUBCKT Si4544N D G S
M1  3 G S S NMOS W=828290u L=0.5u
M2  S G S D PMOS W=828290u L=0.7u
.MODEL  NMOS       NMOS ( LEVEL  = 3 )
.MODEL  PMOS       PMOS ( LEVEL  = 3 )
.ENDS Si4544N
.SUBCKT Si4544P D G S
M1  3 G S S PMOS W=828290u L=0.5u
M2  S G S D NMOS W=828290u L=1.1u
.MODEL  PMOS        PMOS ( LEVEL  = 3 )
.MODEL  NMOS        NMOS ( LEVEL  = 3 )
.ENDS Si4544P
"""
    # Control, same complementary shape already filed `other` (name rule: no MOSFET prefix): SUD50NP04-77P :30355
    SUD50NP04_77P = """.SUBCKT SUD50NP04-77P D G1 S1 G2 S2
X1 D G1 S1 SUD50NP04-77P_N
X2 D G2 S2 SUD50NP04-77P_P
.ENDS SUD50NP04-77P
.SUBCKT SUD50NP04-77P_N D G S
M1  3  GX S S NMOS W=946643u L=0.25u
M2  S  GX S D PMOS W=946643u L=0.34u
.MODEL  NMOS        NMOS ( LEVEL  = 3 )
.MODEL  PMOS        PMOS ( LEVEL  = 3 )
.ENDS SUD50NP04-77P_N
.SUBCKT SUD50NP04-77P_P D G S
M1  3  GX S S PMOS W=3800000u L=0.25u
M2  S  GX S D NMOS W=3800000u L=0.38u
.MODEL  PMOS        PMOS ( LEVEL  = 3 )
.MODEL  NMOS        NMOS ( LEVEL  = 3 )
.ENDS SUD50NP04-77P_P
"""
    # Control, dual N-channel wrapper: Si7980DP :35941 -> Si7980DPC1 (:35947, M1 NMOS) and Si7980DPC2 (:35975) ->
    # Si7980DPC2_MOS (:35979, M1 NMOS). Both channels NMOS, so K1's single-channel rule files it nmos and K1b keeps it.
    SI7980DP = """.SUBCKT Si7980DP D1 G1 S1_D2 G2 S2
X1    D1    G1 S1_D2 Si7980DPC1
X2    S1_D2 G2 S2    Si7980DPC2
XSDC2 S2    S1_D2    Si7980DPC2_SCHOTTKY
.ENDS Si7980DP
.SUBCKT Si7980DPC1 D G S
M1 3 GX S S NMOS W= 1493296u L= 0.25u
M2 S GX S D PMOS W= 1493296u L= 2.296e-07
.MODEL NMOS NMOS ( LEVEL = 3 )
.MODEL PMOS PMOS ( LEVEL = 3 )
.ENDS Si7980DPC1
.SUBCKT  Si7980DPC2 D G S
X1 D G S Si7980DPC2_MOS
X2 S D   Si7980DPC2_SCHOTTKY
.ENDS Si7980DPC2
.SUBCKT Si7980DPC2_MOS D G S
M1 3 GX S S NMOS W= 1839954u L= 0.25u
M2 S GX S D PMOS W= 1839954u L= 2.515e-07
.MODEL NMOS NMOS ( LEVEL = 3 )
.MODEL PMOS PMOS ( LEVEL = 3 )
.ENDS Si7980DPC2_MOS
"""
    SIX = (("Si7501DN", "6 2 1 5 4", SI7501DN), ("Si3850ADV", "D G1 S1 G2 S2", SI3850ADV),
           ("Si3850DV", "2 1 6 3 4", SI3850DV), ("Si4500BDY", "D G1 S1 G2 S2", SI4500BDY),
           ("Si4501ADY", "D G1 S1 G2 S2", SI4501ADY), ("Si4544DY", "D G1 S1 G2 S2", SI4544DY))

    def scan(self, text):
        """index.py on a temp library file at the catalog's path (K1VishayWrappers.scan, returning the entries)."""
        d = tempfile.mkdtemp(prefix="bs-k1b-")
        try:
            os.makedirs(os.path.join(d, "microcap-12"))
            p = os.path.join(d, "microcap-12", "vishaymosfet.lib")
            with open(p, "w", encoding="utf-8") as fh:
                fh.write(text)
            out, st = [], Counter()
            IX.scan_file("raw", d, p, out, st)
            return {e["mpn"]: e for e in out}
        finally:
            import shutil
            shutil.rmtree(d, ignore_errors=True)

    def test_complementary_duals_file_other(self):
        e = self.scan("".join(text for _, _, text in self.SIX) + self.SUD50NP04_77P + self.SI7980DP)
        for name, _, _ in self.SIX:
            self.assertEqual(e[name]["kind"], "other", name)
            # a kind `other` can become a fragment where `nmos` could not (is_fragment): the six are plain parts
            self.assertNotIn("_frag", e[name], name)
        self.assertEqual(e["SUD50NP04-77P"]["kind"], "other")  # the same shape already `other`: rule and catalog agree
        self.assertEqual(e["Si7980DP"]["kind"], "nmos")        # dual N-channel: both channels NMOS, not complementary
        # a rule, not six line-dependent id overrides: the six are not in the correction file at all
        with open(os.path.join(HERE, "kind-overrides.json"), encoding="utf-8") as fh:
            ovj = json.load(fh)
        by_part = {k.upper() for k in (ovj.get("by_part") or {})}
        ov_mpns = {(o.get("mpn") or "").upper() for o in (ovj.get("overrides") or {}).values()}
        for name, _, _ in self.SIX:
            self.assertNotIn(name.upper(), by_part, name)
            self.assertNotIn(name.upper(), ov_mpns, name)

    def test_complementary_dual_in_place(self):
        for name, pins, text in self.SIX:
            info = RR.index_text(text)
            e = {"id": "x", "mpn": name, "kind": "nmos", "pins": pins.split(), "type": "subckt", "line": 1, "description": ""}
            self.assertTrue(RR.wanted(e), name)
            f = RR.features(info, e)
            self.assertEqual(f["rc"], set(), name)  # the wrapper holds no real transistor of its own
            d = RR.decide(e, f, info)
            self.assertIsNotNone(d, name)
            self.assertEqual(d[0], "other", name)
            self.assertIn("complementary", d[1], name)
        # control: a dual N-channel wrapper (both channels NMOS) is not a complementary dual and does not move
        info = RR.index_text(self.SI7980DP)
        e = {"id": "y", "mpn": "Si7980DP", "kind": "nmos", "pins": "D1 G1 S1_D2 G2 S2".split(), "type": "subckt",
             "line": 1, "description": ""}
        self.assertIsNone(RR.decide(e, RR.features(info, e), info))
        # control: SUD50NP04-77P is the same complementary shape already filed `other`: no rule looks at it
        info = RR.index_text(self.SUD50NP04_77P)
        e = {"id": "z", "mpn": "SUD50NP04-77P", "kind": "other", "pins": "D G1 S1 G2 S2".split(), "type": "subckt",
             "line": 1, "description": ""}
        self.assertFalse(RR.wanted(e))
        self.assertIsNone(RR.decide(e, RR.features(info, e), info))

    def test_lt1797_override_survives_a_line_shift(self):
        import hashlib
        shipped = "fdfcbc30303d41c4"
        shifted = hashlib.sha1(b"raw/microcap-12/linear.lib#LT1797@21990").hexdigest()[:16]
        self.assertNotEqual(shifted, shipped)  # the id carries the line number: one line down is another id
        path = os.path.join(HERE, "kind-overrides.json")
        base = {"id": shifted, "mpn": "LT1797", "kind": "regulator", "pins": ["3", "4", "5", "2", "1"], "type": "subckt",
                "file": "microcap-12/linear.lib", "line": 21990, "source": "raw", "description": ""}
        e = dict(base)
        self.assertEqual(IX.apply_kind_overrides([e], path), 1)
        self.assertEqual(e["kind"], "opamp")
        # the same part name in another file must not take it (the by_part record names its file)
        e2 = {**base, "id": "x", "file": "other/linear.lib"}
        self.assertEqual(IX.apply_kind_overrides([e2], path), 0)
        self.assertEqual(e2["kind"], "regulator")
        # a neighbouring name does not take it
        e3 = {**base, "id": "y", "mpn": "LT1798"}
        self.assertEqual(IX.apply_kind_overrides([e3], path), 0)
        self.assertEqual(e3["kind"], "regulator")
        # the key is norm(mpn): case and punctuation do not matter
        e4 = {**base, "id": "z", "mpn": "lt-1797"}
        self.assertEqual(IX.apply_kind_overrides([e4], path), 1)
        self.assertEqual(e4["kind"], "opamp")
        # the same `was` guard as the id-keyed map: the shipped catalog's comparator kind does not match `was` regulator
        e5 = {**base, "id": "w", "kind": "comparator"}
        self.assertEqual(IX.apply_kind_overrides([e5], path), 0)
        self.assertEqual(e5["kind"], "comparator")
        # one source of truth: LT1797 is not also keyed by the line-dependent id, and the in-place check treats a
        # by_part hit as placed (it must not try to move an entry the part-level decision already placed)
        with open(path, encoding="utf-8") as fh:
            ovj = json.load(fh)
        self.assertNotIn(shipped, ovj.get("overrides") or {})
        self.assertIn("LT1797", ovj.get("by_part") or {})
        rec = ovj["by_part"]["LT1797"]
        self.assertEqual((rec["kind"], rec["was"], rec["file"]), ("opamp", "regulator", "microcap-12/linear.lib"))
        self.assertTrue(RR.placed({"id": "p", "mpn": "LT1797", "kind": "regulator", "file": "microcap-12/linear.lib",
                                   "source": "raw"}, {}, set(), ovj.get("by_part")))
        self.assertFalse(RR.placed({"id": "q", "mpn": "LT1797", "kind": "regulator", "file": "other/linear.lib",
                                    "source": "raw"}, {}, set(), ovj.get("by_part")))

    def test_jellybeans_lists_lt1797_as_an_op_amp(self):
        # jellybeans.json is the hand-maintained coverage checklist (coverage.py reads it; audit_ics_specs.py turns it
        # into the audit's re-kind name sets): the list a part sits in is its kind.
        with open(os.path.join(HERE, "jellybeans.json"), encoding="utf-8") as fh:
            jb = json.load(fh)
        cmp_parts = (jb["core"].get("comparator") or []) + (jb["extended"].get("comparator") or [])
        self.assertNotIn("LT1797", cmp_parts)
        self.assertIn("LT1797", jb["extended"]["opamp"])
        SPECS = _load("audit_ics_specs")
        self.assertNotIn("LT1797", SPECS.JB["comparator"])
        self.assertIn("LT1797", SPECS.JB["opamp"])

    def test_audit_rekind_counts_match_their_records(self):
        # counts.rekinded_out is audit_ics.py:453's snapshot len(rekind); the follow-up append scripts rewrote the audit
        # files without recomputing it, so four were stale. Covered: every audit file with the field (nmos/pmos use a
        # different key, `rekinded`).
        bad, files = [], 0
        for name in ("regulator", "comparator", "reference", "opamp", "timer", "logic"):
            with open(os.path.join(HERE, "audit", name + ".json"), encoding="utf-8") as fh:
                a = json.load(fh)
            got = (a.get("counts") or {}).get("rekinded_out")
            if got is None:
                continue
            files += 1
            want = len(a.get("rekind") or [])
            if got != want:
                bad.append(f"{name}.json: counts.rekinded_out {got} != len(rekind) {want}")
        self.assertEqual(files, 6, "audit files carrying counts.rekinded_out no longer number six")
        self.assertEqual(bad, [], "; ".join(bad))


class K1KindData(unittest.TestCase):
    """K1's six Vishay MOSFETs and LT1797: the datasheet kind is in the part-keyed kind data, not only in the wrapper
    rule, and the six part numbers agree with the channel the catalog files them under.

    The six are the parts the datasheet part check flagged 'kind mismatch': Si7160DP / Si7374DP / Si7748DP / Si7774DP
    (filed pmos, the sheet says N-channel: PRODUCT SUMMARY 'N-Channel 30-V (D-S) MOSFET with Schottky Diode'; the `DP`
    PowerPAK SO-8 package code was read as a P-channel signal) and SiA433EDJ / SiA923EDJ (filed nmos, the sheet says
    P-channel: 'P-Channel 20 V (D-S) MOSFET' / 'Dual P-Channel 20 V (D-S) MOSFET'; the wrapper holds no transistor of
    its own so the name rule fell through to nmos). LT1797 is the 10 MHz rail-to-rail op amp filed comparator."""

    # by_part key, MPN, datasheet kind, filed kind, the sheet line that names the channel/kind
    SIX = (
        ("SI7160DP", "Si7160DP", "nmos", "pmos", "N-Channel 30-V (D-S) MOSFET with Schottky Diode"),
        ("SI7374DP", "Si7374DP", "nmos", "pmos", "N-Channel 30-V (D-S) MOSFET with Schottky Diode"),
        ("SI7748DP", "Si7748DP", "nmos", "pmos", "N-Channel 30 V (D-S) MOSFET with Schottky Diode"),
        ("SI7774DP", "Si7774DP", "nmos", "pmos", "N-Channel 30 V (D-S) MOSFET with Schottky Diode"),
        ("SIA433EDJ", "SiA433EDJ", "pmos", "nmos", "P-Channel 20 V (D-S) MOSFET"),
        ("SIA923EDJ", "SiA923EDJ", "pmos", "nmos", "Dual P-Channel 20 V (D-S) MOSFET"),
    )
    IDS = {"SI7160DP": "9864af8c2845af23", "SI7374DP": "8cb53ed799ec36ec", "SI7748DP": "852e46fd01718875",
           "SI7774DP": "74a83d7655ddfbc2", "SIA433EDJ": "44263a7c081d1145", "SIA923EDJ": "8e00361d026c13f7"}

    def setUp(self):
        with open(os.path.join(HERE, "kind-overrides.json"), encoding="utf-8") as fh:
            self.ov = json.load(fh)

    def test_six_vishay_mosfets_are_part_keyed(self):
        by_part = self.ov.get("by_part") or {}
        for key, mpn, want, filed, sheet in self.SIX:
            with self.subTest(mpn=mpn):
                rec = by_part.get(key)
                self.assertIsNotNone(rec, f"{mpn} has no by_part record")
                self.assertEqual((rec["kind"], rec["was"], rec["mpn"], rec["file"]),
                                 (want, filed, mpn, "microcap-12/vishaymosfet.lib"))
                self.assertIn(sheet, rec["why"])                    # the datasheet line that decides the channel
                self.assertIn("vishaymosfet.lib:", rec["why"])      # the model text that agrees with it
                # the data alone files the shipped entry (the record's `was` is its filed kind): no model text needed
                e = {"id": "x", "mpn": mpn, "kind": filed, "pins": ["d", "g", "s"], "type": "subckt",
                     "file": "microcap-12/vishaymosfet.lib", "line": 1, "source": "raw", "description": ""}
                self.assertEqual(IX.apply_kind_overrides([e], os.path.join(HERE, "kind-overrides.json")), 1)
                self.assertEqual(e["kind"], want)
                # the in-place check treats the part-level decision as placed, so it cannot move the entry back
                self.assertTrue(RR.placed({"id": "p", "mpn": mpn, "kind": filed,
                                           "file": "microcap-12/vishaymosfet.lib", "source": "raw"}, {}, set(), by_part))

    def test_vishay_mosfet_kinds_match_their_part_numbers(self):
        # every single-channel Vishay MOSFET the kind data names carries the channel its part number names
        by_part = self.ov.get("by_part") or {}
        checked = 0
        for key, rec in by_part.items():
            ch = vishay_channel(rec.get("mpn") or key)
            if ch is None:
                continue
            checked += 1
            self.assertEqual(rec["kind"], ch, f"{rec.get('mpn') or key}: kind {rec['kind']} but the part number names {ch}")
        self.assertEqual(checked, len(self.SIX), "the six K1 MOSFETs are the single-channel Vishay part numbers in by_part")

    def test_the_catalog_entries_resolve_to_the_datasheet_kind(self):
        # the shipped catalog is built from these records: on it the six are the filed kind and the part-keyed record
        # files them; a rebuilt catalog already carries the datasheet kind (the record's `was` guard makes it a no-op)
        cat = os.path.join(HERE, "..", "..", "ui", "public", "catalog")
        entries = {}
        for kind_name in ("nmos", "pmos"):
            with open(os.path.join(cat, "models-%s.json" % kind_name), encoding="utf-8") as fh:
                for e in json.load(fh):
                    entries[e["id"]] = e
        for key, mpn, want, filed, sheet in self.SIX:
            with self.subTest(mpn=mpn):
                e = dict(entries.get(self.IDS[key]) or {})
                self.assertEqual(e.get("mpn"), mpn)
                IX.apply_kind_overrides([e], os.path.join(HERE, "kind-overrides.json"))
                self.assertEqual(e["kind"], want, f"{mpn}: catalog kind {e['kind']} after the kind data, sheet says {sheet}")

    def test_the_part_keyed_data_files_the_six_without_the_wrapper_rule(self):
        # the wrapper rule is file-local and reaches three subcircuit levels: when an X target is defined in another
        # file (or deeper) it cannot decide and keeps the name-rule kind. The by_part records are that fallback: with
        # the rule blinded the base data files the six by name (pmos / nmos), the part-keyed data still files them as
        # the sheets say.
        body = "\n".join((K1VishayWrappers.SI7160DP, K1VishayWrappers.SI7374DP, K1VishayWrappers.SI7748DP,
                          K1VishayWrappers.SI7774DP, K1VishayWrappers.SIA433EDJ, K1VishayWrappers.SIA923EDJ))
        with tempfile.TemporaryDirectory() as root:
            os.makedirs(os.path.join(root, "microcap-12"))
            path = os.path.join(root, "microcap-12", "vishaymosfet.lib")
            with open(path, "w", encoding="utf-8", newline="\n") as fh:
                fh.write(body)
            saved = IX.wrapper_channels
            IX.wrapper_channels = lambda xs, siblings, depth=3: set()
            try:
                out, st = [], Counter()
                IX.scan_file("raw", root, path, out, st)
            finally:
                IX.wrapper_channels = saved
        mine = {e["mpn"]: e for e in out if e["mpn"] in {mpn for _, mpn, _, _, _ in self.SIX}}
        self.assertEqual(len(mine), 6, "the six fixtures were not all scanned")
        self.assertEqual(IX.apply_kind_overrides(list(mine.values()), os.path.join(HERE, "kind-overrides.json")), 6)
        for key, mpn, want, filed, sheet in self.SIX:
            self.assertEqual(mine[mpn]["kind"], want, f"{mpn}: without the wrapper rule the kind is {mine[mpn]['kind']}")

    def test_no_audit_file_files_lt1797_as_a_comparator(self):
        # the audit's committed cross-kind decisions are applied after index, so a stale LT1797 -> comparator record
        # would undo the op-amp kind on any rebuild (K1 removed the regulator file's record and CMP_RE's name; the
        # inner LT1797MD subckt, a fragment of the op amp, still carried one in opamp.json)
        audit_dir = os.path.join(HERE, "audit")
        bad = []
        for name in sorted(os.listdir(audit_dir)):
            if not name.endswith(".json"):
                continue
            with open(os.path.join(audit_dir, name), encoding="utf-8") as fh:
                a = json.load(fh)
            for rec in a.get("rekind") or []:
                if rec.get("to") == "comparator" and "LT1797" in (rec.get("why") or ""):
                    bad.append(f"{name}: {rec.get('id')} -> comparator ({rec.get('why')})")
        self.assertEqual(bad, [])
        self.assertEqual(self.ov.get("by_part", {}).get("LT1797", {}).get("kind"), "opamp")


if __name__ == "__main__":
    unittest.main()
