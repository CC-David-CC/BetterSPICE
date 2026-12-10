"""The document ops through ``Circuit.apply``: the same batch ``bspice app apply`` takes, atomicity, save/load and the
CLI parity of the resulting document (when ``BSPICE_CLI`` is set)."""

import json
import unittest

import betterspice as bs
import config

DOC_KEYS = ("parts", "wires", "labels", "probes")


class ApplyTest(unittest.TestCase):
    def test_rc_from_ops(self):
        c = bs.Circuit.from_json(config.empty_circuit("rc step"))
        result = c.apply(config.rc_ops())
        self.assertTrue(result.applied)
        self.assertEqual(result.added, ["V1", "R1", "C1", "G1"])
        self.assertEqual(len(result.steps), len(config.rc_ops()))
        self.assertIn("Added V1", result.summary)
        doc = result.to_json()
        self.assertEqual(doc["added"], ["V1", "R1", "C1", "G1"])
        self.assertTrue(doc["applied"])
        summary = c.summary()
        self.assertEqual(summary["counts"]["parts"], 4)
        self.assertEqual(summary["counts"]["wires"], 1)
        self.assertEqual(summary["counts"]["labels"], 1)
        self.assertEqual(summary["counts"]["sheets"], 0)
        self.assertEqual(summary["counts"]["bypassed"], 0)
        self.assertEqual(c.name, "rc step")
        self.assertIsNone(c.path)
        self.assertIn("Circuit(name=", repr(c))
        self.assertIn("parts=4", repr(c))

    def test_json_round_trip(self):
        c = bs.Circuit.from_json(config.empty_circuit("round trip"))
        c.apply(config.rc_ops())
        text = c.to_json()
        doc = json.loads(text)
        again = bs.Circuit.from_json(text)
        self.assertEqual(again.name, c.name)
        self.assertIsNone(again.path)
        again_doc = json.loads(again.to_json())
        for key in DOC_KEYS:
            self.assertEqual(again_doc[key], doc[key], key)

        path = config.tmpdir() / "round_trip.bsc"
        c.save(str(path))
        self.assertEqual(path.read_text(encoding="utf-8"), text)
        self.assertEqual(c.path, str(path))
        loaded = bs.Circuit.load(str(path))
        self.assertEqual(loaded.path, str(path))
        self.assertEqual(loaded.to_json(), text)
        # a second save without a path writes the loaded file again, nothing else
        loaded.save()
        self.assertEqual(path.read_text(encoding="utf-8"), text)

    def test_refused_op_changes_nothing(self):
        c = bs.Circuit.from_json(config.empty_circuit("atomic"))
        c.apply(config.rc_ops())
        before = c.to_json()
        with self.assertRaises(bs.BspiceError) as caught:
            c.apply([{"op": "del", "ids": ["R1"]}, {"op": "nope"}])
        e = caught.exception
        self.assertEqual(e.code, "E_PARAM")
        self.assertIn("ops[1]", e.message)
        self.assertIn("nope", e.message)
        self.assertIn("add", e.message)
        self.assertTrue(e.fix)
        self.assertTrue(e.diags)
        self.assertEqual(c.to_json(), before, "a refused batch must leave the document unchanged")

    def test_empty_batch(self):
        c = bs.Circuit.from_json(config.empty_circuit("empty"))
        result = c.apply([])
        self.assertFalse(result.applied)
        self.assertEqual(result.added, [])
        self.assertEqual(result.steps, [])
        self.assertFalse(result.to_json()["applied"])

    def test_apply_survives_an_incomplete_circuit(self):
        c = bs.Circuit.from_json(config.empty_circuit("incomplete"))
        c.apply([{"op": "add", "part": {"type": "res", "id": "R1", "pins": [[0, 0], [4, 0]], "p": {"r": 1000}}}])
        # no ground yet: the load is refused, the diagnostic list says why, and the next analysis raises it
        self.assertTrue(any(d.code == "E_NO_GROUND" for d in c.diags), [d.code for d in c.diags])
        with self.assertRaises(bs.BspiceError) as caught:
            c.op()
        self.assertEqual(caught.exception.code, "E_NO_GROUND")

    def test_export_spice(self):
        c = bs.Circuit.from_json(config.empty_circuit("deck"))
        c.apply(config.rc_ops())
        deck = c.export_spice()
        self.assertIsInstance(deck, str)
        self.assertGreaterEqual(len(deck.splitlines()), 5)
        # a ground symbol is the reference node, not a card, so G1 is not in the deck; the three parts are
        for part in ("V1", "R1", "C1"):
            self.assertIn(part, deck, f"{part} missing from the exported deck")
        self.assertIn(" 0 ", deck, "the exported deck must reference the ground node")

    def test_the_same_ops_through_the_cli(self):
        cli = config.cli()
        if not cli:
            return
        work = config.tmpdir() / "apply_parity"
        work.mkdir(exist_ok=True)
        start = work / "start.bsc"
        bs.Circuit.from_json(config.empty_circuit("parity")).save(str(start))
        ops_file = work / "ops.json"
        ops_file.write_text(json.dumps(config.rc_ops()), encoding="utf-8")

        c = bs.Circuit.from_json(config.empty_circuit("parity"))
        c.apply(config.rc_ops())

        proc = config.run_cli(cli, "app", "--file", str(start), "--scratch", "apply", "--ops", "@" + str(ops_file))
        self.assertEqual(proc.returncode, 0, f"stdout: {proc.stdout}\nstderr: {proc.stderr}")
        theirs = json.loads(start.read_text(encoding="utf-8"))
        mine = json.loads(c.to_json())
        for key in DOC_KEYS:
            self.assertEqual(mine[key], theirs[key], f"{key} differ from bspice app apply")


if __name__ == "__main__":
    unittest.main()
