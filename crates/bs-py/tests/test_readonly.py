"""The read-only rule: every array the API hands out is read-only, so an in-place edit raises instead of
leaking into the next read, and a second read returns the same cached object (one copy per signal per result)."""

import unittest

import numpy as np

import config


class ReadOnlyArraysTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.c = config.rc_circuit("read only")
        cls.r = cls.c.tran(stop=5e-3, step=1e-5)

    def test_float_arrays_are_read_only(self):
        v = self.r["V(OUT)"]
        self.assertFalse(v.flags.writeable, "V(OUT) must be read-only")
        before = np.array(v, copy=True)
        with self.assertRaises(ValueError):
            v[0] = 1.0
        with self.assertRaises(ValueError):
            v.fill(0.0)
        with self.assertRaises(ValueError):
            np.add(v, 1.0, out=v)
        with self.assertRaises(ValueError):
            v /= 2.0
        self.assertTrue(np.array_equal(v, before), "a refused edit must not change the run")
        self.assertFalse(v[1:3].flags.writeable, "a view of a read-only array is read-only too")

    def test_time_and_x_are_read_only(self):
        self.assertFalse(self.r.time.flags.writeable, "the time axis must be read-only")
        self.assertFalse(self.r.x.flags.writeable, "the x axis must be read-only")
        with self.assertRaises(ValueError):
            self.r.time[0] = 1.0

    def test_the_same_array_is_returned_twice(self):
        v = self.r["V(OUT)"]
        self.assertIs(self.r["V(OUT)"], v, "a second read must return the cached object")
        self.assertIs(self.r.time, self.r.time)
        self.assertIs(self.r.x, self.r.x)

    def test_expression_arrays_are_read_only(self):
        e = self.r["ddt(V(OUT))"]
        self.assertFalse(e.flags.writeable)
        self.assertIs(self.r["ddt(V(OUT))"], e)
        with self.assertRaises(ValueError):
            e[0] = 0.0

    def test_ac_complex_array_is_read_only(self):
        a = self.c.ac("V1", 100, 10e3, 20)
        z = a["V(OUT)"]
        self.assertEqual(z.dtype, np.complex128)
        self.assertFalse(z.flags.writeable, "the AC complex response must be read-only")
        before = np.array(z, copy=True)
        with self.assertRaises(ValueError):
            z[0] = 0.0
        self.assertTrue(np.array_equal(z, before))


if __name__ == "__main__":
    unittest.main()
