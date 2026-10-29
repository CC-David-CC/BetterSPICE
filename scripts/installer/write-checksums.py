"""Writes VERSION.txt and CHECKSUMS.txt (SHA-256 of every file) at the top of the installer folder.
Usage: python scripts/installer/write-checksums.py <installer folder> [label]"""
import hashlib
import json
import os
import subprocess
import sys
import time

root = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
dest = sys.argv[1]
label = sys.argv[2] if len(sys.argv) > 2 else 'beta'
ver = json.load(open(os.path.join(root, 'src-tauri', 'tauri.conf.json'), encoding='utf8'))['version']
git = lambda *a: subprocess.run(['git', '-C', root, *a], capture_output=True, text=True).stdout.strip()
commit = git('rev-parse', 'HEAD')
dirty = git('status', '--porcelain', '--untracked-files=no', '--', 'crates', 'src-tauri', 'ui/src')
open(os.path.join(dest, 'VERSION.txt'), 'w', encoding='utf8', newline='\r\n').write(
    f'''BetterSPICE {ver} ({label})
Beta build for internal testing: includes TI's installer. For the public release, switch to the download-page route
(or obtain TI's permission): build without --config tauri.ti.json.

Built:   {time.strftime('%Y-%m-%d %H:%M')} (local time)
Commit:  {commit}{' (plus uncommitted changes in the working tree)' if dirty else ''}
Engine:  bs-engine (Rust, native and WebAssembly); ngspice 47 (Windows DLL from ngspice.sourceforge.io; Linux built from source)
Shell:   Tauri 2 (WebView2 on Windows, WebKitGTK 4.1 on Linux)
Windows: NSIS, per-user install; Linux: .deb and AppImage built on Ubuntu 24.04 (glibc 2.39)
''')
lines = []
for dp, dn, fn in os.walk(dest):
    dn.sort()
    for f in sorted(fn):
        p = os.path.join(dp, f)
        rel = os.path.relpath(p, dest).replace('\\', '/')
        if rel == 'CHECKSUMS.txt':
            continue
        h = hashlib.sha256()
        with open(p, 'rb') as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b''):
                h.update(chunk)
        lines.append(f'{h.hexdigest()}  {rel}')
open(os.path.join(dest, 'CHECKSUMS.txt'), 'w', encoding='utf8', newline='\n').write(
    '# SHA-256 of every file in this folder. Check: sha256sum -c CHECKSUMS.txt (Linux) or\n'
    '# Get-FileHash -Algorithm SHA256 <file> (Windows PowerShell)\n' + '\n'.join(lines) + '\n')
print(len(lines), 'files hashed')
