"""release.py check_no_token: a real GitHub token in a package stops the release, a chance "ghp_" in compressed bytes does not.
Never reads this PC's update token (TOKEN points at a missing file). Run: python scripts/release/test_release_token.py"""
import os, sys, tempfile, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.argv = ['release.py']
import release as R

TOK36 = b'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'


class TokenCheck(unittest.TestCase):
    def setUp(self):
        self.saved = R.TOKEN
        self.dir = tempfile.mkdtemp()
        R.TOKEN = os.path.join(self.dir, 'no-token-here.txt')

    def tearDown(self):
        R.TOKEN = self.saved

    def check(self, data, at=0):
        p = os.path.join(self.dir, 'pkg.bin')
        with open(p, 'wb') as f:
            f.write(os.urandom(at).replace(b'gh', b'xx').replace(b'git', b'xxx') + data + b'\x00' * 64)
        R.check_no_token({'packages': [{'asset': 'pkg.bin'}]}, self.dir)

    def test_chance_prefix_in_binary_passes(self):
        self.check(b'\\dghp_+\x01\x02+-}\x03QS%U')  # the 1.2.0 macOS Full.pkg bytes

    def test_prefix_with_short_tail_passes(self):
        self.check(b'ghp_' + TOK36[:20] + b'\x00')

    def test_classic_token_stops(self):
        with self.assertRaises(SystemExit):
            self.check(b'xx ghp_' + TOK36 + b' yy')

    def test_fine_grained_token_stops(self):
        with self.assertRaises(SystemExit):
            self.check(b'"github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRS"')

    def test_token_across_a_read_block_stops(self):
        with self.assertRaises(SystemExit):
            self.check(b'ghp_' + TOK36, at=(1 << 22) - 10)

    def test_this_pcs_token_stops(self):
        with open(R.TOKEN, 'w', encoding='utf-8') as f:
            f.write('custom-token-value-123456')
        with self.assertRaises(SystemExit):
            self.check(b'..custom-token-value-123456..')


if __name__ == '__main__':
    unittest.main()
