"""Tests for dedupe_apply.py (run: python -I -m unittest tools/model-index/test_dedupe_apply.py from the repo root)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dedupe_apply as d


class Norm(unittest.TestCase):
    def test_spacing_parens_name_and_numbers(self):
        a = d.norm_text([".MODEL D1N1 NMOS (LEVEL=3 KP=1.0U RS=5M)"])
        b = d.norm_text([".model OTHER NMOS(level=3 kp=1e-6 rs=0.005)"])
        self.assertEqual(a, b)

    def test_different_value_differs(self):
        self.assertNotEqual(d.norm_text([".MODEL X D(IS=1E-14)"]), d.norm_text([".MODEL X D(IS=2E-14)"]))

    def test_metadata_ignored_in_params_only(self):
        a = d.params_of([".MODEL X D(IS=1E-14 MFG=ACME TYPE=SILICON)"])
        b = d.params_of([".MODEL Y D(IS=1E-14)"])
        self.assertEqual(a, b)

    def test_bjt_wrapper(self):
        w = d.norm_text([".SUBCKT ZT 1 2 3", "Q1 1 2 3 ZT", ".MODEL ZT NPN IS=1E-13 BF=200", ".ENDS"])
        bare = d.norm_text([".MODEL ZT NPN IS=1E-13 BF=200"])
        self.assertEqual(d.unwrap_bjt(w), bare)
        # a wrapper that reorders the pins is not the bare card
        w2 = d.norm_text([".SUBCKT ZT 1 2 3", "Q1 3 2 1 ZT", ".MODEL ZT NPN IS=1E-13 BF=200", ".ENDS"])
        self.assertIsNone(d.unwrap_bjt(w2))


if __name__ == "__main__":
    unittest.main()
