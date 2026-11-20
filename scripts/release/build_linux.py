#!/usr/bin/env python
"""Host side of build-linux.sh: the source of the commit, two clean WSL2 distros under BS_WORK, then wsl-ubuntu.sh and wsl-arch.sh.
Do not call it directly: build-linux.sh reads release.env and exports BS_*."""
import hashlib, os, shutil, subprocess, sys, urllib.request

try:  # Windows' own certificate store
    import truststore
    truststore.inject_into_ssl()
except ImportError:
    pass

VERSION, COMMIT = sys.argv[1], sys.argv[2]
E = os.environ
REPO, WORK, HERE = E['BS_REPO'], E['BS_WORK'], E['BS_HERE']
DL, WSL = f'{WORK}/dl', f'{WORK}/wsl'
os.makedirs(DL, exist_ok=True)
os.makedirs(WSL, exist_ok=True)
ENV = {**E, 'WSL_UTF8': '1', 'MSYS_NO_PATHCONV': '1'}


def wslp(p):
    p = p.replace('\\', '/')
    return f'/mnt/{p[0].lower()}{p[2:]}' if len(p) > 1 and p[1] == ':' else p


def sh(*a, check=True, timeout=7000):
    print('$', ' '.join(map(str, a))[:140], flush=True)
    r = subprocess.run(a, timeout=timeout, text=True, encoding='utf-8', errors='replace', stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=ENV)
    print(r.stdout[-5000:] if r.stdout else '', flush=True)
    if check and r.returncode:
        sys.exit(f'failed: {a[:6]} -> {r.returncode}')
    return r.returncode


def fetch(url, path):
    if not os.path.exists(path):
        req = urllib.request.Request(url, headers={'User-Agent': 'BetterSPICE-build'})
        with urllib.request.urlopen(req, timeout=900) as r, open(path + '.part', 'wb') as o:
            shutil.copyfileobj(r, o)
        os.replace(path + '.part', path)
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 22), b''):
            h.update(b)
    return h.hexdigest()


def text(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'BetterSPICE-build'}), timeout=60).read().decode()


# the source of exactly this commit, without the folders a build does not need (the catalog comes from the snapshot choice, below)
src = f'{WORK}/src-{VERSION}.tar'
sh('git', '-C', REPO, 'archive', '--format=tar', '-o', src, COMMIT, '--', '.', ':!library', ':!projects', ':!review', ':!tools', ':!ui-mockups', ':!research', ':!.tracker', ':!.claude', ':!vendor')
open(f'{WORK}/PKGBUILD-{VERSION}', 'wb').write(subprocess.run(['git', '-C', REPO, 'show', f'{COMMIT}:scripts/installer/arch/PKGBUILD'], capture_output=True, check=True).stdout)
UB, UBASE = 'ubuntu-base-24.04.3-base-amd64.tar.gz', 'https://cdimage.ubuntu.com/ubuntu-base/releases/24.04.3/release/'
if fetch(UBASE + UB, f'{DL}/{UB}') not in text(UBASE + 'SHA256SUMS'):
    sys.exit('ubuntu-base checksum')
AR, M = 'archlinux-bootstrap-x86_64.tar.zst', 'https://geo.mirror.pkgbuild.com/iso/latest/'
if fetch(M + AR, f'{DL}/{AR}') not in text(M + 'sha256sums.txt'):
    sys.exit('arch bootstrap checksum')
if not os.path.exists(f'{DL}/arch-rootfs.tar'):
    d = wslp(DL)
    sh('wsl', '-d', E.get('BS_WSL_HELPER', 'Ubuntu-24.04'), '-u', 'root', '--', 'bash', '-c',
       f'set -e; rm -rf /root/arch-x; mkdir /root/arch-x; tar --zstd -xf {d}/{AR} -C /root/arch-x --numeric-owner 2>&1 | grep -v "Ignoring unknown" | tail -2; '
       f'tar -C /root/arch-x/root.x86_64 --numeric-owner -cf {d}/arch-rootfs.tar .; rm -rf /root/arch-x')
for name, tar in ((f'BSU-{VERSION}', f'{DL}/{UB}'), (f'BSA-{VERSION}', f'{DL}/arch-rootfs.tar')):
    sh('wsl', '--unregister', name, check=False)
    shutil.rmtree(f'{WSL}/{name}', ignore_errors=True)
    sh('wsl', '--import', name, f'{WSL}/{name}', tar, '--version', '2')
for f in ('wsl-ubuntu.sh', 'wsl-arch.sh', 'lib-wsl.sh'):
    p = f'{HERE}/{f}'
    open(p, 'wb').write(open(p, 'rb').read().replace(b'\r\n', b'\n'))
# one environment for both distros, written as a file they source (no personal value is in the scripts)
envf = f'{WORK}/wsl-env-{VERSION}.sh'
with open(envf, 'w', newline='\n') as f:
    for k, v in (('W', wslp(WORK)), ('VERSION', VERSION), ('COMMIT', COMMIT), ('KEY', wslp(E['BS_KEY_FILE'])), ('BASE_VERSION', E['BS_BASE_VERSION']),
                 ('BASE_DEB', wslp(E['BS_BASE_DEB'])), ('BASE_ARCH', wslp(E['BS_BASE_ARCH'])), ('NOTES', wslp(E['BS_NOTES'])),
                 ('CATALOG_FROM', E.get('BS_CATALOG_FROM', 'tag')), ('CATALOG_SNAPSHOT', wslp(E.get('BS_CATALOG_SNAPSHOT', ''))),
                 ('REPO', wslp(REPO)), ('HERE', wslp(HERE)), ('GITHUB_REPO', E.get('BS_GITHUB_REPO', 'arwidcool/BetterSPICE'))):
        f.write(f"{k}='{v}'\n")
sh('wsl', '-d', f'BSU-{VERSION}', '-u', 'root', '--', 'bash', f'{wslp(HERE)}/wsl-ubuntu.sh', wslp(envf))
sh('wsl', '-d', f'BSA-{VERSION}', '-u', 'root', '--', 'bash', f'{wslp(HERE)}/wsl-arch.sh', wslp(envf))
for name in (f'BSU-{VERSION}', f'BSA-{VERSION}'):
    sh('wsl', '--unregister', name, check=False)
    shutil.rmtree(f'{WSL}/{name}', ignore_errors=True)
print('LINUX-BUILT', flush=True)
