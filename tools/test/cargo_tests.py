#!/usr/bin/env python3
"""cargo tests with the quick profile.

  python tools/test/cargo_tests.py quick [--since REF]   crates touched since REF (default HEAD~1, plus uncommitted edits) and their
                                                         dependents, without the slow test binaries of cargo-slow.json
  python tools/test/cargo_tests.py workspace             the whole workspace (the quick profile, ignored tests not run): lib, bins, tests, then doc tests
  python tools/test/cargo_tests.py crate NAME [NAME..]   the named crates, every test binary
  python tools/test/cargo_tests.py examples              cargo check --examples --workspace (compile check, no linking, no run)
Q4: test runs name their targets (--lib --bins --tests, plus a separate --doc run in `workspace`), so they build no example
binaries; `examples` keeps the examples checked. `quick` is ONE cargo invocation for all selected crates (features unify, bs-engine
compiles once instead of 3 times).
3.3: the bs-engine integration tests are one binary (`--test it`, tests/it/main.rs, one module per old file); a test is named
`module::test`. Slow modules of cargo-slow.json are left out of the quick tier with --skip. BS_NEXTEST=1 runs the same test
binaries with cargo-nextest (cargo install cargo-nextest --locked), about 25 % faster on bs-engine; it is off by default because
the tiers count "...: skipped" lines of passing tests (D22), which needs cargo test's --nocapture.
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
        # bs-py's wheel_record checks a built wheel: python-api-tests (py_api.py) builds one and runs it there
        rc = run(base + ['--workspace', '--lib', '--bins', '--tests', '--no-fail-fast', '--', '--nocapture', '--skip', 'the_wheel_record_hashes_match']).returncode
        return max(rc, run(base + ['--workspace', '--doc', '--no-fail-fast', '--', '--nocapture']).returncode)
    if mode == 'examples':
        return run(['cargo', 'check', '--profile', PROFILE, '--workspace', '--examples']).returncode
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
    # Q4: ONE cargo invocation for all selected crates. Features unify, so bs-engine compiles once (it compiled 3 times with one
    # `cargo test -p X` per crate). Explicit target selectors (--lib --bins --test NAME) build no examples; they are checked by
    # `cargo_tests.py examples` (cargo check, no linking). Same test binaries as before, same --nocapture, same slow skips.
    cmd = base[:]
    for n in sorted(seen):
        cmd += ['-p', n]
    cmd += ['--lib', '--bins']  # cargo only fails when NO selected package has such a target
    tests, skip = set(), []
    for n in sorted(seen):
        for t in pk[n]['targets']:
            if 'test' in t['kind'] and t['name'] not in slow:
                tests.add(t['name'])
        itd = os.path.join(os.path.dirname(pk[n]['manifest_path']), 'tests', 'it')
        if os.path.isdir(itd):  # merged binary: slow modules are skipped by name, the rest of `it` runs
            for m in sorted(slow):
                if os.path.exists(os.path.join(itd, m + '.rs')):
                    skip += ['--skip', m + '::']
    for t in sorted(tests):
        cmd += ['--test', t]
    cmd += ['--no-fail-fast']
    if os.environ.get('BS_NEXTEST') == '1':
        cmd[1:4] = ['nextest', 'run', '--cargo-profile', PROFILE]  # nextest's own --profile is its config profile
        cmd.append('--no-tests=pass')
        mods = [skip[i + 1][:-2] for i in range(0, len(skip), 2)]
        if mods:
            cmd += ['-E', 'not (' + ' | '.join('test(/^%s::/)' % m for m in mods) + ')']
        print('+', ' '.join(cmd), flush=True)
        return run(cmd).returncode
    cmd += ['--', '--nocapture'] + skip  # skipped-early tests print "...: skipped"; run_tier.py counts them as skips (D22)
    print('+', ' '.join(cmd), flush=True)
    return run(cmd).returncode


if __name__ == '__main__':
    sys.exit(main())
