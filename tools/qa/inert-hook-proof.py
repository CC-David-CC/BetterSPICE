#!/usr/bin/env python3
"""Proof that the native-dialog test hook (src-tauri/src/testdialog.rs, cargo feature test-dialogs) is inert in a release build.

    python tools/qa/inert-hook-proof.py [--exe <an app exe to look at>] [--work DIR]

Four facts, each printed as one JSON line (the runner contract):
  1. built like a release (no feature) the module is an empty stub: its object file does not hold the environment variable name,
     and with the feature it does (so the search is able to find it);
  2. the stub answers None even when the variable is set (the unit test without the feature, `cargo test -p betterspice --lib testdialog`
     is the same fact at run time);
  3. no build or release script turns the feature on: only tools/qa/harness-build.sh and src-tauri/Cargo.toml name it;
  4. --exe: the given exe (a release or installer build) does not contain the variable name. The harness exe does (that is its point).
"""
import argparse, json, os, re, subprocess, sys, tempfile

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
SRC = os.path.join(REPO, 'src-tauri', 'src', 'testdialog.rs')
NAME = b'BSPICE_TEST_DIALOG_FILE'
ALLOWED = {'tools/qa/harness-build.sh', 'src-tauri/Cargo.toml', 'src-tauri/src/testdialog.rs', 'tools/qa/inert-hook-proof.py', 'tools/qa/ui-suite.py', 'tools/qa/ui-suite/core.mjs',
           'tools/test/tiers.d/wp3.json', 'tools/qa/ui-suite/f11-files.mjs', 'src-tauri/src/lib.rs', 'tools/test/harness.sh',
           # V5's hooks (76a531582): the scaling hook's own module, a comment at its two call sites, and the real-exe tests that
           # need a harness build: they name the feature in their help and skip messages, none builds with it (T1)
           'src-tauri/src/testscale.rs', 'src-tauri/src/desktop.rs', 'tools/qa/close-box-exe.mjs', 'tools/qa/close-box-exe.py',
           'tools/qa/dpi-scale-exe.mjs', 'tools/qa/dpi-scale-exe.py', 'tools/qa/update-local-exe.py', 'tools/test/tiers.d/v5.json'}


def line(i, ok, msg, skip=False):
    print(json.dumps({'id': i, 'ok': ok, 'skip': skip, 'ms': 0, 'msg': msg}), flush=True)
    return ok


def obj(work, feature):
    out = os.path.join(work, 'td_on.o' if feature else 'td_off.o')
    cmd = ['rustc', '--edition', '2021', '--crate-type', 'lib', '--emit=obj', '-C', 'opt-level=3', '--crate-name', 'testdialog', '-o', out, SRC]
    if feature:
        cmd[1:1] = ['--cfg', 'feature="test-dialogs"']
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL)
    if r.returncode:
        raise RuntimeError(r.stderr[:300])
    return open(out, 'rb').read()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--exe')
    ap.add_argument('--work', default=tempfile.mkdtemp(prefix='inert-'))
    a = ap.parse_args()
    os.makedirs(a.work, exist_ok=True)
    ok = True
    try:
        off, on = obj(a.work, False), obj(a.work, True)
        ok &= line('inert:object-without-feature', NAME not in off and len(off) < 2000, f'{len(off)} bytes, the variable name is {"in" if NAME in off else "not in"} the object')
        ok &= line('inert:object-with-feature', NAME in on, f'{len(on)} bytes, the variable name is {"in" if NAME in on else "not in"} the object (the search can find it)')
    except Exception as e:
        ok &= line('inert:object', False, 'rustc failed: ' + str(e))
    src = open(SRC, encoding='utf-8').read()
    stub = re.search(r'#\[cfg\(not\(feature = "test-dialogs"\)\)\]\s*#\[inline\(always\)\]\s*pub fn take\([^)]*\)[^{]*\{\s*None\s*\}', src)
    ok &= line('inert:stub-returns-none', bool(stub), 'the no-feature take() is a constant None' if stub else 'the no-feature take() is not a constant None')
    # the module's own unit tests, compiled and run on their own (the file uses only std): without the feature the variable is
    # set and the hook still answers None, with the feature the queue answers in order
    for feat in (False, True):
        exe = os.path.join(a.work, 'td_test_on.exe' if feat else 'td_test_off.exe')
        cmd = ['rustc', '--edition', '2021', '--test', '--crate-name', 'testdialog', '-o', exe, SRC]
        if feat:
            cmd[1:1] = ['--cfg', 'feature="test-dialogs"']
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL)
            if r.returncode:
                raise RuntimeError(r.stderr[:200])
            t = subprocess.run([exe], capture_output=True, text=True, timeout=60, stdin=subprocess.DEVNULL)
            m = re.search(r'test result: [^' + chr(10) + ']*', t.stdout)
            ok &= line('inert:unit-test-' + ('with' if feat else 'without') + '-feature', t.returncode == 0 and 'test result: ok' in t.stdout, (m.group(0) if m else t.stdout)[:120])
        except Exception as e:
            ok &= line('inert:unit-test-' + ('with' if feat else 'without') + '-feature', False, str(e)[:200])
    users = []
    for dp, dn, fn in os.walk(REPO):
        # cargo target folders by any name (target-fix, target-edge: their fingerprints name the feature of a harness build)
        dn[:] = [d for d in dn if d not in ('.git', 'node_modules', 'vendor', 'projects', '.claude', 'library', 'dist', 'wasm', 'design-previews', 'review') and not d.startswith('target')]
        for f in fn:
            if not f.endswith(('.sh', '.bat', '.ps1', '.py', '.yaml', '.yml', '.toml', '.json', '.mjs', '.rs', '.cmd')):
                continue
            p = os.path.join(dp, f)
            rel = os.path.relpath(p, REPO).replace(chr(92), '/')
            try:
                t = open(p, encoding='utf-8', errors='ignore').read()
            except OSError:
                continue
            if 'test-dialogs' in t and rel not in ALLOWED:
                users.append(rel)
    ok &= line('inert:no-release-script-enables-it', not users, 'only the harness build names the feature' if not users else 'also named in: ' + ', '.join(users[:6]))
    if a.exe and not os.path.exists(a.exe):
        ok &= line('inert:exe-without-the-hook', True, a.exe + ' does not exist', skip=True)
    elif a.exe:
        data = open(a.exe, 'rb').read()
        ok &= line('inert:exe-without-the-hook', NAME not in data and NAME.decode().encode('utf-16-le') not in data, f'{os.path.basename(a.exe)}: the variable name is {"in" if NAME in data else "not in"} the {len(data) // 1000000} MB file')
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
