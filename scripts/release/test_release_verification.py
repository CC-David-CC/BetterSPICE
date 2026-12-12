"""release.py check_verification_run: the accuracy figure in docs/VERIFICATION.md for a release must match a recorded run file
verification/runs/<version>.txt. Offline. Run: python scripts/release/test_release_verification.py"""
import os, pathlib, sys, tempfile, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.argv = ['release.py']
import release as R

LINE = '9.9.9: 10 of 10 circuits, 20 of 20 analyses and 300 of 300 signals pass (200 against ngspice,\n100 against a closed form)'
RUN = 'version: 9.9.9\ncommit: abc\ncircuits: 10/10\nanalyses: 20/20\nsignals: 300/300\n'
# the shape docs/VERIFICATION.md uses for a release: the run named in a sentence, then what it had
PROSE = ('The 9.9.9 run (measured on 9 December 2026 on the engine and suite of the 9.9.9 release, recorded in '
         '`verification/runs/9.9.9.txt`) had 10 circuits, 20 analyses, 300 signals; the suite adds more.')
# the shape README.md uses for a release: a table under the run's name
README = ('| Result of the 9.9.9 run, 9 December 2026 (`verification/runs/9.9.9.txt`); the examples row is another run | |\n'
          '|---|---|\n'
          '| Circuits (`verification/circuits`) | **10 of 10** pass |\n'
          '| Analyses | **20 of 20** pass |\n'
          '| Signals | **300 of 300** pass: 200 against ngspice, 100 against a closed form |\n')


def repo(doc=LINE, run=RUN, readme=None):
    root = pathlib.Path(tempfile.mkdtemp())
    (root / 'docs').mkdir()
    (root / 'docs' / 'VERIFICATION.md').write_text('Intro. ' + doc + '\n', encoding='utf-8')
    if run is not None:
        (root / 'verification' / 'runs').mkdir(parents=True)
        (root / 'verification' / 'runs' / '9.9.9.txt').write_text(run, encoding='utf-8')
    if readme is not None:
        (root / 'README.md').write_text(readme, encoding='utf-8')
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

    def test_the_prose_form_of_the_figure_passes(self):
        """docs/VERIFICATION.md states a release's figure in a sentence (the 1.1.0 shape): it is read, not refused."""
        self.assertIsNone(result(repo(doc=PROSE)))

    def test_another_versions_sentence_is_not_read_as_this_release(self):
        """A mention of the release next to an older run's sentence is not that run's figure."""
        doc = 'Plans for 9.9.9 are open. The 9.9.8 run had 11 circuits, 21 analyses, 301 signals.'
        self.assertIn('no "9.9.9:', result(repo(doc=doc)) or '')

    def test_a_readme_table_with_the_run_behind_it_passes(self):
        self.assertIsNone(result(repo(readme=README)))

    def test_a_readme_table_that_names_other_counts_is_refused(self):
        """The README's result table is a published figure too: a count that is not the run's stops the release."""
        self.assertIn('README.md', result(repo(readme=README.replace('**10 of 10**', '**11 of 11**'))) or '')

    def test_a_readme_signals_count_that_differs_is_refused(self):
        self.assertIn('README.md', result(repo(readme=README.replace('300 of 300', '299 of 300'))) or '')

    def test_a_readme_table_without_one_row_is_refused(self):
        readme = README.replace('| Signals | **300 of 300** pass: 200 against ngspice, 100 against a closed form |\n', '')
        self.assertIn('README.md', result(repo(readme=readme)) or '')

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
