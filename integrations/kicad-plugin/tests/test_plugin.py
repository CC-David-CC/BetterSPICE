"""Tests for the plugin logic. Run: python -m unittest discover -s tests (any Python 3.9+, no KiCad needed)."""
import os
import shutil
import sys
import tempfile
import unittest
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "plugins"))
import betterspice_launch as bl  # noqa: E402

SHEET = '(kicad_sch (version 20231120)\n%s)\n'


def write(folder, name, body=""):
    with open(os.path.join(folder, name), "w", encoding="utf-8") as f:
        f.write(body)


class RootSchematic(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def test_root_is_the_sheet_nobody_references(self):
        write(self.d, "top.kicad_sch", SHEET % '(sheet (property "Sheetfile" "child.kicad_sch"))')
        write(self.d, "child.kicad_sch", SHEET % "")
        self.assertEqual(os.path.basename(bl.find_root_schematic(self.d)), "top.kicad_sch")

    def test_project_name_breaks_a_tie(self):
        write(self.d, "a.kicad_sch", SHEET % "")
        write(self.d, "b.kicad_sch", SHEET % "")
        write(self.d, "b.kicad_pro", "{}")
        self.assertEqual(os.path.basename(bl.find_root_schematic(self.d)), "b.kicad_sch")

    def test_ambiguous_root_says_so(self):
        write(self.d, "a.kicad_sch", SHEET % "")
        write(self.d, "b.kicad_sch", SHEET % "")
        with self.assertRaises(bl.PluginError) as cm:
            bl.find_root_schematic(self.d)
        self.assertIn("--schematic", str(cm.exception))

    def test_no_schematic_says_so(self):
        with self.assertRaises(bl.PluginError):
            bl.find_root_schematic(self.d)

    def test_autosave_is_ignored(self):
        write(self.d, "x.kicad_sch", SHEET % "")
        write(self.d, "_autosave-x.kicad_sch", SHEET % "")
        self.assertEqual(os.path.basename(bl.find_root_schematic(self.d)), "x.kicad_sch")


class Finding(unittest.TestCase):
    def test_home_variable_finds_an_install(self):
        d = tempfile.mkdtemp()
        try:
            write(d, bl._exe("betterspice"))
            write(d, bl._exe("bspice"))
            app = bl.find_betterspice({"BETTERSPICE_HOME": d})
            self.assertEqual(app.source, "BETTERSPICE_HOME")
            self.assertTrue(app.cli.endswith(bl._exe("bspice")))
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_empty_folder_is_not_an_install(self):
        d = tempfile.mkdtemp()
        try:
            self.assertIsNone(bl._in_dir(d, "test"))
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_commands(self):
        app = bl.App("/x/betterspice", "/x/bspice", "test")
        cmd, bsc, report = bl.import_command(app, "/p/board.kicad_sch", "/tmp/o")
        self.assertEqual(cmd[:3], ["/x/bspice", "import", "/p/board.kicad_sch"])
        self.assertTrue(bsc.endswith("board.bsc") and report.endswith("board.import-report.json"))
        self.assertEqual(bl.launch_command(app, bsc)[-1], bsc)


class BrowserZip(unittest.TestCase):
    def test_zip_holds_sheets_and_skips_the_rest(self):
        d = tempfile.mkdtemp()
        try:
            write(d, "a.kicad_sch", SHEET % "")
            write(d, "a.kicad_pcb", "board")
            write(d, "sym-lib-table", "t")
            z = bl.zip_project(d, os.path.join(d, "out", "p.zip"))
            with zipfile.ZipFile(z) as f:
                self.assertEqual(sorted(f.namelist()), ["a.kicad_sch", "sym-lib-table"])
        finally:
            shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
