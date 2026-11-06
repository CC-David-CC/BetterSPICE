"""index.py: a collection file with one maker per model (AO3400 next to an Infineon IRF3205) must not give every model
the file-level maker. Run: python tools/model-index/test_block_vendor.py"""
import collections, os, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import index

FILE = """* My collection
* Infineon IRF3205 55V Single N-Channel Power MOSFET
* (C) Infineon
.SUBCKT IRF3205 D G S
M1 D G S S NM
.MODEL NM NMOS(VTO=3)
.ENDS

* Alpha and Omega AO3400 N-Channel 30V 5.8A Trench MOSFET
* http://www.aosmd.com/pdfs/datasheet/ao3400.pdf
* (C) Alpha and Omega Semi
*              | | |
.SUBCKT AO3400 D G S
M1 D G S S NM
.MODEL NM NMOS(VTO=1)
.ENDS
"""


class BlockVendor(unittest.TestCase):
    def test_each_model_gets_the_maker_named_above_it(self):
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(os.path.join(d, "coll"))
            with open(os.path.join(d, "coll", "fets.lib"), "w") as f:
                f.write(FILE)
            out = []
            index.scan_file("raw", d, os.path.join(d, "coll", "fets.lib"), out, collections.Counter())
            got = {e["mpn"]: e["manufacturer"] for e in out}
            self.assertEqual(got["IRF3205"], "Infineon")
            self.assertEqual(got["AO3400"], "Alpha & Omega")

    def test_a_reference_line_is_not_a_credit(self):
        self.assertIsNone(index.block_vendor(["Ref: International Rectifier Digest 94", "600V 15A"], "X", None))

    def test_a_vendor_folder_is_trusted_for_the_whole_file(self):
        self.assertIsNone(index.block_vendor(["(C) Alpha and Omega Semi"], "Infineon", "Infineon"))

    def test_the_src_field_names_the_maker(self):
        self.assertEqual(index.block_vendor(["SRC=V282BB60;V282BB60;Varistors;Harris;"], "Philips", None), "Harris")


if __name__ == "__main__":
    unittest.main()
