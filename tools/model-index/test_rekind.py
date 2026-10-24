"""Tests for rekind.py and index.py's kind overrides. Run: python -I tools/model-index/test_rekind.py"""
import importlib.util
import json
import os
import shutil
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))


def load(name):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, name + ".py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


RK = load("rekind")
IX = load("index")

BUFFER = ("Runs (works), but no pin order tried makes a unity-gain buffer (tried 3 orders and 812 electrical probes of supply and signal pins "
          "at ±5/±15/±2.5/±0.9/±40 V and 0-5 V; pins 1 2 3 4 5 6 7 8).")
BUFFER_CUT = BUFFER.replace("812 electrical probes of supply and signal pins", "812 electrical probes of supply and signal pins (stopped at the time limit)")
NO_SEARCH = "Runs (works), but no pin order tried makes a unity-gain buffer (tried 3 orders at ±5/±15/±2.5/±0.9/±40 V and 0-5 V; pins 1 2 3 4 5)."
NMOS = ("Runs (converted), but does not behave like a nmos with pins D G S: as N-channel: drain current only 1e-9 A at |Vgs| = 10 V "
        "(12 bench variants: 4 gate drives x 6 pin orders x polarities).")
NMOS_CUT = NMOS.replace("polarities)", "polarities, stopped at the time limit)")


def entry(i, mpn, kind, **kw):
    e = {"id": i, "mpn": mpn, "kind": kind, "manufacturer": "ACME", "dialect": "pspice", "encrypted": False, "pins": ["1", "2", "3"],
         "file": f"acme/{mpn}.lib", "line": 1, "description": "", "source": "raw", "type": "subckt"}
    e.update(kw)
    return e


class Rekind(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix="bs-rekind-")
        self.cat = os.path.join(self.d, "catalog")
        os.makedirs(os.path.join(self.cat, "model-status"))
        self.entries = [entry("a1", "INA1", "opamp"), entry("a2", "LONGSEARCH", "opamp"), entry("a3", "TL072", "opamp"), entry("a4", "NOSEARCH", "opamp"),
                        entry("n1", "BD45251", "nmos", pins=["VOUT", "VDD", "ER", "GND"]), entry("n2", "SLOWFET", "nmos", pins=["VOUT", "VDD", "ER", "GND"]), entry("n3", "RP3055", "nmos", pins=["2", "1", "3"]), entry("r1", "LM2576", "regulator"),
                        entry("e1", "ENC", "opamp", encrypted=True)]
        with open(os.path.join(self.cat, "models-opamp.json"), "w") as fh:
            json.dump([e for e in self.entries if e["kind"] == "opamp"], fh)
        with open(os.path.join(self.cat, "models-nmos.json"), "w") as fh:
            json.dump([e for e in self.entries if e["kind"] == "nmos"], fh)
        with open(os.path.join(self.cat, "models-regulator.json"), "w") as fh:
            json.dump([e for e in self.entries if e["kind"] == "regulator"], fh)
        with open(os.path.join(self.cat, "categories.json"), "w") as fh:
            json.dump({"total": 9, "kinds": {}, "files": {"opamp": ["models-opamp.json"], "nmos": ["models-nmos.json"], "regulator": ["models-regulator.json"]}}, fh)
        status = {"opamp": {"a1": {"s": "broken", "reason": BUFFER}, "a2": {"s": "broken", "reason": BUFFER_CUT}, "a3": {"s": "works"},
                            "a4": {"s": "broken", "reason": NO_SEARCH}, "e1": {"s": "broken", "reason": BUFFER}},
                  "nmos": {"n1": {"s": "broken", "reason": NMOS}, "n2": {"s": "broken", "reason": NMOS_CUT}, "n3": {"s": "broken", "reason": NMOS}},
                  "regulator": {"r1": {"s": "broken", "reason": "Runs (works), but a switching regulator or controller needs its inductor, diode and feedback parts"}}}
        for k, m in status.items():
            with open(os.path.join(self.cat, "model-status", f"{k}.json"), "w") as fh:
                json.dump({"kind": k, "models": m}, fh)
        self.ov = os.path.join(self.d, "ov.json")
        self.moved = os.path.join(self.d, "moved.ids")

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def shard_kinds(self):
        cats = json.load(open(os.path.join(self.cat, "categories.json")))
        out = {}
        for k, fs in cats["files"].items():
            for f in fs:
                for e in json.load(open(os.path.join(self.cat, f))):
                    out[e["id"]] = k
        return out, cats

    def test_only_finished_verdicts_move(self):
        moved = RK.run(self.cat, set(RK.DEFAULT_KINDS), overrides_path=self.ov, moved_path=self.moved)
        self.assertEqual(sorted(i for i, _ in moved), ["a1", "n1"])
        kinds, cats = self.shard_kinds()
        self.assertEqual(kinds["a1"], "other")
        self.assertEqual(kinds["n1"], "other")
        # the search that ran out of time, a bench without the search, a pass, an encrypted entry, a regulator and
        # a three-pin transistor that does not behave (a model problem) stay
        for i, k in (("n3", "nmos"), ("a2", "opamp"), ("a3", "opamp"), ("a4", "opamp"), ("e1", "opamp"), ("n2", "nmos"), ("r1", "regulator")):
            self.assertEqual(kinds[i], k, i)
        self.assertEqual(cats["total"], 9)
        self.assertEqual(cats["kinds"]["other"], 2)
        self.assertEqual(sorted(open(self.moved).read().split()), ["a1", "n1"])
        ov = json.load(open(self.ov))["overrides"]
        self.assertEqual(ov["a1"]["kind"], "other")
        self.assertEqual(ov["a1"]["was"], "opamp")

    def test_dry_run_changes_nothing(self):
        RK.run(self.cat, set(RK.DEFAULT_KINDS), dry=True, overrides_path=self.ov, moved_path=self.moved)
        kinds, _ = self.shard_kinds()
        self.assertEqual(kinds["a1"], "opamp")
        self.assertFalse(os.path.exists(self.ov))

    def test_index_applies_the_overrides(self):
        RK.run(self.cat, set(RK.DEFAULT_KINDS), overrides_path=self.ov, moved_path=self.moved)
        fresh = [entry("a1", "INA1", "opamp"), entry("a3", "TL072", "opamp"), entry("n1", "BD45251", "nmos")]
        self.assertEqual(IX.apply_kind_overrides(fresh, self.ov), 2)
        self.assertEqual([e["kind"] for e in fresh], ["other", "opamp", "other"])
        # an entry that is filed under another kind than the one the override was made for is left alone
        again = [entry("a1", "INA1", "comparator")]
        self.assertEqual(IX.apply_kind_overrides(again, self.ov), 0)
        self.assertEqual(IX.apply_kind_overrides(fresh, os.path.join(self.d, "missing.json")), 0)


if __name__ == "__main__":
    unittest.main()
