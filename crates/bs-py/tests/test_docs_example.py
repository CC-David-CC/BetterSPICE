"""The page cannot drift: the worked example in ``docs/PYTHON_API.md`` (between the ``<!-- example -->`` markers) is
run here, and the page's first screen must carry the install line, the native-engine scope with the vendor-model fix,
and the API names.
"""

import math
import os
import re
import subprocess
import sys
import unittest

import config

DOCS = config.ROOT / "docs" / "PYTHON_API.md"
START = "<!-- example -->"
END = "<!-- /example -->"


def example_code() -> str:
    text = DOCS.read_text(encoding="utf-8")
    if text.count(START) != 1 or text.count(END) != 1:
        raise AssertionError(f"docs/PYTHON_API.md needs exactly one {START} and one {END} marker")
    body = text.split(START, 1)[1].split(END, 1)[0].strip("\n")
    lines = body.splitlines()
    if lines and lines[0].startswith("```"):
        lines = lines[1:]
    if lines and lines[-1].strip().startswith("```"):
        lines = lines[:-1]
    code = "\n".join(lines) + "\n"
    if not code.strip():
        raise AssertionError("the example between the markers is empty")
    if "import betterspice" not in code:
        raise AssertionError("the example does not import betterspice")
    return code


class DocsExampleTest(unittest.TestCase):
    def test_the_page_has_the_first_screen(self):
        text = DOCS.read_text(encoding="utf-8")
        lower = text.lower()
        self.assertIn("pip install", lower)
        self.assertIn("python 3.9", lower)
        self.assertIn("native engine", lower)
        self.assertIn("E_MODEL", text)
        self.assertIn("ngspice", lower)
        self.assertIn("vendor model", lower)
        self.assertIn("Circuit.load", text)
        self.assertIn("Circuit.from_json", text)

    def test_the_example_is_valid_python(self):
        compile(example_code(), str(DOCS), "exec")

    def test_the_example_runs(self):
        script = config.tmpdir() / "docs_example.py"
        script.write_text(example_code(), encoding="utf-8")
        env = dict(os.environ)
        env["BSPICE_PORT"] = "1"
        proc = subprocess.run(
            [sys.executable, str(script)],
            cwd=str(config.tmpdir()),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            env=env,
        )
        self.assertEqual(proc.returncode, 0, f"the docs example failed:\nstdout: {proc.stdout}\nstderr: {proc.stderr}")
        for expected in ("max error V:", "corner:", "deck head:"):
            self.assertIn(expected, proc.stdout)
        self.assertNotIn("Traceback", proc.stderr)
        # the example prints the numbers, and they must be the right ones: the RC error against the closed form and
        # the corner against 1/(2*pi*R*C). A missing or a wrong `level` on bw3db moves the corner by 34 %.
        worst = re.search(r"max error V:\s*([0-9.eE+-]+)", proc.stdout)
        self.assertIsNotNone(worst, proc.stdout)
        self.assertLessEqual(float(worst.group(1)), 2e-4)
        # the rise time: the engine takes the step levels from the window's first and last sample, so the 5 ms run
        # prints 2.1391 ms, not the settled-step 2.1972 ms; the page's comment states the rule and both numbers
        rise = re.search(r"rise time:\s*([0-9.eE+-]+)", proc.stdout)
        self.assertIsNotNone(rise, proc.stdout)
        self.assertAlmostEqual(float(rise.group(1)), 2.1390853e-3, delta=2e-9)
        corner = re.search(r"corner:\s*([0-9.eE+-]+)\s*Hz", proc.stdout)
        self.assertIsNotNone(corner, proc.stdout)
        fc = 1.0 / (2.0 * math.pi * 1e-3)
        self.assertAlmostEqual(float(corner.group(1)) / fc, 1.0, delta=0.01)


if __name__ == "__main__":
    unittest.main()
