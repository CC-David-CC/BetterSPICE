"""The version sweep runs on the release commit, not only the working tree (release.py check_commit_sweep).
1.2.0 was tagged on a commit whose README still named 1.1.0: the working tree had the fix, GitHub did not.
Run: python -I scripts/release/test_release_commit_sweep.py   (needs both commits below in this clone)"""
import os, subprocess, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import release as R

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
STALE = '0a4543a7bf660f5ff2fef97e358477544cf6605f'   # GitHub main tagged betterspice-v1.2.0: README names 1.1.0
FIXED = 'c1011c106'                                  # local main after the README and sweep fixes


def present(c):
    return subprocess.run(['git', '-C', ROOT, 'cat-file', '-e', c + '^{commit}'], capture_output=True).returncode == 0


@unittest.skipUnless(present(STALE) and present(FIXED), 'the 1.2.0 commits are not in this clone')
class CommitSweep(unittest.TestCase):
    def test_the_commit_tagged_for_1_2_0_is_refused(self):
        with self.assertRaises(SystemExit) as e:
            R.check_commit_sweep('1.2.0', STALE, '')
        self.assertIn('GitHub would show an old version', str(e.exception))

    def test_the_fixed_commit_passes(self):
        R.check_commit_sweep('1.2.0', FIXED, '')

    def test_publish_runs_it(self):
        src = open(os.path.join(ROOT, 'scripts', 'release', 'release.py'), encoding='utf-8').read()
        self.assertIn('check_commit_sweep(a.version, a.commit', src)


if __name__ == '__main__':
    unittest.main()
