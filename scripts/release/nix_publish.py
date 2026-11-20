#!/usr/bin/env python
"""The NixOS files of a release: collect them, write the README and SHA256SUMS-NixOS.txt, optionally upload them.

  python scripts/release/nix_publish.py <version> [--template README.md] [--upload]

Reads $BS_WORK/nix-<version>/out (build-nix.sh), writes $BS_WORK/nix-<version>/pub. --template is the NixOS README of the
previous release (its version number is replaced by this one, and the sizes and store path counts from this build are put in);
without one, a short README is written. --upload puts the files on release betterspice-v<version> as plain assets (release.py's
login; app.json and SHA256SUMS.txt stay as they are). Without --upload nothing goes online.
"""
import argparse, hashlib, os, re, shutil, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


def env_work():
    w = os.environ.get('BS_WORK', '')
    if not w:
        envf = os.path.join(HERE, 'release.env')
        if os.path.exists(envf):
            for line in open(envf, encoding='utf-8'):
                m = re.match(r'\s*BS_WORK=(.+)', line)
                if m:
                    w = m.group(1).strip().strip('"\'')
    if not w:
        sys.exit('BS_WORK is not set (scripts/release/release.env)')
    return w


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('version')
    ap.add_argument('--template', default='')
    ap.add_argument('--upload', action='store_true')
    a = ap.parse_args()
    v = a.version
    N = f'{env_work()}/nix-{v}'
    OUT, PUB = N + '/out', N + '/pub'
    os.makedirs(PUB, exist_ok=True)
    for f in os.listdir(PUB):
        os.remove(os.path.join(PUB, f))
    flake, clos = f'betterspice-flake-{v}.tar.gz', 'betterspice-full-closure-x86_64-linux.nar.zst'
    for f in (flake, clos):
        shutil.copy2(f'{OUT}/{f}', f'{PUB}/{f}')
    shutil.copy2(f'{OUT}/STORE-PATHS.txt', f'{PUB}/BetterSPICE-{v}-NixOS-STORE-PATHS.txt')
    log = open(N + '/build.log', encoding='utf-8', errors='replace').read()
    m = re.search(r'step export.*?\n(/nix/store/\S+)\n(\d+)\n\S+\s+(\d+)', log, re.S)
    paths, unpacked = (int(m.group(2)), int(m.group(3))) if m else (None, None)
    mib = lambda f: round(os.path.getsize(f'{PUB}/{f}') / 2**20)
    if a.template:
        t = open(a.template, encoding='utf-8').read()
        t = re.sub(r'\b\d+\.\d+\.\d+\b(?=[-.\w]*(?:flake|NixOS|closure|\.tar))', v, t)
        t = re.sub(r'`betterspice-flake-[\d.]+\.tar\.gz` \(\d+ MB\)', f'`{flake}` ({mib(flake)} MB)', t)
        if paths:
            t = re.sub(r'\(\d+ MB; \d+ store paths, [\d.]+ GB unpacked\)', f'({mib(clos)} MB; {paths} store paths, {unpacked / 2**30:.1f} GB unpacked)', t)
    else:
        t = (f'# BetterSPICE {v} on NixOS and Nix\n\n- `{clos}` ({mib(clos)} MB): the whole closure. `zstd -dc {clos} | nix-store --import`, '
             f'then `nix profile install <path in BetterSPICE-{v}-NixOS-STORE-PATHS.txt, first line>`. Nothing is built.\n'
             f'- `{flake}` ({mib(flake)} MB): the flake, which builds on your machine. The full build also needs the model library zip the flake names.\n'
             f'- `SHA256SUMS-NixOS.txt`: check every file with `sha256sum -c`.\n')
    open(f'{PUB}/BetterSPICE-{v}-NixOS-README.md', 'w', encoding='utf-8', newline='\n').write(t)
    sums = []
    for f in (flake, clos, f'BetterSPICE-{v}-NixOS-STORE-PATHS.txt', f'BetterSPICE-{v}-NixOS-README.md'):
        h = hashlib.sha256()
        with open(f'{PUB}/{f}', 'rb') as o:
            for b in iter(lambda: o.read(1 << 22), b''):
                h.update(b)
        sums.append(f'{h.hexdigest()} *{f}')
    open(f'{PUB}/SHA256SUMS-NixOS.txt', 'w', newline='\n').write('\n'.join(sums) + '\n')
    for f in sorted(os.listdir(PUB)):
        print(f, os.path.getsize(f'{PUB}/{f}'))
    if not a.upload:
        print('not uploaded (add --upload)')
        return 0
    import release as R
    tok = R.write_token()
    rel = next((r for r in R.releases(tok) if r['tag_name'] == R.TAG + v), None)
    if not rel:
        sys.exit(f'no release {R.TAG + v}: publish the release first (release.py publish)')
    have = {x['name'] for x in rel['assets']}
    up = f"{R.UPLOADS}/repos/{R.REPO}/releases/{rel['id']}/assets?name="
    for f in sorted(os.listdir(PUB)):
        if f in have:
            print('already there', f)
            continue
        path = os.path.join(PUB, f)
        with open(path, 'rb') as o:
            R.call('POST', up + f, tok, o, 'text/plain' if f.endswith(('.txt', '.md')) else 'application/octet-stream', timeout=7200, size=os.path.getsize(path))
        print('uploaded', f, os.path.getsize(path))
    return 0


if __name__ == '__main__':
    sys.exit(main())
