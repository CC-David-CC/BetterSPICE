#!/usr/bin/env python
"""The Mac packages and the other files that are not in app.json, for a release.

  python scripts/release/mac_assets.py fetch-mac <version>                 the Mac packages of the Codemagic build (the private
                                                                           pre-release `mac-builds`) into $BS_WORK/pub-<version>, each checked
                                                                           against the SHA256SUMS.txt of that build
  python scripts/release/mac_assets.py upload-extra <version> --dir DIR FILE [FILE ...]
                                                                           plain assets on release betterspice-v<version>: the full installers,
                                                                           debs, library, Arch packages (FILE is a path relative to DIR; a folder
                                                                           name Arch/ prefixes the asset name when it is not already a package name)
Uses release.py's login (GITHUB_TOKEN or git's credential helper); the token is never printed.
"""
import argparse, hashlib, os, re, sys, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import release as R  # noqa: E402


def work():
    w = os.environ.get('BS_WORK', '')
    if not w and os.path.exists(os.path.join(HERE, 'release.env')):
        for line in open(os.path.join(HERE, 'release.env'), encoding='utf-8'):
            m = re.match(r'\s*BS_WORK=(.+)', line)
            if m:
                w = m.group(1).strip().strip('"\'')
    if not w:
        sys.exit('BS_WORK is not set (scripts/release/release.env)')
    return w


def rel(tok, tag):
    return next((r for r in R.releases(tok) if r['tag_name'] == tag), None)


def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 22), b''):
            h.update(b)
    return h.hexdigest()


def fetch_mac(a):
    tok = R.write_token()
    r = rel(tok, 'mac-builds')
    if not r:
        sys.exit('no mac-builds release')
    pub = f'{work()}/pub-{a.version}'
    side = f'{work()}/mac-{a.version}'
    os.makedirs(pub, exist_ok=True)
    os.makedirs(side, exist_ok=True)
    got, want = {}, {}
    for x in r['assets']:
        if a.version not in x['name'] and x['name'] != 'SHA256SUMS.txt':
            continue
        dst = f"{side}/{x['name']}" if x['name'].endswith('SHA256SUMS.txt') else f"{pub}/{x['name']}"  # the Mac sums stay beside, release.py writes the release's own
        req = urllib.request.Request(x['url'], headers={'Authorization': f'token {tok}', 'Accept': 'application/octet-stream'})
        with urllib.request.urlopen(req, timeout=3600) as resp, open(dst, 'wb') as f:
            for b in iter(lambda: resp.read(1 << 20), b''):
                f.write(b)
        got[x['name']] = dst
        print('fetched', x['name'], os.path.getsize(dst), 'expected', x['size'], 'OK' if os.path.getsize(dst) == x['size'] else 'SIZE MISMATCH')
    for n, p in got.items():
        if n.endswith('SHA256SUMS.txt'):
            for line in open(p, encoding='utf-8'):
                parts = line.split()
                if len(parts) >= 2:
                    want[parts[-1].lstrip('*')] = parts[0].lower()
    bad = 0
    for n, p in got.items():
        if n.endswith('SHA256SUMS.txt'):
            continue
        good = want.get(n) == sha(p)
        bad += not good
        print('sha256', n, 'MATCH' if good else f'NO MATCH (listed {want.get(n)})')
    return 1 if bad else 0


def upload_extra(a):
    tok = R.write_token()
    r = rel(tok, R.TAG + a.version)
    if not r:
        sys.exit(f'no release {R.TAG + a.version}')
    have = {x['name'] for x in r['assets']}
    up = f"{R.UPLOADS}/repos/{R.REPO}/releases/{r['id']}/assets?name="
    for name_rel in a.files:
        path = os.path.join(a.dir, name_rel)
        name = os.path.basename(name_rel)
        if name_rel.startswith('Arch/') and not name.startswith('betterspice-'):
            name = f'BetterSPICE-{a.version}-Arch-{name}'
        if name in have:
            print('already there', name)
            continue
        print(f'uploading {name} ({os.path.getsize(path) / 1e6:.1f} MB) ...', flush=True)
        with open(path, 'rb') as fh:
            R.call('POST', up + urllib.parse.quote(name), tok, fh, 'application/octet-stream', timeout=7200, size=os.path.getsize(path))
    print('extra done')
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    f = sub.add_parser('fetch-mac')
    f.add_argument('version')
    u = sub.add_parser('upload-extra')
    u.add_argument('version')
    u.add_argument('--dir', required=True)
    u.add_argument('files', nargs='+')
    a = ap.parse_args()
    return {'fetch-mac': fetch_mac, 'upload-extra': upload_extra}[a.cmd](a) or 0


if __name__ == '__main__':
    sys.exit(main())
