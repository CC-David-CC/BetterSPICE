"""Tests for retire.py (retire / restore). Run: python -I tools/model-index/test_retire.py"""
import importlib.util
import json
import os
import shutil
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("retire", os.path.join(HERE, "retire.py"))
R = importlib.util.module_from_spec(spec)
spec.loader.exec_module(R)


def entry(i, mpn, kind="opamp", **kw):
    e = {"id": i, "mpn": mpn, "kind": kind, "manufacturer": "ACME", "dialect": "pspice", "encrypted": False, "pins": ["1", "2", "3", "4", "5"],
         "file": f"acme/{mpn}.lib", "line": 1, "description": "", "source": "raw", "type": "subckt"}
    e.update(kw)
    return e


class RetireRestore(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="bs-retire-")
        self.cat = os.path.join(self.d, "catalog")
        os.makedirs(os.path.join(self.cat, "model-status"))
        shard = [entry("a1", "WORKS1"), entry("b1", "BROKEN1"), entry("b2", "BROKEN2", replacedBy={"id": "a1", "mpn": "WORKS1"}),
                 entry("b3", "ADA4522-2"), entry("e1", "ENC1", encrypted=True)]
        self.write("models-opamp.json", shard)
        self.write("categories.json", {"total": 5, "kinds": {"opamp": 5}, "files": {"opamp": ["models-opamp.json"]}})
        st = {"a1": {"s": "works"}, "b1": {"s": "broken", "reason": "unknown subckt; converted deck, op bench: Error"},
              "b2": {"s": "broken", "reason": "x"}, "b3": {"s": "broken", "reason": "y"}, "e1": {"s": "encrypted", "reason": "$CDNENCSTART"}}
        self.write("model-status/opamp.json", {"kind": "opamp", "models": st})
        self.manifest = os.path.join(self.d, "vendor-fetch.json")
        with open(self.manifest, "w") as fh:
            json.dump({"items": [{"vendor": "adi", "parts": ["ADA4522-2"], "urls": []}]}, fh)
        self.fetched = os.path.join(self.d, "raw-fix")
        self.readme = os.path.join(self.d, "broken", "README.md")

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def write(self, rel, data):
        p = os.path.join(self.cat, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as fh:
            json.dump(data, fh)

    def read(self, rel):
        with open(os.path.join(self.cat, rel), encoding="utf-8") as fh:
            return json.load(fh)

    def ids(self):
        return {e["id"] for e in self.read("models-opamp.json")}

    def run_retire(self):
        return R.retire(self.cat, manifest=self.manifest, fetched=(self.fetched,), readme=self.readme, quiet=True)

    def test_only_exhausted_entries_are_retired(self):
        out = self.run_retire()
        # broken without replacement and encrypted go; working, replaced and pending-fetch entries stay
        self.assertEqual({r["id"] for r in out["opamp"]}, {"b1", "e1"})
        self.assertEqual(self.ids(), {"a1", "b2", "b3"})
        b = self.read("broken/opamp.json")
        r = next(x for x in b["entries"] if x["id"] == "b1")
        self.assertEqual(r["at"], "acme/BROKEN1.lib:1")
        self.assertEqual(r["maker"], "ACME")
        self.assertTrue(any("conversion" in t and "also failed" in t for t in r["tried"]))
        self.assertEqual(self.read("categories.json")["kinds"]["opamp"], 3)
        self.assertTrue(os.path.isfile(self.readme))

    def test_a_done_fetch_no_longer_protects_the_entry(self):
        os.makedirs(os.path.join(self.fetched, "cat", "adi"))
        with open(os.path.join(self.fetched, "cat", "adi", "SOURCES.txt"), "w") as fh:
            fh.write("## ADA4522-2\nurl: https://example.invalid/ada4522.cir\n")
        out = self.run_retire()
        self.assertIn("b3", {r["id"] for r in out["opamp"]})

    def test_restore_brings_entries_back_and_a_fixed_one_stays(self):
        self.run_retire()
        self.assertEqual(R.restore(self.cat, quiet=True), 2)
        self.assertEqual(self.ids(), {"a1", "b1", "b2", "b3", "e1"})
        self.assertFalse(os.path.exists(os.path.join(self.cat, "broken", "opamp.json")))
        # b1 now passes after a later fix: retiring again keeps it in the catalog
        st = self.read("model-status/opamp.json")
        st["models"]["b1"] = {"s": "converted"}
        self.write("model-status/opamp.json", st)
        out = self.run_retire()
        self.assertEqual({r["id"] for r in out["opamp"]}, {"e1"})
        self.assertIn("b1", self.ids())
        # restore is idempotent: nothing is duplicated
        R.restore(self.cat, quiet=True)
        R.restore(self.cat, quiet=True)
        ids = [e["id"] for e in self.read("models-opamp.json")]
        self.assertEqual(len(ids), len(set(ids)))


if __name__ == "__main__":
    unittest.main()
