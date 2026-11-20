#!/usr/bin/env python
"""Keeps the owner's archive of installers tidy: <archive>/<version>/{Windows,Linux,NixOS,macOS}, one folder per release, and an INDEX.txt.

  python scripts/release/organize_installers.py [--archive DIR] [--work DIR]

Copies what a release run left in $BS_WORK/pub-<version> and $BS_WORK/nix-<version>/pub into the archive (files that are already there
with the same size are skipped). --archive defaults to BS_INSTALLERS, --work to BS_WORK (environment or scripts/release/release.env).
"""
import argparse, glob, os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))


def setting(name):
    v = os.environ.get(name, '')
    envf = os.path.join(HERE, 'release.env')
    if not v and os.path.exists(envf):
        for line in open(envf, encoding='utf-8'):
            m = re.match(rf'\s*{name}=(.+)', line)
            if m:
                v = m.group(1).strip().strip('"\'')
    return v


def platform(name, d):
    n = name.lower()
    if 'windows' in n or n.endswith('.exe'):
        return 'Windows'
    if 'macos' in n or n.endswith(('.dmg', '.pkg')):
        return 'macOS'
    if 'nixos' in n or 'flake' in n or 'closure' in n:
        return 'NixOS'
    if any(k in n for k in ('linux', 'arch', 'appimage', '.deb')):
        return 'Linux'
    return 'NixOS' if '/nix-' in d.replace('\\', '/') else None


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--archive', default=setting('BS_INSTALLERS'))
    ap.add_argument('--work', default=setting('BS_WORK'))
    a = ap.parse_args()
    if not a.archive or not a.work:
        sys.exit('BS_INSTALLERS (the archive folder) and BS_WORK must be set')
    os.makedirs(a.archive, exist_ok=True)
    added = 0
    for d in sorted(glob.glob(f'{a.work}/pub-*') + glob.glob(f'{a.work}/nix-*/pub')):
        m = re.search(r'(?:pub-|nix-)(\d+\.\d+\.\d+[-\w.]*)', d.replace('\\', '/'))
        if not m or not os.path.isdir(d):
            continue
        v = m.group(1)
        for n in os.listdir(d):
            src = f'{d}/{n}'
            plat = platform(n, d)
            if not plat or not os.path.isfile(src):
                continue
            out = f'{a.archive}/{v}/{plat}'
            os.makedirs(out, exist_ok=True)
            if not os.path.exists(f'{out}/{n}') or os.path.getsize(f'{out}/{n}') != os.path.getsize(src):
                shutil.copy2(src, f'{out}/{n}')
                added += 1
    print('release files copied:', added)
    lines = ['BetterSPICE installers and updates, one folder per release.', '']
    key = lambda s: [int(p) if p.isdigit() else 0 for p in re.split(r'[.-]', s)]
    for v in sorted((x for x in os.listdir(a.archive) if re.match(r'^\d+\.\d+\.\d+', x)), key=key):
        plats = sorted(p for p in os.listdir(f'{a.archive}/{v}') if os.path.isdir(f'{a.archive}/{v}/{p}'))
        lines.append(f'{v:12} {", ".join(plats)}')
    open(f'{a.archive}/INDEX.txt', 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
    print('\n'.join(lines[-20:]))


if __name__ == '__main__':
    main()
