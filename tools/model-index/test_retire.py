"""Tests for retire.py (retire / restore). Run: python -I tools/model-index/test_retire.py"""
import csv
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
        self.raw = os.path.join(self.d, "raw")
        self.broken = os.path.join(self.d, "broken")
        os.makedirs(os.path.join(self.cat, "model-status"))
        shard = [entry("a1", "WORKS1", st="w"), entry("b1", "BROKEN1", st="b"), entry("b2", "BROKEN2", st="b", replacedBy={"id": "a1", "mpn": "WORKS1"}),
                 entry("b3", "ADA4522-2", st="b"), entry("e1", "ENC1", encrypted=True, st="e"), entry("p1", "TPS1", encrypted=True, st="e"),
                 entry("r1", "BROKEN3", st="b", replacedBy={"id": "b1", "mpn": "BROKEN1"}), entry("c1", "CONV1", st="c")]
        for e in shard:
            p = os.path.join(self.raw, *e["file"].split("/"))
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "w") as fh:
                fh.write(f".subckt {e['mpn']} 1 2 3 4 5\n.ends\n")
        self.write("models-opamp.json", shard)
        self.write("categories.json", {"total": 8, "kinds": {"opamp": 8}, "files": {"opamp": ["models-opamp.json"]}, "sources": {"raw": {"root": self.raw}},
                                       "status_counts": {}})
        st = {"a1": {"s": "works"}, "b1": {"s": "broken", "reason": "unknown subckt; converted deck, op bench: Error"},
              "b2": {"s": "broken", "reason": "x"}, "b3": {"s": "broken", "reason": "y", "engine": "pspice", "sim": "pspice"}, "e1": {"s": "encrypted", "reason": "$CDNENCSTART"},
              "p1": {"s": "encrypted", "engine": "pspice"}, "r1": {"s": "broken"}, "c1": {"s": "converted"}}
        self.write("model-status/opamp.json", {"kind": "opamp", "models": st})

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
        return R.retire(self.cat, broken_dir=self.broken, quiet=True)

    def test_only_runnable_entries_stay(self):
        out = self.run_retire()
        # works, converted, PSpice pass and a running replacement stay; broken, encrypted, a broken replacement and a
        # part with a vendor fetch still pending go
        self.assertEqual(self.ids(), {"a1", "c1", "p1", "b2"})
        self.assertEqual({r["id"] for r in out["opamp"]}, {"b1", "b3", "e1", "r1"})
        # a PSpice failure (b3 carries engine "pspice") goes too; the records stay out of the app's catalog folder
        with open(os.path.join(self.broken, "catalog", "opamp.json"), encoding="utf-8") as fh:
            b = json.load(fh)
        self.assertFalse(os.path.exists(os.path.join(self.cat, "broken")))
        r = next(x for x in b["entries"] if x["id"] == "b1")
        self.assertEqual((r["at"], r["maker"], r["status"]), ("acme/BROKEN1.lib:1", "ACME", "broken"))
        self.assertTrue(any("also failed" in t for t in r["tried"]))
        self.assertEqual(next(x for x in b["entries"] if x["id"] == "e1")["status"], "encrypted")
        # categories.json counts match the shards
        c = self.read("categories.json")
        self.assertEqual((c["total"], c["kinds"]["opamp"], c["retired"]), (4, 4, 4))
        self.assertEqual(c["status_counts"]["b"], 1)
        # copies of the model files, originals untouched; one csv row per entry
        self.assertTrue(os.path.isfile(os.path.join(self.broken, "files", "raw", "acme", "BROKEN1.lib")))
        self.assertTrue(os.path.isfile(os.path.join(self.raw, "acme", "BROKEN1.lib")))
        with open(os.path.join(self.broken, "index.csv"), encoding="utf-8") as fh:
            rows = list(csv.DictReader(fh))
        self.assertEqual(sorted(r["id"] for r in rows), ["b1", "b3", "e1", "r1"])
        self.assertTrue(os.path.isfile(os.path.join(self.broken, "README.md")))

    def test_restore_brings_entries_back_and_a_fixed_one_stays(self):
        self.run_retire()
        self.assertEqual(R.restore(self.cat, broken_dir=self.broken, quiet=True), 4)
        self.assertEqual(len(self.ids()), 8)
        self.assertFalse(os.path.exists(os.path.join(self.broken, "catalog", "opamp.json")))
        self.assertFalse(os.path.exists(os.path.join(self.broken, "files")))
        self.assertEqual(self.read("categories.json")["total"], 8)
        # b1 runs after a later fix: it stays, and so does r1, whose replacement is b1
        st = self.read("model-status/opamp.json")
        st["models"]["b1"] = {"s": "converted"}
        self.write("model-status/opamp.json", st)
        out = self.run_retire()
        self.assertEqual({r["id"] for r in out["opamp"]}, {"b3", "e1"})
        self.assertTrue({"b1", "r1"} <= self.ids())
        self.assertFalse(os.path.exists(os.path.join(self.broken, "files", "raw", "acme", "BROKEN1.lib")))
        R.restore(self.cat, broken_dir=self.broken, quiet=True)
        R.restore(self.cat, broken_dir=self.broken, quiet=True)
        ids = [e["id"] for e in self.read("models-opamp.json")]
        self.assertEqual(len(ids), len(set(ids)))


if __name__ == "__main__":
    unittest.main()
