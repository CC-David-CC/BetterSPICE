"""fill_site_downloads.py: a page may link a checksum file (SHA256SUMS-NixOS.txt) that no checksum file lists, while a package
missing from the checksums is still a problem. Run: python tools/release/site/test_fill_site_downloads.py"""
import os, subprocess, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
URL = 'https://github.com/arwidcool/BetterSPICE/releases/download/betterspice-v9.9.9/'
H = 'a' * 64


def run(page_links, listed):
    t = tempfile.mkdtemp()
    site, pkgs = os.path.join(t, 'site'), os.path.join(t, 'pkgs')
    os.makedirs(site), os.makedirs(os.path.join(pkgs, 'NixOS'))
    with open(os.path.join(site, 'index.html'), 'w', encoding='utf-8') as f:
        f.write(''.join(f'<a href="{URL}{n}">x</a>' for n in page_links))
    for n in ('app.zip', 'flake.tar.gz'):
        with open(os.path.join(pkgs, 'NixOS' if n == 'flake.tar.gz' else '', n), 'wb') as f:
            f.write(b'x')
    with open(os.path.join(pkgs, 'SHA256SUMS-full.txt'), 'w') as f:
        f.write(''.join(f'{H}  {n}\n' for n in listed))
    with open(os.path.join(pkgs, 'NixOS', 'SHA256SUMS-NixOS.txt'), 'w') as f:
        f.write(f'{H}  flake.tar.gz\n')
    r = subprocess.run([sys.executable, '-I', os.path.join(HERE, 'fill_site_downloads.py'), '--site', site, '--dir', pkgs,
                        '--version', '9.9.9', '--date', '2026-12-13', '--dry-run'], capture_output=True, text=True, timeout=60,
                       stdin=subprocess.DEVNULL)
    return r.stdout + r.stderr


class Fill(unittest.TestCase):
    def test_linked_checksum_file_is_no_problem(self):
        out = run(['app.zip', 'flake.tar.gz', 'SHA256SUMS-NixOS.txt'], ['app.zip'])
        self.assertNotIn('SHA256SUMS-NixOS.txt is not in the checksum file', out)

    def test_unlisted_package_is_a_problem(self):
        out = run(['app.zip'], [])
        self.assertIn('app.zip is not in the checksum file', out)


if __name__ == '__main__':
    unittest.main()
