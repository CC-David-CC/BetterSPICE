"""Tests for the kind of a subcircuit (index.py classify_subckt / refine_kind). Run: python -I tools/model-index/test_kinds.py

Every case is a real catalog entry that used to be filed under the wrong kind and then failed the bench of that kind
(the retired "Runs (works), but does not behave like a <kind>" entries).
"""
import importlib.util
import os
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("index", os.path.join(HERE, "index.py"))
IX = importlib.util.module_from_spec(spec)
spec.loader.exec_module(IX)


def kind(name, pins, inner=(), header=""):
    return IX.classify_subckt(name, pins.split(), set(inner), header)


class WrongKinds(unittest.TestCase):
    def test_voltage_detector_with_a_mosfet_inside_is_not_a_mosfet(self):
        # Rohm BD45xx1 / BD46xx1 / BU48xx voltage detectors (microcap-12/Rohm_IC.lib): an NMOS inside, 4 pins
        self.assertEqual(kind("bd45251", "VOUT VDD ER GND", {"nmos", "pmos"}), "other")
        self.assertEqual(kind("bd46341", "VOUT VDD GND CT", {"nmos"}), "other")
        self.assertEqual(kind("BU4845", "VDD GND VOUT", {"nmos", "pmos"}), "other")

    def test_gate_driver_and_half_bridge_are_not_mosfets(self):
        self.assertEqual(kind("BSC0911ND_L1", "VIN VSWH GND GATEH GATEL", {"nmos"}), "other")
        self.assertEqual(kind("IXDD430YI", "VCC OUT GND IN EN", {"nmos", "pmos"}), "other")

    def test_real_mosfets_keep_their_kind(self):
        self.assertEqual(kind("IRF540", "d g s", {"nmos"}), "nmos")
        self.assertEqual(kind("BSS159N", "drain gate source Tj Tcase", {"nmos"}), "nmos")
        self.assertEqual(kind("FDMS0310AS", "2 1 3", {"nmos"}), "nmos")
        self.assertEqual(kind("SiR872DP", "D G S", {"nmos", "pmos"}), "nmos")

    def test_igbt_is_not_a_mosfet(self):
        self.assertEqual(kind("DIW075M065", "C G E", {"nmos"}), "other")

    def test_ti_ldos_named_tlv7xxxx_are_regulators_not_comparators(self):
        for n, pins in (("TLV70212_TRANS", "IN EN OUT GND NC"), ("TLV74128P_TRANS", "EN GND VIN VOUT NC"), ("TLV73325P_TRANS", "EN IN OUT GND")):
            self.assertEqual(kind(n, pins), "regulator", n)
        # the four-digit parts are comparators
        self.assertEqual(kind("TLV7011", "OUT GND IN+ IN- VDD"), "comparator")
        self.assertEqual(kind("TLV3201", "OUT GND IN+ IN- VDD"), "comparator")

    def test_microchip_mcp6hxx_is_an_opamp(self):
        self.assertEqual(kind("MCP6H01", "1 2 3 4 5", {"nmos", "pmos"}), "opamp")
        self.assertEqual(kind("MCP6V06", "1 2 3 4 5", {"nmos"}), "opamp")
        # the MCP65xx are comparators
        self.assertEqual(kind("MCP6541", "1 2 3 4 5"), "comparator")

    def test_switching_converters_named_like_amplifiers_are_regulators(self):
        self.assertEqual(kind("LM2830Z_TRANS", "GND FB EN VIN SW"), "regulator")
        self.assertEqual(kind("LM22670-ADJ_TRANS", "SW Vin FB Boot GND EN RT_SYNC"), "regulator")
        self.assertEqual(kind("LM3485_TRANS", "ISEN GND FB ADJ PGATE VIN"), "regulator")

    def test_audio_power_amplifier_with_vin_vout_stays_an_opamp(self):
        self.assertEqual(kind("LM1875", "Vin Vip VSS VDD Vout"), "opamp")

    def test_supervisors_clocked_filters_and_fully_differential_amplifiers_are_other(self):
        self.assertEqual(kind("LM3724_2P32_TRANS", "RESET_N VCC MR_N GND_1 GND"), "other")
        self.assertEqual(kind("HIQAPS/STG", "IN OUT AGND POS NEG CLK1 CLK2"), "other")
        self.assertEqual(kind("THS4521", "IN+ IN- OUT+ OUT- VOCM VCC VEE"), "other")
        self.assertEqual(kind("OPA1637", "IN+ IN- VCC VEE OUT+ OUT- VOCM"), "other")

    def test_single_ended_opamps_stay(self):
        self.assertEqual(kind("TL072", "vout1 vin11 vin12 vee vin22 vin21 vout2 vcc"), "opamp")
        self.assertEqual(kind("OPA657", "VEE VCC VINM VINP VOUT"), "opamp")


class RefineKind(unittest.TestCase):
    def test_pin_tokens(self):
        self.assertEqual(IX.pin_tokens(["/vdd", "VDD_1", "GND2", "IN+"]), ["vdd", "vdd", "gnd", "in+"])

    def test_fully_differential(self):
        self.assertTrue(IX.fully_differential(["vout+", "vout-"]))
        self.assertTrue(IX.fully_differential(["outp", "outn"]))
        self.assertFalse(IX.fully_differential(["out", "in+", "in-"]))



class FileHeaderWords(unittest.TestCase):
    """A word in the file header ("regulator") must not file every small transistor / diode wrapper of the library."""

    def scan(self, lines):
        import tempfile
        from collections import Counter
        d = tempfile.mkdtemp(prefix="bs-kinds-")
        p = os.path.join(d, "On_Semi.lib")
        with open(p, "w") as fh:
            fh.write(chr(10).join(["* ON Semiconductor voltage regulator and discrete library"] + lines + [""]))
        out, st = [], Counter()
        IX.scan_file("raw", d, p, out, st)
        return {e["mpn"]: e["kind"] for e in out}

    def test_small_discrete_wrapper_ignores_the_header(self):
        k = self.scan([".subckt MJE3055 C B E", "Q1 C B E QM", "D1 E C DM", ".model QM NPN(BF=50)", ".model DM D", ".ends",
                       ".subckt MC7805 IN GND OUT", "Q1 IN 1 OUT QN", "Q2 1 2 GND QN", "Q3 2 3 GND QN", "D1 3 GND DZ", "R1 IN 1 1k",
                       "Q4 IN 2 OUT QN", ".model QN NPN", ".model DZ D(BV=5.6 IBV=1m)", ".ends"])
        self.assertEqual(k["MJE3055"], "npn")
        self.assertEqual(k["MC7805"], "regulator")  # transistor-level regulator keeps the header word


if __name__ == "__main__":
    unittest.main()
