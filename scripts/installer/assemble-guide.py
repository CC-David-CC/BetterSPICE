"""Builds the self-contained install guide (one HTML file, images embedded) for the installer folder:
    python scripts/installer/assemble-guide.py <installer folder> <screenshots folder> [tests.html]
Writes <folder>/README.html and <folder>/Manual/BetterSPICE-Install-Guide.html from scripts/installer/guide/README.html:
the version markers ({{V}} the version being released, {{I}} the version of the full installers, read from the folder or
BS_GUIDE_INSTALLER_VERSION, <!--IF-OLDER-->...<!--/IF-OLDER--> kept only when I is older than V), the folder tree with sizes
(<!--TREE-->), the installer screenshots (<!--SHOTS:app|pspice|models-->, PNGs named
app-*.png, pspice-*.png, models-*.png), the test table (<!--TESTS-->), the Wine result (<!--WINE-->) and the build line."""
import base64
import html
import os
import re
import subprocess
import sys
import time

root = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
dest, shots = sys.argv[1], sys.argv[2]
tests = open(sys.argv[3], encoding='utf8').read() if len(sys.argv) > 3 else '<p>See the report.</p>'
wine = open(sys.argv[4], encoding='utf8').read() if len(sys.argv) > 4 else ''
tpl = open(os.path.join(root, 'scripts', 'installer', 'guide', 'README.html'), encoding='utf8').read()

def cargo_version():
    t = open(os.path.join(root, 'Cargo.toml'), encoding='utf8').read()
    return re.search(r'\[workspace\.package\][^\[]*?version = "([^"]+)"', t, re.S).group(1)


def installer_version(v):
    """The version of the full installers lying in the folder (they are not rebuilt for every patch release)."""
    if os.environ.get('BS_GUIDE_INSTALLER_VERSION'):
        return os.environ['BS_GUIDE_INSTALLER_VERSION']
    for base, _, files in os.walk(dest):
        for f in files:
            m = re.match(r'BetterSPICE-(\d+\.\d+\.\d+)-(Windows-Full-Setup\.exe|Linux-Full-amd64\.deb|macOS-arm64-Full\.pkg)$', f)
            if m:
                return m.group(1)
    return v


V = os.environ.get('BS_GUIDE_VERSION') or cargo_version()
IV = installer_version(V)
if IV == V:
    tpl = re.sub(r'<!--IF-OLDER-->.*?<!--/IF-OLDER-->', '', tpl, flags=re.S)
else:
    tpl = tpl.replace('<!--IF-OLDER-->', '').replace('<!--/IF-OLDER-->', '')
tpl = tpl.replace('{{V}}', V).replace('{{I}}', IV)


logo = open(os.path.join(root, 'ui', 'public', 'favicon.svg'), 'rb').read()
logo_uri = 'data:image/svg+xml;base64,' + base64.b64encode(logo).decode()
tpl = tpl.replace('assets/logo.svg', logo_uri)

CAPTIONS = {
    'welcome': 'Welcome: what gets installed', 'page2': 'Install location (per user)', 'installing': 'Installing',
    'page3': 'Installing', 'page4': 'Done: the log', 'page5': 'Done', 'finish': 'Finish: desktop shortcut, run BetterSPICE',
    'ask': 'PSpice for TI offer (Yes is the default)', 'ti': "TI's own installer opens (first page)",
    'result': 'Result: whether BetterSPICE will use PSpice',
}


def shots_html(prefix):
    fs = sorted(f for f in os.listdir(shots) if f.startswith(prefix + '-') and f.endswith('.png')) if os.path.isdir(shots) else []
    out = []
    for f in fs:
        key = f[len(prefix) + 4:-4]
        cap = CAPTIONS.get(key, key.replace('-', ' '))
        b = base64.b64encode(open(os.path.join(shots, f), 'rb').read()).decode()
        out.append(f'<figure><img loading="lazy" src="data:image/png;base64,{b}" alt="{html.escape(cap)}"><figcaption>{html.escape(cap)}</figcaption></figure>')
    return '\n'.join(out) or '<p class="lead">(screenshots not captured)</p>'


for prefix in ('app', 'pspice', 'models'):
    tpl = tpl.replace(f'<!--SHOTS:{prefix}-->', shots_html(prefix))


def size(n):
    for u in ('B', 'KB', 'MB', 'GB'):
        if n < 1024 or u == 'GB':
            return f'{n:.0f} {u}' if u in ('B', 'KB') else f'{n:.1f} {u}'
        n /= 1024


NOTES = {
    'README.html': 'this guide', 'VERSION.txt': 'version, build date, commit', 'CHECKSUMS.txt': 'SHA-256 of every file',
    'Windows-Full-Setup.exe': 'Windows: everything in one (recommended)', 'Windows-Setup.exe': 'Windows: app only',
    'Model-Library-Setup.exe': 'Windows: model library for the app-only install', 'Linux-Full-amd64.deb': 'Linux .deb: everything (recommended)',
    'Linux-amd64.deb': 'Linux .deb: app only', 'Model-Library-all.deb': 'Linux .deb: model library for the app-only .deb',
    'Linux-Full-x86_64.AppImage': 'Linux AppImage: everything', 'Linux-x86_64.AppImage': 'Linux AppImage: app only',
    'Model-Library.zip': 'model library, any OS (install-model-library.sh, or by hand)', 'install-model-library.sh': 'Linux: unpack the zip for you / everyone',
    'BetterSPICE-User-Manual.pdf': 'user manual, reading copy (also inside the app: F1)', 'BetterSPICE-Install-Guide.html': 'this guide',
    'MicrosoftEdgeWebView2RuntimeInstallerX64.exe': 'WebView2 offline installer (only if missing)', 'vc_redist.x64.exe': 'VC++ runtime (not required)',
    'PSpice-For-TI_setup.exe': "TI's installer (Cadence-encrypted models only)",
    'betterspice-flake-0.0.0.tar.gz': 'NixOS: the flake (source + nix/), build with nix', 'closure-x86_64-linux.nar.zst': 'NixOS: prebuilt betterspice-full (nix-store --import)',
    'STORE-PATHS.txt': 'NixOS: the store paths in the closure', 'run-betterspice-nixos.sh': 'NixOS: run the Full AppImage with appimage-run',
    'betterspice-0.0.0-1-x86_64.pkg.tar.zst': 'Arch: the app (pacman -U)', 'betterspice-models-0.0.0-1-x86_64.pkg.tar.zst': 'Arch: the vendor model library',
    'betterspice-full-0.0.0-1-x86_64.pkg.tar.zst': 'Arch: meta package, installs the other two', 'PKGBUILD': 'Arch: rebuild the three packages (makepkg -s)',
    'BetterSPICE-0.0.0-Windows-Patch.exe': 'patch for an installed copy (0.2.0 or newer): double-click', 'BetterSPICE-0.0.0-Linux-deb-Patch': 'patch for an installed .deb: run it with sudo', 'BetterSPICE-0.0.0-Arch-Patch': 'patch for the installed Arch package: run it with sudo',
    'macOS-arm64-Full.pkg': 'macOS: app and model library in one installer', 'macOS-arm64.dmg': 'macOS: app only (Apple Silicon)', 'macOS-arm64.app.tar.gz': 'macOS: the whole app, the update file the app downloads', 'NixOS-README.md': 'NixOS: every step', 'SHA256SUMS.txt': 'SHA-256 of the files of this release',
    'BetterSPICE-0.0.0-src.tar.gz': 'Arch: the source the PKGBUILD builds', 'README.md': 'steps for this system',
}


def note(name):
    name = re.sub(r'\d+\.\d+\.\d+', '0.0.0', name)  # the notes are written without a version
    for k, v in NOTES.items():
        if name.endswith(k):
            return v
    return ''


def tree(d, pre=''):
    lines = []
    items = sorted(os.listdir(d), key=lambda x: (not os.path.isdir(os.path.join(d, x)), x.lower()))
    for i, it in enumerate(items):
        p = os.path.join(d, it)
        last = i == len(items) - 1
        br = '└─ ' if last else '├─ '
        if os.path.isdir(p):
            lines.append(f'{pre}{br}<b>{html.escape(it)}/</b>')
            lines += tree(p, pre + ('   ' if last else '│  '))
        else:
            n = note(it)
            z = os.path.getsize(p)
            sz = size(z) if z else ''
            lines.append(f'{pre}{br}{html.escape(it)}  <i>{sz}{" · " if sz and n else ""}{html.escape(n)}</i>')
    return lines


commit = subprocess.run(['git', '-C', root, 'rev-parse', '--short', 'HEAD'], capture_output=True, text=True).stdout.strip()
build = f'Built {time.strftime("%Y-%m-%d")} from commit {commit}'
for target in (os.path.join(dest, 'README.html'), os.path.join(dest, 'Manual', 'BetterSPICE-Install-Guide.html')):
    # the tree is taken after both files exist, so it lists them
    open(target, 'w', encoding='utf8').write('')
t = '\n'.join(['<b>BetterSpice Installer/</b>'] + tree(dest))
page = tpl.replace('<!--TREE-->', t).replace('<!--TESTS-->', tests).replace('<!--BUILD-->', html.escape(build)).replace('<!--WINE-->', wine)
page = page.replace(f'<span data-v>{V}</span>', f'<span data-v>{V} beta</span>')
for target in (os.path.join(dest, 'README.html'), os.path.join(dest, 'Manual', 'BetterSPICE-Install-Guide.html')):
    open(target, 'w', encoding='utf8', newline='\n').write(page)
print('guide written', len(page) // 1024, 'KB')
