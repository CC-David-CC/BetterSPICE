"""Waveform math on a finished run: the engine's wavemath through ``Result.__getitem__``.

A 1 V / 1 kHz sine into a 1 kOhm / 1 kOhm divider: V(OUT) is the source, V(B) is half of it. ``ddt``, ``rms``, ``db``,
``V(A,B)`` and ``xy`` are the CLI's ``--probes`` expressions; the tolerances are the pre-registered ones.
"""

import math
import unittest

import numpy as np

import betterspice as bs
import config

FREQ = 1000.0
OMEGA = 2.0 * math.pi * FREQ


class WaveMathTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.c = config.sine_divider_circuit()
        cls.r = cls.c.tran(stop=2e-3, step=1e-6)

    def test_sine_and_divider(self):
        t, v = self.r.time, self.r["V(OUT)"]
        self.assertEqual(v.dtype, np.float64)
        self.assertEqual(len(t), len(v))
        self.assertLessEqual(float(np.max(np.abs(v - np.sin(OMEGA * t)))), 1e-6)
        self.assertLessEqual(float(np.max(np.abs(self.r["V(B)"] - 0.5 * v))), 1e-6)

    def test_ddt_at_the_last_sample(self):
        t, ddt = self.r.time, self.r["ddt(V(OUT))"]
        self.assertEqual(ddt.dtype, np.float64)
        self.assertEqual(len(ddt), len(t))
        want = OMEGA * math.cos(OMEGA * float(t[-1]))
        self.assertLessEqual(abs(float(ddt[-1]) - want) / abs(want), 1e-3)

    def test_running_rms(self):
        t, v, rms = self.r.time, self.r["V(OUT)"], self.r["rms(V(OUT))"]
        self.assertEqual(rms.dtype, np.float64)
        self.assertEqual(len(rms), len(t))
        running = math.sqrt(float(np.trapezoid(np.asarray(v) ** 2, np.asarray(t))) / float(t[-1]))
        self.assertLessEqual(abs(float(rms[-1]) - running), 1e-4)
        self.assertAlmostEqual(float(rms[-1]) / (1.0 / math.sqrt(2.0)), 1.0, delta=1e-3)

    def test_db_sample_by_sample(self):
        v, db = self.r["V(OUT)"], self.r["db(V(OUT))"]
        self.assertEqual(db.dtype, np.float64)
        loud = np.abs(v) >= 1e-6
        self.assertGreater(int(np.count_nonzero(loud)), 1000)
        want = 20.0 * np.log10(np.abs(v[loud]))
        self.assertLessEqual(float(np.max(np.abs(db[loud] - want))), 1e-9)

    def test_difference_and_xy(self):
        out, b = self.r["V(OUT)"], self.r["V(B)"]
        self.assertTrue(np.array_equal(self.r["V(OUT,B)"], out - b))
        pair = self.r["xy(V(OUT), I(R1))"]
        self.assertIsInstance(pair, tuple)
        x, y = pair
        self.assertEqual(x.dtype, np.float64)
        self.assertEqual(y.dtype, np.float64)
        self.assertEqual(len(x), len(y))
        self.assertTrue(np.array_equal(x, out))
        self.assertTrue(np.array_equal(y, self.r["I(R1)"]))
        self.assertIs(self.r["xy(V(OUT), I(R1))"], pair, "the curve is cached like every other signal")

    def test_broken_expression_and_unknown_name(self):
        with self.assertRaises(bs.BspiceError) as caught:
            _ = self.r["ddt(NOPE)"]
        e = caught.exception
        self.assertEqual(e.code, "E_PARAM")
        self.assertTrue(e.message)
        self.assertTrue(e.fix)
        self.assertTrue(e.diags)
        # a minus is expression syntax like `+` and `*`, so these reach the engine's message and fix, not a KeyError
        for broken in ("V(OUT)-V(NOPE)", "-V(NOPE)", "V(NOPE)-V(OUT)"):
            with self.assertRaises(bs.BspiceError, msg=broken) as caught:
                _ = self.r[broken]
            self.assertEqual(caught.exception.code, "E_PARAM", broken)
            self.assertTrue(caught.exception.fix, broken)
        with self.assertRaises(KeyError):
            _ = self.r["no such signal"]
        self.assertIsNone(self.r.get("no such signal"))
        self.assertEqual(self.r.get("V(OUT)").dtype, np.float64)


if __name__ == "__main__":
    unittest.main()
