#!/usr/bin/env python
"""The Windows update patch on copies of real older installs. The point: a copy's own update.json, notes and models are never touched,
and every other file ends up equal to the new version.

  python scripts/release/test_windows_patch.py <version> --new-tree DIR --base DIR [--base DIR ...] [--patch-dir DIR]
                                               [--earlier PATCH.exe ...] [--token-file FILE]

  --new-tree   the unpacked new Windows install (build-windows.sh leaves it in $BS_WORK/tree-<version>/new)
  --base       an unpacked older install (repeat for each version to test: the oldest supported one first)
  --patch-dir  where BetterSPICE-<version>-Windows-Patch.exe and bs-patch.exe are (default $BS_WORK/out)
  --earlier    older published patches, applied in order on a copy of the first --base, then this version's patch on top
  --token-file a file with a test update.json ({"repo":..,"token":..}); default: a made-up token. The real token is never needed.
Every output line is scanned for the token. Exit code 1 when anything FAILED.
"""
import argparse, hashlib, json, os, shutil, subprocess, sys, tempfile


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('version')
    ap.add_argument('--new-tree', required=True)
    ap.add_argument('--base', action='append', required=True)
    ap.add_argument('--patch-dir', default=os.path.join(os.environ.get('BS_WORK', '.'), 'out'))
    ap.add_argument('--earlier', action='append', default=[])
    ap.add_argument('--token-file', default='')
    a = ap.parse_args()
    patch = os.path.join(a.patch_dir, f'BetterSPICE-{a.version}-Windows-Patch.exe')
    bsp = os.path.join(a.patch_dir, 'bs-patch.exe')
    staged = open(a.token_file, 'rb').read() if a.token_file else json.dumps({'repo': 'o/r', 'token': 'ghp_TEST_TOKEN_not_real_0123456789'}).encode()
    token = json.loads(staged)['token']
    env = {k: v for k, v in os.environ.items() if not k.startswith('BS_UPDATE')}
    env['BSPICE_PORT'] = '1'
    fails = [0]
    leaks = [0]

    def ok(name, cond, extra=''):
        print(('PASS ' if cond else 'FAIL ') + name + (': ' + str(extra) if extra else ''), flush=True)
        if not cond:
            fails[0] += 1

    def run(cmd, **e):
        r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=300, env={**env, **e})
        out = r.stdout + r.stderr
        if token and token in out:
            leaks[0] += 1
            out = out.replace(token, '<token>')
        return r.returncode, out

    def tree(d):
        t = {}
        for base, _, fs in os.walk(d):
            for f in fs:
                p = os.path.join(base, f)
                with open(p, 'rb') as fh:
                    t[os.path.relpath(p, d).replace('\\', '/')] = hashlib.sha256(fh.read()).hexdigest()
        return {k: v for k, v in t.items() if not k.startswith('.bs-update/')}

    def tail(s, n=2):
        return ' | '.join([l for l in s.strip().splitlines() if l.strip()][-n:])[:200]

    want = tree(a.new_tree)
    ok('the published patch holds no update.json', b'update.json' not in subprocess.run([bsp, 'info', patch], capture_output=True).stdout)
    ok('nor does its file hold the token, read raw', token.encode() not in open(patch, 'rb').read())
    work = tempfile.mkdtemp(prefix='bs-patch-test-')
    try:
        for i, base in enumerate(a.base):
            d = os.path.join(work, f'c{i}')
            shutil.copytree(base, d)
            with_own = i > 0 or len(a.base) == 1
            if with_own:  # a copy with its own token, notes and models
                open(d + '/update.json', 'wb').write(staged)
                open(d + '/my-notes.txt', 'w').write('mine')
                os.makedirs(d + '/models', exist_ok=True)
                open(d + '/models/keep.lib', 'w').write('library')
            label = os.path.basename(base.rstrip('/\\'))
            rc, o = run([patch, '--dir', d, '--yes'])
            ok(f'{label}: patches to {a.version}', rc == 0 and f'now says version {a.version}' in o, tail(o))
            t = tree(d)
            extra = set(t) - set(want)
            allowed = {'update.json', 'my-notes.txt', 'models/keep.lib'} if with_own else set()
            ok(f'{label}: every file equals {a.version}; its own files stay', all(t.get(k) == v for k, v in want.items()) and extra == allowed, sorted(extra - allowed)[:5])
            if with_own:
                ok(f'{label}: its update.json is byte for byte the same', open(d + '/update.json', 'rb').read() == staged)
            rc, o = run([patch, '--dir', d, '--yes'])
            ok(f'{label}: a second run changes nothing', rc == 0 and 'Done: 0 files' in o, tail(o, 1)[:90])
            rc, o = run([d + '/bspice.exe', '--version'])
            ok(f'{label}: it says {a.version}', o.startswith(f'bspice {a.version}'), o.strip())
        if a.earlier:
            d = os.path.join(work, 'chain')
            shutil.copytree(a.base[0], d)
            for p in a.earlier:
                rc, o = run([p, '--dir', d, '--yes'])
                ok(f'earlier patch {os.path.basename(p)}', rc == 0, tail(o))
                open(d + '/update.json', 'wb').write(staged)
            rc, o = run([patch, '--dir', d, '--yes'])
            ok(f'the chain of earlier patches, then {a.version}', rc == 0 and f'now says version {a.version}' in o and open(d + '/update.json', 'rb').read() == staged, tail(o))
    finally:
        shutil.rmtree(work, ignore_errors=True)
    ok('no output held the token', leaks[0] == 0)
    print('FAILED:', fails[0])
    return 1 if fails[0] else 0


if __name__ == '__main__':
    sys.exit(main())
