"""release.py check_verification_run: the accuracy figure in docs/VERIFICATION.md for a release must match a recorded run file
verification/runs/<version>.txt. Offline. Run: python scripts/release/test_release_verification.py"""
import os, pathlib, sys, tempfile, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.argv = ['release.py']
import release as R

LINE = '9.9.9: 10 of 10 circuits, 20 of 20 analyses and 300 of 300 signals pass (200 against ngspice,\n100 against a closed form)'
RUN = 'version: 9.9.9\ncommit: abc\ncircuits: 10/10\nanalyses: 20/20\nsignals: 300/300\n'


def repo(doc=LINE, run=RUN):
    root = pathlib.Path(tempfile.mkdtemp())
    (root / 'docs').mkdir()
    (root / 'docs' / 'VERIFICATION.md').write_text('Intro. ' + doc + '\n', encoding='utf-8')
    if run is not None:
        (root / 'verification' / 'runs').mkdir(parents=True)
        (root / 'verification' / 'runs' / '9.9.9.txt').write_text(run, encoding='utf-8')
    return root


def result(root, version='9.9.9'):
    try:
        R.check_verification_run(version, root)
    except SystemExit as e:
        return str(e)
    return None


class Verification(unittest.TestCase):
    def test_matching_run_passes(self):
        self.assertIsNone(result(repo()))

    def test_no_run_file_stops_the_release(self):
        self.assertIn('does not exist', result(repo(run=None)))

    def test_figure_for_another_version_stops_the_release(self):
        # the REL-H6 case: the line still names the old version, or the run file is the old one with the version edited
        self.assertIn('no "9.9.9:', result(repo(doc=LINE.replace('9.9.9', '9.9.8'))))
        self.assertIn('says version', result(repo(run=RUN.replace('9.9.9', '9.9.8'))))

    def test_different_counts_stop_the_release(self):
        self.assertIn('recorded 9.9.9 run says', result(repo(run=RUN.replace('300/300', '299/300'))))
        self.assertIn('recorded 9.9.9 run says', result(repo(doc=LINE.replace('300 of 300', '301 of 301'))))

    def test_run_file_without_a_count_line_stops_the_release(self):
        self.assertIn('no "signals', result(repo(run=RUN.replace('signals: 300/300\n', ''))))

    def test_thousands_separators_are_read(self):
        doc = LINE.replace('300 of 300', '5,767 of 5,767')
        self.assertIsNone(result(repo(doc=doc, run=RUN.replace('300/300', '5767/5767'))))


if __name__ == '__main__':
    unittest.main()
