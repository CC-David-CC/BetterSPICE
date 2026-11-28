#!/usr/bin/env python3
"""F07: crash recovery in the real app. The app is started, an unsaved edit and a damaged autosave copy are made, the app is killed
by its process tree (a crash: no close handler runs), started again on the same scratch folder, and the recovery is checked.

  python tools/test/edge/crash_recovery.py --exe <harness exe> [--scratch DIR] [--identifier ID]

Needs the harness build with its private identifier (tools/test/harness.sh, never the owner's app) and a Windows hidden desktop
(tools/qa/real_exe_lib.py). Without the exe it prints a skip. Three starts, both start-up paths (crash-recovery.mjs): the session
restore (the default) and the autosave recovery with File > Reopen last session on start off. About 5 minutes: the app's browser
storage reaches the disk some time after the write, and a hard kill loses what has not arrived (the same wait as
tools/qa/restore-exe.mjs).
"""
import json, os, re, shutil, subprocess, sys, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
sys.path.insert(0, os.path.join(REPO, 'tools', 'qa'))


def out(i, ok, msg, skip=False):
    print(json.dumps({'id': i, 'ok': bool(ok) or skip, 'skip': skip, 'ms': 0, 'msg': msg + (': skipped' if skip else '')}), flush=True)


def exe_identifier(exe, default):
    data = open(exe, 'rb').read()
    cands = [os.environ.get('BS_HARNESS_ID', '')]
    m = re.search(rb'app\.betterspice\.(?:[a-z0-9]*?lane\d\d|[a-z0-9]*?harness)', data)
    cands += [m.group(0).decode() if m else '', default]
    return next((c for c in cands if c and c.encode() in data), default)


def main():
    a = sys.argv[1:]
    exe = a[a.index('--exe') + 1] if '--exe' in a else os.environ.get('BS_HARNESS_EXE', '')
    if not exe or not os.path.exists(exe):
        out('F07', True, f'the harness exe {exe or "(none given)"} does not exist', skip=True)
        return 0
    if os.name != 'nt':
        out('F07', True, 'the real-app harness needs a Windows hidden desktop', skip=True)
        return 0
    scratch = a[a.index('--scratch') + 1] if '--scratch' in a else tempfile.mkdtemp(prefix='bs-f07-', dir=os.environ.get('BS_TMP') or None)
    shutil.rmtree(scratch, ignore_errors=True)
    os.makedirs(scratch, exist_ok=True)
    from real_exe_lib import RealExe, DEFAULT_IDENTIFIER
    # the exe's own private identifier: --identifier (a patched copy, tools/test/realexe.py), else the one the exe carries
    # (BS_HARNESS_ID or a harness / laneNN name, as tools/qa/make-parallel-exe.py reads it). Before, a harness built with
    # any identifier but the default stopped at "does not carry the private identifier app.betterspice.cgharness" (T1)
    ident = a[a.index('--identifier') + 1] if '--identifier' in a else exe_identifier(exe, DEFAULT_IDENTIFIER)
    node = shutil.which('node') or 'node'
    bad = 0
    for phase in (1, 2, 3):
        app = RealExe(exe, scratch, identifier=ident)
        try:
            app.start()
            e = dict(os.environ)
            e['BS_CDP'] = app.cdp
            e['BS_SCRATCH'] = os.path.abspath(scratch)
            r = subprocess.run([node, os.path.join(HERE, 'crash-recovery.mjs'), '--phase', str(phase)], env=e, capture_output=True, text=True, timeout=400,
                               cwd=REPO, stdin=subprocess.DEVNULL, shell=False)
            sys.stdout.write(r.stdout)
            sys.stdout.flush()
            if r.returncode != 0:
                out(f'F07-phase{phase}', False, f'script rc {r.returncode}: {(r.stderr or r.stdout)[-300:]}')
                bad += 1
        finally:
            app.stop()   # the harness ends the app with a job kill: the crash itself
        if phase < 3:
            time.sleep(3)
    shutil.rmtree(scratch, ignore_errors=True)
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
