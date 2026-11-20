#!/usr/bin/env python
"""The catalog of a release build: a named, checkable snapshot, so a build is made from a tag plus one file instead of the
state of somebody's working tree.

  create --commit C --out FILE.tar.gz [--repo DIR]
        the catalog (ui/public/catalog) as it is in commit C, packed, with FILE.tar.gz.sha256 and FILE.tar.gz.json
        (commit, file count, tree hash). Name it after the release: catalog-1.0.0.tar.gz. Keep it with the release files.
  extract FILE.tar.gz DEST      check the sha256 beside the file, then unpack it as DEST (an existing DEST is replaced)
  copy SRC DEST                 replace DEST by a copy of SRC (a helper of lib.sh)
  hash DIR                      the tree hash of a folder (sha256 over sorted relative paths and file hashes)
"""
import argparse, hashlib, io, json, os, shutil, subprocess, sys, tarfile


def tree_hash(root):
    h = hashlib.sha256()
    n = 0
    for base, dirs, files in os.walk(root):
        dirs.sort()
        for f in sorted(files):
            p = os.path.join(base, f)
            h.update(os.path.relpath(p, root).replace('\\', '/').encode() + b'\0')
            with open(p, 'rb') as fh:
                for b in iter(lambda: fh.read(1 << 20), b''):
                    h.update(b)
            h.update(b'\0')
            n += 1
    return h.hexdigest(), n


def file_sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 22), b''):
            h.update(b)
    return h.hexdigest()


def cmd_create(a):
    repo = a.repo or subprocess.check_output(['git', 'rev-parse', '--show-toplevel'], text=True).strip()
    commit = subprocess.check_output(['git', '-C', repo, 'rev-parse', '--verify', a.commit + '^{commit}'], text=True).strip()
    data = subprocess.check_output(['git', '-C', repo, 'archive', '--format=tar', commit, 'ui/public/catalog'])
    tmp = a.out + '.work'
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp)
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        t.extractall(tmp, filter='data') if sys.version_info >= (3, 12) else t.extractall(tmp)
    root = os.path.join(tmp, 'ui', 'public', 'catalog')
    th, n = tree_hash(root)
    with tarfile.open(a.out, 'w:gz') as t:
        for base, dirs, files in os.walk(root):
            dirs.sort()
            for f in sorted(files):
                p = os.path.join(base, f)
                ti = t.gettarinfo(p, arcname=os.path.relpath(p, root).replace('\\', '/'))
                ti.uid = ti.gid = 0
                ti.uname = ti.gname = ''
                ti.mtime = 0
                with open(p, 'rb') as fh:
                    t.addfile(ti, fh)
    shutil.rmtree(tmp, ignore_errors=True)
    sha = file_sha(a.out)
    with open(a.out + '.sha256', 'w', newline='\n') as f:
        f.write(f'{sha}  {os.path.basename(a.out)}\n')
    with open(a.out + '.json', 'w', newline='\n') as f:
        json.dump({'commit': commit, 'files': n, 'tree_sha256': th, 'archive_sha256': sha}, f, indent=2)
    print(f'{a.out}: {n} files from {commit[:10]}, tree {th[:16]}, sha256 {sha[:16]}')


def cmd_extract(a):
    want = open(a.archive + '.sha256', encoding='ascii').read().split()[0] if os.path.exists(a.archive + '.sha256') else None
    if want is None:
        sys.exit(f'{a.archive}.sha256 is missing: a snapshot without its checksum is not used')
    if file_sha(a.archive) != want:
        sys.exit(f'{a.archive}: the checksum does not match')
    shutil.rmtree(a.dest, ignore_errors=True)
    os.makedirs(a.dest)
    with tarfile.open(a.archive) as t:
        t.extractall(a.dest, filter='data') if sys.version_info >= (3, 12) else t.extractall(a.dest)
    meta = a.archive + '.json'
    if os.path.exists(meta):
        th = json.load(open(meta))['tree_sha256']
        if tree_hash(a.dest)[0] != th:
            sys.exit('the unpacked catalog does not match the recorded tree hash')
    print(f'catalog snapshot {os.path.basename(a.archive)} unpacked')


def cmd_copy(a):
    if not os.path.isdir(a.src):
        sys.exit(f'{a.src} is not a folder')
    shutil.rmtree(a.dest, ignore_errors=True)
    shutil.copytree(a.src, a.dest)


def cmd_hash(a):
    th, n = tree_hash(a.dir)
    print(f'{th}  {n} files')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    c = sub.add_parser('create'); c.add_argument('--commit', required=True); c.add_argument('--out', required=True); c.add_argument('--repo', default='')
    e = sub.add_parser('extract'); e.add_argument('archive'); e.add_argument('dest')
    p = sub.add_parser('copy'); p.add_argument('src'); p.add_argument('dest')
    h = sub.add_parser('hash'); h.add_argument('dir')
    a = ap.parse_args()
    {'create': cmd_create, 'extract': cmd_extract, 'copy': cmd_copy, 'hash': cmd_hash}[a.cmd](a)


if __name__ == '__main__':
    main()
