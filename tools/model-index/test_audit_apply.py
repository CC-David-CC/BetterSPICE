"""Tests for audit_apply.py (apply / restore / aliases). Run: python -I tools/model-index/test_audit_apply.py"""
import importlib.util
import io
import json
import os
import shutil
import tempfile
import unittest
from contextlib import redirect_stdout

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("audit_apply", os.path.join(HERE, "audit_apply.py"))
A = importlib.util.module_from_spec(spec)
spec.loader.exec_module(A)


def entry(i, mpn, kind, **kw):
    e = {"id": i, "mpn": mpn, "kind": kind, "manufacturer": None, "dialect": "pspice", "encrypted": False, "pins": [],
         "file": f"acme/{mpn}.lib", "line": 1, "description": "", "source": "raw", "type": "model:NPN", "st": "w"}
    e.update(kw)
    return e


class AliasResolution(unittest.TestCase):
    def test_chain_and_cycle(self):
        a = {"a": "b", "b": "c", "x": "y", "y": "x"}
        self.assertEqual(A.resolve_alias("a", a), "c")
        self.assertEqual(A.resolve_alias("b", a), "c")
        self.assertEqual(A.resolve_alias("c", a), "c")
        self.assertEqual(A.resolve_alias("zz", a), "zz")
        self.assertEqual(A.resolve_alias("x", a), "x")  # cycle: unchanged

    def test_norm_mpn(self):
        self.assertEqual(A.norm_mpn("bc547-b"), "BC547B")
        self.assertEqual(A.norm_mpn("2N 3904/A"), "2N3904A")


class ApplyRestore(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="bs-audit-")
        self.cat = os.path.join(self.d, "catalog")
        self.dec = os.path.join(self.d, "audit")
        self.broken = os.path.join(self.d, "broken")
        os.makedirs(self.dec)
        npn = [entry("n1", "13003", "npn", manufacturer="Analog Devices", file="bordodynov/13003.lib"),
               entry("n2", "13003", "npn", manufacturer="NXP", file="nxp/13003.lib"),
               entry("n3", "2N3904", "npn"), entry("n4", "2n3904", "npn", file="gh-x/2n3904.lib"),
               entry("n5", "BC557", "npn"),          # a PNP card filed under npn
               entry("n6", "1", "npn")]              # junk
        other = [entry("o1", "2N3904", "other", type="subckt"), entry("o2", "X1", "other", type="subckt"),
                 entry("o5", "LDCR", "other", type="subckt", file="ti/TPS1.lib"),
                 entry("o3", "LM358", "other", type="subckt"), entry("o4", "LM358", "other", type="subckt", file="b/LM358.lib")]
        pnp = [entry("p1", "BC327", "pnp", type="model:PNP")]
        fixd = [entry("f1", "BC327", "pnp", type="model:PNP", source="rawfix", file="audit/pnp/BC327.lib", manufacturer=None)]
        self.write("fragments.json", [{"id": "z9", "mpn": "BLK", "kind": "other"}])
        self.write("models-npn.json", npn)
        self.write("models-other.json", other)
        self.write("models-pnp.json", pnp + fixd)
        self.write("categories.json", {"total": 13, "kinds": {}, "files": {"npn": ["models-npn.json"], "other": ["models-other.json"], "pnp": ["models-pnp.json"]},
                                       "sources": {"raw": {"root": "library/raw"}}, "status_counts": {}})
        self.write("aliases.json", {"aliases": {"old0": "n4"}})  # from an earlier audit: n4 is dropped now, so old0 -> n3
        self.dfile("npn.json", {"kind": "npn", "agent": "B",
                                "drop": [{"id": "n1", "keep": "n2", "mpn": "13003"}, {"id": "n4", "keep": "n3", "mpn": "2N3904"}],
                                "rekind": [{"id": "n5", "to": "pnp", "why": "PNP card"}],
                                "retire": [{"id": "n6", "why": "junk name", "tried": "nothing to fix"}],
                                "maker": [{"id": "n2", "manufacturer": "NXP"}],
                                "meta": [{"id": "n1", "description": "NPN power", "why": "dropped copy: goes to its keeper"}]})
        self.dfile("pnp.json", {"kind": "pnp", "agent": "B",
                                "fix": [{"id": "p1", "file": "library/raw-fix/audit/pnp/BC327.lib", "mpn": "BC327", "datasheet": "https://x", "changed": "BF"}]})
        self.dfile("other.json", {"kind": "other", "agent": "E",
                                  "drop": [{"id": "o1", "keep": "n4", "mpn": "2N3904"},       # chain: n4 -> n3
                                           {"id": "o3", "keep": "o4"}, {"id": "o4", "keep": "o3"}],  # cycle: o3 kept
                                  "retire": [{"id": "o2", "why": "junk"}],
                                  "fragment": [{"id": "o5", "why": "TI building block", "parents": ["TPS1"]}],
                                  "rename": [{"id": "o3", "mpn": "LM358-ACME", "why": "different device"}]})

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def write(self, rel, data):
        p = os.path.join(self.cat, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as fh:
            json.dump(data, fh)

    def dfile(self, name, data):
        with open(os.path.join(self.dec, name), "w", encoding="utf-8") as fh:
            json.dump(data, fh)

    def read(self, rel):
        with open(os.path.join(self.cat, rel), encoding="utf-8") as fh:
            return json.load(fh)

    def entries(self):
        cats = self.read("categories.json")
        return {e["id"]: (k, e) for k, fs in cats["files"].items() for f in fs for e in self.read(f)}

    def run_apply(self, dry=False):
        with redirect_stdout(io.StringIO()) as out:
            r = A.apply(self.cat, self.dec, self.broken, dry_run=dry)
        return r, out.getvalue()

    def test_dry_run_changes_nothing(self):
        before = self.entries()
        (summary, P), text = self.run_apply(dry=True)
        self.assertEqual(self.entries(), before)
        self.assertIn("npn", text)
        self.assertEqual(summary["npn"]["drop"], 2)
        self.assertEqual(summary["pnp"]["rekind_in"], 1)
        self.assertEqual(summary["pnp"]["fix"], 1)
        self.assertFalse(os.path.exists(os.path.join(self.cat, "duplicates")))

    def test_apply_and_restore(self):
        before = self.entries()
        self.run_apply()
        got = self.entries()
        for gone in ("n1", "n4", "n6", "o1", "o2", "o4", "o5", "p1"):
            self.assertNotIn(gone, got)
        self.assertEqual(got["n5"][0], "pnp")                       # rekinded
        self.assertEqual(got["n5"][1]["kind"], "pnp")
        self.assertEqual(got["o3"][1]["part"], "LM358-ACME")        # renamed, definition name kept
        self.assertEqual(got["o3"][1]["mpn"], "LM358")
        self.assertEqual(got["n2"][1]["description"], "NPN power")  # meta from the dropped copy
        self.assertIn("fix", got["f1"][1]["audit"])
        al = self.read("aliases.json")["aliases"]
        self.assertEqual(al["n1"], "n2")
        self.assertEqual(al["o1"], "n3")                            # chain resolved to the final keeper
        self.assertEqual(al["p1"], "f1")                            # old id -> corrected model
        self.assertEqual(al["old0"], "n3")                          # earlier alias re-pointed
        self.assertEqual(al["o4"], "o3")                            # cycle broken at the smallest id
        self.assertNotIn("o3", al)
        dup = self.read("duplicates/npn.json")["entries"]
        self.assertEqual({d["id"]: d["keeper"] for d in dup}, {"n1": "n2", "n4": "n3"})
        with open(os.path.join(self.broken, "audit", "index.csv"), encoding="utf-8") as fh:
            csvt = fh.read()
        self.assertIn("n6", csvt)
        self.assertIn("o2", csvt)
        fr = {x["id"]: x for x in self.read("fragments.json")}
        self.assertTrue(fr["o5"]["audit"] and "z9" in fr)
        self.assertNotIn("o5", al)
        cats = self.read("categories.json")
        self.assertEqual(cats["audit"]["dropped"], 5)
        self.assertEqual(cats["audit"]["fragments"], 1)
        self.assertEqual(cats["total"], len(got))
        # re-running gives the same result (restores first)
        self.run_apply()
        self.assertEqual(set(self.entries()), set(got))
        # restore puts everything back as it was
        with redirect_stdout(io.StringIO()):
            A.restore(self.cat, self.broken)
        after = self.entries()
        self.assertEqual(set(after), set(before))
        for i, (k, e) in before.items():
            self.assertEqual(after[i][0], k, i)
            self.assertEqual(after[i][1], e, i)
        self.assertFalse(os.path.exists(os.path.join(self.cat, "aliases.json")))
        self.assertFalse(os.path.exists(os.path.join(self.cat, "duplicates")))
        self.assertEqual([x["id"] for x in self.read("fragments.json")], ["z9"])

    def test_drop_to_retired_keeper_is_cancelled(self):
        self.dfile("zz.json", {"kind": "npn", "agent": "Z", "retire": [{"id": "n2", "why": "wrong"}]})
        (summary, P), text = self.run_apply(dry=True)
        self.assertNotIn("n1", P.removed)      # its keeper is retired: n1 stays
        self.assertEqual(P.removed["n2"]["op"], "retire")
        self.assertIn("conflict", text)

    def test_drop_towards_a_missing_keeper_yields_to_a_drop_towards_a_live_one(self):
        # LTC1992-2: two copies of one part, dropped for a third that is no longer in the catalog by one decision file and for each other by
        # another; the first decision used to win and both stayed
        self.write("models-opamp.json", [entry("l1", "LTC1992-2", "opamp", type="subckt"), entry("l2", "LTC1992-2", "opamp", type="subckt", file="b/LTC4.lib")])
        cats = self.read("categories.json")
        cats["files"]["opamp"] = ["models-opamp.json"]
        self.write("categories.json", cats)
        self.dfile("opamp.json", {"kind": "opamp", "agent": "A", "drop": [{"id": "l1", "keep": "gone"}, {"id": "l2", "keep": "gone"}]})
        self.dfile("zz-opamp.json", {"kind": "opamp", "agent": "Z", "drop": [{"id": "l2", "keep": "l1"}]})
        self.run_apply()
        got = self.entries()
        self.assertIn("l1", got)
        self.assertNotIn("l2", got)
        self.assertEqual(self.read("aliases.json")["aliases"]["l2"], "l1")

    def test_shard_split(self):
        old = A.MAX_FILE_JSON
        A.MAX_FILE_JSON = 300
        try:
            self.run_apply()
        finally:
            A.MAX_FILE_JSON = old
        cats = self.read("categories.json")
        self.assertGreater(len(cats["files"]["pnp"]), 1)
        self.assertIn("n5", self.entries())


if __name__ == "__main__":
    unittest.main()
