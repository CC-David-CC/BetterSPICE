"""release.py publish --dry-run runs the same version sweep and verification-figure/run-record checks as a publish: it
reports both results and stops on the same failures, while uploading, signing and sending nothing. Offline: GitHub is a
recorder. Run: python scripts/release/test_release_dry_run.py"""
import contextlib, io, os, pathlib, sys, tempfile, types, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.argv = ['release.py']
import release as R

VERSION = '9.9.9'
FIGURE = '9.9.9: 10 of 10 circuits, 20 of 20 analyses and 300 of 300 signals pass\n'
RUN = 'version: 9.9.9\ncircuits: 10/10\nanalyses: 20/20\nsignals: 300/300\n'
SWEEP_PASS = 'sweep 9.9.8 -> 9.9.9: 5 files, 0 unexplained, 0 allowed, 0 allow lines unused: PASS\n'
SWEEP_HITS = 'docs/old.md:1: [version] names 9.9.8: BetterSPICE 9.9.8 is out\n'


def tree(doc=FIGURE, run=RUN):
    """A temporary repository for the real verification check: the figure in docs/VERIFICATION.md and the recorded run."""
    root = pathlib.Path(tempfile.mkdtemp())
    (root / 'docs').mkdir()
    (root / 'docs' / 'VERIFICATION.md').write_text('Intro. ' + doc, encoding='utf-8')
    if run is not None:
        (root / 'verification' / 'runs').mkdir(parents=True)
        (root / 'verification' / 'runs' / f'{VERSION}.txt').write_text(run, encoding='utf-8')
    return root


def refusal(fn):
    try:
        fn()
    except SystemExit as e:
        return str(e)
    return None


def sweep_refusal():
    """The message the real version sweep check gives when the sweep process reports stale names."""
    real_run = R.subprocess.run
    R.subprocess.run = lambda *a, **k: types.SimpleNamespace(returncode=1, stdout=SWEEP_HITS, stderr='')
    try:
        return refusal(lambda: R.check_version_sweep(VERSION, ''))
    finally:
        R.subprocess.run = real_run


def dry_run(root, sweep_rc=0):
    """cmd_publish --dry-run against a recorder in place of GitHub, with the real verification check reading `root` and
    the real version sweep check reading the fake process result. Returns (remote calls, token/signature/site writes,
    exit message or None, printed output, the package folder)."""
    remote, wrote = [], []
    real_verify, real_run = R.check_verification_run, R.subprocess.run
    saved = {n: getattr(R, n) for n in ('call', 'write_token', 'sign', 'write_latest', 'check_no_token',
                                        'check_notices', 'check_commit_sweep', 'check_verification_run')}
    R.call = lambda method, url, tok, *a, **k: (remote.append((method, url)) or {'id': 7, 'size': 1, 'state': 'uploaded'})
    R.write_token = lambda: (wrote.append('token') or 't')
    R.sign = lambda bs, path: (wrote.append('sign') or 'sig')
    R.write_latest = lambda *a, **k: wrote.append('site-update')
    R.check_no_token = lambda *a, **k: None
    R.check_notices = lambda *a, **k: None
    R.check_commit_sweep = lambda *a, **k: None
    R.check_verification_run = lambda v: real_verify(v, root)
    R.subprocess.run = lambda *a, **k: types.SimpleNamespace(returncode=sweep_rc, stdout=SWEEP_PASS if sweep_rc == 0 else SWEEP_HITS, stderr='')
    d = tempfile.mkdtemp()
    open(os.path.join(d, f'BetterSPICE-{VERSION}-Windows-Setup.exe'), 'wb').write(b'pkg')
    a = types.SimpleNamespace(version=VERSION, commit='abcdef012345', dir=d, notes_file=None, notes='n', min_from='0.1.0',
                              bs_patch='x', prerelease=False, dry_run=True, allow_stale_version='', hold=False)
    out = io.StringIO()
    code = None
    try:
        with contextlib.redirect_stdout(out):
            R.cmd_publish(a)
    except SystemExit as e:
        code = str(e)
    finally:
        for n, f in saved.items():
            setattr(R, n, f)
        R.subprocess.run = real_run
    return remote, wrote, code, out.getvalue(), d


class DryRun(unittest.TestCase):
    def test_a_planted_stale_figure_stops_the_dry_run(self):
        """The figure says 10 of 10 circuits, the recorded run 9 of 10: a real publish refuses it, so a dry run must too."""
        root = tree(doc=FIGURE.replace('10 of 10 circuits', '9 of 10 circuits'))
        expected = refusal(lambda: R.check_verification_run(VERSION, root))
        remote, wrote, code, out, _ = dry_run(root)
        self.assertIsNotNone(code, 'a dry run must not pass a figure the recorded run contradicts')
        self.assertEqual(code, expected, 'the same refusal message as a publish')
        self.assertIn('recorded 9.9.9 run says', code)
        self.assertEqual(remote, [], 'the remote is not called')
        self.assertEqual(wrote, [], 'no token, signature or site file')
        self.assertNotIn('Windows-Setup.exe', out, 'a refused dry run gets no package list')
        self.assertNotIn('"packages"', out, 'a refused dry run prints no manifest')

    def test_a_missing_run_file_stops_the_dry_run(self):
        root = tree(run=None)
        expected = refusal(lambda: R.check_verification_run(VERSION, root))
        remote, wrote, code, out, _ = dry_run(root)
        self.assertIsNotNone(code, 'a dry run must not pass a figure with no recorded run')
        self.assertEqual(code, expected, 'the same refusal message as a publish')
        self.assertIn('does not exist', code)
        self.assertEqual(remote, [])
        self.assertEqual(wrote, [])
        self.assertNotIn('"packages"', out)

    def test_a_failed_version_sweep_stops_the_dry_run(self):
        expected = sweep_refusal()
        remote, wrote, code, out, _ = dry_run(tree(), sweep_rc=1)
        self.assertIsNotNone(code, 'a dry run must run the version sweep and stop on its failure')
        self.assertEqual(code, expected, 'the same refusal message as a publish')
        self.assertIn('version sweep failed: the old version or an old figure is still named', code)
        self.assertIn('9.9.8', code)
        self.assertEqual(remote, [])
        self.assertEqual(wrote, [])
        self.assertNotIn('"packages"', out)

    def test_a_clean_dry_run_reports_both_checks_and_touches_nothing(self):
        remote, wrote, code, out, d = dry_run(tree())
        self.assertIsNone(code)
        self.assertEqual(remote, [], 'no GitHub call: the remote call count is zero')
        self.assertEqual(wrote, [], 'no token, signature or site-update file')
        self.assertIn('version sweep: sweep 9.9.8 -> 9.9.9: 5 files, 0 unexplained', out)
        self.assertIn(f'verification figure: {VERSION} matches verification/runs/{VERSION}.txt', out)
        self.assertLess(out.index('0 unexplained'), out.index(f'verification figure: {VERSION}'), 'each result is reported in the order the publish runs the checks')
        self.assertIn('dry run:', out)
        self.assertIn('"packages"', out, 'the manifest is still printed')
        self.assertEqual(os.listdir(d), [f'BetterSPICE-{VERSION}-Windows-Setup.exe'], 'nothing is written into the package folder')

    def test_publish_still_runs_both_checks_before_it_uploads(self):
        events = []
        real_run = R.subprocess.run
        saved = {n: getattr(R, n) for n in ('call', 'write_token', 'sign', 'write_latest', 'manifest', 'check_no_token',
                                            'check_notices', 'check_version_sweep', 'check_commit_sweep', 'check_verification_run')}
        R.call = lambda method, url, tok, *a, **k: (events.append(('remote', method)) or {'id': 7})
        R.write_token = lambda: 't'
        R.sign = lambda bs, path: 'sig'
        R.write_latest = lambda *a, **k: None
        R.manifest = lambda *a, **k: {'packages': [{'asset': 'pkg.exe', 'size': 1, 'sha256': 'x', 'platform': 'p', 'kind': 'k'}]}
        R.check_no_token = R.check_notices = lambda *a, **k: None
        R.check_version_sweep = lambda v, reason: events.append('version-sweep')
        R.check_commit_sweep = lambda v, c, reason: events.append('commit-sweep')
        R.check_verification_run = lambda v: events.append('verification')
        R.subprocess.run = lambda *a, **k: types.SimpleNamespace(returncode=0, stdout='abc\n', stderr='')
        d = tempfile.mkdtemp()
        open(os.path.join(d, 'pkg.exe'), 'wb').write(b'x')
        a = types.SimpleNamespace(version=VERSION, commit='abcdef012345', dir=d, notes_file=None, notes='n', min_from='0.1.0',
                                  bs_patch='x', prerelease=False, dry_run=False, allow_stale_version='', hold=True)
        try:
            R.cmd_publish(a)
        finally:
            for n, f in saved.items():
                setattr(R, n, f)
            R.subprocess.run = real_run
        self.assertEqual(events[:3], ['version-sweep', 'commit-sweep', 'verification'], 'the checks run before anything is uploaded')
        first_remote = [i for i, e in enumerate(events) if isinstance(e, tuple) and e[0] == 'remote']
        self.assertTrue(first_remote, 'a real publish still calls the remote')
        self.assertEqual(first_remote[0], 3)


if __name__ == '__main__':
    unittest.main()
