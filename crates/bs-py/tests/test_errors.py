"""The error model: every engine, document or parameter failure is a ``BspiceError`` carrying the code, the message,
the fix and every diagnostic; a name that is not in the run is a ``KeyError`` and a wrong argument type a ``TypeError``.
"""

import unittest

import betterspice as bs
import config


class ErrorTest(unittest.TestCase):
    def assert_bspice_error(self, caught, code=None):
        """The four fields, the diagnostic list and the mapping to ``Diag`` objects."""
        e = caught.exception
        self.assertIsInstance(e, bs.BspiceError)
        self.assertIsInstance(e, Exception)
        for attr in ("code", "message", "fix"):
            value = getattr(e, attr)
            self.assertIsInstance(value, str, f"{attr} is not a string")
            self.assertTrue(value, f"{attr} is empty")
        self.assertIsInstance(e.diags, list)
        self.assertTrue(e.diags, "the error carries no diagnostics")
        self.assertEqual(str(e), e.message)
        errors = [d for d in e.diags if d.severity == "Error"]
        self.assertTrue(errors, "the diagnostics carry no Error")
        self.assertTrue(any(d.code == e.code for d in errors), "no Error diagnostic has the exception's code")
        for d in e.diags:
            self.assertIsInstance(d, bs.Diag)
            self.assertIn(d.severity, ("Error", "Warning"))
            self.assertTrue(d.code)
            self.assertTrue(d.message)
            self.assertTrue(d.fix)
            self.assertIsInstance(d.parts, list)
            self.assertIsInstance(d.at, list)
            doc = d.to_json()
            self.assertEqual(doc["code"], d.code)
            self.assertEqual(doc["severity"], d.severity)
            self.assertIn("message", doc)
            self.assertIn("fix", doc)
        if code is not None:
            self.assertEqual(e.code, code)
        return e

    def test_bad_json_is_parse(self):
        with self.assertRaises(bs.BspiceError) as caught:
            bs.Circuit.from_json("{not json")
        e = self.assert_bspice_error(caught, "E_PARSE")
        self.assertIn("JSON", e.message)

    def test_bad_document_is_parse(self):
        with self.assertRaises(bs.BspiceError) as caught:
            bs.Circuit.from_json({"bsc": 1, "name": "x", "parts": [{"id": "R1", "type": "res", "pins": [[0, 0, 0]]}]})
        self.assert_bspice_error(caught, "E_PARSE")
        with self.assertRaises(bs.BspiceError) as caught:
            bs.Circuit.from_json({"bsc": 2, "name": "x", "parts": []})
        e = self.assert_bspice_error(caught, "E_PARSE")
        self.assertIn("bsc", e.message)

    def test_bad_pin_count_is_the_engine_code(self):
        # a one-pin resistor passes the document checks (its one pin is a valid [x, y] point) and the engine refuses
        # the pin count with E_MODEL (bs-engine checks.rs, "has 1 pins. This type needs 2."); the original expectation's E_PARSE
        # case is the malformed pin, covered above.
        doc = config.empty_circuit("one pin")
        doc["parts"] = [
            {"id": "R1", "type": "res", "pins": [[0, 0]], "p": {"r": 1000}},
            {"id": "G1", "type": "gnd", "pins": [[0, 0]]},
        ]
        with self.assertRaises(bs.BspiceError) as caught:
            bs.Circuit.from_json(doc)
        e = self.assert_bspice_error(caught, "E_MODEL")
        self.assertIn("R1", e.message)

    def test_no_ground(self):
        doc = config.empty_circuit("floating")
        doc["parts"] = [
            {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 4]], "p": {"v": 1}},
            {"id": "R1", "type": "res", "pins": [[0, 0], [0, 4]], "p": {"r": 1000}},
        ]
        with self.assertRaises(bs.BspiceError) as caught:
            bs.Circuit.from_json(doc)
        self.assert_bspice_error(caught, "E_NO_GROUND")

    def test_file_errors(self):
        with self.assertRaises(bs.BspiceError) as caught:
            bs.Circuit.load(str(config.tmpdir() / "does_not_exist.bsc"))
        e = self.assert_bspice_error(caught, "E_FILE")
        self.assertIn("does_not_exist.bsc", e.message)
        with self.assertRaises(bs.BspiceError) as caught:
            bs.Circuit.load(str(config.tmpdir()))
        self.assert_bspice_error(caught, "E_FILE")
        bad = config.tmpdir() / "not_utf8.bsc"
        bad.write_bytes(b'{"bsc": 1, "name": "\xff\xfe"}')
        with self.assertRaises(bs.BspiceError) as caught:
            bs.Circuit.load(str(bad))
        self.assert_bspice_error(caught, "E_FILE")

    def test_bad_analysis_parameters(self):
        c = config.rc_circuit("params")
        with self.assertRaises(bs.BspiceError) as caught:
            c.tran(stop=-1.0)
        self.assert_bspice_error(caught, "E_PARAM")
        with self.assertRaises(bs.BspiceError) as caught:
            c.tran(stop=1e-3, step=0.0)
        self.assert_bspice_error(caught, "E_PARAM")
        with self.assertRaises(bs.BspiceError) as caught:
            c.tran(stop=1e-3, method="nope")
        self.assert_bspice_error(caught, "E_PARAM")

        d = config.diode_circuit("params ac")
        with self.assertRaises(bs.BspiceError) as caught:
            d.ac("V1", 0.0, 1e3)
        self.assert_bspice_error(caught, "E_PARAM")
        with self.assertRaises(bs.BspiceError) as caught:
            d.ac("V1", 100.0, 10.0)
        self.assert_bspice_error(caught, "E_PARAM")
        with self.assertRaises(bs.BspiceError) as caught:
            d.ac("V1", 100.0, 1e3, 0.0)
        self.assert_bspice_error(caught, "E_PARAM")

        with self.assertRaises(bs.BspiceError) as caught:
            d.dc("V1", 0.0, 1.0, 0.0)
        self.assert_bspice_error(caught, "E_PARAM")
        with self.assertRaises(bs.BspiceError) as caught:
            d.dc(source="V1", stop=1.0)
        self.assert_bspice_error(caught, "E_PARAM")
        with self.assertRaises(bs.BspiceError) as caught:
            d.dc(source="V1", start=0.0)
        self.assert_bspice_error(caught, "E_PARAM")

        # a transient with neither the call nor the file giving a stop time
        with self.assertRaises(bs.BspiceError) as caught:
            config.rc_circuit("no stop").tran()
        self.assert_bspice_error(caught, "E_PARAM")

    def test_ac_without_a_source(self):
        doc = config.empty_circuit("no source")
        doc["parts"] = [
            {"id": "R1", "type": "res", "pins": [[0, 0], [0, 6]], "p": {"r": 1000}},
            {"id": "G1", "type": "gnd", "pins": [[0, 6]]},
        ]
        doc["labels"] = [{"name": "OUT", "at": [0, 0]}]
        c = bs.Circuit.from_json(doc)
        with self.assertRaises(bs.BspiceError) as caught:
            c.ac()
        e = self.assert_bspice_error(caught, "E_PARAM")
        self.assertIn("source", e.message)

    def test_measure_needs_a_run_and_valid_definitions(self):
        c = config.rc_circuit("measure errors")
        with self.assertRaises(bs.BspiceError) as caught:
            c.measure()
        self.assert_bspice_error(caught, "E_PARAM")
        c.tran(stop=1e-3, step=1e-5)
        with self.assertRaises(bs.BspiceError) as caught:
            c.measure([{"name": "x"}])
        e = self.assert_bspice_error(caught, "E_PARAM")
        self.assertIn("kind", e.message)

    def test_unknown_signal_is_a_key_error(self):
        r = config.diode_circuit("signals").op()
        with self.assertRaises(KeyError):
            _ = r["no such signal"]
        with self.assertRaises(KeyError):
            _ = r["ddt(NOPE)"]  # an operating point has no waveform math: every unknown name is a KeyError
        self.assertIsNone(r.get("no such signal"))
        self.assertIsNone(r.get("V(NOPE)"))
        self.assertEqual(r.get("fallback", 7.0), 7.0)

    def test_vendor_model_is_refused_with_the_scope(self):
        doc = config.empty_circuit("vendor")
        doc["parts"] = [
            {"id": "V1", "type": "vdc", "pins": [[0, 0], [0, 6]], "p": {"v": 5}},
            {"id": "R1", "type": "res", "pins": [[0, 0], [6, 0]], "p": {"r": 1000}},
            {"id": "U1", "type": "subckt", "pins": [[6, 0], [6, 6]],
             "p": {"model": "LM358", "modelId": "lm358"}},
            {"id": "G1", "type": "gnd", "pins": [[0, 6]]},
        ]
        doc["wires"] = [[0, 6, 6, 6]]
        doc["labels"] = [{"name": "OUT", "at": [6, 0]}]
        with self.assertRaises(bs.BspiceError) as ctx:
            c = bs.Circuit.from_json(doc)
            self.assertIsInstance(c, bs.Circuit)
            c.op()
        e = self.assert_bspice_error(ctx, "E_MODEL")
        self.assertIn("U1", e.message)
        self.assertIn("vendor", e.message.lower())
        self.assertIn("bspice", e.fix)
        self.assertIn("Simulate", e.fix)
        self.assertTrue(any("U1" in d.parts for d in e.diags))

    def test_wrong_argument_types_are_type_errors(self):
        c = config.rc_circuit("types")
        with self.assertRaises(TypeError):
            bs.Circuit.from_json(5)
        with self.assertRaises(TypeError):
            c.apply("not a list of ops")
        with self.assertRaises(TypeError):
            bs.Circuit.from_json({1: 2})


if __name__ == "__main__":
    unittest.main()
