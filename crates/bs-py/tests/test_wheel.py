"""The wheel install test: it runs in the offline venv where ``pip install --no-index`` put the wheel.

``betterspice`` must import as the extension module from the venv's site-packages, the installed metadata must agree
with ``__version__`` and the workspace version, the stub must be next to the module, and a tiny operating point must
run through the engine and numpy.
"""

import importlib.machinery
import importlib.metadata
import sysconfig
import unittest
from pathlib import Path

import betterspice as bs
import config


class WheelInstallTest(unittest.TestCase):
    def test_imports_from_site_packages(self):
        module = Path(bs.__file__).resolve()
        site_packages = Path(sysconfig.get_paths()["purelib"]).resolve()
        self.assertEqual(module.parent, site_packages, "betterspice must be installed in the venv's site-packages, not found on PYTHONPATH")
        self.assertTrue(module.is_file())
        self.assertTrue(any(module.name.endswith(suffix) for suffix in importlib.machinery.EXTENSION_SUFFIXES), module.name)

    def test_version_matches_the_metadata_and_the_workspace(self):
        installed = importlib.metadata.version("betterspice")
        self.assertEqual(installed, bs.__version__)
        self.assertEqual(installed, config.workspace_version())
        self.assertIsInstance(bs.__version__, str)
        self.assertNotEqual(bs.__version__, "")

    def test_the_stub_is_next_to_the_module(self):
        module = Path(bs.__file__).parent / "betterspice.pyi"  # PEP 561: named after the module, not betterspice.abi3.so
        self.assertTrue(module.is_file(), f"{module} is not packed next to the module")
        text = module.read_text(encoding="utf-8")
        self.assertIn("class Circuit", text)
        self.assertIn("class Result", text)

    def test_the_module_docstring_states_the_native_engine_scope(self):
        self.assertIsInstance(bs.__doc__, str)
        self.assertIn("native engine", bs.__doc__.lower())

    def test_a_tiny_operating_point_runs(self):
        c = config.divider_circuit("wheel op")
        r = c.op()
        self.assertEqual(r.analysis, "op")
        self.assertAlmostEqual(r["V(OUT)"], 2.5, delta=1e-6)
        self.assertIn("V(OUT)", r.names)
        self.assertIn("I(R1)", r.names)
        self.assertIsInstance(r.diags, list)
        self.assertTrue(issubclass(bs.BspiceError, Exception))


if __name__ == "__main__":
    unittest.main()
