"""The RC step against its closed form, the measurement kinds that read a transient, and a DC sweep of the same circuit.

R = 1 kOhm, C = 1 uF, so tau = R*C = 1 ms; V1 is a 0 -> 1 V pulse with 1 ns edges. The tolerances are the ones
fixed in advance: 2e-4 V against the closed form, 1e-4 V at 5 ms, 0.2 % on the 10-90 % rise time.
"""

import math
import unittest

import numpy as np

import betterspice as bs
import config

TAU = 1e-3
V_FINAL = 1.0 - math.exp(-5.0)  # 0.9932620530009145: 1 - exp(-5 ms / 1 ms)


class RcStepTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.c = config.rc_circuit()
        cls.r = cls.c.tran(stop=5e-3, step=1e-5)
        # the rise measurement needs the step to have settled at the end of the window: the engine takes the step
        # amplitude from the first and the last sample (measure.rs step_levels), so 5 tau would give the 10-90 % of
        # 0.9933 V (2.139 ms), not of the 1 V step. 20 tau is the engine's own test length (measure.rs rc_step).
        cls.r20 = cls.c.tran(stop=20e-3, step=1e-5)

    def test_time_axis_keeps_every_step(self):
        t, v = self.r.time, self.r["V(OUT)"]
        self.assertEqual(self.r.analysis, "tran")
        self.assertEqual(t.dtype, np.float64)
        self.assertEqual(v.dtype, np.float64)
        self.assertEqual(len(t), len(v))
        self.assertEqual(float(t[0]), 0.0)
        self.assertAlmostEqual(float(t[-1]), 5e-3, delta=1e-12)
        self.assertTrue(np.all(np.diff(t) > 0.0), "the time axis must strictly increase")
        self.assertGreater(len(t), 400, "the run must keep every step, not a thinned curve")
        self.assertIsNone(self.r.freq)
        self.assertTrue(np.array_equal(self.r.x, t))
        self.assertEqual(self.r.x_name, "time")

    def test_names_and_json_shape(self):
        names = self.r.names
        self.assertIn("V(OUT)", names)
        self.assertIn("I(R1)", names)
        self.assertTrue(all(isinstance(n, str) and n for n in names))
        doc = self.r.to_json()
        self.assertEqual(doc["analysis"], "tran")
        self.assertEqual(len(doc["t"]), len(self.r.time))
        self.assertEqual(doc["x_name"], "time")
        self.assertEqual([s["name"] for s in doc["series"]], names)
        self.assertTrue(all(len(s["values"]) == len(doc["t"]) for s in doc["series"]))
        self.assertIsInstance(doc["diags"], list)

    def test_step_matches_the_closed_form(self):
        t, v = self.r.time, self.r["V(OUT)"]
        exact = 1.0 - np.exp(-t / TAU)
        window = (t > 0.2e-3) & (t < 3.9e-3)
        self.assertGreater(int(np.count_nonzero(window)), 300)
        worst = float(np.max(np.abs(v[window] - exact[window])))
        self.assertLessEqual(worst, 2e-4, f"max |V - (1 - exp(-t/tau))| over 0.2 ms to 3.9 ms is {worst} V")

    def test_final_value(self):
        v = self.r["V(OUT)"]
        self.assertLessEqual(abs(float(v[-1]) - V_FINAL), 1e-4, "V(5 ms) is not within 1e-4 V of 1 - exp(-5)")

    def test_rise_time_and_limits(self):
        rise = self.r20.measure([{"name": "rise", "kind": "rise", "signal": "V(OUT)"}])["rise"]
        self.assertEqual(rise.kind, "rise")
        self.assertEqual(rise.unit, "s")
        self.assertIsNone(rise.passed, "no limits means no verdict")
        self.assertIsNotNone(rise.value)
        # the 10-90 % rise of 1 - exp(-t/tau) is exactly tau * ln(9)
        self.assertAlmostEqual(rise.value / (TAU * math.log(9.0)), 1.0, delta=2e-3)

        # the 5 ms run pins the engine's own step rule: the levels are its first and last sample, so the value is the
        # 10-90 % rise of that (slightly smaller) step; a change of the rule shows up here
        t, v = np.asarray(self.r.time), np.asarray(self.r["V(OUT)"])
        step = float(v[-1] - v[0])
        low, high = float(v[0]) + 0.1 * step, float(v[0]) + 0.9 * step
        t_low = float(np.interp(low, v, t))
        t_high = float(np.interp(high, v, t))
        five_ms = self.r.measure([{"name": "rise", "kind": "rise", "signal": "V(OUT)"}])["rise"].value
        self.assertAlmostEqual(five_ms, t_high - t_low, delta=1e-12)

        passed = self.r20.measure([{"name": "rise", "kind": "rise", "signal": "V(OUT)", "min": 2.19e-3, "max": 2.2e-3}])
        self.assertTrue(passed.all_pass)
        self.assertTrue(passed["rise"].passed)

        failed = self.r20.measure([{"name": "rise", "kind": "rise", "signal": "V(OUT)", "max": 1e-9}])
        self.assertFalse(failed.all_pass)
        self.assertFalse(failed["rise"].passed)
        self.assertEqual(len(failed), 1)
        self.assertEqual(list(failed), failed.results)

    def test_final_measurement(self):
        final = self.r.measure([{"name": "final", "kind": "final", "signal": "V(OUT)"}])["final"]
        self.assertIsNotNone(final.value)
        self.assertLessEqual(abs(final.value - V_FINAL), 1e-4)

    def test_measurements_object(self):
        m = self.r.measure([{"name": "pp", "kind": "pp", "signal": "V(OUT)", "min": 0.9, "max": 1.0}])
        self.assertEqual(len(m), 1)
        self.assertIsInstance(m[0], bs.Measurement)
        self.assertIs(m[0], m["pp"])
        self.assertEqual(m["pp"].unit, "V")
        self.assertEqual(m["pp"].min, 0.9)
        self.assertEqual(m["pp"].max, 1.0)
        self.assertIsInstance(m.diags, list)
        self.assertEqual(m.diags, [], "a rise/pp measurement has no Fourier guard")
        doc = m.to_json()
        self.assertTrue(doc["allPass"])
        self.assertEqual(doc["results"][0]["name"], "pp")
        self.assertEqual(doc["results"][0]["kind"], "pp")
        self.assertIs(doc["results"][0]["pass"], True)
        self.assertIn("diags", doc)
        self.assertEqual(m["pp"].to_json()["pass"], True)
        with self.assertRaises(IndexError):
            _ = m[1]
        with self.assertRaises(KeyError):
            _ = m["nope"]

    def test_circuit_measure_uses_the_last_run(self):
        value = self.c.measure([{"name": "rise", "kind": "rise", "signal": "V(OUT)"}])["rise"].value
        self.assertEqual(value, self.r20.measure([{"name": "rise", "kind": "rise", "signal": "V(OUT)"}])["rise"].value)

    def test_saved_measurements_are_used(self):
        doc = config.empty_circuit("saved measurements")
        doc["measurements"] = [{"name": "rise", "kind": "rise", "signal": "V(OUT)", "max": 3e-3}]
        c = bs.Circuit.from_json(doc)
        c.apply(config.rc_ops())
        r = c.tran(stop=5e-3, step=1e-5)
        saved = r.measure()
        self.assertEqual(len(saved), 1)
        self.assertEqual(saved["rise"].kind, "rise")
        self.assertTrue(saved["rise"].passed)
        self.assertEqual(saved["rise"].value, r.measure([{"name": "rise", "kind": "rise", "signal": "V(OUT)", "max": 3e-3}])["rise"].value)


class DcSweepTest(unittest.TestCase):
    """The fourth documented analysis: a DC sweep of the source, its result shape and a measurement on the run.

    At DC the capacitor is an open circuit, so V(OUT) follows V1 exactly: the sweep checks the x axis, the series and
    the defaults without the transient solver in the way.
    """

    @classmethod
    def setUpClass(cls):
        cls.c = config.rc_circuit("dc sweep")
        # the defaults test needs a source the DC sweep may pick without a name: the RC circuit's source is a vpulse,
        # and the DC default is the first vdc/idc part, so that test uses the divider circuit
        cls.divider = config.divider_circuit("dc defaults")

    def test_points_and_series(self):
        r = self.c.dc("V1", 0.0, 1.0, 0.1)
        self.assertEqual(r.analysis, "dc")
        self.assertIsNone(r.time)
        self.assertIsNone(r.freq)
        self.assertEqual(r.x_name, "V1")
        x, v = r.x, r["V(OUT)"]
        self.assertEqual(x.dtype, np.float64)
        self.assertEqual(v.dtype, np.float64)
        self.assertEqual(len(x), 11, f"0 V to 1 V in 0.1 V steps is 11 points, got {len(x)}")
        self.assertEqual(len(v), 11)
        self.assertAlmostEqual(float(x[0]), 0.0, delta=1e-12)
        self.assertAlmostEqual(float(x[-1]), 1.0, delta=1e-9)
        self.assertTrue(np.all(np.diff(x) > 0.0), "the swept values must increase")
        self.assertLessEqual(float(np.max(np.abs(v - x))), 1e-6, "at DC the capacitor is open: V(OUT) = V1")
        self.assertIn("V(OUT)", r.names)
        doc = r.to_json()
        self.assertEqual(doc["analysis"], "dc")
        self.assertEqual(doc["x_name"], "V1")
        self.assertEqual(len(doc["t"]), 11)
        series = [s for s in doc["series"] if s["name"] == "V(OUT)"]
        self.assertEqual(len(series), 1)
        self.assertEqual(len(series[0]["values"]), 11)

    def test_defaults_and_measurement(self):
        # source defaults to the first vdc/idc in document order (V1), step to (stop-start)/100: 101 points
        r = self.divider.dc(start=0.0, stop=5.0)
        self.assertEqual(r.x_name, "V1")
        self.assertEqual(len(r.x), 101)
        self.assertAlmostEqual(float(r.x[-1]), 5.0, delta=1e-9)
        # the two equal resistors halve the swept source: V(OUT) = V1 / 2 = 2.5 V at the last point
        v = r["V(OUT)"]
        self.assertLessEqual(float(np.max(np.abs(v - 0.5 * np.asarray(r.x)))), 1e-6)
        final = r.measure([{"name": "final", "kind": "final", "signal": "V(OUT)"}])["final"]
        self.assertEqual(final.kind, "final")
        self.assertIsNotNone(final.value)
        self.assertLessEqual(abs(final.value - 2.5), 1e-6, "the last sweep point is V1 = 5 V and V(OUT) is half of it")


if __name__ == "__main__":
    unittest.main()
