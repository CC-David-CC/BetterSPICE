"""Tests for datasheet_check.py. Run: python -I tools/model-index/test_datasheet_check.py"""
import importlib.util
import json
import os
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("datasheet_check", os.path.join(HERE, "datasheet_check.py"))
D = importlib.util.module_from_spec(spec)
spec.loader.exec_module(D)

DOC = {"url": "https://x.com/assets/My%20Part_DS.pdf", "sha256": "ab" * 32}


def res(status, specs, mid="m1", **kw):
    r = {"vendor": "diodes", "core": "P1", "status": status, "specs": specs, "when": "2026-11-20 02:20:20", "doc": DOC, "kind": "npn", "model": {"id": mid}}
    r.update(kw)
    return r


def spec(i, status, **kw):
    s = {"id": i, "status": status, "page": 4, "row": "row text", "min": None, "typ": 97.0, "max": 300.0, "unit": "V", "scale": 0.001, "model": 0.125}
    s.update(kw)
    return s


class Mapping(unittest.TestCase):
    def test_partial_when_a_spec_was_not_checkable(self):
        r = D.record_of(res("PASS", [spec("vcesat", "PASS"), {"id": "hfe", "status": "NOT-CHECKABLE", "why": "x"}]))
        self.assertEqual(r["o"], "PARTIAL")
        self.assertEqual(r["n"], 1)
        self.assertEqual(len(r["s"]), 1)

    def test_si_values_and_title(self):
        r = D.record_of(res("PASS", [spec("vcesat", "PASS")]))
        s = r["s"][0]
        self.assertEqual((s["ty"], s["hi"], s["u"], s["m"], s["p"]), (0.097, 0.3, "V", 0.125, 4))
        self.assertNotIn("lo", s)
        self.assertEqual(r["o"], "PASS")
        self.assertEqual(r["t"], "My Part DS")
        self.assertEqual(r["d"], "2026-11-20")

    def test_flag_wins(self):
        # a flag reaches the app only when a person confirmed it against the page (results/ds5_checked.txt)
        D.CONFIRMED = {"diodes/P1:b"}
        self.assertEqual(D.record_of(res("FLAG", [spec("a", "PASS"), spec("b", "FLAG")]))["o"], "FLAG")
        D.CONFIRMED = set()
        r = D.record_of(res("FLAG", [spec("a", "PASS"), spec("b", "FLAG")]))
        self.assertEqual(r["o"], "PARTIAL")
        self.assertEqual([x["i"] for x in r["s"]], ["a"], "the unconfirmed flag is left out")
        self.assertIsNone(D.record_of(res("FLAG", [spec("b", "FLAG")])), "nothing shown when the only spec is an unconfirmed flag")

    def test_unsure_and_note(self):
        r = D.record_of(res("PASS", [spec("a", "PASS-UNSURE"), spec("b", "NOTE")]))
        self.assertEqual([(s["r"], s.get("q")) for s in r["s"]], [("PASS", 1), ("NOTE", None)])

    def test_unbacked_results_make_no_record(self):
        self.assertIsNone(D.record_of(res("REVIEW", [])))
        self.assertIsNone(D.record_of(res("NOT-CHECKABLE", [])))
        self.assertIsNone(D.record_of(res("FLAG-REVIEW", [spec("a", "FLAG-REVIEW")])))
        self.assertIsNone(D.record_of(res("PASS", [{"id": "a", "status": "NOT-CHECKABLE"}])))


class Build(unittest.TestCase):
    def test_match_on_catalog_id(self):
        d = tempfile.mkdtemp(prefix="bs-dsc-")
        os.makedirs(os.path.join(d, "diodes"))
        for core, mid in (("A", "m1"), ("B", "gone"), ("C", None)):
            r = res("PASS", [spec("v", "PASS")], mid=mid or "x")
            if mid is None:
                del r["model"]
            with open(os.path.join(d, "diodes", core + ".json"), "w") as fh:
                json.dump(r, fh)
        with open(os.path.join(d, "diodes", "D.json"), "w") as fh:
            json.dump(res("REVIEW", []), fh)
        out, st = D.build(d, {"m1", "other"})
        self.assertEqual(list(out), ["m1"])
        self.assertEqual((st["results"], st["matched"], st["no_catalog_match"], st["no_record"]), (4, 1, 2, 1))

    def test_dropped_duplicate_follows_the_alias_to_its_keeper(self):
        d = tempfile.mkdtemp(prefix="bs-dsc-")
        os.makedirs(os.path.join(d, "diodes"))
        with open(os.path.join(d, "diodes", "A.json"), "w") as fh:
            json.dump(res("PASS", [spec("v", "PASS")], mid="old"), fh)
        out, st = D.build(d, {"keeper"}, {"old": "mid", "mid": "keeper"})
        self.assertEqual(list(out), ["keeper"])
        self.assertEqual(st["via_alias"], 1)


class SeriesSheet(unittest.TestCase):
    """A part checked against the maker's series datasheet (part-check DS9 series gate, level S) carries the series code."""
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix="bs-dsc-")
        self.results = os.path.join(self.root, "results")
        os.makedirs(os.path.join(self.results, "vishay"))
        self.src = os.path.join(self.root, "datasheets", "pdf", "vishay", "P1")
        os.makedirs(self.src)

    def write(self, pre_gate, sha="ab" * 32):
        with open(os.path.join(self.src, "source.json"), "w") as fh:
            json.dump({"sha256": sha, "pre_gate": pre_gate, "series": {"code": "IHLP-2525CZ-01", "decoded": {"L": 0.47}}}, fh)
        with open(os.path.join(self.results, "vishay", "P1.json"), "w") as fh:
            json.dump(res("PASS", [spec("v", "PASS")], vendor="vishay"), fh)
        return D.build(self.results, {"m1"})[0]["m1"]

    def test_series_gate_part_gets_the_series_code(self):
        self.assertEqual(self.write("S").get("g"), "IHLP-2525CZ-01")

    def test_exact_number_sheet_has_no_series_code(self):
        self.assertNotIn("g", self.write("A"))

    def test_other_sheet_than_the_result_is_ignored(self):
        self.assertNotIn("g", self.write("S", sha="cd" * 32))


if __name__ == "__main__":
    unittest.main()
