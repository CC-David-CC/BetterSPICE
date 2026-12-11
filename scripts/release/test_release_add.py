"""release.py add (OR2 A7): the old signed app.json, its signature and SHA256SUMS.txt are deleted only after the new ones are
uploaded and verified under temporary names; a failed upload leaves the release as it was. Run: python scripts/release/test_release_add.py"""
import hashlib, json, os, sys, tempfile, types, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.argv = ['release.py']
import release as R

OLD = ['app.json.sig', 'app.json', 'SHA256SUMS.txt', 'pkg.exe']
LOCAL = hashlib.sha256(b'local bytes').hexdigest()


def run(fail_on, remote_digest='sha256:' + LOCAL, signed=None, remote_size=1):
    """Run cmd_add against a recorder. fail_on: (method, name-suffix) that answers HTTP 502, or None.
    remote_size: the size the release listing gives pkg.exe; the local manifest entry says 1."""
    log = []

    def fake_call(method, url, tok, data=None, ctype='application/json', timeout=120, size=None):
        name = url.split('name=')[-1] if method == 'POST' else url.rsplit('/', 1)[-1]
        log.append((method, name))
        if fail_on and method == fail_on[0] and name.endswith(fail_on[1]):
            raise SystemExit(f'{method} {name}: HTTP 502 (simulated)')
        if method == 'POST':
            return {'id': 100 + len(log), 'size': len(data), 'state': 'uploaded'}
        return {}

    saved = (R.call, R.write_token, R.releases, R.manifest, R.check_no_token, R.sign, R.write_latest, R.fetch_asset)
    R.fetch_asset = lambda tok, asset: '{"packages": []}' if asset['name'] == 'app.json' else ''
    R.write_latest = lambda *a, **k: None
    R.call = fake_call
    R.write_token = lambda: 't'
    R.releases = lambda tok: [{'tag_name': R.TAG + '1.0.0', 'id': 7, 'assets': [dict({'name': n, 'id': i, 'size': remote_size if n == 'pkg.exe' else 1, 'url': 'http://x/' + n}, **({'digest': remote_digest} if n == 'pkg.exe' and remote_digest else {})) for i, n in enumerate(OLD)]}]
    R.manifest = lambda *a, **k: {'packages': [{'asset': 'pkg.exe', 'size': 1, 'sha256': LOCAL}]}
    R.check_no_token = lambda *a: None
    R.sign = lambda bs, mpath: (signed.append(open(mpath, 'rb').read()) if signed is not None else None) or 'sig'
    d = tempfile.mkdtemp()
    a = types.SimpleNamespace(version='1.0.0', commit='abcdef012345', dir=d, notes_file=None, notes='n', min_from='0.1.0', bs_patch='x')
    code = None
    try:
        R.cmd_add(a)
    except SystemExit as e:
        code = str(e)
    finally:
        R.call, R.write_token, R.releases, R.manifest, R.check_no_token, R.sign, R.write_latest, R.fetch_asset = saved
    return log, code, os.path.exists(os.path.join(d, '.publish'))


class ReleaseAdd(unittest.TestCase):
    def test_same_name_same_size_other_bytes_is_not_signed(self):
        """pkg.exe is on the release with the local size but other bytes: the local hash must not be signed."""
        signed = []
        log, code, _ = run(None, remote_digest='sha256:' + hashlib.sha256(b'other bytes').hexdigest(), signed=signed)
        self.assertIn('other bytes', code or '')
        self.assertEqual(signed, [], 'nothing is signed')
        self.assertFalse([c for c in log if c[0] in ('POST', 'DELETE', 'PATCH')], log)

    def test_same_name_same_bytes_signs_the_release_hash(self):
        signed = []
        log, code, _ = run(None, signed=signed)
        self.assertIsNone(code)
        self.assertEqual(json.loads(signed[0])['packages'][0]['sha256'], LOCAL)

    def test_same_name_asset_with_another_size_is_not_replaced(self):
        """pkg.exe is on the release and its size alone says the bytes differ: refused, nothing uploaded, nothing signed."""
        signed = []
        log, code, left = run(None, remote_digest='sha256:' + hashlib.sha256(b'other bytes').hexdigest(), signed=signed, remote_size=2)
        self.assertIn('other bytes', code or '')
        self.assertEqual(signed, [], 'nothing is signed')
        self.assertFalse([c for c in log if c[0] in ('POST', 'DELETE', 'PATCH')], log)
        self.assertFalse(left, 'no signing folder was made')

    def test_a_same_name_asset_with_the_local_bytes_is_not_uploaded_again(self):
        """The release already holds pkg.exe with the local bytes: add signs it and sends no upload for that name."""
        signed = []
        log, code, _ = run(None, signed=signed)
        self.assertIsNone(code)
        self.assertEqual([c for c in log if c[0] == 'POST' and c[1] == 'pkg.exe'], [])

    def test_no_digest_from_the_api_downloads_and_hashes(self):
        import io
        class Op:
            def __init__(self, body): self.body = body
            def open(self, req, timeout=0):
                b = io.BytesIO(self.body)
                b.__enter__ = lambda: b
                return b
        saved = R.urllib.request.build_opener
        try:
            R.urllib.request.build_opener = lambda *h: Op(b'other bytes')
            self.assertIn('other bytes', run(None, remote_digest=None)[1] or '')
            R.urllib.request.build_opener = lambda *h: Op(b'local bytes')
            self.assertIsNone(run(None, remote_digest=None)[1])
        finally:
            R.urllib.request.build_opener = saved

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


class RemoteBytes(unittest.TestCase):
    """The second half of the guard: every sha256 the new app.json would carry is checked against the bytes on the release."""

    def test_a_kept_package_whose_release_bytes_differ_is_not_signed(self):
        keep = {'asset': 'kept-Windows-Patch.exe', 'platform': 'windows-x64', 'kind': 'patch', 'min_from': '0.1.0', 'size': 10,
                'sha256': hashlib.sha256(b'x' * 10).hexdigest()}
        fresh = {'asset': 'new-Linux-deb-Patch', 'platform': 'linux-deb-x86_64', 'kind': 'patch', 'min_from': '0.1.0', 'size': 3,
                 'sha256': hashlib.sha256(b'new').hexdigest()}
        assets = [
            {'name': keep['asset'], 'id': 1, 'size': keep['size'], 'url': 'u', 'digest': 'sha256:' + hashlib.sha256(b'other!').hexdigest()},
            {'name': 'app.json', 'id': 2, 'size': 1, 'url': 'u'},
            {'name': 'SHA256SUMS.txt', 'id': 3, 'size': 1, 'url': 'u'},
        ]
        old = {'packages': [keep]}
        sums = f"{keep['sha256']}  {keep['asset']}\n"
        signed, sent = [], []

        def fake_call(method, url, tok, data=None, ctype='application/json', timeout=120, size=None):
            name = url.split('name=')[-1] if 'name=' in url else url.rsplit('/', 1)[-1]
            sent.append((method, name))
            return {'id': 9, 'size': len(data) if isinstance(data, (bytes, bytearray)) else 0, 'state': 'uploaded'}

        def releases(tok):
            up = [{'name': fresh['asset'], 'id': 4, 'size': fresh['size'], 'url': 'u', 'digest': 'sha256:' + fresh['sha256']}]
            return [{'tag_name': R.TAG + '1.2.0', 'id': 7, 'assets': assets + (up if any(m == 'POST' and n == fresh['asset'] for m, n in sent) else [])}]

        saved = (R.call, R.write_token, R.releases, R.manifest, R.check_no_token, R.sign, R.write_latest, R.fetch_asset)
        R.call = fake_call
        R.write_token = lambda: 't'
        R.releases = releases
        R.manifest = lambda *a, **k: {'version': '1.2.0', 'packages': [fresh]}
        R.check_no_token = lambda *a: None
        R.sign = lambda bs, mpath: (signed.append(open(mpath, 'rb').read()) or 'sig')
        R.write_latest = lambda *a, **k: None
        R.fetch_asset = lambda tok, asset: json.dumps(old) if asset['name'] == 'app.json' else sums
        d = tempfile.mkdtemp()
        open(os.path.join(d, fresh['asset']), 'wb').write(b'new')
        code = None
        try:
            R.cmd_add(types.SimpleNamespace(version='1.2.0', commit='abcdef012345', dir=d, notes_file=None, notes='n', min_from='0.1.0', bs_patch='x'))
        except SystemExit as e:
            code = str(e)
        finally:
            R.call, R.write_token, R.releases, R.manifest, R.check_no_token, R.sign, R.write_latest, R.fetch_asset = saved
        self.assertIn('app.json would not match the download', code or '')
        self.assertEqual(signed, [], 'nothing is signed')
        self.assertFalse([c for c in sent if c[0] in ('DELETE', 'PATCH')], sent)
        self.assertFalse([c for c in sent if c[1].endswith('.new')], sent)
        self.assertFalse(os.path.exists(os.path.join(d, '.publish')), 'no signing folder was made')


def pk(name, size=10):
    return {'asset': name, 'size': size, 'sha256': hashlib.sha256(name.encode()).hexdigest()}


class Merge(unittest.TestCase):
    OLD = ['a-Windows-Setup.exe', 'b-Windows-Patch.exe', 'c-macOS-arm64.dmg', 'd-Arch-Patch']

    def setup_old(self):
        old = {'version': '0.9.0', 'packages': [pk(n) for n in self.OLD]}
        assets = [{'name': n, 'size': 10} for n in self.OLD]
        sums = ''.join(f"{p['sha256']}  {p['asset']}\n" for p in old['packages'])
        return old, assets, sums

    def test_merge_keeps_old_and_replaces_by_name(self):
        old, assets, sums = self.setup_old()
        new = {'version': '0.9.0', 'notes': 'n', 'packages': [pk('d-Arch-Patch', 12), pk('e-Linux-deb-Patch')]}
        m = R.merge_manifest(old, new, assets, sums)
        self.assertEqual([p['asset'] for p in m['packages']], ['a-Windows-Setup.exe', 'b-Windows-Patch.exe', 'c-macOS-arm64.dmg', 'd-Arch-Patch', 'e-Linux-deb-Patch'])
        self.assertEqual([p['size'] for p in m['packages'] if p['asset'] == 'd-Arch-Patch'], [12])
        self.assertEqual(m['notes'], 'n')

    def test_old_entry_that_disagrees_with_the_release_is_refused(self):
        old, assets, sums = self.setup_old()
        new = {'packages': [pk('e')]}
        assets[0]['size'] = 11
        with self.assertRaises(SystemExit):
            R.merge_manifest(old, new, assets, sums)
        old, assets, sums = self.setup_old()
        with self.assertRaises(SystemExit):
            R.merge_manifest(old, new, assets, sums.replace(old['packages'][1]['sha256'], '0' * 64))
        with self.assertRaises(SystemExit):
            R.merge_manifest(old, new, assets[1:], sums)

    def test_add_signs_the_merged_manifest_once(self):
        old, assets, sums = self.setup_old()
        assets += [{'name': 'app.json', 'size': 1, 'id': 1, 'url': 'u'}, {'name': 'SHA256SUMS.txt', 'size': 1, 'id': 2, 'url': 'u'}]
        new = {'packages': [pk('d-Arch-Patch'), pk('e-Linux-deb-Patch', 5)]}
        signed, posts = [], []
        for x in assets:  # the API's digest of what each package holds
            x['digest'] = 'sha256:' + hashlib.sha256(x['name'].encode()).hexdigest()
        listings = []
        def releases(tok):  # the second listing (after the upload) also holds the new package
            listings.append(1)
            extra = [{'name': 'e-Linux-deb-Patch', 'size': 5, 'id': 3, 'url': 'u', 'digest': 'sha256:' + pk('e-Linux-deb-Patch')['sha256']}] if len(listings) > 1 else []
            return [{'tag_name': R.TAG + '0.9.0', 'id': 7, 'assets': assets + extra}]
        saved = (R.call, R.write_token, R.releases, R.manifest, R.check_no_token, R.sign, R.write_latest, R.fetch_asset)
        R.call = lambda method, url, tok, data=None, *a, **k: (posts.append((method, url.split('name=')[-1], data)) or {'id': 9, 'size': len(data) if isinstance(data, bytes) else 0, 'state': 'uploaded'})
        R.write_token = lambda: 't'
        R.releases = releases
        R.manifest = lambda *a, **k: new
        R.check_no_token = lambda *a: None
        R.sign = lambda bs, path: (signed.append(json.load(open(path))), 'sig')[1]
        R.write_latest = lambda *a, **k: None
        R.fetch_asset = lambda tok, asset: json.dumps(old) if asset['name'] == 'app.json' else sums
        d = tempfile.mkdtemp()
        for n in ('d-Arch-Patch', 'e-Linux-deb-Patch'):
            open(os.path.join(d, n), 'wb').write(b'x')  # sizes come from the mocked manifest
        try:
            R.cmd_add(types.SimpleNamespace(version='0.9.0', commit='abcdef012345', dir=d, notes_file=None, notes='n', min_from='0.1.0', bs_patch='x'))
        finally:
            R.call, R.write_token, R.releases, R.manifest, R.check_no_token, R.sign, R.write_latest, R.fetch_asset = saved
        self.assertEqual(len(signed), 1)
        self.assertEqual(len(signed[0]['packages']), 5)
        uploaded = [p[1] for p in posts if p[0] == 'POST' and p[1] in ('d-Arch-Patch', 'e-Linux-deb-Patch')]
        self.assertEqual(uploaded, ['e-Linux-deb-Patch'], 'only the new package is uploaded')


if __name__ == '__main__':
    unittest.main()
