#!/usr/bin/env python
"""build-manifest-<version>.json: what a release was built from, so anybody can see whether it is reproducible.

  write TREE --version V --commit C --catalog-from tag|snapshot|worktree --out FILE
  check FILE                prints the manifest and says whether the build came from a clean tag

Fields: version, commit, catalog (where it came from, file count, tree hash), ngspice file hashes when TREE has them, the
tool versions, and `reproducible_from_tag`: true only when the catalog came from the tagged commit or a named snapshot.
Never holds a path of the build machine, a user name or a token.
"""
import argparse, datetime, hashlib, json, os, subprocess, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from catalog_snapshot import tree_hash  # noqa: E402


def tool(*cmd):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=20).stdout.strip().splitlines()[0]
    except Exception:
        return ''


def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 22), b''):
            h.update(b)
    return h.hexdigest()


def cmd_write(a):
    cat = os.path.join(a.tree, 'ui', 'public', 'catalog')
    th, n = tree_hash(cat) if os.path.isdir(cat) else ('', 0)
    vend = {}
    nb = os.path.join(a.tree, 'vendor', 'ngspice', 'bin')
    if os.path.isdir(nb):
        for f in sorted(os.listdir(nb)):
            p = os.path.join(nb, f)
            if os.path.isfile(p):
                vend[f] = sha(p)
    m = {
        'format': 1, 'app': 'betterspice', 'version': a.version, 'commit': a.commit,
        'built': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'catalog': {'from': a.catalog_from, 'files': n, 'tree_sha256': th},
        'ngspice_files': vend,
        'tools': {'rustc': tool('rustc', '--version'), 'cargo': tool('cargo', '--version'), 'node': tool('node', '--version')},
        'reproducible_from_tag': a.catalog_from in ('tag', 'snapshot'),
    }
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, 'w', newline='\n') as f:
        json.dump(m, f, indent=2)
    print(f"build manifest: {a.version} {a.commit[:10]}, catalog from {a.catalog_from} ({n} files, tree {th[:12]})")


def cmd_check(a):
    m = json.load(open(a.file))
    print(json.dumps(m, indent=2))
    return 0 if m.get('reproducible_from_tag') else 1


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    w = sub.add_parser('write'); w.add_argument('tree'); w.add_argument('--version', required=True); w.add_argument('--commit', required=True)
    w.add_argument('--catalog-from', required=True); w.add_argument('--out', required=True)
    c = sub.add_parser('check'); c.add_argument('file')
    a = ap.parse_args()
    return {'write': cmd_write, 'check': cmd_check}[a.cmd](a) or 0


if __name__ == '__main__':
    sys.exit(main())
