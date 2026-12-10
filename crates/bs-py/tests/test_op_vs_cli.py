"""The native numbers against the tree's own `bspice` on the same file.

The binding calls the same `bs_engine::analysis` functions the CLI calls, so the diode operating point and a default
transient are expected bit-identical; the tolerance is fixed at 1e-12 relative, and a failure prints the two
values. Without `BSPICE_CLI` each test prints SKIPPED and returns (and `BS_REQUIRE_ALL=1` makes that a failure).
"""

import unittest

import numpy as np

import betterspice as bs
import config


def close(a, b):
    return abs(a - b) <= 1e-12 * max(1.0, abs(a), abs(b))


class DiodeOpTest(unittest.TestCase):
    def test_operating_point_matches_the_cli(self):
        cli = config.cli()
        if not cli:
            return
        c = config.diode_circuit()
        path = config.tmpdir() / "diode_op.bsc"
        c.save(str(path))
        r = c.op()
        mine = r.to_json()
        theirs = config.cli_json(config.run_cli(cli, "op", str(path)))

        self.assertEqual(mine["analysis"], "op")
        self.assertEqual(mine["net_names"], theirs["net_names"])
        self.assertEqual(mine["part_ids"], theirs["part_ids"])
        self.assertEqual(len(mine["node_v"]), len(theirs["node_v"]))
        for a, b in zip(mine["node_v"], theirs["node_v"]):
            self.assertTrue(close(a, b), f"node voltage {a} != {b}")
        self.assertEqual(len(mine["pin_i"]), len(theirs["pin_i"]))
        for pa, pb in zip(mine["pin_i"], theirs["pin_i"]):
            self.assertEqual(len(pa), len(pb))
            for a, b in zip(pa, pb):
                self.assertTrue(close(a, b), f"pin current {a} != {b}")
        for a, b in zip(mine["power"], theirs["power"]):
            self.assertTrue(close(a, b), f"power {a} != {b}")
        self.assertEqual(mine["iters"], theirs["iters"])
        self.assertEqual(mine["method"], theirs["method"])

        # the diode's own forward point, and the resistor's law on the same numbers
        v_out = r["V(OUT)"]
        self.assertIsInstance(v_out, float)
        self.assertGreater(v_out, 0.6)
        self.assertLess(v_out, 0.8)
        i_r1 = r["I(R1)"]
        self.assertLessEqual(abs(i_r1 - (5.0 - v_out) / 1000.0), 1e-12 * max(1.0, abs(i_r1)))
        self.assertEqual(r["OUT"], v_out, "a bare net name means V(net)")

    def test_default_transient_matches_the_cli(self):
        cli = config.cli()
        if not cli:
            return
        doc = config.empty_circuit("rc defaults")
        doc["sim"] = {"simulate": {"stop": 5e-3, "maxStep": 1e-5}}
        c = bs.Circuit.from_json(doc)
        c.apply(config.rc_ops())
        path = config.tmpdir() / "rc_defaults.bsc"
        c.save(str(path))
        mine = c.tran()
        theirs = config.cli_json(config.run_cli(cli, "tran", str(path)))

        self.assertEqual(mine.x_name, theirs["x_name"])
        self.assertEqual(len(mine.time), len(theirs["t"]))
        self.assertTrue(np.array_equal(np.asarray(mine.time), np.asarray(theirs["t"])), "the time axes differ")
        their_series = {s["name"]: np.asarray(s["values"]) for s in theirs["series"]}
        mine_series = {s["name"]: np.asarray(s["values"]) for s in mine.to_json()["series"]}
        self.assertEqual(sorted(mine_series), sorted(their_series))
        for name in sorted(mine_series):
            self.assertTrue(np.array_equal(mine_series[name], their_series[name]), f"series {name} differs from the CLI")


if __name__ == "__main__":
    unittest.main()
