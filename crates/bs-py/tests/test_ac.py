"""The AC sweep of the RC low-pass: the complex response, the corner and the AC measurements.

fc = 1/(2*pi*R*C) = 159.1549 Hz. Tolerances are the pre-registered ones: 1e-6 relative on |z|, 1e-3 degree on the
phase, 0.5 % on the -3 dB corner, 0.01 dB on the gain at fc.

`bw3db` falls 3 dB below the *first point of the sweep* unless `level` gives the reference (docs/AGENT_API.md,
`bs-engine` measure.rs); the sweep starts at 100 Hz, so the test states `level: 0` (the response at DC) explicitly.
"""

import math
import unittest

import numpy as np

import betterspice as bs
import config

FC = 1.0 / (2.0 * math.pi * 1e-3)


class RcAcTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.c = config.rc_circuit()
        cls.r = cls.c.ac("V1", 100, 10e3, 100)

    def test_complex_response_against_the_analytic_one(self):
        r = self.r
        self.assertEqual(r.analysis, "ac")
        z, f = r["V(OUT)"], r.freq
        self.assertEqual(z.dtype, np.complex128)
        self.assertEqual(f.dtype, np.float64)
        self.assertEqual(len(z), len(f))
        self.assertGreater(len(f), 1)
        self.assertTrue(np.all(np.diff(f) > 0.0))
        self.assertIsNone(r.time)
        self.assertEqual(r.x_name, "f")
        self.assertTrue(np.array_equal(r.x, f))
        self.assertIn("V(OUT)", r.names)

        want_mag = 1.0 / np.sqrt(1.0 + (f / FC) ** 2)
        mag = np.abs(z)
        self.assertLessEqual(float(np.max(np.abs(mag - want_mag) / want_mag)), 1e-6)

        want_phase = -np.degrees(np.arctan(f / FC))
        phase = np.degrees(np.angle(z))
        self.assertLessEqual(float(np.max(np.abs(phase - want_phase))), 1e-3)

    def test_the_arrays_round_trip_through_the_engine_columns(self):
        z = self.r["V(OUT)"]
        doc = self.r.to_json()
        self.assertEqual(doc["analysis"], "ac")
        self.assertEqual(len(doc["f"]), len(z))
        series = [s for s in doc["series"] if s["name"] == "V(OUT)"]
        self.assertEqual(len(series), 1)
        mag_db = np.asarray(series[0]["mag_db"], dtype=np.float64)
        phase_deg = np.asarray(series[0]["phase_deg"], dtype=np.float64)
        self.assertLessEqual(float(np.max(np.abs(20.0 * np.log10(np.abs(z)) - mag_db))), 1e-9)
        self.assertLessEqual(float(np.max(np.abs(np.degrees(np.angle(z)) - phase_deg))), 1e-9)

    def test_corner_and_gain_measurements(self):
        bw = self.r.measure([{"name": "bw", "kind": "bw3db", "signal": "V(OUT)", "level": 0.0}])["bw"]
        self.assertEqual(bw.unit, "Hz")
        self.assertIsNotNone(bw.value)
        self.assertAlmostEqual(bw.value / FC, 1.0, delta=0.005)

        gain = self.r.measure([{"name": "g", "kind": "gain", "signal": "V(OUT)", "at": FC}])["g"]
        self.assertEqual(gain.unit, "dB")
        self.assertAlmostEqual(gain.value, -3.0103, delta=0.01)

        phase = self.r.measure([{"name": "p", "kind": "phase", "signal": "V(OUT)", "at": FC}])["p"]
        self.assertAlmostEqual(phase.value, -45.0, delta=0.1)

    def test_expression_sees_the_magnitude_in_db(self):
        db = self.r["db(V(OUT))"]
        self.assertEqual(db.dtype, np.float64)
        self.assertEqual(len(db), len(self.r.freq))
        mag_db = np.asarray([s["mag_db"] for s in self.r.to_json()["series"] if s["name"] == "V(OUT)"][0], dtype=np.float64)
        self.assertLessEqual(float(np.max(np.abs(db - mag_db))), 1e-12)
        # arithmetic runs over the same columns; the complex response is still what the plain name gives
        zero = self.r["V(OUT)-V(OUT)"]
        self.assertEqual(zero.dtype, np.float64)
        self.assertTrue(np.all(zero == 0.0))
        self.assertEqual(self.r["V(OUT)"].dtype, np.complex128)

    def test_time_operators_are_refused_on_an_ac_result(self):
        # the engine's rule: ddt/integ/avg/rms need a time axis; an AC run's x axis is "f" (wavemath::time_axis)
        with self.assertRaises(bs.BspiceError) as caught:
            _ = self.r["ddt(V(OUT))"]
        e = caught.exception
        self.assertEqual(e.code, "E_PARAM")
        self.assertIn("transient", e.message)
        self.assertTrue(e.fix)

    def test_default_source_is_the_first_source(self):
        same = self.c.ac(fstart=100, fstop=10e3, ppd=100)
        self.assertTrue(np.array_equal(same.freq, self.r.freq))
        self.assertTrue(np.array_equal(same["V(OUT)"], self.r["V(OUT)"]))

    def test_default_source_is_the_first_part_in_the_document(self):
        # document order, not kind priority: V2 is a vdc placed before the vsin, so ac() sweeps V2
        c = bs.Circuit.from_json(config.empty_circuit("source order"))
        c.apply([
            {"op": "add", "part": {"type": "vdc", "id": "V2", "pins": [[12, 0], [12, 6]], "p": {"v": 1}}},
            {"op": "add", "part": {"type": "res", "id": "R2", "pins": [[12, 0], [12, 6]], "p": {"r": 1000}}},
            {"op": "add", "part": {"type": "vsin", "id": "V1", "pins": [[0, 0], [0, 6]],
                                   "p": {"amp": 1.0, "freq": 1000.0, "offset": 0.0, "phase": 0.0}}},
            {"op": "add", "part": {"type": "res", "id": "R1", "pins": [[0, 0], [6, 0]], "p": {"r": 1000}}},
            {"op": "add", "part": {"type": "cap", "id": "C1", "pins": [[6, 0], [6, 6]], "p": {"c": 1e-6}}},
            {"op": "add", "part": {"type": "gnd", "id": "G1", "pins": [[0, 6]]}},
            {"op": "wire", "a": [0, 6], "b": [6, 6]},
            {"op": "wire", "a": [6, 6], "b": [12, 6]},
            {"op": "label", "name": "OUT", "at": [6, 0]},
        ])
        first = c.ac(fstart=100, fstop=10e3, ppd=20)
        named = c.ac("V2", 100, 10e3, 20)
        self.assertTrue(np.array_equal(first.freq, named.freq))
        self.assertTrue(np.array_equal(first["V(OUT)"], named["V(OUT)"]), "ac() must sweep the first source in the document")
        sine = c.ac("V1", 100, 10e3, 20)
        self.assertFalse(np.array_equal(first["V(OUT)"], sine["V(OUT)"]), "the V1 response must differ from the V2 one")


if __name__ == "__main__":
    unittest.main()
