"""release.py add (OR2 A7): the old signed app.json, its signature and SHA256SUMS.txt are deleted only after the new ones are
uploaded and verified under temporary names; a failed upload leaves the release as it was. Run: python scripts/release/test_release_add.py"""
import os, sys, tempfile, types, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.argv = ['release.py']
import release as R

OLD = ['app.json.sig', 'app.json', 'SHA256SUMS.txt', 'pkg.exe']


def run(fail_on):
    """Run cmd_add against a recorder. fail_on: (method, name-suffix) that answers HTTP 502, or None."""
    log = []

    def fake_call(method, url, tok, data=None, ctype='application/json', timeout=120, size=None):
        name = url.split('name=')[-1] if method == 'POST' else url.rsplit('/', 1)[-1]
        log.append((method, name))
        if fail_on and method == fail_on[0] and name.endswith(fail_on[1]):
            raise SystemExit(f'{method} {name}: HTTP 502 (simulated)')
        if method == 'POST':
            return {'id': 100 + len(log), 'size': len(data), 'state': 'uploaded'}
        return {}

    saved = (R.call, R.write_token, R.releases, R.manifest, R.check_no_token, R.sign, R.write_latest)
    R.write_latest = lambda *a, **k: None
    R.call = fake_call
    R.write_token = lambda: 't'
    R.releases = lambda tok: [{'tag_name': R.TAG + '1.0.0', 'id': 7, 'assets': [{'name': n, 'id': i, 'size': 1} for i, n in enumerate(OLD)]}]
    R.manifest = lambda *a, **k: {'packages': [{'asset': 'pkg.exe', 'size': 1, 'sha256': 'x'}]}
    R.check_no_token = lambda *a: None
    R.sign = lambda *a: 'sig'
    d = tempfile.mkdtemp()
    a = types.SimpleNamespace(version='1.0.0', commit='abcdef012345', dir=d, notes_file=None, notes='n', min_from='0.1.0', bs_patch='x')
    code = None
    try:
        R.cmd_add(a)
    except SystemExit as e:
        code = str(e)
    finally:
        R.call, R.write_token, R.releases, R.manifest, R.check_no_token, R.sign, R.write_latest = saved
    return log, code, os.path.exists(os.path.join(d, '.publish'))


class ReleaseAdd(unittest.TestCase):
    def test_failed_upload_deletes_nothing(self):
        log, code, left = run(('POST', 'app.json.new'))
        self.assertIn('HTTP 502', code)
        self.assertFalse([c for c in log if c[0] in ('DELETE', 'PATCH')], log)
        self.assertTrue(left, 'the local copies are kept for the next run')

    def test_failed_signature_upload_deletes_nothing(self):
        log, code, _ = run(('POST', 'app.json.sig.new'))
        self.assertIn('HTTP 502', code)
        self.assertFalse([c for c in log if c[0] in ('DELETE', 'PATCH')], log)

    def test_swap_runs_after_every_upload_and_the_signature_comes_last(self):
        log, code, left = run(None)
        self.assertIsNone(code)
        self.assertFalse(left)
        kinds = [c[0] for c in log]
        first_delete = kinds.index('DELETE')
        self.assertTrue(all(k == 'POST' for k in kinds[:first_delete]))
        self.assertEqual([c[1] for c in log[:first_delete] if c[1].endswith('.new')], ['SHA256SUMS.txt.new', 'app.json.new', 'app.json.sig.new'])
        self.assertEqual(kinds[first_delete:], ['DELETE'] * 3 + ['PATCH'] * 3)

    def test_failed_swap_names_the_way_out(self):
        log, code, left = run(('PATCH', ''))
        self.assertIn('HTTP 502', code)
        self.assertTrue(left, 'the local copies are kept')
        self.assertEqual([c[0] for c in log].count('POST'), 3 + 0, 'every new file was uploaded before the swap began')


if __name__ == '__main__':
    unittest.main()
