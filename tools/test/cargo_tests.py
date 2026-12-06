#!/usr/bin/env python3
"""cargo tests with the quick profile.

  python tools/test/cargo_tests.py quick [--since REF]   crates touched since REF (default HEAD~1, plus uncommitted edits) and their
                                                         dependents, without the slow test binaries of cargo-slow.json
  python tools/test/cargo_tests.py workspace             the whole workspace (the quick profile, ignored tests not run)
  python tools/test/cargo_tests.py crate NAME [NAME..]   the named crates, every test binary
CARGO_TARGET_DIR is honoured (set it to a folder on D:). Prints cargo's own output; run_tier.py counts "test result" lines.
Nothing touched -> prints "no crate touched" and exits 0 (the runner then reports the step as skipped, not passed).
"""
import json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
PROFILE = os.environ.get('BS_CARGO_PROFILE', 'quick')
if PROFILE == 'release':   # 3.2: tests are never built in release (thin LTO, one codegen unit: a test build takes several times longer)
    sys.exit('cargo_tests: tests use the quick profile, never release')


def run(cmd, **kw):
    return subprocess.run(cmd, cwd=REPO, stdin=subprocess.DEVNULL, **kw)


def meta():
    r = run(['cargo', 'metadata', '--format-version', '1', '--no-deps'], capture_output=True, text=True)
    return json.loads(r.stdout)


def changed_files(since):
    a = run(['git', 'diff', '--name-only', since], capture_output=True, text=True).stdout.split()
    b = run(['git', 'ls-files', '--others', '--exclude-standard'], capture_output=True, text=True).stdout.split()
    return set(a) | set(b)


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else 'quick'
    base = ['cargo', 'test', '--profile', PROFILE]
    if mode == 'workspace':
        return run(base + ['--workspace', '--no-fail-fast', '--', '--nocapture']).returncode
    m = meta()
    pk = {p['name']: p for p in m['packages']}
    dirs = {os.path.relpath(os.path.dirname(p['manifest_path']), REPO).replace(os.sep, '/'): n for n, p in pk.items()}
    if mode == 'crate':
        names = sys.argv[2:]
        return run(base + sum((['-p', n] for n in names), []) + ['--no-fail-fast', '--', '--nocapture']).returncode
    since = 'HEAD~1'
    if '--since' in sys.argv:
        since = sys.argv[sys.argv.index('--since') + 1]
    touched = set()
    for f in changed_files(since):
        for d, n in dirs.items():
            if d != '.' and f.startswith(d + '/'):
                touched.add(n)
        if f in ('Cargo.toml', 'Cargo.lock'):
            touched.update(pk)
    # dependents inside the workspace
    rev = {n: set() for n in pk}
    for n, p in pk.items():
        for d in p['dependencies']:
            if d['name'] in pk:
                rev[d['name']].add(n)
    todo, seen = list(touched), set(touched)
    while todo:
        x = todo.pop()
        for y in rev.get(x, ()):
            if y not in seen:
                seen.add(y); todo.append(y)
    # the desktop app crate needs the UI build: it runs in the prerelease workspace step
    seen = {n for n in seen if n not in ('betterspice',)}
    if not seen:
        print('no crate touched since', since, '(nothing to run)')
        return 0
    slow = set(json.load(open(os.path.join(HERE, 'cargo-slow.json')))['slow'])
    print('crates:', ' '.join(sorted(seen)), '| slow test binaries left out:', ' '.join(sorted(slow)), flush=True)
    rc = 0
    for n in sorted(seen):
        tg = pk[n]['targets']
        cmd = base + ['-p', n]
        if any('lib' in t['kind'] or 'rlib' in t['kind'] for t in tg):
            cmd.append('--lib')
        cmd += ['--bins'] if any('bin' in t['kind'] for t in tg) else []
        for t in tg:
            if 'test' in t['kind'] and t['name'] not in slow:
                cmd += ['--test', t['name']]
        cmd += ['--no-fail-fast', '--', '--nocapture']  # skipped-early tests print "...: skipped"; run_tier.py counts them as skips (D22)
        print('+', ' '.join(cmd), flush=True)
        rc = max(rc, run(cmd).returncode)
    return rc


if __name__ == '__main__':
    sys.exit(main())
